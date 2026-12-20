import {
  CheckOutlined,
  ClearOutlined,
  CloudUploadOutlined,
  CopyOutlined,
  DeleteOutlined,
  DisconnectOutlined,
  EditOutlined,
  FileSearchOutlined,
  LinkOutlined,
  SyncOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { Alert, Button, Card, Descriptions, Input, Space, Tag, Typography } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { copyMarkdownToClipboard } from '@/utils/clipboard';
import { DropboxIcon } from './DropboxIcon';
import styles from './DropboxSpikeCard.module.css';
import { dropboxSpikeService, type DropboxSpikeService } from './dropboxSpikeService';
import {
  DROPBOX_MINIMAL_SCOPES,
  DropboxSpikeError,
  type DropboxConflictVerificationResult,
  type DropboxReadProbeResult,
  type DropboxSpikeLogEntry,
  type DropboxSpikeOperation,
  type DropboxSpikePublicStatus,
} from './types';

const OPERATION_LABELS: Record<DropboxSpikeOperation, string> = {
  oauth_connect: 'OAuth 授权连接',
  token_refresh: '刷新 Access Token',
  token_revoke: '撤销远端 Token',
  disconnect: '断开连接',
  ensure_folder: '创建测试目录',
  create_probe: '创建测试文件',
  read_probe: '读取测试文件',
  update_probe: '更新测试文件',
  conflict_check: '验证版本冲突',
  delete_probe: '删除测试文件',
  metadata_check: '读取文件元数据',
};

function formatTimestamp(isoOrMs: string | number | null): string {
  if (isoOrMs === null) {
    return '暂无';
  }
  const date = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
  if (Number.isNaN(date.getTime())) {
    return '暂无';
  }
  return date.toLocaleString('zh-CN', { hour12: false });
}

function formatTokenExpiry(expiresAt: number | null, tokenExpired: boolean): string {
  if (expiresAt === null) {
    return '未获取';
  }
  const formatted = formatTimestamp(expiresAt);
  if (tokenExpired) {
    return `${formatted}（已过期，下次请求或手动刷新将使用 Refresh Token 自动续期）`;
  }
  const remainingMinutes = Math.max(1, Math.round((expiresAt - Date.now()) / 60_000));
  return `${formatted}（剩余约 ${remainingMinutes} 分钟，不展示 Token 原文）`;
}

export interface DropboxSpikeCardProps {
  service?: DropboxSpikeService;
}

export function DropboxSpikeCard({ service = dropboxSpikeService }: DropboxSpikeCardProps) {
  const [status, setStatus] = useState<DropboxSpikePublicStatus | null>(null);
  const [logs, setLogs] = useState<DropboxSpikeLogEntry[]>([]);
  const [appKeyInput, setAppKeyInput] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'info' | 'warning' | 'error';
    title: string;
    description: string;
  } | null>(null);
  const [lastReadResult, setLastReadResult] = useState<DropboxReadProbeResult | null>(null);
  const [lastConflictResult, setLastConflictResult] =
    useState<DropboxConflictVerificationResult | null>(null);
  const [copiedRedirect, setCopiedRedirect] = useState(false);

  const loadSnapshot = useCallback(async () => {
    const [nextStatus, nextLogs] = await Promise.all([service.getStatus(), service.getLogs()]);
    setStatus(nextStatus);
    setLogs(nextLogs);
    setAppKeyInput((prev) => (prev.length > 0 ? prev : nextStatus.appKey));
  }, [service]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([service.getStatus(), service.getLogs()]).then(([nextStatus, nextLogs]) => {
      if (cancelled) {
        return;
      }
      setStatus(nextStatus);
      setLogs(nextLogs);
      setAppKeyInput(nextStatus.appKey);
    });
    return () => {
      cancelled = true;
    };
  }, [service]);

  const handleCopyRedirectUri = async () => {
    if (!status?.redirectUri) {
      return;
    }
    const result = await copyMarkdownToClipboard(status.redirectUri);
    if (result.ok) {
      setCopiedRedirect(true);
      setTimeout(() => setCopiedRedirect(false), 1800);
    } else {
      setFeedback({
        type: 'error',
        title: '复制 Redirect URI 失败',
        description: result.error ?? '请手动复制 Redirect URI。',
      });
    }
  };

  const runAction = async (
    actionKey: string,
    executor: () => Promise<{
      title: string;
      description: string;
      type?: 'success' | 'info' | 'warning';
    }>,
  ) => {
    setBusyAction(actionKey);
    setFeedback(null);
    try {
      const outcome = await executor();
      const [nextStatus, nextLogs] = await Promise.all([service.getStatus(), service.getLogs()]);
      setStatus(nextStatus);
      setLogs(nextLogs);
      setFeedback({
        type: outcome.type ?? 'success',
        title: outcome.title,
        description: outcome.description,
      });
    } catch (error: unknown) {
      const [nextStatus, nextLogs] = await Promise.all([service.getStatus(), service.getLogs()]);
      setStatus(nextStatus);
      setLogs(nextLogs);
      const description =
        error instanceof DropboxSpikeError
          ? `${error.message}（错误类别：${error.category}${error.httpStatus !== null ? `，HTTP ${error.httpStatus}` : ''}）`
          : error instanceof Error
            ? error.message
            : String(error);
      setFeedback({
        type: 'error',
        title: '操作未完成',
        description,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnect = () => {
    // Call connect immediately inside click handler so optional `identity` permission request preserves user gesture
    void runAction('connect', async () => {
      await service.connect(appKeyInput);
      return {
        title: 'Dropbox 连接成功',
        description:
          '已通过 OAuth 2.0 PKCE (S256) 完成授权并保存 Refresh Token（全程无 Client Secret）。',
      };
    });
  };

  const handleCreateProbe = () => {
    void runAction('create', async () => {
      const result = await service.createProbeFile();
      setLastReadResult(result.data ?? null);
      return {
        title: '测试文件创建并通过回读校验',
        description: `已在 App Folder 内创建 ${result.status.probeFileName}，当前 rev：${result.rev ?? '未知'}。`,
      };
    });
  };

  const handleReadProbe = () => {
    void runAction('read', async () => {
      const result = await service.readProbeFile();
      setLastReadResult(result.data ?? null);
      return {
        title: '测试文件读取成功',
        description: `已下载并校验 JSON，当前 rev：${result.rev ?? '未知'}，修订号：v${result.data?.document.revision ?? '?'}。`,
      };
    });
  };

  const handleUpdateProbe = () => {
    void runAction('update', async () => {
      const result = await service.updateProbeFile();
      setLastReadResult(result.data ?? null);
      return {
        title: '测试文件条件更新成功',
        description: `已使用 WriteMode.update(rev) 更新并回读一致，新 rev：${result.rev ?? '未知'}。`,
      };
    });
  };

  const handleVerifyConflict = () => {
    void runAction('conflict', async () => {
      const result = await service.verifyConflict();
      setLastConflictResult(result.data ?? null);
      setLastReadResult(null);
      return {
        title: '版本冲突检测验证通过',
        description: `旧版本 rev 写入被可靠拒绝（HTTP ${result.data?.writerBStatus} / ${result.data?.writerBErrorCategory}），操作 A 写入内容回读校验完整保留。`,
      };
    });
  };

  const handleRefreshToken = () => {
    void runAction('refresh', async () => {
      const result = await service.forceRefreshToken();
      return {
        title: 'Access Token 刷新成功',
        description: `已通过 Refresh Token 获取新 Access Token（HTTP ${result.httpStatus ?? 200}），有效期已更新。`,
      };
    });
  };

  const handleDeleteProbe = () => {
    void runAction('delete', async () => {
      await service.deleteProbeFile();
      setLastReadResult(null);
      return {
        type: 'info',
        title: '测试文件已删除',
        description: '已显式删除云端测试文件 /spike/sidememo-probe.json。',
      };
    });
  };

  const handleDisconnect = () => {
    void runAction('disconnect', async () => {
      const result = await service.disconnect();
      setLastReadResult(null);
      setLastConflictResult(null);
      return {
        type: 'info',
        title: '已断开 Dropbox 连接',
        description: result.data?.remoteRevoked
          ? '已调用 Dropbox 撤销接口并清除本机保存的所有测试凭证。'
          : '已清除本机保存的所有测试凭证（远端撤销未完成或授权此前已失效）。',
      };
    });
  };

  const handleClearLogs = async () => {
    await service.clearLogs();
    await loadSnapshot();
  };

  const isConnected = status?.connected ?? false;
  const isBusy = busyAction !== null;

  return (
    <Card
      title={
        <Space size={6}>
          <DropboxIcon size={18} />
          <span>Dropbox 技术验证</span>
        </Space>
      }
      extra={
        <Tag
          color={isConnected ? (status?.tokenExpired ? 'warning' : 'success') : 'default'}
          data-testid="dropbox-spike-status-tag"
        >
          {isConnected ? (status?.tokenExpired ? '已连接（待刷新）' : '已连接') : '未连接'}
        </Tag>
      }
      data-testid="options-dropbox-spike-card"
    >
      <div className={styles.cardBody}>
        <div className={styles.noteText}>
          Phase 2B T1 独立技术验证（Spike）：仅读写 App Folder 下虚拟测试文件{' '}
          <Typography.Text code className={styles.mono}>
            /spike/sidememo-probe.json
          </Typography.Text>
          ，绝不上传、修改或读取任何真实本地笔记。最小 OAuth Scopes：
          {DROPBOX_MINIMAL_SCOPES.join('、')}。
        </div>

        {!isConnected ? (
          <div className={styles.configBox} data-testid="dropbox-spike-disconnected-view">
            <div className={styles.brandRow}>
              <div className={styles.brandTitle}>
                <DropboxIcon size={20} />
                <span>Dropbox（App Folder · OAuth 2.0 PKCE）</span>
              </div>
              <Tag
                color={status?.identityPermissionGranted ? 'geekblue' : 'default'}
                data-testid="dropbox-spike-identity-perm-tag"
              >
                可选权限 identity：
                {status?.identityPermissionGranted ? '已授予' : '点击连接时按需申请'}
              </Tag>
            </div>

            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="dropbox-spike-app-key">
                Dropbox App Key（公开 Client ID，无需 App Secret）
              </label>
              <Input
                id="dropbox-spike-app-key"
                value={appKeyInput}
                onChange={(event) => setAppKeyInput(event.target.value)}
                placeholder="请输入 Dropbox Developer Console 中的 App key"
                disabled={isBusy}
                data-testid="dropbox-spike-app-key-input"
              />
            </div>

            <div className={styles.fieldGroup}>
              <span className={styles.fieldLabel}>
                当前扩展 Redirect URI（需原样填入 Dropbox App Console）
              </span>
              <div className={styles.inlineRow}>
                <code className={styles.redirectCode} data-testid="dropbox-spike-redirect-uri">
                  {status?.redirectUri ?? '正在读取扩展 Redirect URI...'}
                </code>
                <Button
                  icon={copiedRedirect ? <CheckOutlined /> : <CopyOutlined />}
                  onClick={() => void handleCopyRedirectUri()}
                  disabled={!status?.redirectUri}
                  data-testid="dropbox-spike-copy-redirect-btn"
                >
                  {copiedRedirect ? '已复制' : '复制 URI'}
                </Button>
              </div>
            </div>

            <div className={styles.actionGroup}>
              <Button
                type="primary"
                icon={<LinkOutlined />}
                loading={busyAction === 'connect'}
                disabled={isBusy}
                onClick={handleConnect}
                data-testid="dropbox-spike-connect-btn"
              >
                连接 Dropbox
              </Button>
            </div>
          </div>
        ) : (
          <div data-testid="dropbox-spike-connected-view" className={styles.cardBody}>
            <Descriptions
              size="small"
              column={1}
              bordered
              styles={{
                label: { whiteSpace: 'nowrap' },
                content: { wordBreak: 'break-word' },
              }}
            >
              <Descriptions.Item label="连接状态">
                <Tag color={status?.tokenExpired ? 'warning' : 'success'}>
                  {status?.tokenExpired ? '已连接（Access Token 已过期，可刷新）' : '已连接'}
                </Tag>
                {status?.hasRefreshToken && <Tag color="blue">含 Refresh Token</Tag>}
              </Descriptions.Item>
              <Descriptions.Item label="Access Token 有效期">
                <span data-testid="dropbox-spike-token-expiry">
                  {formatTokenExpiry(status?.expiresAt ?? null, status?.tokenExpired ?? false)}
                </span>
              </Descriptions.Item>
              <Descriptions.Item label="测试文件名称">
                <Typography.Text code className={styles.mono} data-testid="dropbox-spike-file-name">
                  {status?.probeFileName}
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="文件版本 rev">
                <Typography.Text
                  code={Boolean(status?.lastRev)}
                  className={styles.mono}
                  data-testid="dropbox-spike-rev"
                >
                  {status?.lastRev ?? '暂无（尚未创建或读取）'}
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="最近操作时间">
                <span data-testid="dropbox-spike-last-op-time">
                  {formatTimestamp(status?.lastOperationAt ?? null)}
                </span>
              </Descriptions.Item>
            </Descriptions>

            <div className={styles.actionGroup}>
              <Button
                type="primary"
                icon={<CloudUploadOutlined />}
                loading={busyAction === 'create'}
                disabled={isBusy}
                onClick={handleCreateProbe}
                data-testid="dropbox-spike-create-btn"
              >
                创建测试文件
              </Button>
              <Button
                icon={<FileSearchOutlined />}
                loading={busyAction === 'read'}
                disabled={isBusy}
                onClick={handleReadProbe}
                data-testid="dropbox-spike-read-btn"
              >
                读取测试文件
              </Button>
              <Button
                icon={<EditOutlined />}
                loading={busyAction === 'update'}
                disabled={isBusy}
                onClick={handleUpdateProbe}
                data-testid="dropbox-spike-update-btn"
              >
                更新测试文件
              </Button>
              <Button
                icon={<WarningOutlined />}
                loading={busyAction === 'conflict'}
                disabled={isBusy}
                onClick={handleVerifyConflict}
                data-testid="dropbox-spike-conflict-btn"
              >
                验证版本冲突
              </Button>
              <Button
                icon={<SyncOutlined />}
                loading={busyAction === 'refresh'}
                disabled={isBusy}
                onClick={handleRefreshToken}
                data-testid="dropbox-spike-refresh-btn"
              >
                刷新 Token
              </Button>
              <Button
                icon={<DeleteOutlined />}
                loading={busyAction === 'delete'}
                disabled={isBusy}
                onClick={handleDeleteProbe}
                data-testid="dropbox-spike-delete-btn"
              >
                删除测试文件
              </Button>
              <Button
                danger
                icon={<DisconnectOutlined />}
                loading={busyAction === 'disconnect'}
                disabled={isBusy}
                onClick={handleDisconnect}
                data-testid="dropbox-spike-disconnect-btn"
              >
                断开连接
              </Button>
            </div>

            {lastReadResult && (
              <Alert
                type="info"
                showIcon
                title={`最近回读快照：修订 v${lastReadResult.document.revision}（writer=${lastReadResult.document.writer}）`}
                description={`路径：${lastReadResult.metadata.pathDisplay} · rev：${lastReadResult.metadata.rev} · 大小：${lastReadResult.metadata.size} B`}
                data-testid="dropbox-spike-readback-summary"
              />
            )}

            {lastConflictResult && (
              <Alert
                type="info"
                showIcon
                title="rev 条件写入冲突验证明细"
                description={`基线 ${lastConflictResult.initialRev} → 操作 A 成功推进至 ${lastConflictResult.writerARev}；操作 B 用旧 rev 返回 HTTP ${lastConflictResult.writerBStatus}（${lastConflictResult.writerBErrorSummary}）；回读确认仍为 ${lastConflictResult.readbackRev}（writer=${lastConflictResult.readbackWriter}）。`}
                data-testid="dropbox-spike-conflict-summary"
              />
            )}
          </div>
        )}

        {feedback && (
          <Alert
            type={feedback.type}
            showIcon
            title={feedback.title}
            description={feedback.description}
            data-testid="dropbox-spike-feedback-alert"
          />
        )}

        <div className={styles.logSection} data-testid="dropbox-spike-logs-section">
          <div className={styles.logHeader}>
            <span className={styles.logTitle}>事件日志（已脱敏，共 {logs.length} 条）</span>
            {logs.length > 0 && (
              <Button
                size="small"
                icon={<ClearOutlined />}
                onClick={() => void handleClearLogs()}
                disabled={isBusy}
                data-testid="dropbox-spike-clear-logs-btn"
              >
                清空日志
              </Button>
            )}
          </div>

          {logs.length === 0 ? (
            <div className={styles.emptyLogs} data-testid="dropbox-spike-logs-empty">
              暂无验证事件日志。所有日志均经过脱敏处理，绝不记录 Token、授权码或 PKCE 校验器。
            </div>
          ) : (
            <div className={styles.logList} data-testid="dropbox-spike-logs-list">
              {logs.map((entry) => (
                <div key={entry.id} className={styles.logItem} data-testid="dropbox-spike-log-item">
                  <div className={styles.logMetaRow}>
                    <Tag color={entry.ok ? 'success' : 'error'}>{entry.ok ? '成功' : '失败'}</Tag>
                    <Typography.Text strong>{OPERATION_LABELS[entry.operation]}</Typography.Text>
                    {entry.httpStatus !== null && <Tag color="blue">HTTP {entry.httpStatus}</Tag>}
                    {entry.rev && (
                      <Tag color="cyan" className={styles.mono}>
                        rev: {entry.rev}
                      </Tag>
                    )}
                    {entry.errorCategory && <Tag color="volcano">{entry.errorCategory}</Tag>}
                    <Typography.Text type="secondary">{entry.durationMs} ms</Typography.Text>
                    <Typography.Text type="secondary">
                      {formatTimestamp(entry.timestamp)}
                    </Typography.Text>
                  </div>
                  <div className={styles.logSummary}>{entry.summary}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
