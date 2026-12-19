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
  const [inputValue, setInputValue] = useState('SideMemo Phase 1 probe value');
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
      setErrorMessage('Please enter a non-empty probe value.');
      return;
    }
    void runAction('Created probe record in chrome.storage.local.', async () => {
      await repository.create(trimmed);
      await loadRecord();
    });
  };

  const handleUpdate = () => {
    const trimmed = inputValue.trim();
    if (!trimmed) {
      setErrorMessage('Please enter a non-empty probe value.');
      return;
    }
    void runAction('Updated probe record in chrome.storage.local.', async () => {
      await repository.update(trimmed);
      await loadRecord();
    });
  };

  const handleRead = () => {
    void runAction('Read latest probe record from chrome.storage.local.', async () => {
      await loadRecord();
    });
  };

  const handleDelete = () => {
    void runAction('Deleted probe record from chrome.storage.local.', async () => {
      await repository.remove();
      await loadRecord();
    });
  };

  const handleClearNamespace = () => {
    void runAction('Cleared isolated probe namespace.', async () => {
      const removed = await repository.clearNamespace();
      await loadRecord();
      setSwProbeStatus(`Cleared ${removed} key(s) under probe namespace.`);
    });
  };

  const handleVerifyViaBackground = () => {
    void runAction('Verified persisted record via Background Service Worker.', async () => {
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
          ? `SW read "${result.record.value}" (rev ${result.record.revision}, keys: ${result.namespaceKeyCount})`
          : `SW confirmed empty probe namespace (keys: ${result.namespaceKeyCount})`,
      );
    });
  };

  return (
    <Card
      size="small"
      className={styles.card}
      title={
        <Space size={6}>
          <DatabaseOutlined />
          <span>Storage Verification</span>
        </Space>
      }
      extra={
        <Tag color={record ? 'processing' : 'default'} data-testid="probe-key-count">
          Keys: {keyCount}
        </Tag>
      }
    >
      <div className={styles.stack}>
        <div className={styles.metaRow}>
          <Typography.Text type="secondary">Namespace</Typography.Text>
          <Typography.Text code className={styles.mono}>
            {STORAGE_PROBE_NAMESPACE}*
          </Typography.Text>
        </div>

        <Input
          aria-label="Probe value"
          data-testid="probe-input"
          value={inputValue}
          onChange={(event) => setInputValue(event.target.value)}
          placeholder="Enter test value for Chrome Storage"
          allowClear
          disabled={busy}
        />

        <div className={styles.actions}>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={handleCreate}
            loading={busy}
            data-testid="probe-create-btn"
          >
            Create
          </Button>
          <Button
            icon={<EditOutlined />}
            onClick={handleUpdate}
            loading={busy}
            data-testid="probe-update-btn"
          >
            Update
          </Button>
          <Button
            icon={<ReloadOutlined />}
            onClick={handleRead}
            loading={busy}
            data-testid="probe-read-btn"
          >
            Read
          </Button>
          <Button
            danger
            icon={<DeleteOutlined />}
            onClick={handleDelete}
            loading={busy}
            data-testid="probe-delete-btn"
          >
            Delete
          </Button>
          <Button
            icon={<ClearOutlined />}
            onClick={handleClearNamespace}
            loading={busy}
            data-testid="probe-clear-btn"
          >
            Clean
          </Button>
          <Button
            icon={<SafetyCertificateOutlined />}
            onClick={handleVerifyViaBackground}
            loading={busy}
            data-testid="probe-sw-verify-btn"
          >
            SW Read
          </Button>
        </div>

        <div className={styles.recordBox} data-testid="probe-record-box">
          {record ? (
            <Descriptions size="small" column={1} colon={false}>
              <Descriptions.Item label="Value">
                <Typography.Text strong data-testid="probe-record-value" className={styles.mono}>
                  {record.value}
                </Typography.Text>
              </Descriptions.Item>
              <Descriptions.Item label="Revision">
                <span data-testid="probe-record-revision">{record.revision}</span>
              </Descriptions.Item>
              <Descriptions.Item label="Updated">
                <Typography.Text type="secondary" className={styles.mono}>
                  {record.updatedAt}
                </Typography.Text>
              </Descriptions.Item>
            </Descriptions>
          ) : (
            <Typography.Text type="secondary" data-testid="probe-empty-state">
              No probe record stored in local storage.
            </Typography.Text>
          )}
        </div>

        {swProbeStatus && (
          <Alert type="info" showIcon title={swProbeStatus} data-testid="probe-sw-status" />
        )}

        {statusMessage && (
          <Typography.Text type="secondary" data-testid="probe-last-action">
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
