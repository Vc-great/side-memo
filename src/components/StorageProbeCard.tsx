import {
  ClearOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import { Alert, Button, Card, Descriptions, Input, Space, Tag, Typography } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import {
  STORAGE_PROBE_NAMESPACE,
  storageProbeRepository,
  type StorageProbeRepository,
} from '@/repositories/storageProbeRepository';
import { readStorageProbeViaBackground } from '@/services/runtimeBridge';
import type { StorageProbeRecord } from '@/types/storage';
import styles from './StorageProbeCard.module.css';

interface StorageProbeCardProps {
  repository?: StorageProbeRepository;
  onVerifyWithBackground?: () => Promise<{
    record: StorageProbeRecord | null;
    namespaceKeyCount: number;
  }>;
}

export function StorageProbeCard({
  repository = storageProbeRepository,
  onVerifyWithBackground,
}: StorageProbeCardProps) {
  const [inputValue, setInputValue] = useState('SideMemo Phase 1 存储验证值');
  const [record, setRecord] = useState<StorageProbeRecord | null>(null);
  const [keyCount, setKeyCount] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [swProbeStatus, setSwProbeStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadRecord = useCallback(async () => {
    const [current, count] = await Promise.all([
      repository.read(),
      repository.countNamespaceKeys(),
    ]);
    setRecord(current);
    setKeyCount(count);
    return current;
  }, [repository]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([repository.read(), repository.countNamespaceKeys()])
      .then(([current, count]) => {
        if (!cancelled) {
          setRecord(current);
          setKeyCount(count);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setErrorMessage(error instanceof Error ? error.message : String(error));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [repository]);

  const runAction = async (label: string, action: () => Promise<void>) => {
    setBusy(true);
    setErrorMessage(null);
    try {
      await action();
      setStatusMessage(label);
    } catch (error: unknown) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = () => {
    const trimmed = inputValue.trim();
    if (!trimmed) {
      setErrorMessage('请输入非空的存储验证值。');
      return;
    }
    void runAction('已在 chrome.storage.local 中创建验证记录。', async () => {
      await repository.create(trimmed);
      await loadRecord();
    });
  };

  const handleUpdate = () => {
    const trimmed = inputValue.trim();
    if (!trimmed) {
      setErrorMessage('请输入非空的存储验证值。');
      return;
    }
    void runAction('已在 chrome.storage.local 中更新验证记录。', async () => {
      await repository.update(trimmed);
      await loadRecord();
    });
  };

  const handleRead = () => {
    void runAction('已从 chrome.storage.local 读取最新验证记录。', async () => {
      await loadRecord();
    });
  };

  const handleDelete = () => {
    void runAction('已从 chrome.storage.local 删除验证记录。', async () => {
      await repository.remove();
      await loadRecord();
    });
  };

  const handleClearNamespace = () => {
    void runAction('已清理隔离的验证命名空间。', async () => {
      const removed = await repository.clearNamespace();
      await loadRecord();
      setSwProbeStatus(`已清理验证命名空间下的 ${removed} 个键。`);
    });
  };

  const handleVerifyViaBackground = () => {
    void runAction('已通过 Background Service Worker 核验持久化记录。', async () => {
      const verifier =
        onVerifyWithBackground ??
        (async () => {
          const response = await readStorageProbeViaBackground();
          return {
            record: response.record,
            namespaceKeyCount: response.namespaceKeyCount,
          };
        });
      const result = await verifier();
      setSwProbeStatus(
        result.record
          ? `SW 读取成功：“${result.record.value}”（修订 v${result.record.revision}，键数：${result.namespaceKeyCount}）`
          : `SW 确认验证命名空间为空（键数：${result.namespaceKeyCount}）`,
      );
    });
  };

  return (
    <Card
      className={styles.card}
      data-testid="storage-probe-card"
      title={
        <Space size={6}>
          <DatabaseOutlined />
          <span>本地存储验证</span>
        </Space>
      }
      extra={
        <Tag color={record ? 'processing' : 'default'} data-testid="probe-key-count">
          键数：{keyCount}
        </Tag>
      }
    >
      <div className={styles.stack}>
        <div className={styles.metaRow}>
          <Typography.Text type="secondary" className={styles.secondaryText}>
            命名空间
          </Typography.Text>
          <Typography.Text code className={styles.mono}>
            {STORAGE_PROBE_NAMESPACE}*
          </Typography.Text>
        </div>

        <Input
          aria-label="存储验证值"
          data-testid="probe-input"
          value={inputValue}
          onChange={(event) => setInputValue(event.target.value)}
          placeholder="输入用于验证 Chrome Storage 的测试值"
          allowClear
          disabled={busy}
        />

        <div className={styles.actions} data-testid="probe-actions">
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={handleCreate}
            loading={busy}
            data-testid="probe-create-btn"
          >
            写入
          </Button>
          <Button
            icon={<EditOutlined />}
            onClick={handleUpdate}
            loading={busy}
            data-testid="probe-update-btn"
          >
            更新
          </Button>
          <Button
            icon={<ReloadOutlined />}
            onClick={handleRead}
            loading={busy}
            data-testid="probe-read-btn"
          >
            读取
          </Button>
          <Button
            danger
            icon={<DeleteOutlined />}
            onClick={handleDelete}
            loading={busy}
            data-testid="probe-delete-btn"
          >
            删除
          </Button>
          <Button
            icon={<ClearOutlined />}
            onClick={handleClearNamespace}
            loading={busy}
            data-testid="probe-clear-btn"
          >
            清理
          </Button>
          <Button
            icon={<SafetyCertificateOutlined />}
            onClick={handleVerifyViaBackground}
            loading={busy}
            data-testid="probe-sw-verify-btn"
          >
            SW 核验
          </Button>
        </div>

        <div className={styles.recordBox} data-testid="probe-record-box">
          {record ? (
            <Descriptions size="small" column={1} colon={false}>
              <Descriptions.Item label="存储值">
                <Typography.Text strong data-testid="probe-record-value" className={styles.mono}>
                  {record.value}
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="修订版本">
                <span data-testid="probe-record-revision">{record.revision}</span>
              </Descriptions.Item>
              <Descriptions.Item label="更新时间">
                <Typography.Text type="secondary" className={styles.mono}>
                  {record.updatedAt}
                </Typography.Text>
              </Descriptions.Item>
            </Descriptions>
          ) : (
            <Typography.Text
              type="secondary"
              className={styles.secondaryText}
              data-testid="probe-empty-state"
            >
              当前本地存储中暂无验证记录。
            </Typography.Text>
          )}
        </div>

        {swProbeStatus && (
          <Alert type="info" showIcon title={swProbeStatus} data-testid="probe-sw-status" />
        )}

        {statusMessage && (
          <Typography.Text
            type="secondary"
            className={styles.secondaryText}
            data-testid="probe-last-action"
          >
            {statusMessage}
          </Typography.Text>
        )}

        {errorMessage && (
          <Alert type="error" showIcon title={errorMessage} data-testid="probe-error" />
        )}
      </div>
    </Card>
  );
}
