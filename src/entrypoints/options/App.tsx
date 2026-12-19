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
      <div className={styles.container} data-testid="options-container">
        <header className={styles.header}>
          <div className={styles.brand}>
            <BrandMark size={36} />
            <div>
              <Typography.Title level={4} className={styles.title}>
                SideMemo 设置
              </Typography.Title>
              <Typography.Text
                type="secondary"
                className={styles.subtitle}
                data-testid="options-subtitle"
              >
                独立扩展设置页 · Phase 1 基础架构
              </Typography.Text>
            </div>
          </div>
          <Tag color="blue">v{metadata.version}</Tag>
        </header>

        <Card
          title={
            <Space size={6}>
              <InfoCircleOutlined />
              <span>扩展运行摘要</span>
            </Space>
          }
        >
          <Descriptions
            size="small"
            column={1}
            bordered
            styles={{ label: { whiteSpace: 'nowrap' } }}
          >
            <Descriptions.Item label="扩展名称">{metadata.name}</Descriptions.Item>
            <Descriptions.Item label="Manifest 版本">
              MV{metadata.manifestVersion}
            </Descriptions.Item>
            <Descriptions.Item label="已授予权限">
              <div className={styles.tags} data-testid="options-permissions">
                {metadata.permissions.map((permission) => (
                  <Tag key={permission} color="geekblue">
                    {permission}
                  </Tag>
                ))}
              </div>
            </Descriptions.Item>
            <Descriptions.Item label="存储模式">
              基于 Chrome Storage API 的本地优先存储（无外部遥测与远程脚本）
            </Descriptions.Item>
          </Descriptions>
        </Card>

        <Card
          title={
            <Space size={6}>
              <DatabaseOutlined />
              <span>共享存储探针状态</span>
            </Space>
          }
          extra={
            <Button
              icon={<ReloadOutlined />}
              loading={loading}
              onClick={() => void refreshProbe()}
              data-testid="options-refresh-probe-btn"
            >
              刷新
            </Button>
          }
        >
          <Descriptions size="small" column={1} colon={false}>
            <Descriptions.Item label="命名空间">
              <Typography.Text code className={styles.mono}>
                {STORAGE_PROBE_NAMESPACE}*
              </Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label="有效键数">
              <span data-testid="options-probe-count">{keyCount}</span>
            </Descriptions.Item>
            <Descriptions.Item label="持久化数据">
              {probeRecord ? (
                <Typography.Text strong className={styles.mono} data-testid="options-probe-value">
                  {probeRecord.value}（修订 v{probeRecord.revision}）
                </Typography.Text>
              ) : (
                <Typography.Text
                  type="secondary"
                  className={styles.secondaryText}
                  data-testid="options-probe-empty"
                >
                  当前暂无已存储的验证记录。
                </Typography.Text>
              )}
            </Descriptions.Item>
          </Descriptions>
          {probeError && (
            <Alert
              type="error"
              showIcon
              title="读取共享存储探针状态失败"
              description={probeError}
              className={styles.probeAlert}
              data-testid="options-probe-error"
            />
          )}
        </Card>

        <Alert
          type="info"
          showIcon
          title="Phase 1 范围说明"
          description="当前设置页用于建立独立扩展设置入口，偏好配置、备份导入导出与功能开关将在后续阶段逐步完善。"
        />
      </div>
    </div>
  );
}
