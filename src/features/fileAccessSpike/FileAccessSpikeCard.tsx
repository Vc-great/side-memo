import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  DeleteOutlined,
  DisconnectOutlined,
  FileSearchOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  SafetyCertificateOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { Alert, Button, Descriptions, Space, Tag, Typography } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createSpikeAutoWriteCoordinator,
  SPIKE_AUTO_WRITE_DEBOUNCE_MS,
  type AutoWriteCoordinatorSnapshot,
  type SpikeAutoWriteCoordinator,
} from './autoWriteCoordinator';
import { probeBackgroundContext, probeSidePanelContext } from './contextBridge';
import {
  classifyFileAccessError,
  probeFileService,
  type ProbeFileService,
} from './probeFileService';
import {
  PROBE_FILE_NAME,
  type ContextProbeAction,
  type ContextProbeResult,
  type DirectoryStatus,
  type ProbeFilePayload,
  type SpikeDirectoryHandle,
  type SpikePermissionState,
} from './types';
import styles from './FileAccessSpikeCard.module.css';

export interface FileAccessSpikeCardProps {
  service?: ProbeFileService;
  debounceMs?: number;
  backgroundProbe?: (action: ContextProbeAction) => Promise<ContextProbeResult>;
  sidePanelProbe?: (action: ContextProbeAction) => Promise<ContextProbeResult>;
}

interface ActionFeedback {
  type: 'success' | 'info' | 'warning' | 'error';
  title: string;
  detail: string;
  timestamp: string;
  payload?: ProbeFilePayload | null;
}

function renderPermissionTag(state: SpikePermissionState | 'unavailable', hasHandle: boolean) {
  if (!hasHandle) {
    return <Tag data-testid="spike-rw-permission-tag">未绑定目录</Tag>;
  }
  switch (state) {
    case 'granted':
      return (
        <Tag color="success" data-testid="spike-rw-permission-tag">
          granted（已授权读写）
        </Tag>
      );
    case 'prompt':
      return (
        <Tag color="warning" data-testid="spike-rw-permission-tag">
          prompt（待重新授权）
        </Tag>
      );
    case 'denied':
      return (
        <Tag color="error" data-testid="spike-rw-permission-tag">
          denied（已拒绝 / 已撤销）
        </Tag>
      );
    default:
      return (
        <Tag color="default" data-testid="spike-rw-permission-tag">
          unavailable
        </Tag>
      );
  }
}

