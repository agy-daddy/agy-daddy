import { useEffect, useState } from 'preact/hooks';
import { useI18n } from '../i18n';
import { api } from '../store/api';
import type { GitDiffFile, GitWorktreeInfo, PermissionLevel } from '../types';
import styles from './lazy.module.css';

interface GitWorkbenchProps {
  rootPath: string;
  permissionLevel: PermissionLevel;
  onShowToast?: (msg: string) => void;
  onRefreshDiffBadge?: () => void;
}

export default function GitWorkbench({
  rootPath,
  permissionLevel,
  onShowToast,
  onRefreshDiffBadge
}: GitWorkbenchProps) {
  const { t } = useI18n();
  const [branch, setBranch] = useState('');
  const [files, setFiles] = useState<GitDiffFile[]>([]);
  const [worktrees, setWorktrees] = useState<GitWorktreeInfo[]>([]);
  const [commitMsg, setCommitMsg] = useState('');
  const [wtPath, setWtPath] = useState('');
  const [wtBranch, setWtBranch] = useState('');
  const [busy, setBusy] = useState(false);

  const isL2 = permissionLevel === 'L2';

  const refresh = async () => {
    if (!rootPath) return;
    setBusy(true);
    try {
      const [diffRes, wtRes] = await Promise.all([
        api.getGitDiff(rootPath),
        api.getGitWorktrees(rootPath).catch(() => ({ ok: true, worktrees: [] }))
      ]);
      setBranch(diffRes.branch || '');
      setFiles(Array.isArray(diffRes.files) ? diffRes.files : []);
      setWorktrees(Array.isArray(wtRes.worktrees) ? wtRes.worktrees : []);
      onRefreshDiffBadge?.();
    } catch (err) {
      onShowToast?.(t('git.statusFailed', { msg: (err as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    refresh();
  }, [rootPath]);

  const toggleStage = async (file: GitDiffFile) => {
    if (!isL2) return;
    setBusy(true);
    try {
      await api.gitStage(rootPath, [file.path], Boolean(file.staged));
      await refresh();
    } catch (err) {
      onShowToast?.(t('git.stageFailed', { msg: (err as Error).message }));
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!isL2 || !commitMsg.trim()) return;
    setBusy(true);
    try {
      await api.gitCommit(rootPath, commitMsg.trim());
      setCommitMsg('');
      onShowToast?.(t('git.committed'));
      await refresh();
    } catch (err) {
      onShowToast?.(t('git.commitFailed', { msg: (err as Error).message }));
      setBusy(false);
    }
  };

  const handlePush = async () => {
    if (!isL2) return;
    setBusy(true);
    try {
      await api.gitPush(rootPath, undefined, branch || undefined);
      onShowToast?.(t('git.pushed'));
    } catch (err) {
      onShowToast?.(t('git.pushFailed', { msg: (err as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateWorktree = async () => {
    if (!isL2 || !wtPath.trim()) return;
    setBusy(true);
    try {
      await api.gitWorktree({
        root: rootPath,
        action: 'create',
        path: wtPath.trim(),
        branch: wtBranch.trim() || undefined,
        createBranch: Boolean(wtBranch.trim())
      });
      setWtPath('');
      setWtBranch('');
      onShowToast?.(t('git.wtCreated'));
      await refresh();
    } catch (err) {
      onShowToast?.(t('git.wtFailed', { msg: (err as Error).message }));
      setBusy(false);
    }
  };

  if (!rootPath) {
    return <div className="ag-empty">{t('lazy.noWorkspace')}</div>;
  }

  return (
    <div className={styles.pane} data-testid="git-workbench">
      <div className={styles.toolbar}>
        <span className="ag-chip">{t('git.branch', { name: branch || '--' })}</span>
        {!isL2 && (
          <span className="ag-chip" data-tone="warn">
            {t('git.readOnly', { level: permissionLevel })}
          </span>
        )}
        <div style={{ flex: 1 }} />
        <button type="button" className="ag-pill-btn" onClick={refresh} disabled={busy}>
          {t('common.refresh')}
        </button>
        {isL2 && (
          <button
            type="button"
            className="ag-pill-btn ag-pill-btn-primary"
            disabled={busy}
            onClick={handlePush}
          >
            Push
          </button>
        )}
      </div>

      <div className={styles.scroll}>
        <div style={{ marginBottom: 12 }}>
          <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ag-muted)', marginBottom: 6 }}>
            {t('git.worktreesTitle', { count: worktrees.length })}
          </div>
          <div className={styles.list}>
            {worktrees.map((wt) => (
              <div key={wt.path} className={styles.itemBtn}>
                <span className={styles.mono}>
                  {wt.branch || wt.head || t('git.detached')} · {wt.path}
                </span>
                {wt.isCurrent && <span className="ag-chip">{t('git.current')}</span>}
              </div>
            ))}
          </div>
          {isL2 && (
            <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
              <input
                type="text"
                className="ag-input"
                placeholder={t('git.wtPathPlaceholder')}
                value={wtPath}
                onInput={(e) => setWtPath((e.target as HTMLInputElement).value)}
              />
              <input
                type="text"
                className="ag-input"
                style={{ maxWidth: 110 }}
                placeholder={t('git.wtBranchPlaceholder')}
                value={wtBranch}
                onInput={(e) => setWtBranch((e.target as HTMLInputElement).value)}
              />
              <button
                type="button"
                className="ag-pill-btn"
                disabled={busy || !wtPath.trim()}
                onClick={handleCreateWorktree}
              >
                {t('git.createWt')}
              </button>
            </div>
          )}
        </div>

        <div>
          <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ag-muted)', marginBottom: 6 }}>
            {t('git.changesTitle', { count: files.length })}
          </div>
          <div className={styles.list}>
            {files.length === 0 ? (
              <div className="ag-empty">{t('git.noChanges')}</div>
            ) : (
              files.map((f) => (
                <div key={f.path} className={styles.itemBtn}>
                  <span className={styles.mono}>
                    [{f.status || 'M'}] {f.path}
                  </span>
                  {isL2 && (
                    <button
                      type="button"
                      className="ag-pill-btn"
                      disabled={busy}
                      onClick={() => toggleStage(f)}
                    >
                      {f.staged ? 'Unstage' : 'Stage'}
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {isL2 && (
        <div className={styles.commentBar}>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              type="text"
              className="ag-input"
              placeholder={t('git.commitPlaceholder')}
              value={commitMsg}
              onInput={(e) => setCommitMsg((e.target as HTMLInputElement).value)}
            />
            <button
              type="button"
              className="ag-pill-btn ag-pill-btn-primary"
              disabled={busy || !commitMsg.trim()}
              onClick={handleCommit}
            >
              Commit
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
