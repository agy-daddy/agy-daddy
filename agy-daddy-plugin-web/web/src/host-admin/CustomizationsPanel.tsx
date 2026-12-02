import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  installCustomization,
  listMcpBackups,
  migrateCustomization,
  readCustomizationContent,
  readMcpConfig,
  rollbackMcpConfig,
  saveMcpConfig,
  scanCustomizations,
  toggleCustomization,
  uninstallCustomization,
} from '../api/client';
import { useI18n } from '../i18n';
import type { CustomizationItem, CustomizationScanResponse } from '../types';
import styles from './CustomizationsPanel.module.css';

export interface CustomizationsPanelProps {
  workspaceRoot?: string | null;
  writable?: boolean;
}

type ScopeFilter = 'all' | 'global' | 'workspace';
type KindFilter = 'all' | 'skill' | 'rule' | 'workflow' | 'mcp' | 'hook';
type StatusFilter = 'all' | 'enabled' | 'disabled';

function resolveBudgetTone(used: number, limit: number, excludedCount?: number): 'ok' | 'warn' | 'danger' {
  const pct = limit > 0 ? Math.round((used / limit) * 100) : 0;
  if (pct >= 100 || (typeof excludedCount === 'number' && excludedCount > 0)) return 'danger';
  if (pct >= 80) return 'warn';
  return 'ok';
}

function formatTokens(n?: number): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '0';
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(Math.round(n));
}

