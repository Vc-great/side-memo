import {
  ArrowLeftOutlined,
  CheckCircleOutlined,
  CheckOutlined,
  CloudOutlined,
  CodeOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  ExclamationCircleOutlined,
  FileAddOutlined,
  FolderOutlined,
  MoreOutlined,
  PauseCircleOutlined,
  PushpinFilled,
  PushpinOutlined,
  SettingOutlined,
  SyncOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App as AntdApp,
  Button,
  Dropdown,
  Spin,
  Tooltip,
  Typography,
  type MenuProps,
} from 'antd';
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { BrandMark } from '@/components/BrandMark';
import { cloudBackupCoordinator } from '@/features/cloudBackup/cloudBackupCoordinator';
import type { MarkdownEditorHandle } from '@/features/editor/MarkdownEditor';
import { FileTreePanel } from '@/features/tree/FileTreePanel';
import { MoveNoteModal } from '@/features/tree/TreeModals';
import {
  createDefaultCloudBackupState,
  deriveSidePanelCloudStatus,
  type CloudBackupState,
} from '@/schemas/cloudBackup';
import {
  subscribeCloudBackupState,
  subscribeSidePanelDraftFlushRequests,
} from '@/services/cloudBackupBridge';
import { subscribeWorkspaceImportSync } from '@/services/workspaceImportSync';
import { UnsavedDraftError, useWorkspaceStore } from '@/stores/workspaceStore';
import { copyMarkdownToClipboard } from '@/utils/clipboard';
import { exportNoteAsMarkdown } from '@/utils/exportFile';
import styles from './App.module.css';

const MarkdownEditor = lazy(() => import('@/features/editor/MarkdownEditor'));

type CopySource = 'tree' | 'search' | 'editor';

interface CopiedState {
  noteId: string;
  source: CopySource;
}

