import { useEffect, useState } from 'preact/hooks';
import { SUPPORTED_LANGUAGES, useI18n } from '../i18n';
import { BottomSheet } from '../layout/BottomSheet';
import { api } from '../store/api';
import type {
  AppearanceMode,
  ColorThemeId,
  DiagnosticsCheckItem,
  DiagnosticsResponse,
  DrawerSpeedId,
  PermissionLevel,
  SafeCommandItem,
  SupportedLocale
} from '../types';
import type { I18nKey } from '../i18n/types';
import styles from './SheetCommon.module.css';

export interface CustomMenuSheetProps {
  open: boolean;
  channel: string;
  permissionLevel: PermissionLevel;
  runningTasksCount: number;
  appearance: AppearanceMode;
  colorTheme: ColorThemeId;
  drawerSpeed: DrawerSpeedId;
  soundAlert: boolean;
  vibrateAlert: boolean;
  enablePushNotifications?: boolean;
  enableAppBadge?: boolean;
  pushSubscribed: boolean;
  pushBusy: boolean;
  onSetAppearance: (next: AppearanceMode) => void;
  onSetColorTheme: (next: ColorThemeId) => void;
  onSetDrawerSpeed: (next: DrawerSpeedId) => void;
  onSetLocale: (next: SupportedLocale) => void;
  onToggleSound: () => void;
  onToggleVibrate: () => void;
  onTogglePush: () => void;
  onTestPush: () => void;
  onOpenChannels: () => void;
  onOpenTasks: () => void;
  onShowToast: (msg: string) => void;
  onLogout?: () => void;
  onClose: () => void;
}

export function resolveDiagnosticLabel(
  item: Pick<DiagnosticsCheckItem, 'id' | 'label'>,
  t: (key: I18nKey, vars?: Record<string, string | number>) => string
): string {
  switch (item.id) {
    case 'rpc':
      return t('diag.label.rpc');
    case 'harness':
      return t('diag.label.harness');
    case 'telemetry_services':
      return t('diag.label.telemetry_services');
    case 'channels_tunnel':
      return t('diag.label.channels_tunnel');
    case 'workspace_roots':
      return t('diag.label.workspace_roots');
    case 'push_sse':
      return t('diag.label.push_sse');
    default:
      return item.label;
  }
}

export function resolveDiagnosticDetail(
  item: Pick<DiagnosticsCheckItem, 'id' | 'detail'>,
  t: (key: I18nKey, vars?: Record<string, string | number>) => string
): string {
  const detail = String(item.detail || '');
  switch (item.id) {
    case 'rpc':
      if (detail === 'Connected') return t('diag.detail.rpcConnected');
      if (detail === 'RPC unreachable') return t('diag.detail.rpcUnreachable');
      return detail;
    case 'harness':
      if (detail === 'web-harness online') return t('diag.detail.harnessOnline');
      if (detail === 'Using standalone RPC adapter') return t('diag.detail.harnessStandalone');
      return detail;
    case 'telemetry_services': {
      const m = /^context:(ok|off)\s+usage:(ok|off)\s+quota:(ok|off)$/.exec(detail);
      if (m) {
        return t('diag.detail.telemetry', {
          context: m[1] === 'ok' ? t('diag.detail.stateOk') : t('diag.detail.stateOff'),
          usage: m[2] === 'ok' ? t('diag.detail.stateOk') : t('diag.detail.stateOff'),
          quota: m[3] === 'ok' ? t('diag.detail.stateOk') : t('diag.detail.stateOff')
        });
      }
      return detail;
    }
    case 'channels_tunnel': {
      if (detail === 'Local/LAN channels active') return t('diag.detail.channelsLocalActive');
      const m = /^Tunnel active \(([^)]+)\)$/.exec(detail);
      if (m) return t('diag.detail.tunnelActive', { mode: m[1] });
      return detail;
    }
    case 'workspace_roots': {
      const m = /^(\d+)\/(\d+) readable root\(s\)$/.exec(detail);
      if (m) return t('diag.detail.workspaceRoots', { readable: m[1], total: m[2] });
      return detail;
    }
    case 'push_sse':
      if (detail === 'SSE ready (Web Push disabled in settings)') {
        return t('diag.detail.ssePushDisabled');
      }
      if (detail === 'SSE + VAPID Push ready') return t('diag.detail.sseVapidReady');
      if (detail === 'SSE ready') return t('diag.detail.sseReady');
      return detail;
    default:
      return detail;
  }
}

