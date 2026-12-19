import { DatabaseOutlined, InfoCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Descriptions, Space, Tag, Typography } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { BrandMark } from '@/components/BrandMark';
import {
  STORAGE_PROBE_NAMESPACE,
  storageProbeRepository,
} from '@/repositories/storageProbeRepository';
import type { StorageProbeRecord } from '@/types/storage';
import styles from './App.module.css';

function readExtensionMetadata() {
  try {
    const manifest = browser.runtime.getManifest();
    return {
      name: manifest.name,
      version: manifest.version,
      manifestVersion: manifest.manifest_version,
      permissions: manifest.permissions ?? [],
    };
  } catch {
    return {
      name: 'SideMemo',
      version: '0.1.0',
      manifestVersion: 3,
      permissions: ['sidePanel', 'storage'],
    };
  }
}

export default function App() {
  const [probeRecord, setProbeRecord] = useState<StorageProbeRecord | null>(null);
  const [keyCount, setKeyCount] = useState(0);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const metadata = readExtensionMetadata();

  const refreshProbe = useCallback(async () => {
    setLoading(true);
    setProbeError(null);
    try {
      const [record, count] = await Promise.all([
        storageProbeRepository.read(),
        storageProbeRepository.countNamespaceKeys(),
      ]);
      setProbeRecord(record);
      setKeyCount(count);
    } catch (error: unknown) {
      setProbeError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([storageProbeRepository.read(), storageProbeRepository.countNamespaceKeys()])
      .then(([record, count]) => {
        if (!cancelled) {
          setProbeRecord(record);
          setKeyCount(count);
          setProbeError(null);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setProbeError(error instanceof Error ? error.message : String(error));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className={styles.page}>
      <div className={styles.container}>
        <header className={styles.header}>
          <div className={styles.brand}>
            <BrandMark size={36} />
            <div>
              <Typography.Title level={4} className={styles.title}>
                SideMemo Options
              </Typography.Title>
              <Typography.Text type="secondary">
                Standalone extension settings page · Phase 1 Foundation
              </Typography.Text>
            </div>
          </div>
          <Tag color="blue">v{metadata.version}</Tag>
        </header>

        <Card
          title={
            <Space size={6}>
              <InfoCircleOutlined />
              <span>Extension Runtime Summary</span>
            </Space>
          }
        >
          <Descriptions size="small" column={1} bordered>
            <Descriptions.Item label="Extension Name">{metadata.name}</Descriptions.Item>
            <Descriptions.Item label="Manifest Version">
              MV{metadata.manifestVersion}
            </Descriptions.Item>
            <Descriptions.Item label="Granted Permissions">
              <div className={styles.tags} data-testid="options-permissions">
                {metadata.permissions.map((permission) => (
                  <Tag key={permission} color="geekblue">
                    {permission}
                  </Tag>
                ))}
              </div>
            </Descriptions.Item>
            <Descriptions.Item label="Storage Model">
              Local-first via Chrome Storage API (no external telemetry or remote scripts)
            </Descriptions.Item>
          </Descriptions>
        </Card>

        <Card
          title={
            <Space size={6}>
              <DatabaseOutlined />
              <span>Shared Storage Probe Status</span>
            </Space>
          }
          extra={
            <Button
              size="small"
              icon={<ReloadOutlined />}
              loading={loading}
              onClick={() => void refreshProbe()}
              data-testid="options-refresh-probe-btn"
            >
              Refresh
            </Button>
          }
        >
          <Descriptions size="small" column={1} colon={false}>
            <Descriptions.Item label="Namespace">
              <Typography.Text code className={styles.mono}>
                {STORAGE_PROBE_NAMESPACE}*
              </Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label="Active Keys">
              <span data-testid="options-probe-count">{keyCount}</span>
            </Descriptions.Item>
            <Descriptions.Item label="Persisted Value">
              {probeRecord ? (
                <Typography.Text strong className={styles.mono} data-testid="options-probe-value">
                  {probeRecord.value} (rev {probeRecord.revision})
                </Typography.Text>
              ) : (
                <Typography.Text type="secondary" data-testid="options-probe-empty">
                  No probe record currently stored.
                </Typography.Text>
              )}
            </Descriptions.Item>
          </Descriptions>
          {probeError && (
            <Alert
              type="error"
              showIcon
              title="Failed to read storage probe status"
              description={probeError}
              className={styles.probeAlert}
              data-testid="options-probe-error"
            />
          )}
        </Card>

        <Alert
          type="info"
          showIcon
          title="Phase 1 Scope Notice"
          description="This options page establishes the standalone settings entrypoint. User preferences, backup/export controls, and feature toggles will be added in subsequent phases."
        />
      </div>
    </div>
  );
}
