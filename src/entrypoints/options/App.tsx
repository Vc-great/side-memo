import {
  CloudOutlined,
  DatabaseOutlined,
  InfoCircleOutlined,
  ReloadOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import { Alert, Button, Card, Descriptions, Space, Tag, Typography } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { BrandMark } from '@/components/BrandMark';
import { formatNumber, getAppLocale, t } from '@/i18n';
import { BackupPanel } from '@/features/backup/BackupPanel';
import { CloudBackupCard } from '@/features/cloudBackup/CloudBackupCard';
import {
  cloudBackupCoordinator,
  type CloudBackupDiagnostics,
} from '@/features/cloudBackup/cloudBackupCoordinator';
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

const PRIVACY_POLICY_ZH_URL = 'https://github.com/Vc-great/side-memo/blob/main/PRIVACY.md';
const PRIVACY_POLICY_EN_URL = 'https://github.com/Vc-great/side-memo/blob/main/PRIVACY.en.md';

interface NotesDiagnostics {
  activeFolders: number;
  activeNotes: number;
  trashedNotes: number;
}

function readExtensionMetadata() {
  try {
    const manifest = browser.runtime.getManifest();
    const manifestRecord = manifest as unknown as {
      optional_permissions?: string[];
    };
    return {
      name: manifest.name,
      version: manifest.version,
      manifestVersion: manifest.manifest_version,
      permissions: manifest.permissions ?? [],
      optionalPermissions: manifestRecord.optional_permissions ?? [],
    };
  } catch {
    return {
      name: 'SideMemo',
      version: '0.1.0',
      manifestVersion: 3,
      permissions: ['sidePanel', 'storage'],
      optionalPermissions: ['identity'],
    };
  }
}

function formatConnectionDiagLabel(status: CloudBackupDiagnostics['connectionStatus']): string {
  switch (status) {
    case 'connected':
      return t('options.diagnostics.connection.connected');
    case 'reauth_required':
      return t('options.diagnostics.connection.reauthRequired');
    default:
      return t('options.diagnostics.connection.disconnected');
  }
}

function formatCloudDiagnosticsSummary(diag: CloudBackupDiagnostics): string {
  const parts = [
    t('options.diagnostics.cloudProvider'),
    formatConnectionDiagLabel(diag.connectionStatus),
    diag.configured
      ? t(
          diag.buildChannel === 'development'
            ? 'options.diagnostics.configuredDev'
            : 'options.diagnostics.configuredProd',
        )
      : t('options.diagnostics.notConfigured'),
  ];
  if (diag.pendingChanges) {
    parts.push(t('options.diagnostics.pendingChanges'));
  }
  if (diag.issueKind) {
    parts.push(t('options.diagnostics.issueKind', [diag.issueKind]));
  }
  return parts.join(' · ');
}

async function fetchDiagnosticsSnapshot(): Promise<{
  notesDiagnostics: NotesDiagnostics | null;
  probeRecord: StorageProbeRecord | null;
  probeKeyCount: number | null;
  cloudDiagnostics: CloudBackupDiagnostics | null;
  errorMessage: string | null;
}> {
  const errors: string[] = [];
  let notesDiagnostics: NotesDiagnostics | null = null;
  let probeRecord: StorageProbeRecord | null = null;
  let probeKeyCount: number | null = null;
  let cloudDiagnostics: CloudBackupDiagnostics | null = null;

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

  try {
    cloudDiagnostics = await cloudBackupCoordinator.getDiagnostics();
  } catch {
    // Cloud diagnostics is supplementary and must not fail local diagnostics rendering
  }

  return {
    notesDiagnostics,
    probeRecord,
    probeKeyCount,
    cloudDiagnostics,
    errorMessage: errors.length > 0 ? errors.join(t('options.diagnostics.errorSeparator')) : null,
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
  const [cloudDiagnostics, setCloudDiagnostics] = useState<CloudBackupDiagnostics | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [loadingDiagnostics, setLoadingDiagnostics] = useState(false);

  const metadata = readExtensionMetadata();
  const privacyPolicyUrl =
    getAppLocale() === 'zh_CN' ? PRIVACY_POLICY_ZH_URL : PRIVACY_POLICY_EN_URL;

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
      if (snapshot.cloudDiagnostics !== null) {
        setCloudDiagnostics(snapshot.cloudDiagnostics);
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
      if (snapshot.cloudDiagnostics !== null) {
        setCloudDiagnostics(snapshot.cloudDiagnostics);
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
                {t('options.title')}
              </Typography.Title>
              <Typography.Text
                type="secondary"
                className={styles.subtitle}
                data-testid="options-subtitle"
              >
                {t('options.subtitle')}
              </Typography.Text>
            </div>
          </div>
          <Tag color="blue">v{metadata.version}</Tag>
        </header>

        <Card
          title={
            <Space size={6}>
              <CloudOutlined />
              <span>{t('options.cards.cloudBackup')}</span>
            </Space>
          }
          data-testid="options-cloud-backup-card"
        >
          <CloudBackupCard onDataChanged={() => void refreshDiagnostics()} />
        </Card>

        <Card
          title={
            <Space size={6}>
              <SaveOutlined />
              <span>{t('options.cards.localBackup')}</span>
            </Space>
          }
          data-testid="options-backup-card"
        >
          <BackupPanel onDataChanged={() => void refreshDiagnostics()} />
        </Card>

        <Card
          title={
            <Space size={6}>
              <InfoCircleOutlined />
              <span>{t('options.cards.summary')}</span>
            </Space>
          }
          data-testid="options-summary-card"
        >
          <Descriptions
            className={styles.descriptions}
            size="small"
            column={1}
            bordered
            styles={{
              content: { wordBreak: 'break-word' },
            }}
          >
            <Descriptions.Item label={t('options.summary.extensionName')}>
              {metadata.name}
            </Descriptions.Item>
            <Descriptions.Item label={t('options.summary.manifestVersion')}>
              {t('options.summary.manifestVersionValue', [String(metadata.manifestVersion)])}
            </Descriptions.Item>
            <Descriptions.Item label={t('options.summary.grantedPermissions')}>
              <div className={styles.tags} data-testid="options-permissions">
                {metadata.permissions.map((permission) => (
                  <Tag key={permission} color="geekblue">
                    {permission}
                  </Tag>
                ))}
              </div>
            </Descriptions.Item>
            <Descriptions.Item label={t('options.summary.optionalPermissions')}>
              <div className={styles.tags} data-testid="options-optional-permissions">
                {metadata.optionalPermissions.map((permission) => (
                  <Tag key={`opt-${permission}`} color="default">
                    {permission}
                  </Tag>
                ))}
              </div>
            </Descriptions.Item>
            <Descriptions.Item label={t('options.summary.privacyLabel')}>
              <div>{t('options.summary.privacyBody')}</div>
              <div style={{ marginTop: 6 }}>
                <Typography.Link
                  href={privacyPolicyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="options-privacy-policy-link"
                >
                  {t('options.summary.privacyLink')}
                </Typography.Link>
              </div>
            </Descriptions.Item>
          </Descriptions>
        </Card>

        <Card
          title={
            <Space size={6}>
              <DatabaseOutlined />
              <span>{t('options.cards.diagnostics')}</span>
            </Space>
          }
          extra={
            <Button
              icon={<ReloadOutlined />}
              loading={loadingDiagnostics}
              onClick={() => void refreshDiagnostics()}
              data-testid="options-refresh-probe-btn"
            >
              {t('options.diagnostics.refresh')}
            </Button>
          }
          data-testid="options-diagnostics-card"
        >
          <div className={styles.diagnosticsNote}>{t('options.diagnostics.note')}</div>

          <Descriptions
            className={styles.descriptions}
            size="small"
            column={1}
            colon={false}
            styles={{
              content: { wordBreak: 'break-word' },
            }}
          >
            <Descriptions.Item label={t('options.diagnostics.schemaVersion')}>
              <Tag color="blue" data-testid="options-schema-version">
                v{SCHEMA_VERSION}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label={t('options.diagnostics.namespace')}>
              <Typography.Text code className={styles.mono}>
                {NOTES_STORAGE_NAMESPACE}*
              </Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label={t('options.diagnostics.counts')}>
              <span data-testid="options-notes-stats">
                {t('options.diagnostics.countsValue', [
                  formatNumber(notesDiagnostics.activeFolders),
                  formatNumber(notesDiagnostics.activeNotes),
                  formatNumber(notesDiagnostics.trashedNotes),
                ])}
              </span>
            </Descriptions.Item>
            <Descriptions.Item label={t('options.diagnostics.cloud')}>
              <span data-testid="options-cloud-diag-summary">
                {cloudDiagnostics
                  ? formatCloudDiagnosticsSummary(cloudDiagnostics)
                  : t('options.diagnostics.cloudLoading')}
              </span>
            </Descriptions.Item>
            <Descriptions.Item label={t('options.diagnostics.cloudMeta')}>
              <Typography.Text code className={styles.mono} data-testid="options-cloud-diag-meta">
                {cloudDiagnostics
                  ? `${cloudDiagnostics.filePath}${
                      cloudDiagnostics.deviceIdMasked
                        ? ` | device:${cloudDiagnostics.deviceIdMasked}`
                        : ''
                    }${
                      cloudDiagnostics.remoteRevPrefix
                        ? ` | rev:${cloudDiagnostics.remoteRevPrefix}`
                        : ` | rev:${t('options.diagnostics.revNone')}`
                    }`
                  : '/sidememo-backup-v1.json'}
              </Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label={t('options.diagnostics.probeNamespace')}>
              <Typography.Text code className={styles.mono}>
                {STORAGE_PROBE_NAMESPACE}*
              </Typography.Text>
            </Descriptions.Item>
            <Descriptions.Item label={t('options.diagnostics.probeKeyCount')}>
              <span data-testid="options-probe-count">{formatNumber(probeKeyCount)}</span>
            </Descriptions.Item>
            <Descriptions.Item label={t('options.diagnostics.probeData')}>
              {probeRecord ? (
                <Typography.Text strong className={styles.mono} data-testid="options-probe-value">
                  {t('options.diagnostics.probeValue', [
                    probeRecord.value,
                    String(probeRecord.revision),
                  ])}
                </Typography.Text>
              ) : (
                <Typography.Text
                  type="secondary"
                  className={styles.secondaryText}
                  data-testid="options-probe-empty"
                >
                  {t('options.diagnostics.probeEmpty')}
                </Typography.Text>
              )}
            </Descriptions.Item>
          </Descriptions>

          {probeError && (
            <Alert
              type="error"
              showIcon
              title={t('options.diagnostics.probeError')}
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
