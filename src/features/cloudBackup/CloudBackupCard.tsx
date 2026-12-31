import {
  CloudDownloadOutlined,
  CloudUploadOutlined,
  DisconnectOutlined,
  LinkOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import { Alert, Button, Descriptions, Modal, Radio, Switch, Tag, Typography } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import {
  cloudBackupCoordinator,
  type CloudBackupCoordinator,
} from '@/features/cloudBackup/cloudBackupCoordinator';
import { formatDateTime as formatLocaleDateTime, formatNumber, t } from '@/i18n';
import { getDropboxAppConfig, type DropboxAppConfig } from '@/features/cloudBackup/dropboxConfig';
import { DropboxIcon } from '@/features/cloudBackup/DropboxIcon';
import type { ParsedCloudBackupPreview } from '@/features/cloudBackup/snapshotUtils';
import type { BackupImportMode } from '@/repositories/backupRepository';
import {
  createDefaultCloudBackupState,
  deriveSidePanelCloudStatus,
  getCloudIssueMessage,
  type CloudBackupState,
} from '@/schemas/cloudBackup';
import { subscribeCloudBackupState } from '@/services/cloudBackupBridge';
import styles from './CloudBackupCard.module.css';

export interface CloudBackupCardProps {
  coordinator?: CloudBackupCoordinator;
  appConfig?: DropboxAppConfig;
  onDataChanged?: () => void;
}

interface FeedbackMessage {
  type: 'success' | 'info' | 'warning' | 'error';
  title: string;
  description: string;
}

interface ExistingBackupPromptState {
  preview: ParsedCloudBackupPreview;
  isOtherDevice: boolean;
}

interface RestoreModalState {
  preview: ParsedCloudBackupPreview;
  isOtherDevice: boolean;
}

interface TakeoverModalState {
  preview: ParsedCloudBackupPreview;
  isOtherDevice: boolean;
  reason: 'conflict' | 'foreign_device';
}

function formatDateTime(isoString: string | null): string {
  if (!isoString) {
    return t('cloudBackup.card.neverBackedUp');
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return formatLocaleDateTime(date, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function getStatusTagColor(
  statusKind: ReturnType<typeof deriveSidePanelCloudStatus>,
): 'success' | 'processing' | 'warning' | 'error' | 'default' {
  if (!statusKind) {
    return 'default';
  }
  switch (statusKind.kind) {
    case 'backed_up':
      return 'success';
    case 'backing_up':
    case 'pending':
      return 'processing';
    case 'paused':
    case 'reauth_required':
      return 'warning';
    case 'conflict':
    case 'failed':
      return 'error';
  }
}

export function CloudBackupCard({
  coordinator = cloudBackupCoordinator,
  appConfig,
  onDataChanged,
}: CloudBackupCardProps) {
  const resolvedAppConfig = appConfig ?? getDropboxAppConfig();

  const [state, setState] = useState<CloudBackupState>(() => createDefaultCloudBackupState());
  const [connecting, setConnecting] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [fetchingPreview, setFetchingPreview] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [takingOver, setTakingOver] = useState(false);
  const [recreating, setRecreating] = useState(false);
  const [togglingAuto, setTogglingAuto] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const [feedback, setFeedback] = useState<FeedbackMessage | null>(null);
  const [existingBackupPrompt, setExistingBackupPrompt] =
    useState<ExistingBackupPromptState | null>(null);
  const [restoreModal, setRestoreModal] = useState<RestoreModalState | null>(null);
  const [restoreMode, setRestoreMode] = useState<BackupImportMode>('merge');
  const [takeoverModal, setTakeoverModal] = useState<TakeoverModalState | null>(null);
  const [disconnectModalOpen, setDisconnectModalOpen] = useState(false);

  const refreshState = useCallback(async () => {
    try {
      const next = await coordinator.getState();
      setState(next);
    } catch {
      // Keep previous state on transient read error
    }
  }, [coordinator]);

  useEffect(() => {
    let cancelled = false;
    void coordinator
      .reconcileOnStartup({ triggerCatchup: true })
      .then((reconciled) => {
        if (!cancelled) {
          setState(reconciled);
        }
      })
      .catch(() => {
        if (!cancelled) {
          void refreshState();
        }
      });

    const unsubscribe = subscribeCloudBackupState((nextState) => {
      if (!cancelled) {
        setState(nextState);
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [coordinator, refreshState]);

  const busy =
    connecting ||
    backingUp ||
    fetchingPreview ||
    restoring ||
    takingOver ||
    recreating ||
    togglingAuto ||
    disconnecting ||
    state.executionStatus !== 'idle';

  const statusDisplay = deriveSidePanelCloudStatus(state);
  const isBlockingIssue =
    state.issue !== null &&
    (state.issue.kind === 'conflict' ||
      state.issue.kind === 'foreign_device' ||
      state.issue.kind === 'corrupted_remote' ||
      state.issue.kind === 'unsupported_version' ||
      state.issue.kind === 'missing_remote' ||
      state.issue.kind === 'reauth_required');

  const handleConnect = async () => {
    setConnecting(true);
    setFeedback(null);
    try {
      const result = await coordinator.connectDropbox();
      setState(result.state);
      onDataChanged?.();

      if (result.outcome === 'initialized') {
        setFeedback({
          type: result.draftFlushWarning ? 'warning' : 'success',
          title: t('cloudBackup.card.connected.initializedTitle'),
          description: result.draftFlushWarning
            ? t('cloudBackup.card.connected.initializedWarning', [result.draftFlushWarning])
            : t('cloudBackup.card.connected.initializedDescription'),
        });
      } else if (result.outcome === 'existing_backup_found') {
        setExistingBackupPrompt({
          preview: result.remoteBackup,
          isOtherDevice: result.isOtherDevice,
        });
        setFeedback({
          type: 'info',
          title: t('cloudBackup.card.connected.existingTitle'),
          description: t('cloudBackup.card.connected.existingDescription'),
        });
      } else if (result.outcome === 'corrupted_remote') {
        setFeedback({
          type: 'error',
          title: t('cloudBackup.card.connected.corruptedTitle'),
          description: result.error,
        });
      } else if (result.outcome === 'missing_remote') {
        setFeedback({
          type: 'warning',
          title: t('cloudBackup.card.connected.missingTitle'),
          description: t('cloudBackup.card.connected.missingDescription'),
        });
      }
    } catch (error: unknown) {
      await refreshState();
      setFeedback({
        type: 'error',
        title: t('cloudBackup.card.connected.failedTitle'),
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setConnecting(false);
    }
  };

  const handleToggleAutoBackup = async (enabled: boolean) => {
    setTogglingAuto(true);
    setFeedback(null);
    try {
      const updated = await coordinator.setAutoBackupEnabled(enabled);
      setState(updated);
      setFeedback({
        type: 'info',
        title: enabled ? t('cloudBackup.card.auto.onTitle') : t('cloudBackup.card.auto.offTitle'),
        description: enabled
          ? t('cloudBackup.card.auto.onDescription')
          : t('cloudBackup.card.auto.offDescription'),
      });
      onDataChanged?.();
    } catch (error: unknown) {
      await refreshState();
      setFeedback({
        type: 'error',
        title: t('cloudBackup.card.auto.failedTitle'),
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setTogglingAuto(false);
    }
  };

  const handleBackupNow = async () => {
    setBackingUp(true);
    setFeedback(null);
    try {
      const result = await coordinator.backupNow();
      setState(result.state);
      setFeedback({
        type: 'success',
        title: t('cloudBackup.card.backup.doneTitle'),
        description: result.state.autoBackupEnabled
          ? t('cloudBackup.card.backup.doneAuto')
          : t('cloudBackup.card.backup.doneManual'),
      });
      onDataChanged?.();
    } catch (error: unknown) {
      await refreshState();
      setFeedback({
        type: 'error',
        title: t('cloudBackup.card.backup.failedTitle'),
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBackingUp(false);
    }
  };

  const handleOpenRestorePreview = async (prefetched?: ExistingBackupPromptState) => {
    setFeedback(null);
    if (prefetched) {
      setExistingBackupPrompt(null);
      setRestoreMode('merge');
      setRestoreModal(prefetched);
      return;
    }

    setFetchingPreview(true);
    try {
      const fetched = await coordinator.fetchCloudBackupPreview();
      setRestoreMode('merge');
      setRestoreModal({
        preview: fetched.preview,
        isOtherDevice: fetched.isOtherDevice,
      });
    } catch (error: unknown) {
      await refreshState();
      setFeedback({
        type: 'error',
        title: t('cloudBackup.card.restoreFlow.previewFailedTitle'),
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setFetchingPreview(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreModal || restoring) {
      return;
    }
    setRestoring(true);
    setFeedback(null);
    try {
      const result = await coordinator.restoreFromCloudBackup({
        preview: restoreModal.preview,
        mode: restoreMode,
      });
      setRestoreModal(null);
      setState(result.state);
      const modeLabel = t(
        restoreMode === 'replace'
          ? 'cloudBackup.card.restoreFlow.modeReplace'
          : 'cloudBackup.card.restoreFlow.modeMerge',
      );
      setFeedback({
        type: 'success',
        title: t('cloudBackup.card.restoreFlow.doneTitle', [modeLabel]),
        description: t('cloudBackup.card.restoreFlow.doneDescription', [
          formatNumber(result.importResult.importedFolders),
          formatNumber(result.importResult.importedNotes),
        ]),
      });
      onDataChanged?.();
    } catch (error: unknown) {
      setRestoreModal(null);
      await refreshState();
      setFeedback({
        type: 'error',
        title: t('cloudBackup.card.restoreFlow.failedTitle'),
        description: error instanceof Error ? error.message : String(error),
      });
      onDataChanged?.();
    } finally {
      setRestoring(false);
    }
  };

  const handleOpenTakeoverModal = async (
    reason: 'conflict' | 'foreign_device',
    prefetched?: ExistingBackupPromptState,
  ) => {
    setFeedback(null);
    if (prefetched) {
      setExistingBackupPrompt(null);
      setTakeoverModal({
        preview: prefetched.preview,
        isOtherDevice: prefetched.isOtherDevice,
        reason,
      });
      return;
    }

    setFetchingPreview(true);
    try {
      const fetched = await coordinator.fetchCloudBackupPreview();
      setTakeoverModal({
        preview: fetched.preview,
        isOtherDevice: fetched.isOtherDevice,
        reason,
      });
    } catch (error: unknown) {
      await refreshState();
      setFeedback({
        type: 'error',
        title: t('cloudBackup.card.takeover.fetchFailedTitle'),
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setFetchingPreview(false);
    }
  };

  const handleConfirmTakeover = async () => {
    if (!takeoverModal || takingOver) {
      return;
    }
    setTakingOver(true);
    setFeedback(null);
    try {
      const result = await coordinator.takeOverAndWriteCloudBackup({
        expectedRev: takeoverModal.preview.summary.rev,
        enableAutoBackup: true,
      });
      setTakeoverModal(null);
      setState(result.state);
      setFeedback({
        type: 'success',
        title: t('cloudBackup.card.takeover.doneTitle'),
        description: t('cloudBackup.card.takeover.doneDescription'),
      });
      onDataChanged?.();
    } catch (error: unknown) {
      setTakeoverModal(null);
      await refreshState();
      setFeedback({
        type: 'error',
        title: t('cloudBackup.card.takeover.failedTitle'),
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setTakingOver(false);
    }
  };

  const handleRecreateMissingBackup = async () => {
    setRecreating(true);
    setFeedback(null);
    try {
      const result = await coordinator.recreateMissingCloudBackup(true);
      setState(result.state);
      setFeedback({
        type: 'success',
        title: t('cloudBackup.card.recreate.doneTitle'),
        description: t('cloudBackup.card.recreate.doneDescription'),
      });
      onDataChanged?.();
    } catch (error: unknown) {
      await refreshState();
      setFeedback({
        type: 'error',
        title: t('cloudBackup.card.recreate.failedTitle'),
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setRecreating(false);
    }
  };

  const handleConfirmDisconnect = async () => {
    setDisconnecting(true);
    setFeedback(null);
    try {
      const result = await coordinator.disconnectDropbox();
      setDisconnectModalOpen(false);
      setExistingBackupPrompt(null);
      setRestoreModal(null);
      setTakeoverModal(null);
      setState(result.state);
      setFeedback({
        type: result.warning ? 'warning' : 'info',
        title: t('cloudBackup.card.disconnectFlow.doneTitle'),
        description: result.warning ?? t('cloudBackup.card.disconnectFlow.doneDescription'),
      });
      onDataChanged?.();
    } catch (error: unknown) {
      await refreshState();
      setFeedback({
        type: 'error',
        title: t('cloudBackup.card.disconnectFlow.failedTitle'),
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setDisconnecting(false);
    }
  };

  const renderIssueBanner = () => {
    if (state.connectionStatus === 'reauth_required') {
      return (
        <Alert
          type="warning"
          showIcon
          title={t('cloudBackup.card.banner.reauthTitle')}
          description={
            <div className={styles.alertBody}>
              <span>{getCloudIssueMessage('reauth_required')}</span>
              <div className={styles.alertActions}>
                <Button
                  type="primary"
                  size="small"
                  icon={<LinkOutlined />}
                  loading={connecting}
                  disabled={!resolvedAppConfig.configured || busy}
                  onClick={() => void handleConnect()}
                  data-testid="cloud-banner-reconnect-btn"
                >
                  {t('cloudBackup.card.reconnect')}
                </Button>
              </div>
            </div>
          }
          data-testid="cloud-reauth-alert"
        />
      );
    }

    if (!state.issue) {
      if (state.connectionStatus === 'connected' && state.autoBackupPauseReason === 'restored') {
        return (
          <Alert
            type="info"
            showIcon
            title={t('cloudBackup.card.banner.restoredPausedTitle')}
            description={
              <div className={styles.alertBody}>
                <span>{t('cloudBackup.card.banner.restoredPausedBody')}</span>
                <div className={styles.alertActions}>
                  <Button
                    type="primary"
                    size="small"
                    loading={togglingAuto}
                    disabled={busy}
                    onClick={() => void handleToggleAutoBackup(true)}
                    data-testid="cloud-resume-after-restore-btn"
                  >
                    {t('cloudBackup.card.banner.resumeAuto')}
                  </Button>
                </div>
              </div>
            }
            data-testid="cloud-restored-paused-alert"
          />
        );
      }
      return null;
    }

    switch (state.issue.kind) {
      case 'conflict':
        return (
          <Alert
            type="error"
            showIcon
            title={t('cloudBackup.card.banner.conflictTitle')}
            description={
              <div className={styles.alertBody}>
                <span>
                  {getCloudIssueMessage('conflict')} {t('cloudBackup.card.banner.conflictSuffix')}
                </span>
                <div className={styles.alertActions}>
                  <Button
                    type="primary"
                    size="small"
                    icon={<CloudDownloadOutlined />}
                    loading={fetchingPreview}
                    disabled={busy}
                    onClick={() => void handleOpenRestorePreview()}
                    data-testid="cloud-conflict-restore-btn"
                  >
                    {t('cloudBackup.card.banner.conflictRestore')}
                  </Button>
                  <Button
                    size="small"
                    loading={fetchingPreview}
                    disabled={busy}
                    onClick={() => void handleOpenTakeoverModal('conflict')}
                    data-testid="cloud-conflict-takeover-btn"
                  >
                    {t('cloudBackup.card.banner.conflictTakeover')}
                  </Button>
                </div>
              </div>
            }
            data-testid="cloud-conflict-alert"
          />
        );

      case 'foreign_device':
        return (
          <Alert
            type="warning"
            showIcon
            title={t('cloudBackup.card.banner.foreignTitle')}
            description={
              <div className={styles.alertBody}>
                <span>{getCloudIssueMessage(state.issue.kind)}</span>
                <div className={styles.alertActions}>
                  <Button
                    type="primary"
                    size="small"
                    icon={<CloudDownloadOutlined />}
                    loading={fetchingPreview}
                    disabled={busy}
                    onClick={() => void handleOpenRestorePreview()}
                    data-testid="cloud-foreign-restore-btn"
                  >
                    {t('cloudBackup.card.banner.foreignRestore')}
                  </Button>
                  <Button
                    size="small"
                    loading={fetchingPreview}
                    disabled={busy}
                    onClick={() => void handleOpenTakeoverModal('foreign_device')}
                    data-testid="cloud-foreign-takeover-btn"
                  >
                    {t('cloudBackup.card.banner.foreignTakeover')}
                  </Button>
                </div>
              </div>
            }
            data-testid="cloud-foreign-device-alert"
          />
        );

      case 'missing_remote':
        return (
          <Alert
            type="warning"
            showIcon
            title={t('cloudBackup.card.banner.missingTitle')}
            description={
              <div className={styles.alertBody}>
                <span>{getCloudIssueMessage(state.issue.kind)}</span>
                <div className={styles.alertActions}>
                  <Button
                    type="primary"
                    size="small"
                    loading={recreating}
                    disabled={busy}
                    onClick={() => void handleRecreateMissingBackup()}
                    data-testid="cloud-recreate-btn"
                  >
                    {t('cloudBackup.card.banner.recreate')}
                  </Button>
                </div>
              </div>
            }
            data-testid="cloud-missing-remote-alert"
          />
        );

      case 'corrupted_remote':
      case 'unsupported_version':
        return (
          <Alert
            type="error"
            showIcon
            title={
              state.issue.kind === 'unsupported_version'
                ? t('cloudBackup.card.banner.unsupportedTitle')
                : t('cloudBackup.card.banner.corruptedTitle')
            }
            description={getCloudIssueMessage(state.issue.kind)}
            data-testid="cloud-corrupted-remote-alert"
          />
        );

      case 'network_error':
      case 'rate_limited':
      case 'server_error':
      case 'draft_flush_failed':
      case 'unknown_error':
        return (
          <Alert
            type="warning"
            showIcon
            title={t('cloudBackup.card.banner.transientTitle')}
            description={
              <div className={styles.alertBody}>
                <span>{getCloudIssueMessage(state.issue.kind)}</span>
                <div className={styles.alertActions}>
                  <Button
                    size="small"
                    icon={<ReloadOutlined />}
                    loading={backingUp}
                    disabled={busy}
                    onClick={() => void handleBackupNow()}
                    data-testid="cloud-retry-backup-btn"
                  >
                    {t('cloudBackup.card.banner.retry')}
                  </Button>
                </div>
              </div>
            }
            data-testid="cloud-transient-error-alert"
          />
        );

      default:
        return null;
    }
  };

  const isDisconnected = state.connectionStatus === 'disconnected';

  return (
    <div className={styles.panel} data-testid="cloud-backup-panel">
      <div className={styles.providerHeader}>
        <div className={styles.providerIdentity}>
          <span className={styles.providerIconWrap}>
            <DropboxIcon size={20} />
          </span>
          <div className={styles.providerTitleWrap}>
            <span className={styles.providerName}>Dropbox</span>
            <span className={styles.providerTagline}>{t('cloudBackup.card.tagline')}</span>
          </div>
        </div>

        <Tag
          color={
            isDisconnected
              ? 'default'
              : state.connectionStatus === 'reauth_required'
                ? 'warning'
                : 'success'
          }
          data-testid="cloud-connection-tag"
        >
          {isDisconnected
            ? t('cloudBackup.card.connection.disconnected')
            : state.connectionStatus === 'reauth_required'
              ? t('cloudBackup.card.connection.reauthRequired')
              : t('cloudBackup.card.connection.connected')}
        </Tag>
      </div>

      {isDisconnected ? (
        <div className={styles.panel} data-testid="cloud-disconnected-view">
          <p className={styles.description}>{t('cloudBackup.card.intro')}</p>

          <Typography.Text type="secondary" className={styles.privacyNote}>
            <SafetyCertificateOutlined /> {t('cloudBackup.card.privacyDisconnected')}
          </Typography.Text>

          {!resolvedAppConfig.configured && (
            <Alert
              type="info"
              showIcon
              title={t('cloudBackup.card.unconfiguredTitle')}
              description={t('cloudBackup.card.unconfiguredDescription')}
              data-testid="cloud-unconfigured-alert"
            />
          )}

          <div className={styles.actionsRow}>
            <Button
              type="primary"
              icon={<LinkOutlined />}
              loading={connecting}
              disabled={!resolvedAppConfig.configured || busy}
              onClick={() => void handleConnect()}
              data-testid="cloud-connect-btn"
            >
              {t('cloudBackup.card.connect')}
            </Button>
          </div>
        </div>
      ) : (
        <div className={styles.panel} data-testid="cloud-connected-view">
          <div className={styles.statusGrid}>
            <div className={styles.statusItem}>
              <span className={styles.statusLabel}>{t('cloudBackup.card.autoBackup')}</span>
              <div className={styles.switchRow}>
                <Switch
                  checked={state.autoBackupEnabled}
                  loading={togglingAuto}
                  disabled={state.connectionStatus !== 'connected' || isBlockingIssue || busy}
                  onChange={(checked) => void handleToggleAutoBackup(checked)}
                  aria-label={t('cloudBackup.card.autoBackupSwitchLabel')}
                  data-testid="cloud-autobackup-switch"
                />
                <span className={styles.statusValue}>
                  {state.autoBackupEnabled
                    ? t('cloudBackup.card.autoOn')
                    : t('cloudBackup.card.autoOff')}
                </span>
              </div>
            </div>

            <div className={styles.statusItem}>
              <span className={styles.statusLabel}>{t('cloudBackup.card.currentStatus')}</span>
              <div className={styles.switchRow}>
                <Tag color={getStatusTagColor(statusDisplay)} data-testid="cloud-status-tag">
                  {statusDisplay?.label ?? t('cloudBackup.card.statusConnectedFallback')}
                </Tag>
              </div>
            </div>

            <div className={styles.statusItem}>
              <span className={styles.statusLabel}>{t('cloudBackup.card.lastBackup')}</span>
              <span className={styles.statusValue} data-testid="cloud-last-backup-time">
                {formatDateTime(state.lastBackupAt)}
              </span>
            </div>
          </div>

          <div className={styles.actionsRow}>
            {state.connectionStatus === 'reauth_required' ? (
              <Button
                type="primary"
                icon={<LinkOutlined />}
                loading={connecting}
                disabled={!resolvedAppConfig.configured || busy}
                onClick={() => void handleConnect()}
                data-testid="cloud-reconnect-btn"
              >
                {t('cloudBackup.card.reconnect')}
              </Button>
            ) : (
              <>
                <Button
                  type="primary"
                  icon={<CloudUploadOutlined />}
                  loading={backingUp || state.executionStatus === 'backing_up'}
                  disabled={busy || isBlockingIssue}
                  onClick={() => void handleBackupNow()}
                  data-testid="cloud-backup-now-btn"
                >
                  {t('cloudBackup.card.backupNow')}
                </Button>

                <Button
                  icon={<CloudDownloadOutlined />}
                  loading={fetchingPreview || restoring || state.executionStatus === 'restoring'}
                  disabled={busy}
                  onClick={() => void handleOpenRestorePreview()}
                  data-testid="cloud-restore-btn"
                >
                  {t('cloudBackup.card.restore')}
                </Button>
              </>
            )}

            <Button
              danger
              icon={<DisconnectOutlined />}
              loading={disconnecting}
              disabled={busy}
              onClick={() => setDisconnectModalOpen(true)}
              data-testid="cloud-disconnect-btn"
            >
              {t('cloudBackup.card.disconnect')}
            </Button>
          </div>

          <Typography.Text type="secondary" className={styles.privacyNote}>
            {t('cloudBackup.card.privacyConnected')}
          </Typography.Text>

          {renderIssueBanner()}
        </div>
      )}

      {feedback && (
        <Alert
          type={feedback.type}
          showIcon
          closable
          onClose={() => setFeedback(null)}
          title={feedback.title}
          description={feedback.description}
          data-testid="cloud-feedback-alert"
        />
      )}

      {existingBackupPrompt !== null && (
        <Modal
          open
          destroyOnHidden
          title={t('cloudBackup.card.existing.title')}
          onCancel={() => setExistingBackupPrompt(null)}
          modalRender={(node) => <div data-testid="cloud-existing-backup-modal">{node}</div>}
          footer={[
            <Button
              key="pause"
              onClick={() => setExistingBackupPrompt(null)}
              data-testid="cloud-existing-cancel-btn"
            >
              {t('cloudBackup.card.existing.keepPaused')}
            </Button>,
            ...(existingBackupPrompt.isOtherDevice
              ? [
                  <Button
                    key="takeover"
                    onClick={() =>
                      void handleOpenTakeoverModal('foreign_device', existingBackupPrompt)
                    }
                    data-testid="cloud-existing-takeover-btn"
                  >
                    {t('cloudBackup.card.existing.takeover')}
                  </Button>,
                ]
              : []),
            <Button
              key="restore"
              type="primary"
              onClick={() => void handleOpenRestorePreview(existingBackupPrompt)}
              data-testid="cloud-existing-restore-btn"
            >
              {t('cloudBackup.card.existing.restore')}
            </Button>,
          ]}
        >
          <div className={styles.modalBody}>
            <Alert
              type="info"
              showIcon
              title={t('cloudBackup.card.existing.protectedTitle')}
              description={
                existingBackupPrompt.isOtherDevice
                  ? t('cloudBackup.card.existing.otherDevice')
                  : t('cloudBackup.card.existing.sameDevice')
              }
            />

            <Descriptions
              size="small"
              column={1}
              bordered
              styles={{
                label: { whiteSpace: 'nowrap' },
                content: { wordBreak: 'break-word' },
              }}
            >
              <Descriptions.Item label={t('cloudBackup.card.summary.generatedAt')}>
                {formatDateTime(existingBackupPrompt.preview.summary.generatedAt)}
              </Descriptions.Item>
              <Descriptions.Item label={t('cloudBackup.card.summary.source')}>
                {existingBackupPrompt.isOtherDevice
                  ? t('cloudBackup.card.summary.otherDevice')
                  : t('cloudBackup.card.summary.thisDevice')}
              </Descriptions.Item>
              <Descriptions.Item label={t('cloudBackup.card.summary.folders')}>
                {formatNumber(existingBackupPrompt.preview.summary.folderCount)}
              </Descriptions.Item>
              <Descriptions.Item label={t('cloudBackup.card.summary.notes')}>
                {formatNumber(existingBackupPrompt.preview.summary.activeNoteCount)}
              </Descriptions.Item>
              <Descriptions.Item label={t('cloudBackup.card.summary.trash')}>
                {formatNumber(existingBackupPrompt.preview.summary.trashedNoteCount)}
              </Descriptions.Item>
            </Descriptions>
          </div>
        </Modal>
      )}

      {restoreModal !== null && (
        <Modal
          open
          destroyOnHidden
          title={t('cloudBackup.card.restoreModal.title')}
          onCancel={() => {
            if (!restoring) {
              setRestoreModal(null);
            }
          }}
          mask={{ closable: !restoring }}
          modalRender={(node) => <div data-testid="cloud-restore-modal">{node}</div>}
          footer={[
            <Button
              key="cancel"
              disabled={restoring}
              onClick={() => setRestoreModal(null)}
              data-testid="cloud-cancel-restore-btn"
            >
              {t('cloudBackup.card.restoreModal.cancel')}
            </Button>,
            <Button
              key="confirm"
              type="primary"
              danger={restoreMode === 'replace'}
              loading={restoring}
              onClick={() => void handleConfirmRestore()}
              data-testid="cloud-confirm-restore-btn"
            >
              {restoreMode === 'replace'
                ? t('cloudBackup.card.restoreModal.confirmReplace')
                : t('cloudBackup.card.restoreModal.confirmMerge')}
            </Button>,
          ]}
        >
          <div className={styles.modalBody}>
            <Descriptions
              size="small"
              column={1}
              bordered
              styles={{
                label: { whiteSpace: 'nowrap' },
                content: { wordBreak: 'break-word' },
              }}
            >
              <Descriptions.Item label={t('cloudBackup.card.summary.generatedAt')}>
                {formatDateTime(restoreModal.preview.summary.generatedAt)}
              </Descriptions.Item>
              <Descriptions.Item label={t('cloudBackup.card.summary.source')}>
                {restoreModal.isOtherDevice
                  ? t('cloudBackup.card.summary.otherDevice')
                  : t('cloudBackup.card.summary.thisDevice')}
              </Descriptions.Item>
              <Descriptions.Item label={t('cloudBackup.card.summary.folders')}>
                {formatNumber(restoreModal.preview.summary.folderCount)}
              </Descriptions.Item>
              <Descriptions.Item label={t('cloudBackup.card.summary.notes')}>
                {formatNumber(restoreModal.preview.summary.activeNoteCount)}
              </Descriptions.Item>
              <Descriptions.Item label={t('cloudBackup.card.summary.trash')}>
                {formatNumber(restoreModal.preview.summary.trashedNoteCount)}
              </Descriptions.Item>
            </Descriptions>

            {restoreModal.preview.payloadPreview.orphanFolderRefsNormalized > 0 && (
              <Alert
                type="warning"
                showIcon
                title={t('cloudBackup.card.restoreModal.orphanTitle', [
                  formatNumber(restoreModal.preview.payloadPreview.orphanFolderRefsNormalized),
                ])}
                description={t('cloudBackup.card.restoreModal.orphanDescription')}
              />
            )}

            <div className={styles.modeSection}>
              <span className={styles.modeSectionTitle}>
                {t('cloudBackup.card.restoreModal.modeSection')}
              </span>
              <Radio.Group
                value={restoreMode}
                onChange={(event) => setRestoreMode(event.target.value as BackupImportMode)}
                className={styles.modeGroup}
                data-testid="cloud-restore-mode"
              >
                <div
                  className={`${styles.modeOption} ${
                    restoreMode === 'merge' ? styles.modeOptionSelected : ''
                  }`}
                >
                  <Radio value="merge" data-testid="cloud-restore-mode-merge">
                    <span className={styles.modeTitle}>
                      {t('cloudBackup.card.restoreModal.mergeTitle')}
                    </span>
                  </Radio>
                  <Typography.Text type="secondary" className={styles.modeDesc}>
                    {t('cloudBackup.card.restoreModal.mergeDescription')}
                  </Typography.Text>
                </div>

                <div
                  className={`${styles.modeOption} ${
                    restoreMode === 'replace' ? styles.modeOptionSelected : ''
                  }`}
                >
                  <Radio value="replace" data-testid="cloud-restore-mode-replace">
                    <span className={styles.modeTitle}>
                      {t('cloudBackup.card.restoreModal.replaceTitle')}
                    </span>
                  </Radio>
                  <Typography.Text type="secondary" className={styles.modeDesc}>
                    {t('cloudBackup.card.restoreModal.replaceDescription')}
                  </Typography.Text>
                </div>
              </Radio.Group>
            </div>

            {restoreMode === 'replace' && (
              <Alert
                type="warning"
                showIcon
                title={t('cloudBackup.card.restoreModal.replaceWarnTitle')}
                description={t('cloudBackup.card.restoreModal.replaceWarnDescription')}
                data-testid="cloud-restore-replace-warning"
              />
            )}

            <Typography.Text type="secondary" className={styles.privacyNote}>
              {t('cloudBackup.card.restoreModal.pauseNote')}
            </Typography.Text>
          </div>
        </Modal>
      )}

      {takeoverModal !== null && (
        <Modal
          open
          destroyOnHidden
          title={
            takeoverModal.reason === 'conflict'
              ? t('cloudBackup.card.takeover.titleConflict')
              : t('cloudBackup.card.takeover.titleForeign')
          }
          onCancel={() => {
            if (!takingOver) {
              setTakeoverModal(null);
            }
          }}
          mask={{ closable: !takingOver }}
          modalRender={(node) => <div data-testid="cloud-takeover-modal">{node}</div>}
          footer={[
            <Button
              key="cancel"
              disabled={takingOver}
              onClick={() => setTakeoverModal(null)}
              data-testid="cloud-cancel-takeover-btn"
            >
              {t('cloudBackup.card.restoreModal.cancel')}
            </Button>,
            <Button
              key="confirm"
              type="primary"
              danger
              loading={takingOver}
              onClick={() => void handleConfirmTakeover()}
              data-testid="cloud-confirm-takeover-btn"
            >
              {t('cloudBackup.card.takeover.confirm')}
            </Button>,
          ]}
        >
          <div className={styles.modalBody}>
            <Alert
              type="warning"
              showIcon
              title={t('cloudBackup.card.takeover.warnTitle')}
              description={t('cloudBackup.card.takeover.warnDescription')}
            />

            <Descriptions
              size="small"
              column={1}
              bordered
              styles={{
                label: { whiteSpace: 'nowrap' },
                content: { wordBreak: 'break-word' },
              }}
            >
              <Descriptions.Item label={t('cloudBackup.card.takeover.cloudTime')}>
                {formatDateTime(takeoverModal.preview.summary.generatedAt)}
              </Descriptions.Item>
              <Descriptions.Item label={t('cloudBackup.card.takeover.cloudSource')}>
                {takeoverModal.isOtherDevice
                  ? t('cloudBackup.card.summary.otherDevice')
                  : t('cloudBackup.card.summary.thisDevice')}
              </Descriptions.Item>
              <Descriptions.Item label={t('cloudBackup.card.takeover.cloudStats')}>
                {t('cloudBackup.card.takeover.cloudStatsValue', [
                  formatNumber(takeoverModal.preview.summary.folderCount),
                  formatNumber(takeoverModal.preview.summary.activeNoteCount),
                  formatNumber(takeoverModal.preview.summary.trashedNoteCount),
                ])}
              </Descriptions.Item>
            </Descriptions>
          </div>
        </Modal>
      )}

      {disconnectModalOpen && (
        <Modal
          open
          destroyOnHidden
          title={t('cloudBackup.card.disconnectFlow.title')}
          okText={t('cloudBackup.card.disconnectFlow.ok')}
          cancelText={t('cloudBackup.card.disconnectFlow.cancel')}
          okButtonProps={{ danger: true, loading: disconnecting }}
          cancelButtonProps={{ disabled: disconnecting }}
          onCancel={() => {
            if (!disconnecting) {
              setDisconnectModalOpen(false);
            }
          }}
          onOk={() => void handleConfirmDisconnect()}
          modalRender={(node) => <div data-testid="cloud-disconnect-modal">{node}</div>}
        >
          <p style={{ margin: 0 }}>
            {t('cloudBackup.card.disconnectFlow.body')}{' '}
            <strong>{t('cloudBackup.card.disconnectFlow.bodyEmphasis')}</strong>{' '}
            {t('cloudBackup.card.disconnectFlow.bodyConfirm')}
          </p>
        </Modal>
      )}
    </div>
  );
}
