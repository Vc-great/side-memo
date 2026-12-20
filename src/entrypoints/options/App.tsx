import {
  DatabaseOutlined,
  ExperimentOutlined,
  InfoCircleOutlined,
  ReloadOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import { Alert, Button, Card, Descriptions, Space, Tag, Typography } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { BrandMark } from '@/components/BrandMark';
import { BackupPanel } from '@/features/backup/BackupPanel';
import { FileAccessSpikeCard } from '@/features/fileAccessSpike/FileAccessSpikeCard';
import { folderRepository } from '@/repositories/folderRepository';
import { noteRepository } from '@/repositories/noteRepository';
import { NOTES_STORAGE_NAMESPACE } from '@/repositories/notesStorageKeys';
import {
  STORAGE_PROBE_NAMESPACE,
  storageProbeRepository,
} from '@/repositories/storageProbeRepository';
import { SCHEMA_VERSION } from '@/schemas/notes';
import type { StorageProbeRecord } from '@/types/storage';
import styles from './App.module.css';

interface NotesDiagnostics {
  activeFolders: number;
  activeNotes: number;
  trashedNotes: number;
}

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

async function fetchDiagnosticsSnapshot(): Promise<{
  notesDiagnostics: NotesDiagnostics | null;
  probeRecord: StorageProbeRecord | null;
  probeKeyCount: number | null;
  errorMessage: string | null;
}> {
  const errors: string[] = [];
  let notesDiagnostics: NotesDiagnostics | null = null;
  let probeRecord: StorageProbeRecord | null = null;
  let probeKeyCount: number | null = null;

  try {
    const [activeFolders, activeNotes, trashedNotes] = await Promise.all([
      folderRepository.list(),
      noteRepository.list(),
      noteRepository.list({ onlyDeleted: true }),
    ]);
    notesDiagnostics = {
      activeFolders: activeFolders.length,
      activeNotes: activeNotes.length,
      trashedNotes: trashedNotes.length,
    };
  } catch (error: unknown) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  try {
    const [record, count] = await Promise.all([
      storageProbeRepository.read(),
      storageProbeRepository.countNamespaceKeys(),
    ]);
    probeRecord = record;
    probeKeyCount = count;
  } catch (error: unknown) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  return {
    notesDiagnostics,
    probeRecord,
    probeKeyCount,
    errorMessage: errors.length > 0 ? errors.join('；') : null,
  };
}

export default function App() {
  const [notesDiagnostics, setNotesDiagnostics] = useState<NotesDiagnostics>({
    activeFolders: 0,
    activeNotes: 0,
    trashedNotes: 0,
  });
  const [probeRecord, setProbeRecord] = useState<StorageProbeRecord | null>(null);
  const [probeKeyCount, setProbeKeyCount] = useState(0);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [loadingDiagnostics, setLoadingDiagnostics] = useState(false);

  const metadata = readExtensionMetadata();

  const refreshDiagnostics = useCallback(async () => {
    setLoadingDiagnostics(true);
    setProbeError(null);
    try {
      const snapshot = await fetchDiagnosticsSnapshot();
      if (snapshot.notesDiagnostics !== null) {
        setNotesDiagnostics(snapshot.notesDiagnostics);
      }
      if (snapshot.probeKeyCount !== null) {
        setProbeRecord(snapshot.probeRecord);
        setProbeKeyCount(snapshot.probeKeyCount);
      }
      setProbeError(snapshot.errorMessage);
    } catch (error: unknown) {
      setProbeError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoadingDiagnostics(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchDiagnosticsSnapshot().then((snapshot) => {
      if (cancelled) {
        return;
      }
      if (snapshot.notesDiagnostics !== null) {
        setNotesDiagnostics(snapshot.notesDiagnostics);
      }
      if (snapshot.probeKeyCount !== null) {
        setProbeRecord(snapshot.probeRecord);
        setProbeKeyCount(snapshot.probeKeyCount);
      }
      setProbeError(snapshot.errorMessage);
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
            <div className={styles.brandText}>
              <Typography.Title level={4} className={styles.title}>
                SideMemo 设置
              </Typography.Title>
              <Typography.Text
                type="secondary"
                className={styles.subtitle}
                data-testid="options-subtitle"
              >
                本地数据管理、备份恢复与存储诊断
              </Typography.Text>
            </div>
          </div>
          <Tag color="blue">v{metadata.version}</Tag>
        </header>

        <Card
          title={
            <Space size={6}>
              <SaveOutlined />
              <span>本地数据备份与恢复</span>
            </Space>
          }
          data-testid="options-backup-card"
        >
          <BackupPanel onDataChanged={() => void refreshDiagnostics()} />
        </Card>

        <Card
          title={
            <Space size={6}>
              <ExperimentOutlined />
              <span>文件访问技术验证</span>
            </Space>
          }
          extra={<Tag color="purple">Phase 2B T1 PoC</Tag>}
          data-testid="options-file-access-spike-card"
        >
          <FileAccessSpikeCard />
        </Card>

        <Card
          title={
            <Space size={6}>
              <InfoCircleOutlined />
              <span>扩展运行摘要</span>
            </Space>
          }
          data-testid="options-summary-card"
        >
          <Descriptions
            size="small"
            column={1}
            bordered
            styles={{
              label: { whiteSpace: 'nowrap' },
              content: { wordBreak: 'break-word' },
            }}
          >
            <Descriptions.Item label="扩展名称">{metadata.name}</Descriptions.Item>
            <Descriptions.Item label="Manifest 版本">
              Manifest V{metadata.manifestVersion}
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
            <Descriptions.Item label="本地隐私声明">
              采用本地优先（Local-first）存储模式，所有目录与笔记仅保留在本机 Chrome Storage
              中；零远程代码、零遥测上报、零未经触发的外部网络请求。
            </Descriptions.Item>
          </Descriptions>
        </Card>

        <Card
          title={
            <Space size={6}>
              <DatabaseOutlined />
              <span>存储诊断（开发/排障）</span>
            </Space>
          }
          extra={
            <Button
              icon={<ReloadOutlined />}
              loading={loadingDiagnostics}
              onClick={() => void refreshDiagnostics()}
              data-testid="options-refresh-probe-btn"
            >
              刷新
            </Button>
          }
          data-testid="options-diagnostics-card"
        >
          <div className={styles.diagnosticsNote}>
            仅用于核验本地存储结构与只读状态排障，不影响日常笔记编辑与目录组织。
          </div>

          <Descriptions
            size="small"
            column={1}
            colon={false}
            styles={{
              label: { whiteSpace: 'nowrap' },
              content: { wordBreak: 'break-word' },
            }}
          >
            <Descriptions.Item label="Schema 版本">
              <Tag color="blue" data-testid="options-schema-version">
                v{SCHEMA_VERSION}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="业务命名空间">
              <Typography.Text code className={styles.mono}>
                {NOTES_STORAGE_NAMESPACE}*
              </Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label="业务数据计数">
              <span data-testid="options-notes-stats">
                活跃目录 {notesDiagnostics.activeFolders} · 活跃笔记 {notesDiagnostics.activeNotes}{' '}
                · 回收站笔记 {notesDiagnostics.trashedNotes}
              </span>
            </Descriptions.Item>
            <Descriptions.Item label="探针命名空间">
              <Typography.Text code className={styles.mono}>
                {STORAGE_PROBE_NAMESPACE}*
              </Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label="探针有效键数">
              <span data-testid="options-probe-count">{probeKeyCount}</span>
            </Descriptions.Item>
            <Descriptions.Item label="探针持久化数据">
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
              title="读取存储诊断状态失败"
              description={probeError}
              className={styles.probeAlert}
              data-testid="options-probe-error"
            />
          )}
        </Card>
      </div>
    </div>
  );
}
