import { DownloadOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Descriptions, Modal, Radio, Typography } from 'antd';
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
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
      reject(reader.error ?? new Error('读取本地备份文件失败'));
    };
    reader.readAsText(file, 'utf-8');
  });
}

function formatExportedAt(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
}

function formatRecoveryPhaseLabel(phase: ReplaceRecoveryPhase): string {
  switch (phase) {
    case 'writing':
      return '写入新数据阶段中断';
    case 'cleaning':
      return '清理旧数据阶段中断';
    case 'rollback-failed':
      return '自动回滚未完全成功';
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
        title: '读取本地数据统计失败',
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
            title: '读取本地数据统计失败',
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
        title: 'JSON 备份已导出',
        description: `已生成本地备份文件「${filename}」，包含 ${activeFolders} 个活跃目录、${activeNotes} 篇活跃笔记、${trashedNotes} 篇回收站笔记。`,
      });
      await loadStats();
    } catch (error: unknown) {
      setErrorState({
        title: '导出 JSON 备份失败',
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
          title: '备份文件校验未通过，未修改本地数据',
          description: error.message,
          issues: error.issues.length > 1 ? error.issues.slice(0, 5) : undefined,
        });
      } else {
        setErrorState({
          title: '读取备份文件失败，未修改本地数据',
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
              ? '已有另一项备份导入正在进行中'
              : '导入已暂停，未修改本地数据',
          description:
            outcome.error || '侧边栏存在未保存的草稿且自动保存失败，请先在侧边栏重试保存后再导入。',
        });
        return;
      }

      const result = outcome.value;
      setPendingImport(null);
      await loadStats();

      const modeLabel = result.mode === 'replace' ? '覆盖导入' : '合并导入';
      const detailParts = [
        `写入 ${result.importedFolders} 个目录`,
        `写入 ${result.importedNotes} 篇笔记`,
      ];
      if (result.skippedFolders > 0 || result.skippedNotes > 0) {
        detailParts.push(
          `保留本地较新记录（${result.skippedFolders} 个目录、${result.skippedNotes} 篇笔记）`,
        );
      }
      if (result.orphanFolderRefsNormalized > 0) {
        detailParts.push(`${result.orphanFolderRefsNormalized} 篇孤立目录笔记已自动归入根目录`);
      }

      setSuccessState({
        title: `${modeLabel}已完成`,
        description: `${detailParts.join('；')}。`,
      });
      void cloudBackupCoordinator.notifyLocalDataChanged();
      onDataChanged?.();
    } catch (error: unknown) {
      setPendingImport(null);
      await loadStats();
      setErrorState({
        title: '导入备份失败',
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
              ? '已有另一项备份导入正在进行中'
              : '恢复已暂停，未修改本地数据',
          description:
            outcome.error || '侧边栏存在未保存的草稿且自动保存失败，请先在侧边栏处理后再恢复快照。',
        });
        return;
      }

      const restored = outcome.value;
      await loadStats();
      setSuccessState({
        title: '已从恢复快照还原原数据',
        description: `已还原 ${restored.restoredFolders} 个目录、${restored.restoredNotes} 篇笔记，并清理 ${restored.removedExtraKeys} 条残留导入记录。`,
      });
      void cloudBackupCoordinator.notifyLocalDataChanged();
      onDataChanged?.();
    } catch (error: unknown) {
      await loadStats();
      setErrorState({
        title: '从恢复快照还原失败',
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
          title: '未找到可导出的恢复快照',
          description: '当前本地存储中不存在待恢复的覆盖导入快照。',
        });
        return;
      }
      const filename = exportBackupAsJson(snapshotPayload);
      setSuccessState({
        title: '已导出原数据恢复快照',
        description: `已将覆盖导入前的原始数据保存为本地文件「${filename}」。`,
      });
    } catch (error: unknown) {
      setErrorState({
        title: '导出恢复快照失败',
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
        title: '已清除恢复快照记录',
        description: '本地当前目录与笔记保持不变。',
      });
    } catch (error: unknown) {
      setErrorState({
        title: '清除恢复快照失败',
        description: error instanceof Error ? error.message : String(error),
      });
    }
  };

  return (
    <div className={styles.panel} data-testid="backup-panel">
      <div className={styles.statsGrid} aria-busy={loadingStats}>
        <div className={styles.statItem}>
          <span className={styles.statLabel}>活跃目录数</span>
          <span className={styles.statValue} data-testid="backup-stat-folders">
            {stats.activeFolderCount}
          </span>
        </div>
        <div className={styles.statItem}>
          <span className={styles.statLabel}>活跃笔记数</span>
          <span className={styles.statValue} data-testid="backup-stat-notes">
            {stats.activeNoteCount}
          </span>
        </div>
        <div className={styles.statItem}>
          <span className={styles.statLabel}>回收站笔记数</span>
          <span className={styles.statValue} data-testid="backup-stat-trash">
            {stats.trashedNoteCount}
          </span>
        </div>
        <div className={styles.statItem}>
          <span className={styles.statLabel}>Schema 版本</span>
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
          导出 JSON 备份
        </Button>

        <Button
          icon={<UploadOutlined />}
          disabled={exporting || importing || recovering || externalLockActive}
          onClick={handlePickFile}
          data-testid="backup-import-btn"
        >
          导入 JSON 备份
        </Button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className={styles.hiddenInput}
          onChange={(event) => void handleFileChange(event)}
          data-testid="backup-file-input"
          aria-label="选择 JSON 备份文件"
        />
      </div>

      <Typography.Text type="secondary" className={styles.helperText}>
        所有备份与恢复操作均在本地浏览器内完成，不经过任何外部服务器。导入前将展示数据预览并要求二次确认。
      </Typography.Text>

      {externalLockActive && !importing && !recovering && (
        <Alert
          type="info"
          showIcon
          title="另一页面正在执行备份导入"
          description="为防止并发导入冲突，请等待当前导入任务完成后再进行新的导入操作。"
          data-testid="backup-concurrent-lock-alert"
        />
      )}

      {pendingRecovery !== null && (
        <Alert
          type="error"
          showIcon
          title={
            pendingRecovery.phase === 'rollback-failed'
              ? '覆盖导入自动回滚未完全成功，原数据恢复快照仍已保留'
              : '检测到上次覆盖导入异常中断，原数据恢复快照可用'
          }
          description={
            <div className={styles.recoveryBody}>
              <div>
                状态：{formatRecoveryPhaseLabel(pendingRecovery.phase)}；快照时间：
                {formatExportedAt(pendingRecovery.createdAt)}；包含 {pendingRecovery.folderCount}{' '}
                个目录、{pendingRecovery.noteCount} 篇笔记。
                {pendingRecovery.lastError ? ` 最近错误：${pendingRecovery.lastError}` : ''}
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
                  恢复覆盖导入前的数据
                </Button>
                <Button
                  size="small"
                  icon={<DownloadOutlined />}
                  disabled={recovering || importing}
                  onClick={() => void handleExportRecoverySnapshot()}
                  data-testid="backup-export-recovery-btn"
                >
                  导出恢复快照（JSON）
                </Button>
                <Button
                  size="small"
                  danger
                  disabled={recovering || importing}
                  onClick={() => setConfirmDismissRecoveryOpen(true)}
                  data-testid="backup-dismiss-recovery-btn"
                >
                  清除恢复记录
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
          title="确认清除恢复快照记录"
          okText="确认清除"
          cancelText="取消"
          okButtonProps={{ danger: true }}
          onCancel={() => setConfirmDismissRecoveryOpen(false)}
          onOk={() => void handleConfirmDismissRecovery()}
        >
          <p style={{ margin: 0 }}>
            清除后将无法通过该快照自动还原上次覆盖导入前的数据，建议先点击“导出恢复快照（JSON）”留存副本。确定清除吗？
          </p>
        </Modal>
      )}

      {pendingImport !== null && (
        <Modal
          open
          destroyOnHidden
          title="确认导入备份数据"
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
              取消
            </Button>,
            <Button
              key="confirm"
              type="primary"
              danger={importMode === 'replace'}
              loading={importing}
              onClick={() => void handleConfirmImport()}
              data-testid="backup-confirm-import-btn"
            >
              {importMode === 'replace' ? '确认覆盖导入' : '确认合并导入'}
            </Button>,
          ]}
        >
          <div className={styles.modalBody}>
            <Typography.Text type="secondary" className={styles.previewMeta}>
              备份文件：{pendingImport.fileName}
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
              <Descriptions.Item label="备份导出时间">
                {formatExportedAt(pendingImport.preview.payload.exportedAt)}
              </Descriptions.Item>
              <Descriptions.Item label="活跃目录数">
                {pendingImport.preview.folderCount}
              </Descriptions.Item>
              <Descriptions.Item label="活跃笔记数">
                {pendingImport.preview.activeNoteCount}
              </Descriptions.Item>
              <Descriptions.Item label="回收站笔记数">
                {pendingImport.preview.trashedNoteCount}
              </Descriptions.Item>
            </Descriptions>

            {pendingImport.preview.orphanFolderRefsNormalized > 0 && (
              <Alert
                type="warning"
                showIcon
                title={`检测到 ${pendingImport.preview.orphanFolderRefsNormalized} 篇笔记的所属目录缺失或已删除`}
                description="为防止数据丢失，这些笔记在导入后将自动归入根目录。"
                data-testid="backup-orphan-warning"
              />
            )}

            <div className={styles.modeSection}>
              <span className={styles.modeSectionTitle}>选择导入模式</span>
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
                    <span className={styles.modeTitle}>合并导入（推荐）</span>
                  </Radio>
                  <Typography.Text type="secondary" className={styles.modeDesc}>
                    保留本地现有笔记，按最新修改时间合并同 ID 记录。
                  </Typography.Text>
                </div>

                <div
                  className={`${styles.modeOption} ${
                    importMode === 'replace' ? styles.modeOptionSelected : ''
                  }`}
                >
                  <Radio value="replace" data-testid="backup-mode-replace">
                    <span className={styles.modeTitle}>覆盖导入（谨慎）</span>
                  </Radio>
                  <Typography.Text type="secondary" className={styles.modeDesc}>
                    清空现有全部目录与笔记，完全替换为备份内容（不影响其他命名空间）。
                  </Typography.Text>
                </div>
              </Radio.Group>
            </div>

            {importMode === 'replace' && (
              <Alert
                type="warning"
                showIcon
                title="警告：覆盖导入将替换现有本地目录与笔记"
                description="继续执行将清空当前所有本地目录与笔记并替换为该备份文件内容。建议先导出当前数据备份后再操作。"
                data-testid="backup-replace-warning"
              />
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
