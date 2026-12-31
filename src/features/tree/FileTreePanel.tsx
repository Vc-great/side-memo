import {
  CheckOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownOutlined,
  EditOutlined,
  FileAddOutlined,
  FolderAddOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  MoreOutlined,
  RightOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { App as AntdApp, Badge, Button, Dropdown, Input, Tag, Tooltip, type MenuProps } from 'antd';
import { useMemo, useState } from 'react';
import { formatNumber, t } from '@/i18n';
import { NoteListItem } from '@/features/tree/NoteListItem';
import { TrashPanel } from '@/features/tree/TrashPanel';
import {
  DeleteFolderModal,
  FolderNameModal,
  MoveNoteModal,
  RenameNoteModal,
} from '@/features/tree/TreeModals';
import type { FolderDeleteNoteAction } from '@/repositories/folderRepository';
import type { Folder, Note } from '@/schemas/notes';
import { searchNotes, UnsavedDraftError, useWorkspaceStore } from '@/stores/workspaceStore';
import { copyMarkdownToClipboard } from '@/utils/clipboard';
import styles from './FileTreePanel.module.css';

type FolderModalState = { mode: 'create' } | { mode: 'rename'; folder: Folder } | null;

export interface FileTreePanelProps {
  onCopyNote?: (noteId: string, source: 'tree' | 'search') => Promise<void>;
  copiedNoteId?: string | null;
  copiedSource?: 'tree' | 'search' | 'editor' | null;
}

export function FileTreePanel({
  onCopyNote,
  copiedNoteId = null,
  copiedSource = null,
}: FileTreePanelProps) {
  const { message, modal } = AntdApp.useApp();

  const folders = useWorkspaceStore((state) => state.folders);
  const notes = useWorkspaceStore((state) => state.notes);
  const trashedNotes = useWorkspaceStore((state) => state.trashedNotes);
  const activeNoteId = useWorkspaceStore((state) => state.activeNoteId);
  const drafts = useWorkspaceStore((state) => state.drafts);
  const saveStatusByNoteId = useWorkspaceStore((state) => state.saveStatusByNoteId);
  const expandedFolderIds = useWorkspaceStore((state) => state.expandedFolderIds);
  const searchQuery = useWorkspaceStore((state) => state.searchQuery);
  const sidebarView = useWorkspaceStore((state) => state.sidebarView);
  const externalImportInProgress = useWorkspaceStore((state) => state.externalImportInProgress);
  const importSyncError = useWorkspaceStore((state) => state.importSyncError);
  const isWriteLocked = externalImportInProgress || importSyncError !== null;

  const createFolder = useWorkspaceStore((state) => state.createFolder);
  const renameFolder = useWorkspaceStore((state) => state.renameFolder);
  const deleteFolder = useWorkspaceStore((state) => state.deleteFolder);
  const toggleFolderExpanded = useWorkspaceStore((state) => state.toggleFolderExpanded);
  const createNote = useWorkspaceStore((state) => state.createNote);
  const selectNote = useWorkspaceStore((state) => state.selectNote);
  const renameNote = useWorkspaceStore((state) => state.renameNote);
  const moveNote = useWorkspaceStore((state) => state.moveNote);
  const togglePinNote = useWorkspaceStore((state) => state.togglePinNote);
  const deleteNote = useWorkspaceStore((state) => state.deleteNote);
  const restoreNote = useWorkspaceStore((state) => state.restoreNote);
  const hardDeleteNote = useWorkspaceStore((state) => state.hardDeleteNote);
  const emptyTrash = useWorkspaceStore((state) => state.emptyTrash);
  const setSearchQuery = useWorkspaceStore((state) => state.setSearchQuery);
  const setSidebarView = useWorkspaceStore((state) => state.setSidebarView);

  const [folderModal, setFolderModal] = useState<FolderModalState>(null);
  const [deleteTargetFolder, setDeleteTargetFolder] = useState<Folder | null>(null);
  const [renameTargetNote, setRenameTargetNote] = useState<Note | null>(null);
  const [moveTargetNote, setMoveTargetNote] = useState<Note | null>(null);

  const isSearching = searchQuery.trim().length > 0;

  const notesByFolderId = useMemo(() => {
    const grouped = new Map<string, Note[]>();
    for (const folder of folders) {
      grouped.set(folder.id, []);
    }
    for (const note of notes) {
      if (note.folderId !== null) {
        const list = grouped.get(note.folderId);
        if (list) {
          list.push(note);
        }
      }
    }
    return grouped;
  }, [folders, notes]);

  const rootNotes = useMemo(() => {
    const activeFolderIds = new Set(folders.map((folder) => folder.id));
    return notes.filter((note) => note.folderId === null || !activeFolderIds.has(note.folderId));
  }, [folders, notes]);

  const searchResults = useMemo(
    () => (isSearching ? searchNotes(notes, folders, searchQuery, drafts) : []),
    [isSearching, notes, folders, searchQuery, drafts],
  );

  const handleCopyNote = async (noteId: string, source: 'tree' | 'search') => {
    if (onCopyNote) {
      await onCopyNote(noteId, source);
      return;
    }
    const targetNote = notes.find((item) => item.id === noteId);
    if (!targetNote) {
      return;
    }
    const markdown = drafts[noteId]?.content ?? targetNote.content;
    const result = await copyMarkdownToClipboard(markdown);
    if (result.ok) {
      message.success(t('sidepanel.toast.copySuccess'));
    } else {
      message.error(result.error ?? t('sidepanel.toast.copyFailed'));
    }
  };

  const handleCreateNote = async (folderId: string | null = null) => {
    try {
      await createNote(folderId);
    } catch (error: unknown) {
      if (error instanceof UnsavedDraftError) {
        modal.confirm({
          title: t('tree.dialog.saveFailedTitle'),
          content: t('tree.dialog.createContent'),
          okText: t('tree.dialog.createOk'),
          cancelText: t('tree.dialog.stay'),
          onOk: async () => {
            try {
              await createNote(folderId, { forceSwitchOnSaveError: true });
            } catch (createError: unknown) {
              message.error(
                createError instanceof Error
                  ? createError.message
                  : t('sidepanel.toast.createFailed'),
              );
            }
          },
        });
        return;
      }
      message.error(error instanceof Error ? error.message : t('sidepanel.toast.createFailed'));
    }
  };

  const handleSelectNote = async (noteId: string) => {
    try {
      await selectNote(noteId);
    } catch (error: unknown) {
      if (error instanceof UnsavedDraftError) {
        modal.confirm({
          title: t('tree.dialog.saveFailedTitle'),
          content: t('tree.dialog.switchContent'),
          okText: t('tree.dialog.switchOk'),
          cancelText: t('tree.dialog.stay'),
          onOk: async () => {
            try {
              await selectNote(noteId, { forceSwitchOnSaveError: true });
            } catch (selectError: unknown) {
              message.error(
                selectError instanceof Error ? selectError.message : t('tree.toast.switchFailed'),
              );
            }
          },
        });
        return;
      }
      message.error(error instanceof Error ? error.message : t('tree.toast.switchFailed'));
    }
  };

  const handleFolderModalSubmit = async (name: string) => {
    if (!folderModal) {
      return;
    }
    if (folderModal.mode === 'create') {
      await createFolder(name);
      message.success(t('tree.toast.folderCreated', [name]));
    } else {
      await renameFolder(folderModal.folder.id, name);
      message.success(t('tree.toast.folderRenamed', [name]));
    }
    setFolderModal(null);
  };

  const handleDeleteFolderConfirm = async (noteAction: FolderDeleteNoteAction) => {
    if (!deleteTargetFolder) {
      return;
    }
    const targetFolder = deleteTargetFolder;
    const folderName = targetFolder.name;
    try {
      await deleteFolder(targetFolder.id, noteAction);
      setDeleteTargetFolder(null);
      message.success(
        noteAction === 'move-to-trash'
          ? t('tree.toast.folderDeletedWithNotes', [folderName])
          : t('tree.toast.folderDeleted', [folderName]),
      );
    } catch (error: unknown) {
      if (error instanceof UnsavedDraftError) {
        setDeleteTargetFolder(null);
        modal.confirm({
          title: t('tree.dialog.folderUnsavedTitle'),
          content: t('tree.dialog.folderUnsavedContent'),
          okText: t('tree.dialog.discardDelete'),
          okType: 'danger',
          cancelText: t('tree.cancel'),
          onOk: async () => {
            try {
              await deleteFolder(targetFolder.id, noteAction, { forceDiscardUnsaved: true });
              message.success(
                noteAction === 'move-to-trash'
                  ? t('tree.toast.folderDeletedWithNotes', [folderName])
                  : t('tree.toast.folderDeleted', [folderName]),
              );
            } catch (deleteError: unknown) {
              message.error(
                deleteError instanceof Error
                  ? deleteError.message
                  : t('tree.toast.deleteFolderFailed'),
              );
            }
          },
        });
        return;
      }
      throw error;
    }
  };

  const handleRenameNoteSubmit = async (title: string) => {
    if (!renameTargetNote) {
      return;
    }
    await renameNote(renameTargetNote.id, title);
    setRenameTargetNote(null);
    message.success(t('tree.toast.noteRenamed'));
  };

  const handleMoveNoteSubmit = async (folderId: string | null) => {
    if (!moveTargetNote) {
      return;
    }
    await moveNote(moveTargetNote.id, folderId);
    setMoveTargetNote(null);
    message.success(t('sidepanel.toast.moved'));
  };

  const handleTogglePin = async (noteId: string) => {
    try {
      const updated = await togglePinNote(noteId);
      message.success(updated.pinned ? t('sidepanel.toast.pinned') : t('sidepanel.toast.unpinned'));
    } catch (error: unknown) {
      message.error(error instanceof Error ? error.message : t('sidepanel.toast.operationFailed'));
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    try {
      await deleteNote(noteId);
      message.success(t('sidepanel.toast.trashed'));
    } catch (error: unknown) {
      if (error instanceof UnsavedDraftError) {
        modal.confirm({
          title: t('tree.dialog.unsavedTitle'),
          content: t('tree.dialog.unsavedDeleteContent'),
          okText: t('tree.dialog.discardDelete'),
          okType: 'danger',
          cancelText: t('tree.cancel'),
          onOk: async () => {
            try {
              await deleteNote(noteId, { forceDiscardUnsaved: true });
              message.success(t('sidepanel.toast.trashed'));
            } catch (deleteError: unknown) {
              message.error(
                deleteError instanceof Error
                  ? deleteError.message
                  : t('tree.toast.deleteNoteFailed'),
              );
            }
          },
        });
        return;
      }
      message.error(error instanceof Error ? error.message : t('tree.toast.deleteNoteFailed'));
    }
  };

  const handleRestoreNote = async (noteId: string) => {
    try {
      await restoreNote(noteId);
      message.success(t('tree.toast.restored'));
    } catch (error: unknown) {
      message.error(error instanceof Error ? error.message : t('tree.toast.restoreFailed'));
    }
  };

  const handleHardDeleteNote = async (noteId: string) => {
    try {
      await hardDeleteNote(noteId);
      message.success(t('tree.toast.hardDeleted'));
    } catch (error: unknown) {
      message.error(error instanceof Error ? error.message : t('tree.toast.hardDeleteFailed'));
    }
  };

  const handleEmptyTrash = async () => {
    try {
      await emptyTrash();
      message.success(t('tree.toast.trashEmptied'));
    } catch (error: unknown) {
      message.error(error instanceof Error ? error.message : t('tree.toast.emptyTrashFailed'));
    }
  };

  const buildFolderMenuItems = (folder: Folder): MenuProps['items'] => [
    {
      key: 'rename-folder',
      icon: <EditOutlined />,
      label: t('tree.folder.rename'),
      disabled: isWriteLocked,
      onClick: () => setFolderModal({ mode: 'rename', folder }),
    },
    {
      type: 'divider',
    },
    {
      key: 'delete-folder',
      icon: <DeleteOutlined />,
      label: t('tree.folder.delete'),
      danger: true,
      disabled: isWriteLocked,
      onClick: () => setDeleteTargetFolder(folder),
    },
  ];

  const getDisplayTitle = (note: Note): string => {
    const draft = drafts[note.id];
    return draft !== undefined ? draft.title : note.title;
  };

  const deleteFolderChildCount = deleteTargetFolder
    ? (notesByFolderId.get(deleteTargetFolder.id)?.length ?? 0)
    : 0;

  return (
    <div className={styles.panel} data-testid="file-tree-panel">
      <div className={styles.toolbar} data-testid="file-tree-toolbar">
        <Input
          value={searchQuery}
          allowClear
          prefix={<SearchOutlined />}
          placeholder={t('tree.search.placeholder')}
          aria-label={t('tree.search.ariaLabel')}
          className={styles.searchInput}
          data-testid="global-search-input"
          onChange={(event) => {
            setSearchQuery(event.target.value);
            if (sidebarView === 'trash' && event.target.value.trim().length > 0) {
              setSidebarView('tree');
            }
          }}
        />

        <div className={styles.toolbarActions}>
          <Tooltip title={t('tree.toolbar.newNote')} mouseEnterDelay={0.2}>
            <Button
              type="text"
              icon={<FileAddOutlined />}
              className={`${styles.toolbarIconBtn} ${styles.newNoteIconBtn}`}
              aria-label={t('tree.toolbar.newNote')}
              disabled={isWriteLocked}
              onClick={() => void handleCreateNote(null)}
              data-testid="new-note-btn"
            />
          </Tooltip>

          <Tooltip title={t('tree.toolbar.newFolder')} mouseEnterDelay={0.2}>
            <Button
              type="text"
              icon={<FolderAddOutlined />}
              className={styles.toolbarIconBtn}
              aria-label={t('tree.toolbar.newFolder')}
              disabled={isWriteLocked}
              onClick={() => setFolderModal({ mode: 'create' })}
              data-testid="new-folder-btn"
            />
          </Tooltip>

          <Badge count={trashedNotes.length} size="small" offset={[-3, 4]}>
            <Tooltip title={t('tree.toolbar.trash')} mouseEnterDelay={0.2}>
              <Button
                type="text"
                icon={<DeleteOutlined />}
                className={`${styles.toolbarIconBtn} ${
                  sidebarView === 'trash' ? styles.toolbarIconBtnActive : ''
                }`}
                aria-label={t('tree.toolbar.trash')}
                aria-pressed={sidebarView === 'trash'}
                data-testid="trash-toggle-btn"
                onClick={() => setSidebarView(sidebarView === 'trash' ? 'tree' : 'trash')}
              />
            </Tooltip>
          </Badge>
        </div>
      </div>

      <div className={styles.body}>
        {sidebarView === 'trash' ? (
          <TrashPanel
            trashedNotes={trashedNotes}
            writeLocked={isWriteLocked}
            onBackToTree={() => setSidebarView('tree')}
            onRestore={handleRestoreNote}
            onHardDelete={handleHardDeleteNote}
            onEmptyTrash={handleEmptyTrash}
          />
        ) : isSearching ? (
          <div data-testid="search-results-container">
            <div className={styles.searchHeader}>
              {t(searchResults.length === 1 ? 'tree.search.foundOne' : 'tree.search.foundOther', [
                formatNumber(searchResults.length),
              ])}
            </div>
            {searchResults.length === 0 ? (
              <div className={styles.emptyWorkspace} data-testid="search-empty-state">
                {t('tree.search.empty', [searchQuery.trim()])}
              </div>
            ) : (
              <div className={styles.searchList}>
                {searchResults.map((result) => {
                  const titleLabel =
                    result.note.title.trim().length > 0
                      ? result.note.title
                      : t('tree.untitledNote');
                  const isActive = activeNoteId === result.note.id;
                  const isSearchCopied =
                    copiedNoteId === result.note.id && copiedSource === 'search';

                  return (
                    <div
                      key={result.note.id}
                      className={`${styles.searchItem} ${isActive ? styles.searchItemActive : ''}`}
                      data-testid="search-result-item"
                      data-note-id={result.note.id}
                    >
                      <button
                        type="button"
                        className={styles.searchItemSelectBtn}
                        onClick={() => void handleSelectNote(result.note.id)}
                      >
                        <div className={styles.searchItemTop}>
                          <Tooltip title={titleLabel} mouseEnterDelay={0.5} placement="topLeft">
                            <span className={styles.searchItemTitle}>{titleLabel}</span>
                          </Tooltip>
                          <Tag
                            className={styles.searchFolderTag}
                            data-testid="search-result-folder"
                          >
                            {result.folderName}
                          </Tag>
                        </div>
                        <span className={styles.searchSnippet} data-testid="search-result-snippet">
                          {result.snippet}
                        </span>
                      </button>

                      <Tooltip
                        title={isSearchCopied ? t('sidepanel.copied') : t('sidepanel.copyMarkdown')}
                        mouseEnterDelay={0.2}
                      >
                        <Button
                          type="text"
                          size="small"
                          icon={isSearchCopied ? <CheckOutlined /> : <CopyOutlined />}
                          className={`${styles.searchCopyBtn} ${
                            isSearchCopied ? styles.searchCopyBtnSuccess : ''
                          }`}
                          aria-label={t('tree.note.copyAria', [titleLabel])}
                          data-testid={`search-copy-${result.note.id}`}
                          data-copied={isSearchCopied ? 'true' : 'false'}
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleCopyNote(result.note.id, 'search');
                          }}
                        />
                      </Tooltip>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : folders.length === 0 && notes.length === 0 ? (
          <div className={styles.emptyWorkspace} data-testid="tree-empty-state">
            <span>{t('tree.empty.workspace')}</span>
            <Button
              type="primary"
              disabled={isWriteLocked}
              onClick={() => void handleCreateNote(null)}
            >
              {t('tree.empty.createFirst')}
            </Button>
          </div>
        ) : (
          <div className={styles.treeList} data-testid="file-tree-list">
            {folders.map((folder) => {
              const isExpanded = expandedFolderIds.includes(folder.id);
              const folderNotes = notesByFolderId.get(folder.id) ?? [];

              return (
                <div
                  key={folder.id}
                  className={styles.folderGroup}
                  data-testid={`folder-row-${folder.id}`}
                >
                  <div className={styles.folderRow}>
                    <Tooltip title={folder.name} mouseEnterDelay={0.5} placement="topLeft">
                      <button
                        type="button"
                        className={styles.folderToggleBtn}
                        aria-expanded={isExpanded}
                        data-testid={`folder-toggle-${folder.id}`}
                        onClick={() => void toggleFolderExpanded(folder.id)}
                      >
                        {isExpanded ? (
                          <DownOutlined className={styles.chevron} />
                        ) : (
                          <RightOutlined className={styles.chevron} />
                        )}
                        {isExpanded ? (
                          <FolderOpenOutlined className={styles.folderIcon} />
                        ) : (
                          <FolderOutlined className={styles.folderIcon} />
                        )}
                        <span className={styles.folderName}>{folder.name}</span>
                        <span className={styles.folderCount}>{folderNotes.length}</span>
                      </button>
                    </Tooltip>

                    <div className={styles.folderActions}>
                      <Tooltip title={t('tree.folder.newNoteHere')} mouseEnterDelay={0.2}>
                        <Button
                          type="text"
                          size="small"
                          icon={<FileAddOutlined />}
                          className={styles.folderActionBtn}
                          aria-label={t('tree.folder.newNoteAria', [folder.name])}
                          disabled={isWriteLocked}
                          data-testid={`folder-new-note-${folder.id}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleCreateNote(folder.id);
                          }}
                        />
                      </Tooltip>

                      <Dropdown
                        menu={{ items: buildFolderMenuItems(folder) }}
                        trigger={['click']}
                        placement="bottomRight"
                      >
                        <Tooltip title={t('sidepanel.moreActions')} mouseEnterDelay={0.3}>
                          <Button
                            type="text"
                            size="small"
                            icon={<MoreOutlined />}
                            className={`${styles.folderActionBtn} ${styles.folderMenuBtn}`}
                            aria-label={t('tree.folder.menuAria', [folder.name])}
                            data-testid={`folder-menu-${folder.id}`}
                          />
                        </Tooltip>
                      </Dropdown>
                    </div>
                  </div>

                  {isExpanded && (
                    <div
                      className={styles.folderChildren}
                      data-testid={`folder-children-${folder.id}`}
                    >
                      {folderNotes.length === 0 ? (
                        <div className={styles.folderEmpty}>{t('tree.empty.folder')}</div>
                      ) : (
                        folderNotes.map((note) => (
                          <NoteListItem
                            key={note.id}
                            note={note}
                            displayTitle={getDisplayTitle(note)}
                            isActive={activeNoteId === note.id}
                            isCopied={copiedNoteId === note.id && copiedSource === 'tree'}
                            indented
                            writeLocked={isWriteLocked}
                            saveStatus={saveStatusByNoteId[note.id]}
                            onSelect={(id) => void handleSelectNote(id)}
                            onCopy={(id) => void handleCopyNote(id, 'tree')}
                            onTogglePin={(id) => void handleTogglePin(id)}
                            onRequestMove={(target) => setMoveTargetNote(target)}
                            onRequestRename={(target) => setRenameTargetNote(target)}
                            onDelete={(id) => void handleDeleteNote(id)}
                          />
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {rootNotes.length > 0 && (
              <div className={styles.rootNotesGroup} data-testid="root-notes-section">
                {rootNotes.map((note) => (
                  <NoteListItem
                    key={note.id}
                    note={note}
                    displayTitle={getDisplayTitle(note)}
                    isActive={activeNoteId === note.id}
                    isCopied={copiedNoteId === note.id && copiedSource === 'tree'}
                    writeLocked={isWriteLocked}
                    saveStatus={saveStatusByNoteId[note.id]}
                    onSelect={(id) => void handleSelectNote(id)}
                    onCopy={(id) => void handleCopyNote(id, 'tree')}
                    onTogglePin={(id) => void handleTogglePin(id)}
                    onRequestMove={(target) => setMoveTargetNote(target)}
                    onRequestRename={(target) => setRenameTargetNote(target)}
                    onDelete={(id) => void handleDeleteNote(id)}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {folderModal !== null && (
        <FolderNameModal
          mode={folderModal.mode}
          initialName={folderModal.mode === 'rename' ? folderModal.folder.name : ''}
          onCancel={() => setFolderModal(null)}
          onSubmit={handleFolderModalSubmit}
        />
      )}

      {deleteTargetFolder !== null && (
        <DeleteFolderModal
          folder={deleteTargetFolder}
          childNoteCount={deleteFolderChildCount}
          onCancel={() => setDeleteTargetFolder(null)}
          onConfirm={handleDeleteFolderConfirm}
        />
      )}

      {renameTargetNote !== null && (
        <RenameNoteModal
          note={renameTargetNote}
          initialTitle={getDisplayTitle(renameTargetNote)}
          onCancel={() => setRenameTargetNote(null)}
          onSubmit={handleRenameNoteSubmit}
        />
      )}

      {moveTargetNote !== null && (
        <MoveNoteModal
          note={moveTargetNote}
          folders={folders}
          onCancel={() => setMoveTargetNote(null)}
          onSubmit={handleMoveNoteSubmit}
        />
      )}
    </div>
  );
}
