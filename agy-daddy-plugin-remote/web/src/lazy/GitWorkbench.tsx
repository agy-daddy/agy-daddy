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

export function resolveWorktreeInputPath(
  repoRoot: string,
  rawPath: string
): { resolvedPath: string; isRelativeToParent: boolean; isInsideRepo: boolean } {
  const cleanRoot = repoRoot.replace(/\/+$/, '');
  const trimmed = rawPath.trim();
  if (!trimmed) {
    return { resolvedPath: '', isRelativeToParent: false, isInsideRepo: false };
  }
  const isInside = (target: string) =>
    Boolean(cleanRoot && (target === cleanRoot || target.startsWith(`${cleanRoot}/`)));

  if (trimmed.startsWith('/')) {
    const cleanTarget = trimmed.replace(/\/+$/, '') || '/';
    return {
      resolvedPath: cleanTarget,
      isRelativeToParent: false,
      isInsideRepo: isInside(cleanTarget)
    };
  }
  if (trimmed.startsWith('./')) {
    const rel = trimmed.slice(2).replace(/^\/+/, '');
    const target = cleanRoot ? `${cleanRoot}/${rel}` : rel;
    return {
      resolvedPath: target,
      isRelativeToParent: false,
      isInsideRepo: true
    };
  }
  const idx = cleanRoot.lastIndexOf('/');
  const parent = idx > 0 ? cleanRoot.slice(0, idx) : '';
  const base = idx >= 0 ? cleanRoot.slice(idx + 1) : cleanRoot;
  if (trimmed.startsWith('../')) {
    const rel = trimmed.slice(3).replace(/^\/+/, '');
    const target = parent ? `${parent}/${rel}` : rel;
    return {
      resolvedPath: target,
      isRelativeToParent: false,
      isInsideRepo: isInside(target)
    };
  }
  const slug = trimmed
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const suffix = slug || 'wt';
  const siblingTarget = parent ? `${parent}/${base}-${suffix}` : `${base}-${suffix}`;
  return {
    resolvedPath: siblingTarget,
    isRelativeToParent: true,
    isInsideRepo: false
  };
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
  const [confirmRemovePath, setConfirmRemovePath] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const isL2 = permissionLevel === 'L2';
  const resolvedWtInput = resolveWorktreeInputPath(rootPath, wtPath);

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
    if (!isL2 || !resolvedWtInput.resolvedPath) return;
    setBusy(true);
    try {
      await api.gitWorktree({
        root: rootPath,
        action: 'create',
        path: resolvedWtInput.resolvedPath,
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

  const handleRemoveWorktree = async (targetPath: string) => {
    if (!isL2 || !targetPath) return;
    setBusy(true);
    try {
      await api.gitWorktree({
        root: rootPath,
        action: 'remove',
        path: targetPath
      });
      setConfirmRemovePath(null);
      onShowToast?.(t('git.wtRemoved'));
      await refresh();
    } catch (err) {
      onShowToast?.(t('git.wtRemoveFailed', { msg: (err as Error).message }));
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
            {t('git.push')}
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
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  {wt.isCurrent && <span className="ag-chip">{t('git.current')}</span>}
                  {isL2 && !wt.isCurrent && !wt.isMain && (
                    confirmRemovePath === wt.path ? (
                      <>
                        <button
                          type="button"
                          className="ag-pill-btn"
                          data-tone="danger"
                          disabled={busy}
                          onClick={() => handleRemoveWorktree(wt.path)}
                          data-testid="git-wt-remove-confirm"
                        >
                          {t('git.confirmRemoveWt')}
                        </button>
                        <button
                          type="button"
                          className="ag-pill-btn"
                          disabled={busy}
                          onClick={() => setConfirmRemovePath(null)}
                          data-testid="git-wt-remove-cancel"
                        >
                          {t('common.cancel')}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="ag-pill-btn"
                        disabled={busy || Boolean(wt.locked)}
                        onClick={() => setConfirmRemovePath(wt.path)}
                        data-testid="git-wt-remove-btn"
                      >
                        {t('git.removeWt')}
                      </button>
                    )
                  )}
                </div>
              </div>
            ))}
          </div>
          {isL2 && (
            <>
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
                  disabled={busy || !resolvedWtInput.resolvedPath}
                  onClick={handleCreateWorktree}
                >
                  {t('git.createWt')}
                </button>
              </div>
              {resolvedWtInput.isInsideRepo ? (
                <div
                  style={{ fontSize: 11.5, color: 'var(--ag-danger, #f87171)', marginTop: 4 }}
                  data-testid="git-wt-inside-warn"
                >
                  {t('git.wtInsideRepoWarn')}
                </div>
              ) : resolvedWtInput.isRelativeToParent ? (
                <div
                  style={{ fontSize: 11.5, color: 'var(--ag-muted)', marginTop: 4 }}
                  className={styles.mono}
                  data-testid="git-wt-path-hint"
                >
                  {t('git.wtResolvedHint', { path: resolvedWtInput.resolvedPath })}
                </div>
              ) : null}
            </>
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
                      {f.staged ? t('git.unstage') : t('git.stage')}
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
              {t('git.commit')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