export default function App() {
  const { message, modal } = AntdApp.useApp();

  const initialized = useWorkspaceStore((state) => state.initialized);
  const loading = useWorkspaceStore((state) => state.loading);
  const initError = useWorkspaceStore((state) => state.error);
  const folders = useWorkspaceStore((state) => state.folders);
  const notes = useWorkspaceStore((state) => state.notes);
  const activeNoteId = useWorkspaceStore((state) => state.activeNoteId);
  const drafts = useWorkspaceStore((state) => state.drafts);
  const saveStatusByNoteId = useWorkspaceStore((state) => state.saveStatusByNoteId);
  const saveErrorByNoteId = useWorkspaceStore((state) => state.saveErrorByNoteId);
  const mobilePane = useWorkspaceStore((state) => state.mobilePane);
  const sourceViewMode = useWorkspaceStore((state) => state.sourceViewMode);
  const syncGeneration = useWorkspaceStore((state) => state.syncGeneration);
  const externalImportInProgress = useWorkspaceStore((state) => state.externalImportInProgress);
  const importSyncError = useWorkspaceStore((state) => state.importSyncError);
  const isWorkspaceLocked = externalImportInProgress || importSyncError !== null;

  const initialize = useWorkspaceStore((state) => state.initialize);
  const createNote = useWorkspaceStore((state) => state.createNote);
  const updateActiveDraft = useWorkspaceStore((state) => state.updateActiveDraft);
  const flushAllNotes = useWorkspaceStore((state) => state.flushAllNotes);
  const retrySaveActiveNote = useWorkspaceStore((state) => state.retrySaveActiveNote);
  const moveNote = useWorkspaceStore((state) => state.moveNote);
  const togglePinNote = useWorkspaceStore((state) => state.togglePinNote);
  const deleteNote = useWorkspaceStore((state) => state.deleteNote);
  const prepareExternalImport = useWorkspaceStore((state) => state.prepareExternalImport);
  const completeExternalImport = useWorkspaceStore((state) => state.completeExternalImport);
  const reloadAfterExternalImport = useWorkspaceStore((state) => state.reloadAfterExternalImport);
  const abortExternalImport = useWorkspaceStore((state) => state.abortExternalImport);
  const syncExternalImportLock = useWorkspaceStore((state) => state.syncExternalImportLock);
  const setMobilePane = useWorkspaceStore((state) => state.setMobilePane);
  const setSourceViewMode = useWorkspaceStore((state) => state.setSourceViewMode);
  const toggleSourceViewMode = useWorkspaceStore((state) => state.toggleSourceViewMode);

  const [moveModalOpen, setMoveModalOpen] = useState(false);
  const [copiedState, setCopiedState] = useState<CopiedState | null>(null);
  const [cloudBackupState, setCloudBackupState] = useState<CloudBackupState>(() =>
    createDefaultCloudBackupState(),
  );

  const editorHandleRef = useRef<MarkdownEditorHandle | null>(null);
  const copyFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  // Phase 2B: startup cloud backup reconciliation (Side Panel reopen / Chrome restart catch-up)
  // and cross-page draft flush responder for manual "Backup Now" / takeover in Options.
  useEffect(() => {
    let cancelled = false;
    void cloudBackupCoordinator
      .reconcileOnStartup({ triggerCatchup: true })
      .then((reconciled) => {
        if (!cancelled) {
          setCloudBackupState(reconciled);
        }
      })
      .catch(() => undefined);

    const unsubscribeCloudState = subscribeCloudBackupState((nextState) => {
      if (!cancelled) {
        setCloudBackupState(nextState);
      }
    });

    const unsubscribeFlushRequests = subscribeSidePanelDraftFlushRequests(async () => {
      const state = useWorkspaceStore.getState();
      if (state.externalImportInProgress || state.importSyncError !== null) {
        return {
          ok: false,
          error: '侧边栏当前处于外部导入锁定状态，请先完成同步后再备份。',
        };
      }
      if (state.activeNoteId !== null && editorHandleRef.current) {
        const liveMarkdown = editorHandleRef.current.getLatestMarkdown();
        const baseNote = state.notes.find((item) => item.id === state.activeNoteId);
        const currentContent = state.drafts[state.activeNoteId]?.content ?? baseNote?.content;
        if (currentContent !== undefined && liveMarkdown !== currentContent) {
          state.updateActiveDraft({ content: liveMarkdown });
        }
      }
      const flushed = await state.flushAllNotes();
      if (!flushed) {
        return {
          ok: false,
          error: '侧边栏存在未能保存成功的笔记草稿，请先在侧边栏重试保存后再执行备份。',
        };
      }
      return { ok: true };
    });

    return () => {
      cancelled = true;
      unsubscribeCloudState();
      unsubscribeFlushRequests();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (copyFeedbackTimerRef.current !== null) {
        clearTimeout(copyFeedbackTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const syncLiveEditorBeforeFlush = () => {
      const state = useWorkspaceStore.getState();
      if (state.activeNoteId === null || !editorHandleRef.current) {
        return;
      }
      const liveMarkdown = editorHandleRef.current.getLatestMarkdown();
      const baseNote = state.notes.find((item) => item.id === state.activeNoteId);
      const currentContent = state.drafts[state.activeNoteId]?.content ?? baseNote?.content;
      if (currentContent !== undefined && liveMarkdown !== currentContent) {
        state.updateActiveDraft({ content: liveMarkdown });
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        syncLiveEditorBeforeFlush();
        void flushAllNotes();
      }
    };
    const handlePageHide = () => {
      syncLiveEditorBeforeFlush();
      void flushAllNotes();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [flushAllNotes]);

  // Cross-page consistency (R05/R09): coordinate with Options backup imports across all open Side Panels.
  useEffect(() => {
    return subscribeWorkspaceImportSync({
      onPrepare: async (importId) => {
        const state = useWorkspaceStore.getState();
        if (
          !state.externalImportInProgress &&
          state.importSyncError === null &&
          state.activeNoteId !== null &&
          editorHandleRef.current
        ) {
          const liveMarkdown = editorHandleRef.current.getLatestMarkdown();
          const baseNote = state.notes.find((item) => item.id === state.activeNoteId);
          const currentContent = state.drafts[state.activeNoteId]?.content ?? baseNote?.content;
          if (currentContent !== undefined && liveMarkdown !== currentContent) {
            state.updateActiveDraft({ content: liveMarkdown });
          }
        }
        return prepareExternalImport(importId);
      },
      onCompleted: async (importId) => {
        await completeExternalImport(importId);
      },
      onAborted: async (importId, requiresReload) => {
        await abortExternalImport(importId, requiresReload);
      },
      onLockObserved: (lock) => {
        syncExternalImportLock(lock);
      },
    });
  }, [prepareExternalImport, completeExternalImport, abortExternalImport, syncExternalImportLock]);

  const activeNote = useMemo(
    () => notes.find((note) => note.id === activeNoteId) ?? null,
    [notes, activeNoteId],
  );

  const activeDraft = useMemo(() => {
    if (!activeNote) {
      return null;
    }
    return (
      drafts[activeNote.id] ?? {
        title: activeNote.title,
        content: activeNote.content,
      }
    );
  }, [activeNote, drafts]);

  const activeFolderName = useMemo(() => {
    if (!activeNote || activeNote.folderId === null) {
      return '根目录';
    }
    const folder = folders.find((item) => item.id === activeNote.folderId);
    return folder ? folder.name : '根目录';
  }, [activeNote, folders]);

  const activeSaveStatus = activeNote ? (saveStatusByNoteId[activeNote.id] ?? 'idle') : 'idle';
  const activeSaveError = activeNote ? (saveErrorByNoteId[activeNote.id] ?? null) : null;

  const handleOpenOptions = () => {
    if (browser.runtime?.openOptionsPage) {
      void browser.runtime.openOptionsPage();
    }
  };

  const handleCreateFirstNote = async () => {
    try {
      await createNote(null);
    } catch (error: unknown) {
      message.error(error instanceof Error ? error.message : '新建笔记失败');
    }
  };

  const handleContentChange = useCallback(
    (markdown: string) => {
      updateActiveDraft({ content: markdown });
    },
    [updateActiveDraft],
  );

  const resolveLatestNoteMarkdown = useCallback((noteId: string): string | null => {
    const state = useWorkspaceStore.getState();
    const targetNote = state.notes.find((item) => item.id === noteId);
    if (!targetNote) {
      return null;
    }
    if (state.activeNoteId === noteId && editorHandleRef.current) {
      return editorHandleRef.current.getLatestMarkdown();
    }
    const draft = state.drafts[noteId];
    return draft !== undefined ? draft.content : targetNote.content;
  }, []);

  const handleCopyNoteById = useCallback(
    async (noteId: string, source: CopySource) => {
      const markdown = resolveLatestNoteMarkdown(noteId);
      if (markdown === null) {
        return;
      }

      const result = await copyMarkdownToClipboard(markdown);
      if (result.ok) {
        if (copyFeedbackTimerRef.current !== null) {
          clearTimeout(copyFeedbackTimerRef.current);
        }
        setCopiedState({ noteId, source });
        copyFeedbackTimerRef.current = setTimeout(() => {
          setCopiedState(null);
          copyFeedbackTimerRef.current = null;
        }, 1500);
        message.success('已复制 Markdown 正文');
      } else {
        message.error(result.error ?? '复制失败，请手动选择内容复制');
      }
    },
    [message, resolveLatestNoteMarkdown],
  );

  const handleCopyActiveMarkdown = useCallback(async () => {
    if (!activeNote) {
      return;
    }
    await handleCopyNoteById(activeNote.id, 'editor');
  }, [activeNote, handleCopyNoteById]);

  const handleExportMarkdown = useCallback(() => {
    if (!activeNote || !activeDraft) {
      return;
    }
    const latestMarkdown = resolveLatestNoteMarkdown(activeNote.id) ?? activeDraft.content;
    exportNoteAsMarkdown({ title: activeDraft.title, content: latestMarkdown });
    message.success('已导出 Markdown 文件');
  }, [activeNote, activeDraft, message, resolveLatestNoteMarkdown]);

  const handleRetrySave = async () => {
    const ok = await retrySaveActiveNote();
    if (ok) {
      message.success('重新保存成功');
    }
  };

  const handleRetryImportReload = async () => {
    const ok = await reloadAfterExternalImport();
    if (ok) {
      message.success('已重新加载最新工作区数据');
    } else if (useWorkspaceStore.getState().externalImportInProgress) {
      message.info('外部备份导入仍在进行中，请等待导入完成');
    } else {
      message.error('重新加载工作区失败，请稍后重试');
    }
  };

  const handleTogglePin = async () => {
    if (!activeNote) {
      return;
    }
    try {
      const updated = await togglePinNote(activeNote.id);
      message.success(updated.pinned ? '已置顶笔记' : '已取消置顶');
    } catch (error: unknown) {
      message.error(error instanceof Error ? error.message : '操作失败');
    }
  };

  const handleDeleteActiveNote = async () => {
    if (!activeNote) {
      return;
    }
    const noteId = activeNote.id;
    try {
      await deleteNote(noteId);
      message.success('已移入回收站');
    } catch (error: unknown) {
      if (error instanceof UnsavedDraftError) {
        modal.confirm({
          title: '存在未保存的修改',
          content: '该笔记自动保存失败，继续删除将丢失未保存草稿。是否放弃修改并删除？',
          okText: '放弃修改并删除',
          okType: 'danger',
          cancelText: '取消',
          onOk: async () => {
            try {
              await deleteNote(noteId, { forceDiscardUnsaved: true });
              message.success('已移入回收站');
            } catch (deleteError: unknown) {
              message.error(deleteError instanceof Error ? deleteError.message : '删除失败');
            }
          },
        });
        return;
      }
      message.error(error instanceof Error ? error.message : '删除失败');
    }
  };

  const moreMenuItems: MenuProps['items'] = activeNote
    ? [
        {
          key: 'pin',
          icon: activeNote.pinned ? <PushpinFilled /> : <PushpinOutlined />,
          label: activeNote.pinned ? '取消置顶' : '置顶笔记',
          disabled: isWorkspaceLocked,
          onClick: () => void handleTogglePin(),
        },
        {
          key: 'move',
          icon: <FolderOutlined />,
          label: '移动到目录...',
          disabled: isWorkspaceLocked,
          onClick: () => setMoveModalOpen(true),
        },
        {
          key: 'source',
          icon: <CodeOutlined />,
          label: sourceViewMode ? '返回所见即所得编辑' : '查看 Markdown 源码',
          onClick: () => void toggleSourceViewMode(),
        },
        {
          key: 'export',
          icon: <DownloadOutlined />,
          label: '导出 Markdown（.md）',
          onClick: handleExportMarkdown,
        },
        {
          type: 'divider',
        },
        {
          key: 'delete',
          icon: <DeleteOutlined />,
          label: '删除笔记（移入回收站）',
          danger: true,
          disabled: isWorkspaceLocked,
          onClick: () => void handleDeleteActiveNote(),
        },
      ]
    : [];

  const cloudStatus = useMemo(
    () => deriveSidePanelCloudStatus(cloudBackupState),
    [cloudBackupState],
  );

  const renderSaveStatus = () => {
    if (externalImportInProgress) {
      return (
        <span className={styles.statusSaving} data-testid="import-sync-status">
          <SyncOutlined spin /> 正在同步外部导入（已锁定写入）...
        </span>
      );
    }

    if (importSyncError !== null) {
      return (
        <span className={styles.statusError} data-testid="import-reload-failed-status">
          <ExclamationCircleOutlined /> 工作区重载失败（已锁定编辑）
        </span>
      );
    }

    if (!activeNote) {
      return <span>本地优先 · 自动保存</span>;
    }

    const localPrefix = cloudStatus !== null ? '本地' : '';

    switch (activeSaveStatus) {
      case 'saving':
        return (
          <span className={styles.statusSaving}>
            <SyncOutlined spin /> 正在保存...
          </span>
        );
      case 'dirty':
        return <span className={styles.statusDirty}>{localPrefix}未保存修改</span>;
      case 'saved':
        return (
          <span className={styles.statusSaved}>
            <CheckCircleOutlined /> {localPrefix}已保存
          </span>
        );
      case 'error':
        return (
          <span className={styles.statusError}>
            <ExclamationCircleOutlined /> {localPrefix}保存失败
          </span>
        );
      default:
        return <span>{localPrefix}已保存</span>;
    }
  };

  const renderCloudBackupStatus = () => {
    if (cloudStatus === null) {
      return null;
    }

    let icon: React.ReactNode;
    let className: string | undefined;
    switch (cloudStatus.kind) {
      case 'backing_up':
        icon = <SyncOutlined spin />;
        className = styles.cloudStatusSyncing;
        break;
      case 'pending':
        icon = <CloudOutlined />;
        className = styles.cloudStatusPending;
        break;
      case 'paused':
        icon = <PauseCircleOutlined />;
        className = styles.cloudStatusPaused;
        break;
      case 'reauth_required':
        icon = <WarningOutlined />;
        className = styles.cloudStatusWarning;
        break;
      case 'conflict':
      case 'failed':
        icon = <ExclamationCircleOutlined />;
        className = styles.cloudStatusError;
        break;
      case 'backed_up':
      default:
        icon = <CloudOutlined />;
        className = styles.cloudStatusOk;
        break;
    }

    const content = (
      <>
        {icon}
        <span>{cloudStatus.label}</span>
      </>
    );

    return (
      <>
        <span className={styles.statusSeparator} aria-hidden="true">
          ·
        </span>
        <Tooltip
          title={
            cloudStatus.actionable
              ? `${cloudStatus.detail}（点击前往设置处理）`
              : cloudStatus.detail
          }
          mouseEnterDelay={0.2}
        >
          {cloudStatus.actionable ? (
            <button
              type="button"
              className={`${styles.cloudStatusBtn} ${className}`}
              onClick={handleOpenOptions}
              data-testid="cloud-backup-status"
              data-cloud-status={cloudStatus.kind}
              aria-label={`云端备份状态：${cloudStatus.label}，前往设置处理`}
            >
              {content}
            </button>
          ) : (
            <span
              className={`${styles.cloudStatusTag} ${className}`}
              data-testid="cloud-backup-status"
              data-cloud-status={cloudStatus.kind}
            >
              {content}
            </span>
          )}
        </Tooltip>
      </>
    );
  };

  const currentCharCount = activeDraft ? activeDraft.content.length : 0;
  const isEditorCopied =
    activeNote !== null && copiedState?.noteId === activeNote.id && copiedState.source === 'editor';

  return (
    <div
      className={styles.shell}
      data-mobile-pane={mobilePane}
      data-has-active-note={activeNote ? 'true' : 'false'}
    >
      <header className={styles.header} data-testid="workspace-header">
        <div className={styles.brand}>
          <BrandMark size={22} />
          <Typography.Title level={4} className={styles.brandTitle}>
            SideMemo
          </Typography.Title>
        </div>

        <Tooltip title="设置" mouseEnterDelay={0.2}>
          <Button
            type="text"
            icon={<SettingOutlined />}
            className={styles.iconBtn}
            aria-label="设置"
            onClick={handleOpenOptions}
            data-testid="open-options-btn"
          />
        </Tooltip>
      </header>

      {externalImportInProgress && (
        <div className={styles.initErrorBanner}>
          <Alert
            type="info"
            showIcon
            data-testid="import-lock-banner"
            title="正在执行外部备份导入，导入完成前已暂时锁定编辑与数据写入"
          />
        </div>
      )}

      {importSyncError !== null && (
        <div className={styles.initErrorBanner}>
          <Alert
            type="error"
            showIcon
            data-testid="import-reload-error-alert"
            title="外部导入后重新加载工作区失败，已保持只读以保护数据"
            description={importSyncError}
            action={
              <Button
                type="primary"
                size="small"
                onClick={() => void handleRetryImportReload()}
                data-testid="retry-import-reload-btn"
              >
                重新加载工作区
              </Button>
            }
          />
        </div>
      )}

      {initError && (
        <div className={styles.initErrorBanner}>
          <Alert
            type="error"
            showIcon
            title={`加载本地笔记失败：${initError}`}
            action={
              <Button size="small" onClick={() => void initialize()}>
                重试
              </Button>
            }
          />
        </div>
      )}

      <main className={styles.workspace} data-testid="workspace-main" data-mobile-pane={mobilePane}>
        <aside className={styles.sidebarPane} data-testid="sidebar-pane">
          <FileTreePanel
            onCopyNote={handleCopyNoteById}
            copiedNoteId={copiedState?.noteId ?? null}
            copiedSource={copiedState?.source ?? null}
          />
        </aside>

        <section className={styles.editorPane} data-testid="editor-pane">
          {loading && !initialized ? (
            <div className={styles.emptyEditor}>
              <Spin size="large" />
              <p className={styles.emptyDesc}>正在加载本地笔记...</p>
            </div>
          ) : activeNote && activeDraft ? (
            <>
              <div className={styles.editorMetaBar} data-testid="editor-nav-bar">
                <div className={styles.editorNavLeft}>
                  <Tooltip title="返回笔记列表" mouseEnterDelay={0.2}>
                    <Button
                      type="text"
                      icon={<ArrowLeftOutlined />}
                      className={`${styles.iconBtn} ${styles.mobileBackBtn}`}
                      aria-label="返回笔记列表"
                      onClick={() => setMobilePane('tree')}
                      data-testid="mobile-back-btn"
                    />
                  </Tooltip>

                  <Tooltip title={activeFolderName} mouseEnterDelay={0.4} placement="bottomLeft">
                    <div className={styles.folderBadge} data-testid="editor-folder-tag">
                      <FolderOutlined className={styles.folderBadgeIcon} aria-hidden="true" />
                      <span className={styles.folderBadgeText}>{activeFolderName}</span>
                    </div>
                  </Tooltip>

                  {activeNote.pinned && (
                    <Tooltip title="已置顶" mouseEnterDelay={0.2}>
                      <span
                        className={styles.pinBadge}
                        data-testid="editor-pin-tag"
                        aria-label="已置顶"
                      >
                        <PushpinFilled />
                      </span>
                    </Tooltip>
                  )}
                </div>

                <div className={styles.editorNavActions}>
                  <Tooltip
                    title={isEditorCopied ? '已复制' : '复制 Markdown 正文'}
                    mouseEnterDelay={0.2}
                  >
                    <Button
                      type="text"
                      icon={isEditorCopied ? <CheckOutlined /> : <CopyOutlined />}
                      className={`${styles.iconBtn} ${isEditorCopied ? styles.iconBtnSuccess : ''}`}
                      aria-label="复制 Markdown 正文"
                      data-testid="editor-copy-btn"
                      data-copied={isEditorCopied ? 'true' : 'false'}
                      onClick={() => void handleCopyActiveMarkdown()}
                    />
                  </Tooltip>

                  <Dropdown
                    menu={{ items: moreMenuItems }}
                    trigger={['click']}
                    placement="bottomRight"
                  >
                    <Tooltip title="更多操作" mouseEnterDelay={0.2}>
                      <Button
                        type="text"
                        icon={<MoreOutlined />}
                        className={styles.iconBtn}
                        aria-label="更多操作"
                        data-testid="note-more-menu-btn"
                      />
                    </Tooltip>
                  </Dropdown>
                </div>
              </div>

              {activeSaveStatus === 'error' && (
                <div className={styles.saveErrorWrap}>
                  <Alert
                    type="error"
                    showIcon
                    data-testid="save-error-alert"
                    title={activeSaveError ?? '自动保存失败，当前草稿仍保留在内存中'}
                    action={
                      <Button
                        type="primary"
                        danger
                        size="small"
                        onClick={() => void handleRetrySave()}
                        data-testid="retry-save-btn"
                      >
                        立即重试
                      </Button>
                    }
                  />
                </div>
              )}

              <div className={styles.editorScrollBody}>
                <input
                  type="text"
                  value={activeDraft.title}
                  maxLength={200}
                  placeholder="无标题笔记"
                  aria-label="笔记标题"
                  className={styles.titleInput}
                  data-testid="note-title-input"
                  disabled={isWorkspaceLocked}
                  readOnly={isWorkspaceLocked}
                  onChange={(event) => {
                    if (!isWorkspaceLocked) {
                      updateActiveDraft({ title: event.target.value });
                    }
                  }}
                />

                <div className={styles.editorHost}>
                  <Suspense
                    fallback={
                      <div className={styles.editorLoading} data-testid="editor-loading-fallback">
                        <Spin />
                        <span>正在加载编辑器...</span>
                      </div>
                    }
                  >
                    <MarkdownEditor
                      key={`${activeNote.id}:${syncGeneration}`}
                      noteId={activeNote.id}
                      value={activeDraft.content}
                      sourceMode={sourceViewMode}
                      readOnly={isWorkspaceLocked}
                      editorHandleRef={editorHandleRef}
                      onChange={handleContentChange}
                      onExitSourceMode={() => void setSourceViewMode(false)}
                      onCopyMarkdown={() => void handleCopyActiveMarkdown()}
                    />
                  </Suspense>
                </div>
              </div>
            </>
          ) : (
            <div className={styles.emptyEditor} data-testid="editor-empty-state">
              <p className={styles.emptyTitle}>开始记录你的想法</p>
              <p className={styles.emptyDesc}>
                选择左侧列表中的笔记，或新建一篇本地 Markdown 笔记。
              </p>
              <Button
                type="primary"
                icon={<FileAddOutlined />}
                disabled={isWorkspaceLocked}
                onClick={() => void handleCreateFirstNote()}
                data-testid="empty-create-note-btn"
              >
                新建笔记
              </Button>
            </div>
          )}
        </section>
      </main>

      <footer className={styles.footer} data-testid="workspace-footer">
        <div className={styles.footerStatus} data-testid="save-status">
          {renderSaveStatus()}
          {activeNote && activeSaveStatus === 'error' && (
            <Button
              type="link"
              danger
              className={styles.footerRetryBtn}
              onClick={() => void handleRetrySave()}
              data-testid="footer-retry-save-btn"
            >
              重试
            </Button>
          )}
          {renderCloudBackupStatus()}
        </div>

        <div className={styles.footerStats}>
          <span data-testid="note-count-stat">共 {notes.length} 篇笔记</span>
          {activeNote && <span data-testid="char-count-stat">{currentCharCount} 字</span>}
        </div>
      </footer>

      {moveModalOpen && activeNote && (
        <MoveNoteModal
          note={activeNote}
          folders={folders}
          onCancel={() => setMoveModalOpen(false)}
          onSubmit={async (folderId) => {
            await moveNote(activeNote.id, folderId);
            setMoveModalOpen(false);
            message.success('已移动笔记');
          }}
        />
      )}
    </div>
  );
}
