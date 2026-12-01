'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { createStandaloneRpcAdapter } = require(path.resolve(__dirname, '../src/node'));

test('P1-5 remote: getSessionDelta prunes fingerprints below cursor.stepOffset and caps cursors Map at 64 (LRU)', async () => {
  let pollPhase = 0;
  const rpc = {
    async call(method, params) {
      if (method === 'GetCascadeTrajectory') {
        return {
          status: 'CASCADE_RUN_STATUS_IDLE',
          numTotalSteps: 20,
          trajectory: {
            cascadeId: params.cascadeId,
            steps: Array.from({ length: 20 }, (_, i) => ({
              stepIndex: i,
              type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
              status: 'CORTEX_STEP_STATUS_DONE',
              plannerResponse: { response: `done-${i}` }
            }))
          }
        };
      }
      if (method === 'GetCascadeTrajectorySteps') {
        if (params.cascadeId === 'cid-prune') {
          if (pollPhase === 0) {
            return {
              status: 'CASCADE_RUN_STATUS_RUNNING',
              numTotalSteps: 3,
              steps: [
                { stepIndex: 0, type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE', userInput: { userResponse: 'hi' } },
                { stepIndex: 1, type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE', plannerResponse: { response: 'step1' } },
                { stepIndex: 2, type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_GENERATING', plannerResponse: { response: 'partial' } }
              ]
            };
          }
          return {
            status: 'CASCADE_RUN_STATUS_IDLE',
            numTotalSteps: 3,
            steps: [
              { stepIndex: 2, type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_DONE', plannerResponse: { response: 'final' } }
            ]
          };
        }
        return { status: 'CASCADE_RUN_STATUS_IDLE', numTotalSteps: 0, steps: [] };
      }
      return {};
    }
  };

  const adapter = createStandaloneRpcAdapter(rpc);

  // 1. Fingerprints strictly pruned for seq < stepOffset
  const d0 = await adapter.getSessionDelta('cid-prune');
  assert.equal(d0.stepOffset, 2);
  const cursorPrune = adapter._cursors.get('cid-prune');
  assert.equal(cursorPrune.fingerprints.has(0), false, 'terminal seq 0 must be pruned');
  assert.equal(cursorPrune.fingerprints.has(1), false, 'terminal seq 1 must be pruned');
  assert.equal(cursorPrune.fingerprints.has(2), true, 'non-terminal seq 2 must remain tracked');

  pollPhase = 1;
  const d1 = await adapter.getSessionDelta('cid-prune');
  assert.equal(d1.stepOffset, 3);
  assert.equal(cursorPrune.fingerprints.size, 0, 'all terminal fingerprints must be pruned once stepOffset advances');

  // 2. Seeded detail cursor also keeps zero stale fingerprints for terminal prefix
  await adapter.getSessionDetail('cid-seeded');
  const seededCursor = adapter._cursors.get('cid-seeded');
  assert.equal(seededCursor.stepOffset, 20);
  assert.equal(seededCursor.fingerprints.size, 0);

  // 3. Cursors Map capped at 64 with LRU refresh on access
  const lruAdapter = createStandaloneRpcAdapter(rpc);
  for (let i = 0; i < 64; i++) {
    await lruAdapter.getSessionDelta(`s-${i}`);
  }
  assert.equal(lruAdapter._cursors.size, 64);

  // Touch s-0 so s-1 becomes least recently used
  await lruAdapter.getSessionDelta('s-0');
  await lruAdapter.getSessionDelta('s-64');
  assert.equal(lruAdapter._cursors.size, 64);
  assert.equal(lruAdapter._cursors.has('s-0'), true, 'recently accessed s-0 must stay in LRU');
  assert.equal(lruAdapter._cursors.has('s-1'), false, 'least recently used s-1 must be evicted');
  assert.equal(lruAdapter._cursors.has('s-64'), true);
});

test('P1-5 remote: approveStep & answerQuestion prefer GetCascadeTrajectorySteps and fall back to GetCascadeTrajectory only when needed', async () => {
  const calls = [];
  const rpcDirect = {
    async call(method, params) {
      calls.push({ method, params });
      if (method === 'GetCascadeTrajectorySteps') {
        if (params.stepOffset === 120) {
          return {
            trajectoryId: 'traj-direct',
            steps: [
              {
                stepIndex: 120,
                type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
                status: 'CORTEX_STEP_STATUS_PENDING',
                sourceTrajectoryStepInfo: { trajectoryId: 'traj-sub', stepIndex: 42 },
                requestedInteraction: { interaction: { permission: { scope: 'PERMISSION_SCOPE_ONCE' } } }
              }
            ]
          };
        }
        if (params.stepOffset === 121) {
          return {
            trajectoryId: 'traj-direct',
            steps: [
              {
                stepIndex: 121,
                type: 'CORTEX_STEP_TYPE_ASK_QUESTION',
                status: 'CORTEX_STEP_STATUS_PENDING',
                askQuestion: {
                  questions: [{ question: 'Proceed?', options: [{ id: 'yes', text: 'Yes' }] }]
                }
              }
            ]
          };
        }
      }
      if (method === 'GetCascadeTrajectory') {
        throw new Error('GetCascadeTrajectory should NOT be called when GetCascadeTrajectorySteps succeeds');
      }
      return { ok: true };
    }
  };

  const directAdapter = createStandaloneRpcAdapter(rpcDirect);
  const approveRes = await directAdapter.approveStep('cid-fast', 120, 'allow');
  assert.equal(approveRes.ok, true);
  assert.equal(approveRes.trajectoryId, 'traj-sub');
  assert.equal(approveRes.stepIndex, 42);
  assert.equal(approveRes.interactionType, 'permission');

  const answerRes = await directAdapter.answerQuestion('cid-fast', 121, [{ index: 0, answer: 'Yes' }]);
  assert.equal(answerRes.ok, true);
  assert.equal(answerRes.trajectoryId, 'traj-direct');
  assert.equal(answerRes.stepIndex, 121);
  assert.deepEqual(answerRes.responses[0].selectedOptionIds, ['yes']);

  assert.equal(calls.filter((c) => c.method === 'GetCascadeTrajectory').length, 0);
  assert.equal(calls.filter((c) => c.method === 'GetCascadeTrajectorySteps').length, 2);

  // Fallback path when GetCascadeTrajectorySteps fails or misses the target step
  const fbCalls = [];
  const rpcFallback = {
    async call(method, params) {
      fbCalls.push({ method, params });
      if (method === 'GetCascadeTrajectorySteps') {
        if (params.stepOffset === 5) throw new Error('UNIMPLEMENTED');
        return { steps: [] };
      }
      if (method === 'GetCascadeTrajectory') {
        return {
          trajectory: {
            trajectoryId: 'traj-fb',
            steps: Array.from({ length: 7 }, (_, i) => {
              if (i === 5) {
                return {
                  stepIndex: 5,
                  type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
                  status: 'CORTEX_STEP_STATUS_PENDING',
                  requestedInteraction: { runCommand: { proposedCommandLine: 'echo hi' } }
                };
              }
              if (i === 6) {
                return {
                  stepIndex: 6,
                  type: 'CORTEX_STEP_TYPE_ASK_QUESTION',
                  status: 'CORTEX_STEP_STATUS_PENDING',
                  askQuestion: { questions: [{ question: 'Env?', options: [{ id: 'prod', text: 'Prod' }] }] }
                };
              }
              return { stepIndex: i, type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' };
            })
          }
        };
      }
      return { ok: true };
    }
  };

  const fbAdapter = createStandaloneRpcAdapter(rpcFallback);
  const fbApprove = await fbAdapter.approveStep('cid-fb', 5, 'allow');
  assert.equal(fbApprove.ok, true);
  assert.equal(fbApprove.interactionType, 'runCommand');
  assert.equal(fbApprove.trajectoryId, 'traj-fb');

  const fbAnswer = await fbAdapter.answerQuestion('cid-fb', 6, [{ index: 0, answer: 'Prod' }]);
  assert.equal(fbAnswer.ok, true);
  assert.equal(fbAnswer.trajectoryId, 'traj-fb');
  assert.deepEqual(fbAnswer.responses[0].selectedOptionIds, ['prod']);
  assert.equal(fbCalls.filter((c) => c.method === 'GetCascadeTrajectory').length, 2);
});