export function FileAccessSpikeCard({
  service = probeFileService,
  debounceMs = SPIKE_AUTO_WRITE_DEBOUNCE_MS,
  backgroundProbe = probeBackgroundContext,
  sidePanelProbe = probeSidePanelContext,
}: FileAccessSpikeCardProps) {
  const [status, setStatus] = useState<DirectoryStatus | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<ActionFeedback | null>(null);
  const [lastPayload, setLastPayload] = useState<ProbeFilePayload | null>(null);
  const [autoWriteState, setAutoWriteState] = useState<AutoWriteCoordinatorSnapshot>({
    pendingTask: null,
    isWriting: false,
    lastResult: null,
    lastError: null,
    reconciledOnOpen: false,
  });
  const [bgProbeResult, setBgProbeResult] = useState<ContextProbeResult | null>(null);
  const [spProbeResult, setSpProbeResult] = useState<ContextProbeResult | null>(null);

  // Keep the preloaded handle in a ref so "重新授权" can invoke requestPermission
  // synchronously inside the click handler without losing transient user activation.
  const preloadedHandleRef = useRef<SpikeDirectoryHandle | null>(null);
  const coordinatorRef = useRef<SpikeAutoWriteCoordinator | null>(null);
  const lastReportedAutoWriteIdRef = useRef<string | null>(null);

  const recordFeedback = useCallback(
    (
      type: ActionFeedback['type'],
      title: string,
      detail: string,
      payload?: ProbeFilePayload | null,
    ) => {
      setFeedback({
        type,
        title,
        detail,
        timestamp: new Date().toISOString(),
        payload,
      });
      if (payload !== undefined) {
        setLastPayload(payload);
      }
    },
    [],
  );

  const refreshStatus = useCallback(async () => {
    const handle = await service.loadSavedHandle().catch(() => null);
    preloadedHandleRef.current = handle;
    const nextStatus = await service.inspectDirectoryStatus(handle);
    setStatus(nextStatus);
    return nextStatus;
  }, [service]);

  useEffect(() => {
    let cancelled = false;

    const coordinator = createSpikeAutoWriteCoordinator({
      probeService: service,
      debounceMs,
      onStateChange: (snapshot) => {
        if (cancelled) {
          return;
        }
        setAutoWriteState(snapshot);
        if (
          snapshot.lastResult &&
          snapshot.lastResult.payload.probeId !== lastReportedAutoWriteIdRef.current
        ) {
          lastReportedAutoWriteIdRef.current = snapshot.lastResult.payload.probeId;
          setLastPayload(snapshot.lastResult.payload);
          if (!snapshot.reconciledOnOpen) {
            recordFeedback(
              'success',
              '模拟自动写入已完成并回读校验通过',
              `已串行写入 ${PROBE_FILE_NAME}（版本 v${snapshot.lastResult.payload.version}，probeId: ${snapshot.lastResult.payload.probeId}）并校验一致。注：仅确认本地磁盘写入成功，不代表 iCloud 云端同步已完成。`,
              snapshot.lastResult.payload,
            );
          }
        } else if (!snapshot.isWriting && snapshot.lastError) {
          recordFeedback('error', '模拟自动写入失败', snapshot.lastError);
        }
      },
    });
    coordinatorRef.current = coordinator;

    void (async () => {
      const nextStatus = await refreshStatus();
      if (cancelled) {
        return;
      }

      const restored = await coordinator.restorePendingTaskOnOpen();
      if (cancelled) {
        return;
      }

      if (restored.foundPending) {
        if (restored.reconciled && restored.result) {
          recordFeedback(
            'success',
            '已自动补做待执行的模拟写入任务',
            `页面重新打开后检测到关闭前未完成的写入任务，已补写 ${PROBE_FILE_NAME}（版本 v${restored.result.payload.version}）并通过回读校验。注：仅确认本地文件写入成功，不等同于 iCloud 云端同步完成。`,
            restored.result.payload,
          );
          await refreshStatus();
        } else if (restored.error) {
          recordFeedback(
            'warning',
            '检测到未完成的模拟自动写入任务',
            `${restored.error}（目录状态：${nextStatus.directoryName ?? '未绑定'}）`,
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      coordinator.dispose();
      coordinatorRef.current = null;
    };
  }, [debounceMs, recordFeedback, refreshStatus, service]);

  const handlePickDirectory = async () => {
    setBusyAction('pick');
    try {
      const { handle, status: nextStatus } = await service.pickDirectory();
      preloadedHandleRef.current = handle;
      setStatus(nextStatus);
      recordFeedback(
        'success',
        '目录绑定并授权成功',
        `已绑定测试目录「${handle.name}」，句柄已持久化至独立 IndexedDB，读写权限为 granted。`,
      );
    } catch (error: unknown) {
      const classified = classifyFileAccessError(error, '选择目录失败');
      await refreshStatus();
      recordFeedback(
        classified.code === 'USER_CANCELLED' ? 'info' : 'error',
        classified.code === 'USER_CANCELLED' ? '已取消目录选择' : '目录授权未完成',
        classified.message,
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleRequestPermission = async () => {
    const handle = preloadedHandleRef.current;
    if (!handle) {
      recordFeedback('warning', '尚未绑定目录', '当前无已持久化的目录句柄，请先点击「选择目录」。');
      return;
    }

    setBusyAction('reauth');
    try {
      const nextStatus = await service.requestPermission(handle);
      setStatus(nextStatus);
      recordFeedback(
        'success',
        '目录读写权限重新授权成功',
        `目录「${handle.name}」当前读写权限已恢复为 granted，可继续执行测试文件读写。`,
      );
    } catch (error: unknown) {
      const classified = classifyFileAccessError(error, '重新授权失败');
      await refreshStatus();
      recordFeedback('error', '重新授权失败', classified.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCheckPermission = async () => {
    setBusyAction('check');
    try {
      const nextStatus = await refreshStatus();
      if (!nextStatus.hasHandle) {
        recordFeedback('info', '尚未绑定测试目录', 'IndexedDB 中没有已保存的目录句柄。');
      } else if (nextStatus.canOperate) {
        recordFeedback(
          'success',
          '权限与目录可访问性检查通过',
          `目录「${nextStatus.directoryName}」句柄存在，读写权限为 ${nextStatus.readWritePermission}，目录可访问。`,
        );
      } else {
        recordFeedback(
          'warning',
          '句柄已恢复，但当前不可直接读写',
          nextStatus.errorMessage ??
            `目录「${nextStatus.directoryName}」句柄存在，但读写权限为 ${nextStatus.readWritePermission}（读取句柄不等于拥有永久读写权限）。`,
        );
      }
    } catch (error: unknown) {
      const classified = classifyFileAccessError(error, '检查权限失败');
      recordFeedback('error', '检查权限失败', classified.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleWriteProbe = async () => {
    setBusyAction('write');
    try {
      const result = await service.writeProbeFile({ handle: preloadedHandleRef.current });
      await refreshStatus();
      recordFeedback(
        'success',
        result.operation === 'created'
          ? `已创建并校验 ${PROBE_FILE_NAME}`
          : `已更新并校验 ${PROBE_FILE_NAME}`,
        `版本 v${result.payload.version}（probeId: ${result.payload.probeId}）本地写入并回读校验一致。注：仅确认本地磁盘写入成功，不代表 iCloud 云端同步已完成。`,
        result.payload,
      );
    } catch (error: unknown) {
      const classified = classifyFileAccessError(error, `写入 ${PROBE_FILE_NAME} 失败`);
      await refreshStatus();
      recordFeedback('error', '写入测试文件失败', classified.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleReadProbe = async () => {
    setBusyAction('read');
    try {
      const result = await service.readProbeFile(preloadedHandleRef.current);
      await refreshStatus();
      if (!result.exists || !result.payload) {
        recordFeedback(
          'info',
          '测试文件当前不存在',
          `目录中尚未找到 ${PROBE_FILE_NAME}，可先点击「写入测试文件」创建。`,
          null,
        );
      } else if (result.externallyModified) {
        recordFeedback(
          'warning',
          '读取成功（检测到外部修改）',
          `${result.modificationDetail ?? '文件内容与上次记录不同。'}（当前版本 v${result.payload.version}）`,
          result.payload,
        );
      } else {
        recordFeedback(
          'success',
          `读取并校验 ${PROBE_FILE_NAME} 成功`,
          `版本 v${result.payload.version}，probeId: ${result.payload.probeId}，最近写入上下文：${result.payload.updatedByContext}。`,
          result.payload,
        );
      }
    } catch (error: unknown) {
      const classified = classifyFileAccessError(error, `读取 ${PROBE_FILE_NAME} 失败`);
      await refreshStatus();
      recordFeedback('error', '读取测试文件失败', classified.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSimulateAutoWrite = async () => {
    const coordinator = coordinatorRef.current;
    if (!coordinator) {
      return;
    }
    try {
      const task = await coordinator.trigger();
      recordFeedback(
        'info',
        '已排入模拟自动写入队列（5 秒防抖）',
        `任务 ${task.taskId.slice(0, 8)} 已持久化至本地存储，当前累计合并触发 ${task.triggerCount} 次。若 ${Math.round(task.debounceMs / 1000)} 秒内再次点击将重置防抖；若在写入前关闭页面，重新打开 Options 将自动检测并补做。`,
      );
    } catch (error: unknown) {
      const classified = classifyFileAccessError(error, '排入模拟自动写入失败');
      recordFeedback('error', '排入模拟自动写入失败', classified.message);
    }
  };

  const handleFlushAutoWriteNow = async () => {
    const coordinator = coordinatorRef.current;
    if (!coordinator) {
      return;
    }
    setBusyAction('flush-autowrite');
    try {
      const result = await coordinator.flushNow();
      await refreshStatus();
      if (result) {
        recordFeedback(
          'success',
          '待执行模拟写入已完成并校验',
          `已写入 ${PROBE_FILE_NAME}（版本 v${result.payload.version}）并通过回读校验。注：仅确认本地磁盘写入成功，不代表 iCloud 云端同步已完成。`,
          result.payload,
        );
      } else if (coordinator.getSnapshot().lastError) {
        recordFeedback(
          'error',
          '模拟自动写入失败',
          coordinator.getSnapshot().lastError ?? '未知错误',
        );
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteProbe = async () => {
    setBusyAction('delete');
    try {
      const result = await service.deleteProbeFile(preloadedHandleRef.current);
      await refreshStatus();
      if (result.deleted) {
        recordFeedback(
          'success',
          `已清理测试文件 ${PROBE_FILE_NAME}`,
          '已校验文件归属并安全删除，不影响目录中其他任何文件。',
          null,
        );
      } else {
        recordFeedback('info', '无需清理', `测试目录中当前不存在 ${PROBE_FILE_NAME}。`, null);
      }
    } catch (error: unknown) {
      const classified = classifyFileAccessError(error, `清理 ${PROBE_FILE_NAME} 失败`);
      await refreshStatus();
      recordFeedback('error', '清理测试文件失败', classified.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleUnbindDirectory = async () => {
    setBusyAction('unbind');
    try {
      await coordinatorRef.current?.clearPendingTask();
      await service.unbindDirectory();
      preloadedHandleRef.current = null;
      setLastPayload(null);
      setBgProbeResult(null);
      setSpProbeResult(null);
      await refreshStatus();
      recordFeedback(
        'info',
        '已解除目录绑定',
        '已清除 IndexedDB 中的目录句柄及 T1 测试元数据（未修改或删除磁盘上的目录与文件）。',
      );
    } catch (error: unknown) {
      const classified = classifyFileAccessError(error, '解除目录绑定失败');
      recordFeedback('error', '解除目录绑定失败', classified.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunContextProbe = async (
    target: 'background' | 'sidepanel',
    action: ContextProbeAction,
  ) => {
    const key = `${target}-${action}`;
    setBusyAction(key);
    try {
      const result =
        target === 'background' ? await backgroundProbe(action) : await sidePanelProbe(action);
      if (target === 'background') {
        setBgProbeResult(result);
      } else {
        setSpProbeResult(result);
      }

      if (result.writeResult) {
        setLastPayload(result.writeResult.payload);
      } else if (result.readResult?.payload) {
        setLastPayload(result.readResult.payload);
      }

      const targetLabel = target === 'background' ? 'Background Service Worker' : 'Side Panel';
      if (result.ok) {
        recordFeedback(
          'success',
          `${targetLabel} 上下文 ${action} 验证通过`,
          result.writeResult
            ? `已在 ${targetLabel} 成功写入并校验 ${PROBE_FILE_NAME}（版本 v${result.writeResult.payload.version}）。`
            : result.readResult
              ? result.readResult.exists && result.readResult.payload
                ? `已在 ${targetLabel} 读取 ${PROBE_FILE_NAME}（版本 v${result.readResult.payload.version}）。`
                : `已在 ${targetLabel} 访问目录，测试文件当前不存在。`
              : `句柄存在：${result.status?.hasHandle ? '是' : '否'}，读写权限：${result.status?.readWritePermission ?? 'unknown'}，目录可访问：${result.status?.directoryAccessible === true ? '是' : result.status?.directoryAccessible === false ? '否' : '未探测'}。`,
        );
      } else {
        recordFeedback(
          'warning',
          `${targetLabel} 上下文 ${action} 未通过`,
          result.error ?? '该上下文当前无法执行此操作。',
        );
      }
    } finally {
      setBusyAction(null);
    }
  };

  const hasHandle = status?.hasHandle ?? false;
  const canOperate = status?.canOperate ?? false;
  const needsReauth =
    hasHandle &&
    (status?.readWritePermission === 'prompt' || status?.readWritePermission === 'denied');
  const isBusy = busyAction !== null;

  return (
    <div className={styles.wrapper} data-testid="file-access-spike-panel">
      <Alert
        type="info"
        showIcon
        className={styles.notice}
        title="Phase 2B T1 临时技术验证区域（仅 PoC）"
        description={`本区域仅验证 File System Access API 目录授权、IndexedDB 句柄持久化、跨上下文访问与模拟自动写入。严禁使用真实笔记数据；所有文件操作均限制在您选择的测试目录内的 ${PROBE_FILE_NAME}。扩展仅能确认本地文件是否写入成功，不等同于 iCloud 云端同步完成。`}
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
        <Descriptions.Item label="当前目录">
          <div className={styles.inlineMeta} data-testid="spike-current-dir">
            {hasHandle ? (
              <>
                <Typography.Text strong>{status?.directoryName}</Typography.Text>
                <Tag color="blue" data-testid="spike-handle-present-tag">
                  句柄已持久化
                </Tag>
                {status?.directoryAccessible === false && (
                  <Tag color="error" data-testid="spike-dir-unavailable-tag">
                    目录不可访问
                  </Tag>
                )}
              </>
            ) : (
              <Typography.Text type="secondary">未绑定</Typography.Text>
            )}
          </div>
        </Descriptions.Item>
        <Descriptions.Item label="当前读写权限">
          <div className={styles.inlineMeta}>
            {renderPermissionTag(status?.readWritePermission ?? 'unavailable', hasHandle)}
            <Typography.Text type="secondary" className={styles.secondaryText}>
              （句柄存在与有效读写授权独立判定，不将读取句柄视为永久权限）
            </Typography.Text>
          </div>
        </Descriptions.Item>
        <Descriptions.Item label="测试目标文件">
          <Typography.Text code className={styles.mono}>
            {PROBE_FILE_NAME}
          </Typography.Text>
        </Descriptions.Item>
        <Descriptions.Item label="模拟自动写入状态">
          <div className={styles.inlineMeta} data-testid="spike-autowrite-status">
            {autoWriteState.isWriting ? (
              <Tag icon={<SyncOutlined spin />} color="processing">
                正在串行写入并校验…
              </Tag>
            ) : autoWriteState.pendingTask ? (
              <Tag
                icon={<ClockCircleOutlined />}
                color={autoWriteState.pendingTask.status === 'failed' ? 'error' : 'warning'}
              >
                {autoWriteState.pendingTask.status === 'failed'
                  ? `待补做（上次失败，合并 ${autoWriteState.pendingTask.triggerCount} 次触发）`
                  : `防抖等待中（${Math.round(autoWriteState.pendingTask.debounceMs / 1000)}s，已合并 ${autoWriteState.pendingTask.triggerCount} 次触发）`}
              </Tag>
            ) : autoWriteState.reconciledOnOpen ? (
              <Tag icon={<CheckCircleOutlined />} color="success">
                已于重开页面后自动补做完成
              </Tag>
            ) : (
              <Typography.Text type="secondary" className={styles.secondaryText}>
                空闲（支持 5 秒防抖合并、串行写入及关闭重开自动补做）
              </Typography.Text>
            )}
          </div>
        </Descriptions.Item>
      </Descriptions>

      <div className={styles.sectionTitle}>目录授权与基础测试</div>
      <div className={styles.actionGroup}>
        <Button
          type="primary"
          icon={<FolderOpenOutlined />}
          loading={busyAction === 'pick'}
          disabled={isBusy && busyAction !== 'pick'}
          onClick={() => void handlePickDirectory()}
          data-testid="spike-pick-dir-btn"
        >
          {hasHandle ? '重新选择目录' : '选择目录'}
        </Button>

        {needsReauth && (
          <Button
            type="primary"
            ghost
            icon={<SafetyCertificateOutlined />}
            loading={busyAction === 'reauth'}
            disabled={isBusy && busyAction !== 'reauth'}
            onClick={() => void handleRequestPermission()}
            data-testid="spike-reauth-btn"
          >
            重新授权
          </Button>
        )}

        <Button
          icon={<SafetyCertificateOutlined />}
          loading={busyAction === 'check'}
          disabled={isBusy && busyAction !== 'check'}
          onClick={() => void handleCheckPermission()}
          data-testid="spike-check-permission-btn"
        >
          检查权限
        </Button>

        {hasHandle && (
          <Button
            icon={<DisconnectOutlined />}
            loading={busyAction === 'unbind'}
            disabled={isBusy && busyAction !== 'unbind'}
            onClick={() => void handleUnbindDirectory()}
            data-testid="spike-unbind-btn"
          >
            解除绑定
          </Button>
        )}
      </div>

      <div className={styles.actionGroup}>
        <Button
          icon={<FileTextOutlined />}
          loading={busyAction === 'write'}
          disabled={!hasHandle || (isBusy && busyAction !== 'write')}
          onClick={() => void handleWriteProbe()}
          data-testid="spike-write-file-btn"
        >
          写入测试文件
        </Button>

        <Button
          icon={<FileSearchOutlined />}
          loading={busyAction === 'read'}
          disabled={!hasHandle || (isBusy && busyAction !== 'read')}
          onClick={() => void handleReadProbe()}
          data-testid="spike-read-file-btn"
        >
          读取测试文件
        </Button>

        <Button
          icon={<ClockCircleOutlined />}
          disabled={!hasHandle || isBusy}
          onClick={() => void handleSimulateAutoWrite()}
          data-testid="spike-auto-write-btn"
        >
          模拟自动写入（5s 防抖）
        </Button>

        {autoWriteState.pendingTask && (
          <Button
            icon={<SyncOutlined />}
            loading={busyAction === 'flush-autowrite'}
            disabled={isBusy && busyAction !== 'flush-autowrite'}
            onClick={() => void handleFlushAutoWriteNow()}
            data-testid="spike-flush-autowrite-btn"
          >
            立即执行待写入任务
          </Button>
        )}

        <Button
          danger
          icon={<DeleteOutlined />}
          loading={busyAction === 'delete'}
          disabled={!hasHandle || (isBusy && busyAction !== 'delete')}
          onClick={() => void handleDeleteProbe()}
          data-testid="spike-delete-file-btn"
        >
          清理测试文件
        </Button>
      </div>

      <div className={styles.sectionTitle}>跨运行上下文探测（T1.4 / M04）</div>
      <div className={styles.contextGrid}>
        <div className={styles.contextCard} data-testid="spike-context-background">
          <div className={styles.contextHeader}>
            <Typography.Text strong>Background Service Worker</Typography.Text>
            {bgProbeResult && (
              <Tag color={bgProbeResult.ok ? 'success' : 'warning'}>
                {bgProbeResult.ok ? '可访问' : '受限 / 失败'}
              </Tag>
            )}
          </div>
          <Space wrap size={6}>
            <Button
              size="small"
              loading={busyAction === 'background-inspect'}
              disabled={isBusy && busyAction !== 'background-inspect'}
              onClick={() => void handleRunContextProbe('background', 'inspect')}
              data-testid="spike-bg-inspect-btn"
            >
              检查句柄与权限
            </Button>
            <Button
              size="small"
              loading={busyAction === 'background-write'}
              disabled={!canOperate || (isBusy && busyAction !== 'background-write')}
              onClick={() => void handleRunContextProbe('background', 'write')}
              data-testid="spike-bg-write-btn"
            >
              无交互写入测试
            </Button>
          </Space>
          {bgProbeResult && (
            <Typography.Text type="secondary" className={styles.secondaryText}>
              {bgProbeResult.ok
                ? `IndexedDB: ${bgProbeResult.capabilities.hasIndexedDB ? '有' : '无'} · Picker: ${bgProbeResult.capabilities.hasShowDirectoryPicker ? '有' : '无'} · 权限: ${bgProbeResult.status?.readWritePermission ?? 'unknown'}`
                : bgProbeResult.error}
            </Typography.Text>
          )}
        </div>

        <div className={styles.contextCard} data-testid="spike-context-sidepanel">
          <div className={styles.contextHeader}>
            <Typography.Text strong>Side Panel（复用授权）</Typography.Text>
            {spProbeResult && (
              <Tag color={spProbeResult.ok ? 'success' : 'warning'}>
                {spProbeResult.ok ? '可访问' : '未打开 / 受限'}
              </Tag>
            )}
          </div>
          <Space wrap size={6}>
            <Button
              size="small"
              loading={busyAction === 'sidepanel-inspect'}
              disabled={isBusy && busyAction !== 'sidepanel-inspect'}
              onClick={() => void handleRunContextProbe('sidepanel', 'inspect')}
              data-testid="spike-sp-inspect-btn"
            >
              检查句柄与权限
            </Button>
            <Button
              size="small"
              loading={busyAction === 'sidepanel-write'}
              disabled={!canOperate || (isBusy && busyAction !== 'sidepanel-write')}
              onClick={() => void handleRunContextProbe('sidepanel', 'write')}
              data-testid="spike-sp-write-btn"
            >
              读写测试文件
            </Button>
          </Space>
          {spProbeResult && (
            <Typography.Text type="secondary" className={styles.secondaryText}>
              {spProbeResult.ok
                ? `IndexedDB: ${spProbeResult.capabilities.hasIndexedDB ? '有' : '无'} · Picker: ${spProbeResult.capabilities.hasShowDirectoryPicker ? '有' : '无'} · 权限: ${spProbeResult.status?.readWritePermission ?? 'unknown'}`
                : spProbeResult.error}
            </Typography.Text>
          )}
        </div>
      </div>

      <div className={styles.sectionTitle}>最近执行结果与错误信息</div>
      {feedback ? (
        <Alert
          type={feedback.type}
          showIcon
          title={feedback.title}
          description={`${feedback.detail}（时间：${feedback.timestamp}）`}
          data-testid="spike-last-result-alert"
        />
      ) : (
        <div className={styles.resultBox} data-testid="spike-last-result-empty">
          <Typography.Text type="secondary" className={styles.secondaryText}>
            尚未执行文件访问测试。请先点击「选择目录」并在专用测试目录中验证。
          </Typography.Text>
        </div>
      )}

      {autoWriteState.lastError && feedback?.type !== 'error' && (
        <Alert
          type="error"
          showIcon
          title="模拟自动写入失败"
          description={autoWriteState.lastError}
          data-testid="spike-autowrite-error-alert"
        />
      )}

      {lastPayload && (
        <div className={styles.resultBox} data-testid="spike-payload-preview">
          <Typography.Text strong>最近校验通过的测试文件载荷（{PROBE_FILE_NAME}）</Typography.Text>
          <pre className={styles.resultPre}>{JSON.stringify(lastPayload, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}
