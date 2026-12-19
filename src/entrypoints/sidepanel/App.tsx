import {
  ArrowLeftOutlined,
  CheckCircleOutlined,
  CodeOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  ExclamationCircleOutlined,
  FileAddOutlined,
  FolderOutlined,
  MoreOutlined,
  PushpinFilled,
  PushpinOutlined,
  SettingOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App as AntdApp,
  Button,
  Dropdown,
  Spin,
  Tag,
  Typography,
  type MenuProps,
} from 'antd';
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { browser } from 'wxt/browser';
import { BrandMark } from '@/components/BrandMark';
import { FileTreePanel } from '@/features/tree/FileTreePanel';
import { MoveNoteModal } from '@/features/tree/TreeModals';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { exportNoteAsMarkdown } from '@/utils/exportFile';
import styles from './App.module.css';

const MarkdownEditor = lazy(() => import('@/features/editor/MarkdownEditor'));

export default function App() {
  const { message } = AntdApp.useApp();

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

  const initialize = useWorkspaceStore((state) => state.initialize);
  const createNote = useWorkspaceStore((state) => state.createNote);
  const updateActiveDraft = useWorkspaceStore((state) => state.updateActiveDraft);
  const flushAllNotes = useWorkspaceStore((state) => state.flushAllNotes);
  const retrySaveActiveNote = useWorkspaceStore((state) => state.retrySaveActiveNote);
  const moveNote = useWorkspaceStore((state) => state.moveNote);
  const togglePinNote = useWorkspaceStore((state) => state.togglePinNote);
  const deleteNote = useWorkspaceStore((state) => state.deleteNote);
  const setMobilePane = useWorkspaceStore((state) => state.setMobilePane);
  const setSourceViewMode = useWorkspaceStore((state) => state.setSourceViewMode);
  const toggleSourceViewMode = useWorkspaceStore((state) => state.toggleSourceViewMode);

  const [moveModalOpen, setMoveModalOpen] = useState(false);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushAllNotes();
      }
    };
    const handlePageHide = () => {
      void flushAllNotes();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [flushAllNotes]);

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

  const handleCopyMarkdown = useCallback(async () => {
    if (!activeDraft) {
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(activeDraft.content);
        message.success('已复制 Markdown 内容');
      } else {
        message.warning('当前环境不支持直接写入剪贴板');
      }
    } catch {
      message.error('复制失败，请手动选择内容复制');
    }
  }, [activeDraft, message]);

  const handleExportMarkdown = useCallback(() => {
    if (!activeDraft) {
      return;
    }
    exportNoteAsMarkdown({ title: activeDraft.title, content: activeDraft.content });
    message.success('已导出 Markdown 文件');
  }, [activeDraft, message]);

  const handleRetrySave = async () => {
    const ok = await retrySaveActiveNote();
    if (ok) {
      message.success('重新保存成功');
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
    try {
      await deleteNote(activeNote.id);
      message.success('已移入回收站');
    } catch (error: unknown) {
      message.error(error instanceof Error ? error.message : '删除失败');
    }
  };

  const moreMenuItems: MenuProps['items'] = activeNote
    ? [
        {
          key: 'pin',
          icon: activeNote.pinned ? <PushpinFilled /> : <PushpinOutlined />,
          label: activeNote.pinned ? '取消置顶' : '置顶笔记',
          onClick: () => void handleTogglePin(),
        },
        {
          key: 'move',
          icon: <FolderOutlined />,
          label: '移动到目录...',
          onClick: () => setMoveModalOpen(true),
        },
        {
          key: 'source',
          icon: <CodeOutlined />,
          label: sourceViewMode ? '返回所见即所得编辑' : '查看 Markdown 源码',
          onClick: () => void toggleSourceViewMode(),
        },
        {
          key: 'copy',
          icon: <CopyOutlined />,
          label: '复制 Markdown',
          onClick: () => void handleCopyMarkdown(),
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
          onClick: () => void handleDeleteActiveNote(),
        },
      ]
    : [];

  const renderSaveStatus = () => {
    if (!activeNote) {
      return <span>本地优先 · 自动保存</span>;
    }

    switch (activeSaveStatus) {
      case 'saving':
        return (
          <span className={styles.statusSaving}>
            <SyncOutlined spin /> 正在保存...
          </span>
        );
      case 'dirty':
        return <span className={styles.statusDirty}>未保存修改</span>;
      case 'saved':
        return (
          <span className={styles.statusSaved}>
            <CheckCircleOutlined /> 已保存
          </span>
        );
      case 'error':
        return (
          <span className={styles.statusError}>
            <ExclamationCircleOutlined /> 保存失败
          </span>
        );
      default:
        return <span>已保存</span>;
    }
  };

  const currentCharCount = activeDraft ? activeDraft.content.length : 0;

  return (
    <div className={styles.shell}>
      <header className={styles.header} data-mobile-pane={mobilePane}>
        <div className={styles.headerLeft}>
          {mobilePane === 'editor' && (
            <Button
              type="text"
              icon={<ArrowLeftOutlined />}
              className={styles.mobileBackBtn}
              onClick={() => setMobilePane('tree')}
              data-testid="mobile-back-btn"
            >
              返回列表
            </Button>
          )}
          <div className={styles.brand}>
            <BrandMark size={24} />
            <Typography.Title level={4} className={styles.brandTitle}>
              SideMemo
            </Typography.Title>
          </div>
        </div>

        <Button
          icon={<SettingOutlined />}
          onClick={handleOpenOptions}
          data-testid="open-options-btn"
        >
          设置
        </Button>
      </header>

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
          <FileTreePanel />
        </aside>

        <section className={styles.editorPane} data-testid="editor-pane">
          {loading && !initialized ? (
            <div className={styles.emptyEditor}>
              <Spin size="large" />
              <p className={styles.emptyDesc}>正在加载本地笔记...</p>
            </div>
          ) : activeNote && activeDraft ? (
            <>
              <div className={styles.editorMetaBar}>
                <div className={styles.metaTags}>
                  <Tag
                    icon={<FolderOutlined />}
                    className={styles.metaTag}
                    data-testid="editor-folder-tag"
                  >
                    {activeFolderName}
                  </Tag>
                  {activeNote.pinned && (
                    <Tag
                      color="blue"
                      icon={<PushpinFilled />}
                      className={styles.metaTag}
                      data-testid="editor-pin-tag"
                    >
                      已置顶
                    </Tag>
                  )}
                </div>

                <Dropdown
                  menu={{ items: moreMenuItems }}
                  trigger={['click']}
                  placement="bottomRight"
                >
                  <Button icon={<MoreOutlined />} data-testid="note-more-menu-btn">
                    更多
                  </Button>
                </Dropdown>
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
                  onChange={(event) => updateActiveDraft({ title: event.target.value })}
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
                      key={activeNote.id}
                      noteId={activeNote.id}
                      value={activeDraft.content}
                      sourceMode={sourceViewMode}
                      onChange={handleContentChange}
                      onExitSourceMode={() => void setSourceViewMode(false)}
                      onCopyMarkdown={() => void handleCopyMarkdown()}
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
