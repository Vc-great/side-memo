import { DownloadOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Descriptions, Modal, Radio, Typography } from 'antd';
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { formatDateTime, formatNumber, getAppLocale, t } from '@/i18n';
import { cloudBackupCoordinator } from '@/features/cloudBackup/cloudBackupCoordinator';
import {
  backupRepository,
  BackupValidationError,
  type BackupImportMode,
  type BackupPreview,
  type BackupRepository,
  type ReplaceImportRecoverySummary,
  type ReplaceRecoveryPhase,
} from '@/repositories/backupRepository';
import { folderRepository, type FolderRepository } from '@/repositories/folderRepository';
import { noteRepository, type NoteRepository } from '@/repositories/noteRepository';
import { SCHEMA_VERSION } from '@/schemas/notes';
import {
  readActiveWorkspaceImportLock,
  runExclusiveWorkspaceImport,
  subscribeImportLockState,
} from '@/services/workspaceImportSync';
import { exportBackupAsJson } from '@/utils/exportFile';
import styles from './BackupPanel.module.css';

export interface BackupPanelProps {
  onDataChanged?: () => void;
  backupRepo?: BackupRepository;
  folderRepo?: FolderRepository;
  noteRepo?: NoteRepository;
}

interface LocalDataStats {
  activeFolderCount: number;
  activeNoteCount: number;
  trashedNoteCount: number;
}

interface BackupErrorState {
  title: string;
  description: string;
  issues?: string[];
}

interface BackupSuccessState {
  title: string;
  description: string;
}

interface PendingImportState {
  fileName: string;
  preview: BackupPreview;
}

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error(t('backup.errors.readFile')));
    };
    reader.readAsText(file, 'utf-8');
  });
}