export function CustomizationsPanel({
  workspaceRoot,
  writable = true,
}: CustomizationsPanelProps) {
  const { t } = useI18n();
  const [data, setData] = useState<CustomizationScanResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [inspectedContent, setInspectedContent] = useState<string>('');
  const [inspectedLoading, setInspectedLoading] = useState(false);

  const [mcpEditorOpen, setMcpEditorOpen] = useState(false);
  const [mcpJsonText, setMcpJsonText] = useState('');
  const [mcpConfigPath, setMcpConfigPath] = useState('');
  const [mcpSaving, setMcpSaving] = useState(false);
  const [mcpBackups, setMcpBackups] = useState<Array<{ id?: string; name?: string; path?: string; createdAt?: string }>>([]);

  const [installSpec, setInstallSpec] = useState('');
  const [installing, setInstalling] = useState(false);

  const loadScan = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await scanCustomizations(workspaceRoot || undefined);
      setData(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg.includes('NOT_ACTIVE') || msg.includes('UNAVAILABLE') ? t('customizations.unavailable') : msg);
    } finally {
      setLoading(false);
    }
  }, [workspaceRoot, t]);

  useEffect(() => {
    void loadScan();
  }, [loadScan]);

  const items = useMemo(() => (Array.isArray(data?.items) ? data.items : []), [data]);

  const scopeCounts = useMemo(() => {
    const counts: Record<ScopeFilter, number> = { all: items.length, global: 0, workspace: 0 };
    for (const item of items) {
      if (item.scope === 'global') counts.global += 1;
      else if (item.scope === 'workspace') counts.workspace += 1;
    }
    return counts;
  }, [items]);

  const kindCounts = useMemo(() => {
    const counts: Record<KindFilter, number> = {
      all: items.length,
      skill: 0,
      rule: 0,
      workflow: 0,
      mcp: 0,
      hook: 0,
    };
    for (const item of items) {
      const k = String(item.kind || '').toLowerCase() as KindFilter;
      if (k in counts && k !== 'all') counts[k] += 1;
    }
    return counts;
  }, [items]);

  const statusCounts = useMemo(() => {
    let enabled = 0;
    let disabled = 0;
    for (const item of items) {
      if (item.enabled) enabled += 1;
      else disabled += 1;
    }
    return { all: items.length, enabled, disabled };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (scopeFilter !== 'all' && item.scope !== scopeFilter) return false;
      if (kindFilter !== 'all') {
        const k = String(item.kind || '').toLowerCase();
        if (k !== kindFilter) return false;
      }
      if (statusFilter === 'enabled' && !item.enabled) return false;
      if (statusFilter === 'disabled' && item.enabled) return false;
      if (q) {
        const hay = `${item.name || ''} ${item.description || ''} ${item.path || ''} ${item.kind || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, scopeFilter, kindFilter, statusFilter, search]);

  const handleToggle = async (item: CustomizationItem) => {
    if (!writable || busyId) return;
    setBusyId(item.id);
    setError(null);
    setNotice(null);
    try {
      const res = await toggleCustomization({
        id: item.id,
        name: item.name,
        type: item.rawType || item.kind,
        scope: item.scope,
        enabled: !item.enabled,
        workspaceRoot: workspaceRoot || data?.workspacePath || undefined,
      });
      if (Array.isArray(res?.items)) {
        setData((prev) => ({ ...(prev || { items: [] }), ...res }));
      } else {
        await loadScan();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleInspect = async (item: CustomizationItem) => {
    if (inspectedId === item.id) {
      setInspectedId(null);
      setInspectedContent('');
      return;
    }
    setInspectedId(item.id);
    setInspectedLoading(true);
    setInspectedContent('');
    try {
      const res = await readCustomizationContent({
        id: item.id,
        name: item.name,
        type: item.rawType || item.kind,
        scope: item.scope,
        path: item.path,
        workspaceRoot: workspaceRoot || data?.workspacePath || undefined,
      });
      setInspectedContent(res.content || '');
    } catch (err) {
      setInspectedContent(err instanceof Error ? err.message : String(err));
    } finally {
      setInspectedLoading(false);
    }
  };

  const handleMigrate = async (item: CustomizationItem) => {
    if (!writable || busyId) return;
    setBusyId(item.id);
    setError(null);
    try {
      const res = await migrateCustomization({
        id: item.id,
        name: item.name,
        type: item.rawType || item.kind,
        scope: item.scope,
        workspaceRoot: workspaceRoot || data?.workspacePath || undefined,
      });
      if (Array.isArray(res?.items)) {
        setData((prev) => ({ ...(prev || { items: [] }), ...res }));
      } else {
        await loadScan();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleUninstall = async (item: CustomizationItem) => {
    if (!writable || busyId) return;
    setBusyId(item.id);
    setError(null);
    try {
      const res = await uninstallCustomization({
        id: item.id,
        name: item.name,
        type: item.rawType || item.kind,
        scope: item.scope,
        workspaceRoot: workspaceRoot || data?.workspacePath || undefined,
      });
      if (Array.isArray(res?.items)) {
        setData((prev) => ({ ...(prev || { items: [] }), ...res }));
      } else {
        await loadScan();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenMcpEditor = async () => {
    if (mcpEditorOpen) {
      setMcpEditorOpen(false);
      return;
    }
    setError(null);
    setNotice(null);
    try {
      const [cfgRes, bkpRes] = await Promise.all([readMcpConfig(), listMcpBackups().catch(() => ({ ok: true, backups: [] }))]);
      setMcpConfigPath(cfgRes.configPath || '');
      const text =
        typeof cfgRes.rawJson === 'string'
          ? cfgRes.rawJson
          : JSON.stringify(cfgRes.config ?? {}, null, 2);
      setMcpJsonText(text);
      setMcpBackups(Array.isArray(bkpRes.backups) ? bkpRes.backups : []);
      setMcpEditorOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveMcp = async () => {
    if (!writable || mcpSaving) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(mcpJsonText);
    } catch {
      setError(t('customizations.mcpInvalidJson'));
      return;
    }
    setMcpSaving(true);
    setError(null);
    setNotice(null);
    try {
      await saveMcpConfig({
        configPath: mcpConfigPath || undefined,
        rawJson: mcpJsonText,
        config: parsed,
      });
      setNotice(t('customizations.mcpSaved'));
      await loadScan();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setMcpSaving(false);
    }
  };

  const handleRollbackMcp = async (backupId?: string) => {
    if (!writable || mcpSaving) return;
    setMcpSaving(true);
    setError(null);
    try {
      await rollbackMcpConfig(backupId ? { backupId } : {});
      await handleOpenMcpEditor();
      await loadScan();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setMcpSaving(false);
    }
  };

  const handleInstall = async () => {
    const spec = installSpec.trim();
    if (!writable || !spec || installing) return;
    setInstalling(true);
    setError(null);
    setNotice(null);
    try {
      await installCustomization({
        source: spec,
        scope: scopeFilter === 'workspace' ? 'workspace' : 'global',
        workspaceRoot: workspaceRoot || data?.workspacePath || undefined,
      });
      setInstallSpec('');
      await loadScan();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setInstalling(false);
    }
  };

  const mainBudget = data?.budgets?.customizations;
  const rulesBudget = data?.budgets?.rules;

  return (
    <div className={styles.root} data-testid="customizations-panel">
      <div className={styles.headerRow}>
        <div>
          <h3 className={styles.title}>{t('customizations.title')}</h3>
          {data?.workspacePath && (
            <div className={styles.subPath} title={data.workspacePath}>
              {data.workspaceName || data.workspacePath}
            </div>
          )}
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.actionBtn}
            onClick={() => void handleOpenMcpEditor()}
            data-testid="customizations-mcp-editor-btn"
          >
            {t('customizations.mcpEditorBtn')}
          </button>
          <button
            type="button"
            className={styles.actionBtn}
            onClick={() => void loadScan()}
            disabled={loading}
            data-testid="customizations-refresh-btn"
          >
            {loading ? '…' : t('customizations.refresh')}
          </button>
        </div>
      </div>

      {(mainBudget || rulesBudget) && (
        <div className={styles.budgetRow} data-testid="customizations-budgets">
          {mainBudget && (() => {
            const pct = mainBudget.limit > 0 ? Math.round((mainBudget.used / mainBudget.limit) * 100) : 0;
            const tone = resolveBudgetTone(mainBudget.used, mainBudget.limit, mainBudget.excludedCount);
            const fillToneClass =
              tone === 'danger' ? styles.budgetFillDanger : tone === 'warn' ? styles.budgetFillWarn : '';
            return (
              <div className={styles.budgetCard}>
                <div className={styles.budgetMeta}>
                  <span>{t('customizations.budgetMain')}</span>
                  <span className={styles.mono}>
                    {formatTokens(mainBudget.used)} / {formatTokens(mainBudget.limit)} ({pct}%)
                  </span>
                </div>
                <div className={styles.budgetTrack}>
                  <div
                    className={`${styles.budgetFill} ${fillToneClass}`.trim()}
                    data-tone={tone}
                    style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                  />
                </div>
              </div>
            );
          })()}
          {rulesBudget && (() => {
            const pct = rulesBudget.limit > 0 ? Math.round((rulesBudget.used / rulesBudget.limit) * 100) : 0;
            const tone = resolveBudgetTone(rulesBudget.used, rulesBudget.limit, rulesBudget.excludedCount);
            const fillToneClass =
              tone === 'danger' ? styles.budgetFillDanger : tone === 'warn' ? styles.budgetFillWarn : '';
            return (
              <div className={styles.budgetCard}>
                <div className={styles.budgetMeta}>
                  <span>{t('customizations.budgetRules')}</span>
                  <span className={styles.mono}>
                    {formatTokens(rulesBudget.used)} / {formatTokens(rulesBudget.limit)} ({pct}%)
                  </span>
                </div>
                <div className={styles.budgetTrack}>
                  <div
                    className={`${styles.budgetFill} ${fillToneClass}`.trim()}
                    data-tone={tone}
                    style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
                  />
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {error && (
        <div className={styles.errorBanner} role="alert" data-testid="customizations-error">
          {error}
        </div>
      )}
      {notice && (
        <div className={styles.noticeBanner} role="status">
          {notice}
        </div>
      )}

      {mcpEditorOpen && (
        <div className={styles.mcpEditorBox} data-testid="customizations-mcp-editor">
          <div className={styles.mcpEditorHead}>
            <span className={styles.mono}>{mcpConfigPath || 'mcp_config.json'}</span>
            <div className={styles.headerActions}>
              {mcpBackups.length > 0 && writable && (
                <button
                  type="button"
                  className={styles.smallBtn}
                  onClick={() => void handleRollbackMcp(mcpBackups[0]?.id || mcpBackups[0]?.name)}
                  disabled={mcpSaving}
                >
                  {t('customizations.mcpRollback')} ({mcpBackups.length})
                </button>
              )}
              {writable && (
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={() => void handleSaveMcp()}
                  disabled={mcpSaving}
                  data-testid="customizations-mcp-save-btn"
                >
                  {t('customizations.mcpSave')}
                </button>
              )}
            </div>
          </div>
          <textarea
            className={styles.mcpTextarea}
            value={mcpJsonText}
            onChange={(ev) => setMcpJsonText(ev.target.value)}
            spellCheck={false}
            rows={10}
            readOnly={!writable}
            data-testid="customizations-mcp-textarea"
          />
        </div>
      )}

      <div className={styles.filterBar}>
        <input
          type="text"
          className={styles.searchInput}
          value={search}
          onChange={(ev) => setSearch(ev.target.value)}
          placeholder={t('customizations.searchPlaceholder')}
          data-testid="customizations-search"
        />
        <div className={styles.pillGroup}>
          {(['all', 'global', 'workspace'] as ScopeFilter[]).map((s) => (
            <button
              key={s}
              type="button"
              className={`${styles.pillBtn} ${scopeFilter === s ? styles.pillBtnActive : ''}`}
              onClick={() => setScopeFilter(s)}
            >
              {(s === 'all'
                ? t('customizations.scopeAll')
                : s === 'global'
                  ? t('customizations.scopeGlobal')
                  : t('customizations.scopeWorkspace'))}{' '}
              ({scopeCounts[s]})
            </button>
          ))}
        </div>
        <div className={styles.pillGroup}>
          {(['all', 'skill', 'rule', 'workflow', 'mcp', 'hook'] as KindFilter[]).map((k) => (
            <button
              key={k}
              type="button"
              className={`${styles.pillBtn} ${kindFilter === k ? styles.pillBtnActive : ''}`}
              onClick={() => setKindFilter(k)}
            >
              {(k === 'all'
                ? t('customizations.kindAll')
                : k === 'skill'
                  ? t('customizations.kindSkill')
                  : k === 'rule'
                    ? t('customizations.kindRule')
                    : k === 'workflow'
                      ? t('customizations.kindWorkflow')
                      : k === 'mcp'
                        ? t('customizations.kindMcp')
                        : t('customizations.kindHook'))}{' '}
              ({kindCounts[k]})
            </button>
          ))}
        </div>
        <div className={styles.pillGroup}>
          {(['all', 'enabled', 'disabled'] as StatusFilter[]).map((st) => (
            <button
              key={st}
              type="button"
              className={`${styles.pillBtn} ${statusFilter === st ? styles.pillBtnActive : ''}`}
              onClick={() => setStatusFilter(st)}
              data-testid={`customizations-status-${st}`}
            >
              {(st === 'all'
                ? t('customizations.statusAll')
                : st === 'enabled'
                  ? t('customizations.statusEnabled')
                  : t('customizations.statusDisabled'))}{' '}
              ({statusCounts[st]})
            </button>
          ))}
        </div>
      </div>

      {writable && (
        <div className={styles.installRow}>
          <input
            type="text"
            className={styles.searchInput}
            value={installSpec}
            onChange={(ev) => setInstallSpec(ev.target.value)}
            placeholder={t('customizations.installPlaceholder')}
            data-testid="customizations-install-input"
          />
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={() => void handleInstall()}
            disabled={installing || !installSpec.trim()}
            data-testid="customizations-install-btn"
          >
            {installing ? '…' : t('customizations.installBtn')}
          </button>
        </div>
      )}

      {filteredItems.length === 0 && !loading ? (
        <div className={styles.emptyState}>{t('customizations.empty')}</div>
      ) : (
        <div className={styles.list}>
          {filteredItems.map((item) => {
            const isInspected = inspectedId === item.id;
            const isBusy = busyId === item.id;
            return (
              <div
                key={item.id}
                className={styles.itemCard}
                data-testid={`customization-item-${item.id}`}
              >
                <div className={styles.itemTop}>
                  <div className={styles.itemMeta}>
                    <span className={styles.itemName}>{item.name}</span>
                    <span className={styles.badge}>{item.kind}</span>
                    <span className={styles.badge}>{item.scope}</span>
                    {typeof item.tokens === 'number' && item.tokens > 0 && (
                      <span className={styles.tokenBadge}>{formatTokens(item.tokens)} tok</span>
                    )}
                  </div>
                  <div className={styles.itemActions}>
                    <button
                      type="button"
                      className={styles.smallBtn}
                      onClick={() => void handleInspect(item)}
                    >
                      {isInspected ? t('customizations.hideContent') : t('customizations.viewContent')}
                    </button>
                    {writable && item.scope === 'global' && (item.kind === 'skill' || item.kind === 'rule' || item.kind === 'workflow') && (
                      <button
                        type="button"
                        className={styles.smallBtn}
                        onClick={() => void handleMigrate(item)}
                        disabled={isBusy}
                      >
                        {t('customizations.migrateToWorkspace')}
                      </button>
                    )}
                    {writable && (
                      <button
                        type="button"
                        className={styles.smallDangerBtn}
                        onClick={() => void handleUninstall(item)}
                        disabled={isBusy}
                      >
                        {t('customizations.uninstall')}
                      </button>
                    )}
                    <button
                      type="button"
                      className={`${styles.toggleBtn} ${item.enabled ? styles.toggleBtnOn : ''}`}
                      onClick={() => void handleToggle(item)}
                      disabled={!writable || isBusy}
                      aria-pressed={item.enabled}
                      data-testid={`customization-toggle-${item.id}`}
                    >
                      {item.enabled ? 'ON' : 'OFF'}
                    </button>
                  </div>
                </div>
                {item.description && <div className={styles.itemDesc}>{item.description}</div>}
                {item.path && <div className={styles.itemPath}>{item.path}</div>}
                {isInspected && (
                  <pre className={styles.contentPreview}>
                    {inspectedLoading ? '…' : inspectedContent}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