export function resolveSafeCommandTitle(
  cmd: Pick<SafeCommandItem, 'id' | 'title'>,
  locale: SupportedLocale | string
): string {
  if (typeof cmd.title === 'string') {
    const trimmed = cmd.title.trim();
    return trimmed || cmd.id;
  }
  if (cmd.title && typeof cmd.title === 'object') {
    const direct = cmd.title[locale];
    if (typeof direct === 'string' && direct.trim()) return direct.trim();
    const langPrefix = String(locale || '').split('-')[0];
    if (langPrefix) {
      const prefixDirect = cmd.title[langPrefix];
      if (typeof prefixDirect === 'string' && prefixDirect.trim()) return prefixDirect.trim();
      const matchedKey = Object.keys(cmd.title).find(
        (k) => k.toLowerCase().startsWith(`${langPrefix.toLowerCase()}-`)
      );
      if (matchedKey && typeof cmd.title[matchedKey] === 'string' && cmd.title[matchedKey].trim()) {
        return cmd.title[matchedKey].trim();
      }
    }
    for (const fallbackKey of ['zh-CN', 'en']) {
      const val = cmd.title[fallbackKey];
      if (typeof val === 'string' && val.trim()) return val.trim();
    }
    const firstNonEmpty = Object.values(cmd.title).find(
      (v): v is string => typeof v === 'string' && Boolean(v.trim())
    );
    if (firstNonEmpty) return firstNonEmpty.trim();
  }
  return cmd.id;
}

const COLOR_THEMES: Array<{ id: ColorThemeId; swatchCls: string }> = [
  { id: 'monochrome', swatchCls: styles.swatchMonochrome },
  { id: 'purple', swatchCls: styles.swatchPurple },
  { id: 'blue', swatchCls: styles.swatchBlue },
  { id: 'green', swatchCls: styles.swatchGreen },
  { id: 'amber', swatchCls: styles.swatchAmber },
  { id: 'red', swatchCls: styles.swatchRed }
];

const DRAWER_SPEEDS: DrawerSpeedId[] = ['fast', 'normal', 'slow', 'off'];