function formatExportedAt(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return formatDateTime(date, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

const HAN_CHAR_RE = /[\u4e00-\u9fff]/;

function formatRecoveryLastError(lastError: string | null): string {
  if (!lastError) {
    return '';
  }
  if (getAppLocale() === 'en' && HAN_CHAR_RE.test(lastError)) {
    return t('backup.recovery.lastErrorOtherLocale');
  }
  return t('backup.recovery.lastError', [lastError]);
}

function formatRecoveryPhaseLabel(phase: ReplaceRecoveryPhase): string {
  switch (phase) {
    case 'writing':
      return t('backup.recovery.phaseWriting');
    case 'cleaning':
      return t('backup.recovery.phaseCleaning');
    case 'rollback-failed':
      return t('backup.recovery.phaseRollbackFailed');
  }
}

export function BackupPanel({
  onDataChanged,
  backupRepo = backupRepository,
  folderRepo = folderRepository,
  noteRepo = noteRepository,
}: BackupPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [stats, setStats] = useState<LocalDataStats>({
    activeFolderCount: 0,
    activeNoteCount: 0,
    trashedNoteCount: 0,
  });
  const [loadingStats, setLoadingStats] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [externalLockActive, setExternalLockActive] = useState(false);
  const [pendingRecovery, setPendingRecovery] = useState<ReplaceImportRecoverySummary | null>(null);
  const [confirmDismissRecoveryOpen, setConfirmDismissRecoveryOpen] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingImportState | null>(null);
  const [importMode, setImportMode] = useState<BackupImportMode>('merge');
  const [errorState, setErrorState] = useState<BackupErrorState | null>(null);
  const [successState, setSuccessState] = useState<BackupSuccessState | null>(null);

  const loadStats = useCallback(async () => {
    setLoadingStats(true);
    try {
      const [activeFolders, activeNotes, trashedNotes, recoverySummary] = await Promise.all([
        folderRepo.list(),
        noteRepo.list(),
        noteRepo.list({ onlyDeleted: true }),
        backupRepo.getPendingReplaceRecovery(),
      ]);
      setStats({
        activeFolderCount: activeFolders.length,
        activeNoteCount: activeNotes.length,
        trashedNoteCount: trashedNotes.length,
      });
      setPendingRecovery(recoverySummary);
    } catch (error: unknown) {
      setErrorState({
        title: t('backup.errors.loadStats'),
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setLoadingStats(false);
    }
  }, [backupRepo, folderRepo, noteRepo]);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      folderRepo.list(),
      noteRepo.list(),
      noteRepo.list({ onlyDeleted: true }),
      backupRepo.getPendingReplaceRecovery(),
    ])
      .then(([activeFolders, activeNotes, trashedNotes, recoverySummary]) => {
        if (!cancelled) {
          setStats({
            activeFolderCount: activeFolders.length,
            activeNoteCount: activeNotes.length,
            trashedNoteCount: trashedNotes.length,
          });
          setPendingRecovery(recoverySummary);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setErrorState({
            title: t('backup.errors.loadStats'),
            description: error instanceof Error ? error.message : String(error),
          });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingStats(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [backupRepo, folderRepo, noteRepo]);

  useEffect(() => {
    let cancelled = false;
    void readActiveWorkspaceImportLock().then((lock) => {
      if (!cancelled) {
        setExternalLockActive(lock !== null);
      }
    });
    const unsubscribe = subscribeImportLockState((lock) => {
      setExternalLockActive(lock !== null);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const handleExport = async () => {
    setExporting(true);
    setErrorState(null);
    setSuccessState(null);
    try {
      const payload = await backupRepo.exportBackup();
      const filename = exportBackupAsJson(payload);
      const activeFolders = payload.folders.filter((folder) => folder.deletedAt === null).length;
      const activeNotes = payload.notes.filter((note) => note.deletedAt === null).length;
      const trashedNotes = payload.notes.length - activeNotes;
      setSuccessState({
        title: t('backup.export.successTitle'),
        description: t('backup.export.successDescription', [
          filename,
          formatNumber(activeFolders),
          formatNumber(activeNotes),
          formatNumber(trashedNotes),
        ]),
      });
      await loadStats();
    } catch (error: unknown) {
      setErrorState({
        title: t('backup.errors.exportFailed'),
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setExporting(false);
    }
  };

  const handlePickFile = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }

    setErrorState(null);
    setSuccessState(null);

    try {
      const rawText = await readFileAsText(file);
      const preview = backupRepo.parseAndValidateBackup(rawText);
      setImportMode('merge');
      setPendingImport({
        fileName: file.name,
        preview,
      });
    } catch (error: unknown) {
      setPendingImport(null);
      if (error instanceof BackupValidationError) {
        setErrorState({
          title: t('backup.errors.validationFailed'),
          description: error.message,
          issues: error.issues.length > 1 ? error.issues.slice(0, 5) : undefined,
        });
      } else {
        setErrorState({
          title: t('backup.errors.readFailed'),
          description: error instanceof Error ? error.message : String(error),
        });
      }
    }
  };

  const handleCancelImport = () => {
    if (importing) {
      return;
    }
    setPendingImport(null);
    setImportMode('merge');
  };

  const handleConfirmImport = async () => {
    if (!pendingImport || importing || recovering) {
      return;
    }
    setImporting(true);
    setErrorState(null);

    try {
      const outcome = await runExclusiveWorkspaceImport({
        mode: importMode,
        execute: (importId) =>
          backupRepo.importBackup(pendingImport.preview.payload, importMode, {
            importId,
          }),
      });

      if (!outcome.ok) {
        setPendingImport(null);
        setErrorState({
          title:
            outcome.reason === 'CONCURRENT_IMPORT'
              ? t('backup.errors.concurrentImport')
              : t('backup.errors.importPaused'),
          description: outcome.error || t('backup.errors.importPausedHint'),
        });
        return;
      }

      const result = outcome.value;
      setPendingImport(null);
      await loadStats();

      const modeLabel = t(
        result.mode === 'replace' ? 'backup.import.modeReplace' : 'backup.import.modeMerge',
      );
      const detailParts = [
        t('backup.import.detailFolders', [formatNumber(result.importedFolders)]),
        t('backup.import.detailNotes', [formatNumber(result.importedNotes)]),
      ];
      if (result.skippedFolders > 0 || result.skippedNotes > 0) {
        detailParts.push(
          t('backup.import.detailSkipped', [
            formatNumber(result.skippedFolders),
            formatNumber(result.skippedNotes),
          ]),
        );
      }
      if (result.orphanFolderRefsNormalized > 0) {
        detailParts.push(
          t('backup.import.detailOrphans', [formatNumber(result.orphanFolderRefsNormalized)]),
        );
      }

      setSuccessState({
        title: t('backup.import.completedTitle', [modeLabel]),
        description: `${detailParts.join(t('backup.import.detailSeparator'))}${t('backup.import.detailEnd')}`,
      });
      void cloudBackupCoordinator.notifyLocalDataChanged();
      onDataChanged?.();
    } catch (error: unknown) {
      setPendingImport(null);
      await loadStats();
      setErrorState({
        title: t('backup.errors.importFailed'),
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setImporting(false);
    }
  };

  const handleRecoverInterruptedReplace = async () => {
    if (recovering || importing) {
      return;
    }
    setRecovering(true);
    setErrorState(null);
    setSuccessState(null);

    try {
      const outcome = await runExclusiveWorkspaceImport({
        mode: 'replace',
        execute: () => backupRepo.recoverInterruptedReplaceImport(),
      });

      if (!outcome.ok) {
        setErrorState({
          title:
            outcome.reason === 'CONCURRENT_IMPORT'
              ? t('backup.errors.concurrentImport')
              : t('backup.errors.restorePaused'),
          description: outcome.error || t('backup.errors.restorePausedHint'),
        });
        return;
      }

      const restored = outcome.value;
      await loadStats();
      setSuccessState({
        title: t('backup.recovery.restoredTitle'),
        description: t('backup.recovery.restoredDescription', [
          formatNumber(restored.restoredFolders),
          formatNumber(restored.restoredNotes),
          formatNumber(restored.removedExtraKeys),
        ]),
      });
      void cloudBackupCoordinator.notifyLocalDataChanged();
      onDataChanged?.();
    } catch (error: unknown) {
      await loadStats();
      setErrorState({
        title: t('backup.errors.restoreFailed'),
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setRecovering(false);
    }
  };

  const handleExportRecoverySnapshot = async () => {
    setErrorState(null);
    try {
      const snapshotPayload = await backupRepo.exportPendingReplaceRecoveryBackup();
      if (!snapshotPayload) {
        setPendingRecovery(null);
        setErrorState({
          title: t('backup.errors.snapshotMissingTitle'),
          description: t('backup.errors.snapshotMissingDescription'),
        });
        return;
      }
      const filename = exportBackupAsJson(snapshotPayload);
      setSuccessState({
        title: t('backup.recovery.exportedTitle'),
        description: t('backup.recovery.exportedDescription', [filename]),
      });
    } catch (error: unknown) {
      setErrorState({
        title: t('backup.errors.snapshotExportFailed'),
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const handleConfirmDismissRecovery = async () => {
    try {
      await backupRepo.dismissPendingReplaceRecovery();
      setConfirmDismissRecoveryOpen(false);
      await loadStats();
      setSuccessState({
        title: t('backup.recovery.dismissedTitle'),
        description: t('backup.recovery.dismissedDescription'),
      });
    } catch (error: unknown) {
      setErrorState({
        title: t('backup.errors.dismissFailed'),
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };

  return (
    <div className={styles.panel} data-testid="backup-panel">
      <div className={styles.statsGrid} aria-busy={loadingStats}>
        <div className={styles.statItem}>
          <span className={styles.statLabel}>{t('backup.stats.folders')}</span>
          <span className={styles.statValue} data-testid="backup-stat-folders">
            {formatNumber(stats.activeFolderCount)}
          </span>
        </div>
        <div className={styles.statItem}>
          <span className={styles.statLabel}>{t('backup.stats.notes')}</span>
          <span className={styles.statValue} data-testid="backup-stat-notes">
            {formatNumber(stats.activeNoteCount)}
          </span>
        </div>
        <div className={styles.statItem}>
          <span className={styles.statLabel}>{t('backup.stats.trash')}</span>
          <span className={styles.statValue} data-testid="backup-stat-trash">
            {formatNumber(stats.trashedNoteCount)}
          </span>
        </div>
        <div className={styles.statItem}>
          <span className={styles.statLabel}>{t('backup.stats.schema')}</span>
          <span className={styles.statValue} data-testid="backup-stat-schema">
            v{SCHEMA_VERSION}
          </span>
        </div>
      </div>

      <div className={styles.actionsRow}>
        <Button
          type="primary"
          icon={<DownloadOutlined />}
          loading={exporting}
          disabled={importing || recovering}
          onClick={() => void handleExport()}
          data-testid="backup-export-btn"
        >
          {t('backup.actions.export')}
        </Button>

        <Button
          icon={<UploadOutlined />}
          disabled={exporting || importing || recovering || externalLockActive}
          onClick={handlePickFile}
          data-testid="backup-import-btn"
        >
          {t('backup.actions.import')}
        </Button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className={styles.hiddenInput}
          onChange={(event) => void handleFileChange(event)}
          data-testid="backup-file-input"
          aria-label={t('backup.actions.fileInputLabel')}
        />
      </div>

      <Typography.Text type="secondary" className={styles.helperText}>
        {t('backup.helper')}
      </Typography.Text>

      {externalLockActive && !importing && !recovering && (
        <Alert
          type="info"
          showIcon
          title={t('backup.lock.title')}
          description={t('backup.lock.description')}
          data-testid="backup-concurrent-lock-alert"
        />
      )}

      {pendingRecovery !== null && (
        <Alert
          type="error"
          showIcon
          title={
            pendingRecovery.phase === 'rollback-failed'
              ? t('backup.recovery.titleRollbackFailed')
              : t('backup.recovery.titleInterrupted')
          }
          description={
            <div className={styles.recoveryBody}>
              <div>
                {t('backup.recovery.summary', [
                  formatRecoveryPhaseLabel(pendingRecovery.phase),
                  formatExportedAt(pendingRecovery.createdAt),
                  formatNumber(pendingRecovery.folderCount),
                  formatNumber(pendingRecovery.noteCount),
                ])}
                {formatRecoveryLastError(pendingRecovery.lastError)}
              </div>
              <div className={styles.recoveryActions}>
                <Button
                  type="primary"
                  size="small"
                  loading={recovering}
                  disabled={importing}
                  onClick={() => void handleRecoverInterruptedReplace()}
                  data-testid="backup-recover-snapshot-btn"
                >
                  {t('backup.recovery.restore')}
                </Button>
                <Button
                  size="small"
                  icon={<DownloadOutlined />}
                  disabled={recovering || importing}
                  onClick={() => void handleExportRecoverySnapshot()}
                  data-testid="backup-export-recovery-btn"
                >
                  {t('backup.recovery.exportSnapshot')}
                </Button>
                <Button
                  size="small"
                  danger
                  disabled={recovering || importing}
                  onClick={() => setConfirmDismissRecoveryOpen(true)}
                  data-testid="backup-dismiss-recovery-btn"
                >
                  {t('backup.recovery.dismiss')}
                </Button>
              </div>
            </div>
          }
          data-testid="backup-recovery-alert"
        />
      )}

      {errorState && (
        <Alert
          type="error"
          showIcon
          closable
          onClose={() => setErrorState(null)}
          title={errorState.title}
          description={
            <div>
              <div>{errorState.description}</div>
              {errorState.issues && errorState.issues.length > 0 && (
                <ul className={styles.issueList}>
                  {errorState.issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              )}
            </div>
          }
          data-testid="backup-error-alert"
        />
      )}

      {successState && (
        <Alert
          type="success"
          showIcon
          closable
          onClose={() => setSuccessState(null)}
          title={successState.title}
          description={successState.description}
          data-testid="backup-success-alert"
        />
      )}

      {confirmDismissRecoveryOpen && (
        <Modal
          open
          destroyOnHidden
          title={t('backup.recovery.dismissConfirmTitle')}
          okText={t('backup.recovery.dismissConfirmOk')}
          cancelText={t('backup.recovery.dismissConfirmCancel')}
          okButtonProps={{ danger: true }}
          onCancel={() => setConfirmDismissRecoveryOpen(false)}
          onOk={() => void handleConfirmDismissRecovery()}
        >
          <p style={{ margin: 0 }}>{t('backup.recovery.dismissConfirmBody')}</p>
        </Modal>
      )}

      {pendingImport !== null && (
        <Modal
          open
          destroyOnHidden
          title={t('backup.import.confirmTitle')}
          onCancel={handleCancelImport}
          mask={{ closable: !importing }}
          modalRender={(modalNode) => (
            <div data-testid="backup-import-confirm-modal">{modalNode}</div>
          )}
          footer={[
            <Button
              key="cancel"
              onClick={handleCancelImport}
              disabled={importing}
              data-testid="backup-cancel-import-btn"
            >
              {t('backup.import.cancel')}
            </Button>,
            <Button
              key="confirm"
              type="primary"
              danger={importMode === 'replace'}
              loading={importing}
              onClick={() => void handleConfirmImport()}
              data-testid="backup-confirm-import-btn"
            >
              {importMode === 'replace'
                ? t('backup.import.confirmReplace')
                : t('backup.import.confirmMerge')}
            </Button>,
          ]}
        >
          <div className={styles.modalBody}>
            <Typography.Text type="secondary" className={styles.previewMeta}>
              {t('backup.import.fileName', [pendingImport.fileName])}
            </Typography.Text>

            <Descriptions
              size="small"
              column={1}
              bordered
              styles={{
                label: { whiteSpace: 'nowrap' },
                content: { wordBreak: 'break-word' },
              }}
            >
              <Descriptions.Item label={t('backup.import.exportedAt')}>
                {formatExportedAt(pendingImport.preview.payload.exportedAt)}
              </Descriptions.Item>
              <Descriptions.Item label={t('backup.stats.folders')}>
                {formatNumber(pendingImport.preview.folderCount)}
              </Descriptions.Item>
              <Descriptions.Item label={t('backup.stats.notes')}>
                {formatNumber(pendingImport.preview.activeNoteCount)}
              </Descriptions.Item>
              <Descriptions.Item label={t('backup.stats.trash')}>
                {formatNumber(pendingImport.preview.trashedNoteCount)}
              </Descriptions.Item>
            </Descriptions>

            {pendingImport.preview.orphanFolderRefsNormalized > 0 && (
              <Alert
                type="warning"
                showIcon
                title={t('backup.import.orphanTitle', [
                  formatNumber(pendingImport.preview.orphanFolderRefsNormalized),
                ])}
                description={t('backup.import.orphanDescription')}
                data-testid="backup-orphan-warning"
              />
            )}

            <div className={styles.modeSection}>
              <span className={styles.modeSectionTitle}>{t('backup.import.modeSection')}</span>
              <Radio.Group
                value={importMode}
                onChange={(event) => setImportMode(event.target.value as BackupImportMode)}
                className={styles.modeGroup}
                data-testid="backup-import-mode"
              >
                <div
                  className={`${styles.modeOption} ${
                    importMode === 'merge' ? styles.modeOptionSelected : ''
                  }`}
                >
                  <Radio value="merge" data-testid="backup-mode-merge">
                    <span className={styles.modeTitle}>{t('backup.import.mergeTitle')}</span>
                  </Radio>
                  <Typography.Text type="secondary" className={styles.modeDesc}>
                    {t('backup.import.mergeDescription')}
                  </Typography.Text>
                </div>

                <div
                  className={`${styles.modeOption} ${
                    importMode === 'replace' ? styles.modeOptionSelected : ''
                  }`}
                >
                  <Radio value="replace" data-testid="backup-mode-replace">
                    <span className={styles.modeTitle}>{t('backup.import.replaceTitle')}</span>
                  </Radio>
                  <Typography.Text type="secondary" className={styles.modeDesc}>
                    {t('backup.import.replaceDescription')}
                  </Typography.Text>
                </div>
              </Radio.Group>
            </div>

            {importMode === 'replace' && (
              <Alert
                type="warning"
                showIcon
                title={t('backup.import.replaceWarningTitle')}
                description={t('backup.import.replaceWarningDescription')}
                data-testid="backup-replace-warning"
              />
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
