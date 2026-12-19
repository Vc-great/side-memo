import {
  CheckCircleOutlined,
  ReloadOutlined,
  SettingOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { Alert, Badge, Button, Card, Descriptions, Space, Tag, Typography } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { BrandMark } from '@/components/BrandMark';
import { StorageProbeCard } from '@/components/StorageProbeCard';
import { pingBackground } from '@/services/runtimeBridge';
import type { PingBackgroundResponse } from '@/types/messages';
import styles from './App.module.css';

function getManifestSummary() {
  try {
    const manifest = browser.runtime.getManifest();
    return {
      version: manifest.version,
      permissions: manifest.permissions ?? [],
    };
  } catch {
    return {
      version: '0.1.0',
      permissions: ['sidePanel', 'storage'],
    };
  }
}

export default function App() {
  const [swInfo, setSwInfo] = useState<PingBackgroundResponse | null>(null);
  const [swError, setSwError] = useState<string | null>(null);
  const [pinging, setPinging] = useState(false);

  const manifestSummary = getManifestSummary();

  const checkBackground = useCallback(async () => {
    setPinging(true);
    setSwError(null);
    try {
      const response = await pingBackground();
      setSwInfo(response);
    } catch (error: unknown) {
      setSwInfo(null);
      setSwError(error instanceof Error ? error.message : String(error));
    } finally {
      setPinging(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    pingBackground()
      .then((response) => {
        if (!cancelled) {
          setSwInfo(response);
          setSwError(null);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setSwInfo(null);
          setSwError(error instanceof Error ? error.message : String(error));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleOpenOptions = () => {
    if (browser.runtime?.openOptionsPage) {
      void browser.runtime.openOptionsPage();
    }
  };

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <BrandMark size={24} />
          <div className={styles.titleGroup}>
            <Typography.Title level={5} className={styles.brandTitle}>
              SideMemo
            </Typography.Title>
            <Tag color="blue">Phase 1</Tag>
          </div>
        </div>
        <Button
          size="small"
          icon={<SettingOutlined />}
          onClick={handleOpenOptions}
          data-testid="open-options-btn"
        >
          Options
        </Button>
      </header>

      <main className={styles.content}>
        <Card
          size="small"
          title={
            <Space size={6}>
              <ThunderboltOutlined />
              <span>Workspace Foundation</span>
            </Space>
          }
          extra={
            <Button
              size="small"
              type="text"
              icon={<ReloadOutlined />}
              loading={pinging}
              onClick={() => void checkBackground()}
              data-testid="ping-sw-btn"
            >
              Ping SW
            </Button>
          }
        >
          <Space orientation="vertical" size={8} style={{ width: '100%' }}>
            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              Local-first Chrome Side Panel extension foundation. Core note workflows begin in Phase
              2.
            </Typography.Paragraph>

            <Descriptions size="small" column={1} colon={false}>
              <Descriptions.Item label="Background SW">
                {swInfo ? (
                  <Badge
                    status="success"
                    text={`Active (v${swInfo.version})`}
                    data-testid="sw-status-badge"
                  />
                ) : (
                  <Badge
                    status={swError ? 'error' : 'processing'}
                    text={swError ? 'Unavailable' : 'Checking...'}
                    data-testid="sw-status-badge"
                  />
                )}
              </Descriptions.Item>
              <Descriptions.Item label="Action Click">
                <Tag
                  color={swInfo?.openPanelOnActionClick ? 'green' : 'default'}
                  icon={swInfo?.openPanelOnActionClick ? <CheckCircleOutlined /> : undefined}
                  data-testid="action-click-tag"
                >
                  {swInfo?.openPanelOnActionClick === true
                    ? 'Opens Side Panel'
                    : swInfo?.openPanelOnActionClick === false
                      ? 'Disabled'
                      : 'Pending check'}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="Permissions">
                <div className={styles.tagRow} data-testid="permissions-list">
                  {manifestSummary.permissions.map((permission) => (
                    <Tag key={permission}>{permission}</Tag>
                  ))}
                </div>
              </Descriptions.Item>
            </Descriptions>

            {swError && <Alert type="warning" showIcon title={swError} data-testid="sw-error" />}
          </Space>
        </Card>

        <StorageProbeCard />
      </main>

      <footer className={styles.footer}>
        <Typography.Text type="secondary">
          SideMemo v{manifestSummary.version} · Manifest V3 · Local-first
        </Typography.Text>
      </footer>
    </div>
  );
}