export function CustomMenuSheet({
  open,
  channel,
  permissionLevel,
  runningTasksCount,
  appearance,
  colorTheme,
  drawerSpeed,
  soundAlert,
  vibrateAlert,
  enablePushNotifications = true,
  enableAppBadge = true,
  pushSubscribed,
  pushBusy,
  onSetAppearance,
  onSetColorTheme,
  onSetDrawerSpeed,
  onSetLocale,
  onToggleSound,
  onToggleVibrate,
  onTogglePush,
  onTestPush,
  onOpenChannels,
  onOpenTasks,
  onShowToast,
  onLogout,
  onClose
}: CustomMenuSheetProps) {
  const { locale, setLocale, t } = useI18n();
  const [diagOpen, setDiagOpen] = useState(false);
  const [diag, setDiag] = useState<DiagnosticsResponse | null>(null);
  const [commands, setCommands] = useState<SafeCommandItem[]>([]);
  const [runningCmdId, setRunningCmdId] = useState('');
  const [confirmLogout, setConfirmLogout] = useState(false);

  useEffect(() => {
    if (!open) setConfirmLogout(false);
  }, [open]);

  useEffect(() => {
    if (!open || !diagOpen) return;
    let canceled = false;
    Promise.all([
      api.getDiagnostics().catch(() => null),
      api.listCommands().catch(() => null)
    ]).then(([dRes, cRes]) => {
      if (canceled) return;
      if (dRes) setDiag(dRes);
      if (cRes?.commands) setCommands(cRes.commands);
    });
    return () => {
      canceled = true;
    };
  }, [open, diagOpen]);

  const handleRunCmd = async (cmdId: string) => {
    if (runningCmdId) return;
    setRunningCmdId(cmdId);
    try {
      await api.runCommand(cmdId);
      onShowToast(`${cmdId} ✓`);
      const dRes = await api.getDiagnostics().catch(() => null);
      if (dRes) setDiag(dRes);
    } catch (err) {
      onShowToast((err as Error).message);
    } finally {
      setRunningCmdId('');
    }
  };

  return (
    <BottomSheet
      open={open}
      title={t('menu.title')}
      subtitle={`${channel} · ${permissionLevel}`}
      testId="custom-menu-sheet"
      onClose={onClose}
    >
      <div className={styles.content}>
        {/* Quick Navigation */}
        <div className={styles.card}>
          <button
            type="button"
            className={styles.rowBtn}
            onClick={() => {
              onClose();
              onOpenChannels();
            }}
            data-testid="menu-open-channels-btn"
          >
            <span>{t('menu.channelsEntry')}</span>
            <span className="ag-chip">{channel}</span>
          </button>

          <button
            type="button"
            className={styles.rowBtn}
            onClick={() => {
              onClose();
              onOpenTasks();
            }}
            data-testid="menu-open-tasks-btn"
          >
            <span>{t('menu.tasksEntry')}</span>
            <span className="ag-chip" data-tone={runningTasksCount > 0 ? 'accent' : undefined}>
              {runningTasksCount}
            </span>
          </button>
        </div>

        {/* Appearance & Theme */}
        <div className={styles.card}>
          <span className={styles.sectionTitle}>{t('menu.appearance')}</span>
          <div className={styles.segmented}>
            {(
              [
                { id: 'auto', label: t('menu.appearanceAuto') },
                { id: 'dark', label: t('menu.appearanceDark') },
                { id: 'light', label: t('menu.appearanceLight') }
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                className={`${styles.segBtn} ${appearance === item.id ? styles.segBtnActive : ''}`}
                data-testid={`appearance-${item.id}`}
                onClick={() => onSetAppearance(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <span className={styles.sectionTitle}>{t('menu.colorTheme')}</span>
          <div className={styles.colorGrid}>
            {COLOR_THEMES.map((ct) => (
              <button
                key={ct.id}
                type="button"
                className={`${styles.colorPill} ${colorTheme === ct.id ? styles.colorPillActive : ''}`}
                data-testid={`color-theme-${ct.id}`}
                onClick={() => onSetColorTheme(ct.id)}
              >
                <span className={`${styles.swatch} ${ct.swatchCls}`} aria-hidden="true" />
                <span>{t(`menu.color.${ct.id}`)}</span>
              </button>
            ))}
          </div>

          <span className={styles.sectionTitle}>{t('menu.drawerSpeed')}</span>
          <div className={styles.choiceWrap}>
            {DRAWER_SPEEDS.map((sp) => (
              <button
                key={sp}
                type="button"
                className={`${styles.choiceBtn} ${drawerSpeed === sp ? styles.choiceBtnActive : ''}`}
                data-testid={`drawer-speed-${sp}`}
                onClick={() => onSetDrawerSpeed(sp)}
              >
                {t(`menu.speed.${sp}`)}
              </button>
            ))}
          </div>
        </div>

        {/* 10-Language Selector */}
        <div className={styles.card}>
          <div className={styles.rowBetween}>
            <span className={styles.sectionTitle}>{t('menu.language')}</span>
            {permissionLevel === 'L0' && (
              <span className={styles.noteText}>{t('menu.languageLocalOnly')}</span>
            )}
          </div>
          <div className={styles.choiceWrap}>
            {SUPPORTED_LANGUAGES.map((lang) => (
              <button
                key={lang.bcp47}
                type="button"
                className={`${styles.choiceBtn} ${locale === lang.bcp47 ? styles.choiceBtnActive : ''}`}
                data-testid={`locale-btn-${lang.bcp47}`}
                onClick={() => {
                  setLocale(lang.bcp47);
                  onSetLocale(lang.bcp47);
                }}
              >
                {lang.nativeName}
              </button>
            ))}
          </div>
        </div>

        {/* Notifications */}
        <div className={styles.card}>
          <span className={styles.sectionTitle}>{t('menu.notifications')}</span>
          <div className={styles.choiceWrap}>
            <button
              type="button"
              className={`${styles.choiceBtn} ${pushSubscribed && enablePushNotifications ? styles.choiceBtnActive : ''}`}
              disabled={pushBusy || (!enablePushNotifications && !pushSubscribed)}
              onClick={onTogglePush}
              data-testid="menu-push-toggle-btn"
            >
              {t('menu.pushLockScreen')}:{' '}
              {!enablePushNotifications && !pushSubscribed
                ? t('left.off')
                : pushSubscribed
                  ? t('menu.pushEnabled')
                  : t('menu.pushEnable')}
            </button>
            <button
              type="button"
              className={styles.choiceBtn}
              disabled={!enablePushNotifications}
              onClick={onTestPush}
              data-testid="menu-push-test-btn"
            >
              {t('menu.pushTest')}
            </button>
            <button
              type="button"
              className={`${styles.choiceBtn} ${soundAlert ? styles.choiceBtnActive : ''}`}
              onClick={onToggleSound}
            >
              {t('menu.sound')}: {soundAlert ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              className={`${styles.choiceBtn} ${vibrateAlert ? styles.choiceBtnActive : ''}`}
              onClick={onToggleVibrate}
            >
              {t('menu.vibrate')}: {vibrateAlert ? 'ON' : 'OFF'}
            </button>
          </div>
          <div className={styles.rowBetween}>
            <span className={styles.noteText}>
              {t('menu.appBadge')}: {enableAppBadge ? t('left.on') : t('left.off')}
            </span>
            {!enablePushNotifications && (
              <span className={styles.noteText} data-testid="menu-push-host-disabled">
                {t('menu.pushHostDisabledNote')}
              </span>
            )}
          </div>
        </div>

        {/* Read-Only Diagnostics & Safe Whitelist Commands */}
        <div className={styles.card}>
          <button
            type="button"
            className={styles.rowBtn}
            aria-expanded={diagOpen}
            onClick={() => setDiagOpen((v) => !v)}
            data-testid="menu-diagnostics-toggle"
          >
            <span>{t('menu.diagnostics')}</span>
            <span>{diagOpen ? '▾' : '▸'}</span>
          </button>

          {diagOpen && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {(Array.isArray(diag?.checks) ? diag.checks : []).map((c) => (
                <div key={c.id} className={styles.rowBetween}>
                  <span style={{ fontSize: 12.5 }}>{resolveDiagnosticLabel(c, t)}</span>
                  <span
                    className="ag-chip"
                    data-tone={c.status === 'ok' ? 'ok' : c.status === 'warn' ? 'warn' : 'danger'}
                  >
                    {resolveDiagnosticDetail(c, t)}
                  </span>
                </div>
              ))}

              {commands.length > 0 && (
                <>
                  <span className={styles.sectionTitle}>{t('menu.commands')}</span>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {commands.map((cmd) => (
                      <div key={cmd.id} className={styles.rowBetween}>
                        <span style={{ fontSize: 12.5 }}>{resolveSafeCommandTitle(cmd, locale)}</span>
                        <button
                          type="button"
                          className="ag-pill-btn"
                          disabled={!cmd.allowed || Boolean(runningCmdId)}
                          onClick={() => void handleRunCmd(cmd.id)}
                          data-testid={`safe-cmd-${cmd.id}`}
                        >
                          {runningCmdId === cmd.id ? '…' : t('menu.runCommand')}
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}

              <div className={styles.noteText}>{t('menu.hostBoundaryNote')}</div>
            </div>
          )}
        </div>

        {onLogout && (
          <div className={styles.card}>
            {!confirmLogout ? (
              <button
                type="button"
                className={styles.rowBtn}
                onClick={() => setConfirmLogout(true)}
                data-testid="menu-logout-btn"
              >
                <span>{t('menu.logout')}</span>
                <span>→</span>
              </button>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className={styles.noteText}>{t('menu.logoutConfirmHint')}</div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                  <button
                    type="button"
                    className="ag-pill-btn"
                    onClick={() => setConfirmLogout(false)}
                    data-testid="menu-logout-cancel-btn"
                  >
                    {t('menu.logoutCancel')}
                  </button>
                  <button
                    type="button"
                    className="ag-pill-btn"
                    data-tone="danger"
                    onClick={() => {
                      setConfirmLogout(false);
                      onClose();
                      onLogout();
                    }}
                    data-testid="menu-logout-confirm-btn"
                  >
                    {t('menu.logoutConfirm')}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
