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
import { getDropboxAppConfig, type DropboxAppConfig } from '@/features/cloudBackup/dropboxConfig';
import { DropboxIcon } from '@/features/cloudBackup/DropboxIcon';
import type { ParsedCloudBackupPreview } from '@/features/cloudBackup/snapshotUtils';
import type { BackupImportMode } from '@/repositories/backupRepository';
import {
  createDefaultCloudBackupState,
  deriveSidePanelCloudStatus,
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
    return '尚未备份';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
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
          title: '已连接 Dropbox 并完成首次云端备份',
          description: result.draftFlushWarning
            ? `已自动开启云端备份；但侧边栏存在未保存草稿提示：${result.draftFlushWarning}`
            : 'SideMemo 已在你的 Dropbox 专属应用目录中创建备份文件，此后编辑并保存笔记将自动备份。',
        });
      } else if (result.outcome === 'existing_backup_found') {
        setExistingBackupPrompt({
          preview: result.remoteBackup,
          isOtherDevice: result.isOtherDevice,
        });
        setFeedback({
          type: 'info',
          title: '检测到 Dropbox 中已有备份文件',
          description: '为保护云端已有数据，尚未自动覆盖；请选择恢复备份或确认后续写入方式。',
        });
      } else if (result.outcome === 'corrupted_remote') {
        setFeedback({
          type: 'error',
          title: '已连接 Dropbox，但云端备份文件无法解析',
          description: result.error,
        });
      } else if (result.outcome === 'missing_remote') {
        setFeedback({
          type: 'warning',
          title: '已连接 Dropbox，但既有云端备份文件已不存在',
          description: '已暂停自动备份，请确认是否重新创建云端备份文件。',
        });
      }
    } catch (error: unknown) {
      await refreshState();
      setFeedback({
        type: 'error',
        title: '连接 Dropbox 未完成',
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
        title: enabled ? '已开启自动备份' : '已暂停自动备份',
        description: enabled
          ? '后续本地笔记保存后将自动备份到 Dropbox。'
          : '自动备份已暂停，本地笔记仍正常保存；你可随时手动点击「立即备份」或重新开启。',
      });
      onDataChanged?.();
    } catch (error: unknown) {
      await refreshState();
      setFeedback({
        type: 'error',
        title: '调整自动备份设置失败',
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
        title: '云端备份已完成',
        description: result.state.autoBackupEnabled
          ? '已将最新本地笔记备份到 Dropbox。'
          : '已完成本次手动云端备份；自动备份仍保持当前暂停状态。',
      });
      onDataChanged?.();
    } catch (error: unknown) {
      await refreshState();
      setFeedback({
        type: 'error',
        title: '立即备份未能完成',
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
        title: '读取云端备份失败',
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
      const modeLabel = restoreMode === 'replace' ? '覆盖恢复' : '合并恢复';
      setFeedback({
        type: 'success',
        title: `云端备份${modeLabel}已完成`,
        description: `已写入 ${result.importResult.importedFolders} 个目录、${result.importResult.importedNotes} 篇笔记。为避免误覆盖云端来源文件，自动备份当前保持暂停，确认无误后可手动开启。`,
      });
      onDataChanged?.();
    } catch (error: unknown) {
      setRestoreModal(null);
      await refreshState();
      setFeedback({
        type: 'error',
        title: '恢复云端备份失败',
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
        title: '获取最新云端备份信息失败',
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
        title: '已将当前设备设为备份主设备并更新云端备份',
        description: '当前本地笔记已写入 Dropbox，并已恢复自动备份。',
      });
      onDataChanged?.();
    } catch (error: unknown) {
      setTakeoverModal(null);
      await refreshState();
      setFeedback({
        type: 'error',
        title: '接管云端备份未完成',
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
        title: '已重新创建云端备份文件',
        description: '当前本地笔记已备份到 Dropbox，并已恢复自动备份。',
      });
      onDataChanged?.();
    } catch (error: unknown) {
      await refreshState();
      setFeedback({
        type: 'error',
        title: '重新创建云端备份失败',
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
        title: '已断开 Dropbox 连接',
        description:
          result.warning ??
          '已停止自动备份并清理本机授权凭据。本地笔记与 Dropbox 中的备份文件均完整保留。',
      });
      onDataChanged?.();
    } catch (error: unknown) {
      await refreshState();
      setFeedback({
        type: 'error',
        title: '断开连接失败',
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
          title="Dropbox 授权已失效，需要重新连接"
          description={
            <div className={styles.alertBody}>
              <span>
                {state.issue?.message ?? '授权可能已过期或在 Dropbox 中被撤销，本地笔记未受影响。'}
              </span>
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
                  重新连接 Dropbox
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
            title="恢复后自动备份已暂停"
            description={
              <div className={styles.alertBody}>
                <span>
                  为防止恢复后的本地数据意外覆盖云端来源文件，自动备份保持暂停。确认笔记无误后，可手动重新开启自动备份。
                </span>
                <div className={styles.alertActions}>
                  <Button
                    type="primary"
                    size="small"
                    loading={togglingAuto}
                    disabled={busy}
                    onClick={() => void handleToggleAutoBackup(true)}
                    data-testid="cloud-resume-after-restore-btn"
                  >
                    恢复自动备份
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
            title="检测到云端备份版本冲突，已停止自动覆盖"
            description={
              <div className={styles.alertBody}>
                <span>{state.issue.message} 本地笔记与云端文件均已完整保留，请选择处理方式：</span>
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
                    查看并恢复云端备份
                  </Button>
                  <Button
                    size="small"
                    loading={fetchingPreview}
                    disabled={busy}
                    onClick={() => void handleOpenTakeoverModal('conflict')}
                    data-testid="cloud-conflict-takeover-btn"
                  >
                    用当前本地数据更新云端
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
            title="云端备份由其他设备创建（当前仅可读取与恢复）"
            description={
              <div className={styles.alertBody}>
                <span>{state.issue.message}</span>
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
                    恢复云端备份
                  </Button>
                  <Button
                    size="small"
                    loading={fetchingPreview}
                    disabled={busy}
                    onClick={() => void handleOpenTakeoverModal('foreign_device')}
                    data-testid="cloud-foreign-takeover-btn"
                  >
                    将当前设备设为备份主设备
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
            title="云端备份文件已不存在"
            description={
              <div className={styles.alertBody}>
                <span>{state.issue.message}</span>
                <div className={styles.alertActions}>
                  <Button
                    type="primary"
                    size="small"
                    loading={recreating}
                    disabled={busy}
                    onClick={() => void handleRecreateMissingBackup()}
                    data-testid="cloud-recreate-btn"
                  >
                    重新创建云端备份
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
                ? '云端备份版本高于当前扩展'
                : '云端备份文件格式异常'
            }
            description={state.issue.message}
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
            title="最近一次云端备份未完成"
            description={
              <div className={styles.alertBody}>
                <span>{state.issue.message}</span>
                <div className={styles.alertActions}>
                  <Button
                    size="small"
                    icon={<ReloadOutlined />}
                    loading={backingUp}
                    disabled={busy}
                    onClick={() => void handleBackupNow()}
                    data-testid="cloud-retry-backup-btn"
                  >
                    立即重试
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
            <span className={styles.providerTagline}>应用专属目录云端备份（本地优先）</span>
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
            ? '未连接'
            : state.connectionStatus === 'reauth_required'
              ? '待重新连接'
              : '已连接'}
        </Tag>
      </div>

      {isDisconnected ? (
        <div className={styles.panel} data-testid="cloud-disconnected-view">
          <p className={styles.description}>
            授权连接后，SideMemo 会在你的 Dropbox
            专属应用目录自动初始化备份文件，并在笔记保存后自动备份；无需选择本地目录或安装桌面客户端，所有笔记始终优先保存在本机。
          </p>

          <Typography.Text type="secondary" className={styles.privacyNote}>
            <SafetyCertificateOutlined /> 隐私说明：云端备份文件以明文 JSON 存储在你的 Dropbox
            专属应用目录中，仅包含目录与笔记数据，不包含授权凭据或未保存草稿。
          </Typography.Text>

          {!resolvedAppConfig.configured && (
            <Alert
              type="info"
              showIcon
              title="当前构建尚未配置 Dropbox 应用标识"
              description="此版本为未注入公开应用标识的开发或本地构建。如需启用连接，请按开发与发布配置文档配置构建变量后重新构建。"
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
              连接 Dropbox
            </Button>
          </div>
        </div>
      ) : (
        <div className={styles.panel} data-testid="cloud-connected-view">
          <div className={styles.statusGrid}>
            <div className={styles.statusItem}>
              <span className={styles.statusLabel}>自动备份</span>
              <div className={styles.switchRow}>
                <Switch
                  checked={state.autoBackupEnabled}
                  loading={togglingAuto}
                  disabled={state.connectionStatus !== 'connected' || isBlockingIssue || busy}
                  onChange={(checked) => void handleToggleAutoBackup(checked)}
                  aria-label="自动备份开关"
                  data-testid="cloud-autobackup-switch"
                />
                <span className={styles.statusValue}>
                  {state.autoBackupEnabled ? '已开启' : '已暂停'}
                </span>
              </div>
            </div>

            <div className={styles.statusItem}>
              <span className={styles.statusLabel}>当前备份状态</span>
              <div className={styles.switchRow}>
                <Tag color={getStatusTagColor(statusDisplay)} data-testid="cloud-status-tag">
                  {statusDisplay?.label ?? '已连接'}
                </Tag>
              </div>
            </div>

            <div className={styles.statusItem}>
              <span className={styles.statusLabel}>最近成功备份时间</span>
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
                重新连接 Dropbox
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
                  立即备份
                </Button>

                <Button
                  icon={<CloudDownloadOutlined />}
                  loading={fetchingPreview || restoring || state.executionStatus === 'restoring'}
                  disabled={busy}
                  onClick={() => void handleOpenRestorePreview()}
                  data-testid="cloud-restore-btn"
                >
                  恢复备份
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
              断开连接
            </Button>
          </div>

          <Typography.Text type="secondary" className={styles.privacyNote}>
            云端备份以明文 JSON 保存在你的 Dropbox
            专属应用目录中；所有编辑始终优先保存至本机浏览器存储。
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
          title="检测到 Dropbox 中已有备份"
          onCancel={() => setExistingBackupPrompt(null)}
          modalRender={(node) => <div data-testid="cloud-existing-backup-modal">{node}</div>}
          footer={[
            <Button
              key="pause"
              onClick={() => setExistingBackupPrompt(null)}
              data-testid="cloud-existing-cancel-btn"
            >
              暂不覆盖（保持暂停）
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
                    设为当前设备主备份
                  </Button>,
                ]
              : []),
            <Button
              key="restore"
              type="primary"
              onClick={() => void handleOpenRestorePreview(existingBackupPrompt)}
              data-testid="cloud-existing-restore-btn"
            >
              恢复云端备份
            </Button>,
          ]}
        >
          <div className={styles.modalBody}>
            <Alert
              type="info"
              showIcon
              title="已保护云端已有备份，未执行任何自动覆盖"
              description={
                existingBackupPrompt.isOtherDevice
                  ? '该备份文件由另一台设备创建。你可以先恢复到本地，或在确认原设备已停止写入后将当前设备设为备份主设备。'
                  : '检测到云端已存在历史备份，建议先查看统计并按需恢复，再决定是否继续自动备份。'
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
              <Descriptions.Item label="备份生成时间">
                {formatDateTime(existingBackupPrompt.preview.summary.generatedAt)}
              </Descriptions.Item>
              <Descriptions.Item label="来源设备">
                {existingBackupPrompt.isOtherDevice ? '其他设备' : '当前设备'}
              </Descriptions.Item>
              <Descriptions.Item label="活跃目录数">
                {existingBackupPrompt.preview.summary.folderCount}
              </Descriptions.Item>
              <Descriptions.Item label="活跃笔记数">
                {existingBackupPrompt.preview.summary.activeNoteCount}
              </Descriptions.Item>
              <Descriptions.Item label="回收站笔记数">
                {existingBackupPrompt.preview.summary.trashedNoteCount}
              </Descriptions.Item>
            </Descriptions>
          </div>
        </Modal>
      )}

      {restoreModal !== null && (
        <Modal
          open
          destroyOnHidden
          title="恢复 Dropbox 云端备份"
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
              取消
            </Button>,
            <Button
              key="confirm"
              type="primary"
              danger={restoreMode === 'replace'}
              loading={restoring}
              onClick={() => void handleConfirmRestore()}
              data-testid="cloud-confirm-restore-btn"
            >
              {restoreMode === 'replace' ? '确认覆盖恢复' : '确认合并恢复'}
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
              <Descriptions.Item label="备份生成时间">
                {formatDateTime(restoreModal.preview.summary.generatedAt)}
              </Descriptions.Item>
              <Descriptions.Item label="来源设备">
                {restoreModal.isOtherDevice ? '其他设备' : '当前设备'}
              </Descriptions.Item>
              <Descriptions.Item label="活跃目录数">
                {restoreModal.preview.summary.folderCount}
              </Descriptions.Item>
              <Descriptions.Item label="活跃笔记数">
                {restoreModal.preview.summary.activeNoteCount}
              </Descriptions.Item>
              <Descriptions.Item label="回收站笔记数">
                {restoreModal.preview.summary.trashedNoteCount}
              </Descriptions.Item>
            </Descriptions>

            {restoreModal.preview.payloadPreview.orphanFolderRefsNormalized > 0 && (
              <Alert
                type="warning"
                showIcon
                title={`检测到 ${restoreModal.preview.payloadPreview.orphanFolderRefsNormalized} 篇笔记的原所属目录缺失`}
                description="恢复后这些笔记会自动归入根目录，防止数据丢失。"
              />
            )}

            <div className={styles.modeSection}>
              <span className={styles.modeSectionTitle}>选择恢复方式</span>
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
                    <span className={styles.modeTitle}>合并恢复（推荐）</span>
                  </Radio>
                  <Typography.Text type="secondary" className={styles.modeDesc}>
                    保留本机已有笔记，按最新修改时间合并同 ID 记录。
                  </Typography.Text>
                </div>

                <div
                  className={`${styles.modeOption} ${
                    restoreMode === 'replace' ? styles.modeOptionSelected : ''
                  }`}
                >
                  <Radio value="replace" data-testid="cloud-restore-mode-replace">
                    <span className={styles.modeTitle}>覆盖恢复（谨慎）</span>
                  </Radio>
                  <Typography.Text type="secondary" className={styles.modeDesc}>
                    用云端备份完全替换当前本机目录与笔记（自动创建本机恢复快照以防中断）。
                  </Typography.Text>
                </div>
              </Radio.Group>
            </div>

            {restoreMode === 'replace' && (
              <Alert
                type="warning"
                showIcon
                title="警告：覆盖恢复将替换当前所有本地目录与笔记"
                description="建议在执行覆盖恢复前先在下方导出本地 JSON 备份。恢复期间将暂时锁定侧边栏编辑。"
                data-testid="cloud-restore-replace-warning"
              />
            )}

            <Typography.Text type="secondary" className={styles.privacyNote}>
              恢复期间自动备份会保持暂停，恢复完成后需你确认并手动重新开启，避免意外覆盖云端来源文件。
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
              ? '确认用当前本地数据更新云端备份'
              : '确认将当前设备设为备份主设备'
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
              取消
            </Button>,
            <Button
              key="confirm"
              type="primary"
              danger
              loading={takingOver}
              onClick={() => void handleConfirmTakeover()}
              data-testid="cloud-confirm-takeover-btn"
            >
              确认接管并更新云端
            </Button>,
          ]}
        >
          <div className={styles.modalBody}>
            <Alert
              type="warning"
              showIcon
              title="请先确认其他设备已停止向此 Dropbox 账号写入备份"
              description="确认后，SideMemo 会再次核对云端文件版本，并使用当前设备的本地笔记更新云端备份文件；若确认期间云端再次变化，写入仍会被自动拒绝以防覆盖。"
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
              <Descriptions.Item label="当前云端备份时间">
                {formatDateTime(takeoverModal.preview.summary.generatedAt)}
              </Descriptions.Item>
              <Descriptions.Item label="当前云端来源">
                {takeoverModal.isOtherDevice ? '其他设备' : '当前设备'}
              </Descriptions.Item>
              <Descriptions.Item label="当前云端数据统计">
                目录 {takeoverModal.preview.summary.folderCount} · 笔记{' '}
                {takeoverModal.preview.summary.activeNoteCount} · 回收站{' '}
                {takeoverModal.preview.summary.trashedNoteCount}
              </Descriptions.Item>
            </Descriptions>
          </div>
        </Modal>
      )}

      {disconnectModalOpen && (
        <Modal
          open
          destroyOnHidden
          title="确认断开 Dropbox 连接"
          okText="确认断开"
          cancelText="取消"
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
            断开后将停止后续自动备份并清除本机 Dropbox 授权凭据。
            <strong>不会删除任何本地笔记，也不会删除 Dropbox 中的云端备份文件。</strong>
            确定要断开吗？
          </p>
        </Modal>
      )}
    </div>
  );
}
