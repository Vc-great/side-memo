import {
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
import { App as AntdApp, Badge, Button, Dropdown, Input, Tag, type MenuProps } from 'antd';
import { useMemo, useState } from 'react';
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
import { searchNotes, useWorkspaceStore } from '@/stores/workspaceStore';
import styles from './FileTreePanel.module.css';

type FolderModalState = { mode: 'create' } | { mode: 'rename'; folder: Folder } | null;

export function FileTreePanel() {
  const { message } = AntdApp.useApp();

  const folders = useWorkspaceStore((state) => state.folders);
  const notes = useWorkspaceStore((state) => state.notes);
  const trashedNotes = useWorkspaceStore((state) => state.trashedNotes);
  const activeNoteId = useWorkspaceStore((state) => state.activeNoteId);
  const drafts = useWorkspaceStore((state) => state.drafts);
  const saveStatusByNoteId = useWorkspaceStore((state) => state.saveStatusByNoteId);
  const expandedFolderIds = useWorkspaceStore((state) => state.expandedFolderIds);
  const searchQuery = useWorkspaceStore((state) => state.searchQuery);
  const sidebarView = useWorkspaceStore((state) => state.sidebarView);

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

  const handleCreateNote = async (folderId: string | null = null) => {
    try {
      await createNote(folderId);
    } catch (error: unknown) {
      message.error(error instanceof Error ? error.message : '新建笔记失败');
    }
  };

  const handleFolderModalSubmit = async (name: string) => {
    if (!folderModal) {
      return;
    }
    if (folderModal.mode === 'create') {
      await createFolder(name);
      message.success(`已创建目录「${name}」`);
    } else {
      await renameFolder(folderModal.folder.id, name);
      message.success(`已重命名为「${name}」`);
    }
    setFolderModal(null);
  };

  const handleDeleteFolderConfirm = async (noteAction: FolderDeleteNoteAction) => {
    if (!deleteTargetFolder) {
      return;
    }
    const folderName = deleteTargetFolder.name;
    await deleteFolder(deleteTargetFolder.id, noteAction);
    setDeleteTargetFolder(null);
    message.success(
      noteAction === 'move-to-trash'
        ? `已删除目录「${folderName}」并将目录内笔记移入回收站`
        : `已删除目录「${folderName}」`,
    );
  };

  const handleRenameNoteSubmit = async (title: string) => {
    if (!renameTargetNote) {
      return;
    }
    await renameNote(renameTargetNote.id, title);
    setRenameTargetNote(null);
    message.success('已更新笔记标题');
  };

  const handleMoveNoteSubmit = async (folderId: string | null) => {
    if (!moveTargetNote) {
      return;
    }
    await moveNote(moveTargetNote.id, folderId);
    setMoveTargetNote(null);
    message.success('已移动笔记');
  };

  const handleTogglePin = async (noteId: string) => {
    try {
      const updated = await togglePinNote(noteId);
      message.success(updated.pinned ? '已置顶笔记' : '已取消置顶');
    } catch (error: unknown) {
      message.error(error instanceof Error ? error.message : '操作失败');
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    try {
      await deleteNote(noteId);
      message.success('已移入回收站');
    } catch (error: unknown) {
      message.error(error instanceof Error ? error.message : '删除笔记失败');
    }
  };

  const handleRestoreNote = async (noteId: string) => {
    try {
      await restoreNote(noteId);
      message.success('已从回收站恢复笔记');
    } catch (error: unknown) {
      message.error(error instanceof Error ? error.message : '恢复笔记失败');
    }
  };

  const handleHardDeleteNote = async (noteId: string) => {
    try {
      await hardDeleteNote(noteId);
      message.success('已彻底删除笔记');
    } catch (error: unknown) {
      message.error(error instanceof Error ? error.message : '彻底删除失败');
    }
  };

  const handleEmptyTrash = async () => {
    try {
      await emptyTrash();
      message.success('已清空回收站');
    } catch (error: unknown) {
      message.error(error instanceof Error ? error.message : '清空回收站失败');
    }
  };

  const buildFolderMenuItems = (folder: Folder): MenuProps['items'] => [
    {
      key: 'new-note-in-folder',
      icon: <FileAddOutlined />,
      label: '在此目录新建笔记',
      onClick: () => void handleCreateNote(folder.id),
    },
    {
      key: 'rename-folder',
      icon: <EditOutlined />,
      label: '重命名',
      onClick: () => setFolderModal({ mode: 'rename', folder }),
    },
    {
      type: 'divider',
    },
    {
      key: 'delete-folder',
      icon: <DeleteOutlined />,
      label: '删除目录',
      danger: true,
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
      <div className={styles.toolbar}>
        <Input
          value={searchQuery}
          allowClear
          prefix={<SearchOutlined />}
          placeholder="搜索笔记标题或正文..."
          data-testid="global-search-input"
          onChange={(event) => {
            setSearchQuery(event.target.value);
            if (sidebarView === 'trash' && event.target.value.trim().length > 0) {
              setSidebarView('tree');
            }
          }}
        />

        <div className={styles.actionRow}>
          <Button
            type="primary"
            icon={<FileAddOutlined />}
            className={styles.primaryActionBtn}
            onClick={() => void handleCreateNote(null)}
            data-testid="new-note-btn"
          >
            新建笔记
          </Button>
          <Button
            icon={<FolderAddOutlined />}
            onClick={() => setFolderModal({ mode: 'create' })}
            data-testid="new-folder-btn"
          >
            新建文件夹
          </Button>
          <Badge count={trashedNotes.length} size="small" offset={[-4, 4]}>
            <Button
              type={sidebarView === 'trash' ? 'primary' : 'default'}
              ghost={sidebarView === 'trash'}
              icon={<DeleteOutlined />}
              className={styles.trashBtn}
              aria-label="回收站"
              title="回收站"
              data-testid="trash-toggle-btn"
              onClick={() => setSidebarView(sidebarView === 'trash' ? 'tree' : 'trash')}
            >
              回收站
            </Button>
          </Badge>
        </div>
      </div>

      <div className={styles.body}>
        {sidebarView === 'trash' ? (
          <TrashPanel
            trashedNotes={trashedNotes}
            onBackToTree={() => setSidebarView('tree')}
            onRestore={handleRestoreNote}
            onHardDelete={handleHardDeleteNote}
            onEmptyTrash={handleEmptyTrash}
          />
        ) : isSearching ? (
          <div data-testid="search-results-container">
            <div className={styles.searchHeader}>找到 {searchResults.length} 篇匹配笔记</div>
            {searchResults.length === 0 ? (
              <div className={styles.emptyWorkspace} data-testid="search-empty-state">
                未找到包含「{searchQuery.trim()}」的笔记
              </div>
            ) : (
              <div className={styles.searchList}>
                {searchResults.map((result) => {
                  const titleLabel =
                    result.note.title.trim().length > 0 ? result.note.title : '无标题笔记';
                  const isActive = activeNoteId === result.note.id;
                  return (
                    <button
                      key={result.note.id}
                      type="button"
                      className={`${styles.searchItem} ${isActive ? styles.searchItemActive : ''}`}
                      data-testid="search-result-item"
                      onClick={() => void selectNote(result.note.id)}
                    >
                      <div className={styles.searchItemTop}>
                        <span className={styles.searchItemTitle} title={titleLabel}>
                          {titleLabel}
                        </span>
                        <Tag className={styles.searchFolderTag} data-testid="search-result-folder">
                          {result.folderName}
                        </Tag>
                      </div>
                      <p className={styles.searchSnippet} data-testid="search-result-snippet">
                        {result.snippet}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : folders.length === 0 && notes.length === 0 ? (
          <div className={styles.emptyWorkspace} data-testid="tree-empty-state">
            <span>还没有任何笔记或目录</span>
            <Button type="primary" onClick={() => void handleCreateNote(null)}>
              新建第一篇笔记
            </Button>
          </div>
        ) : (
          <div className={styles.treeSections} data-testid="file-tree-list">
            {folders.length > 0 && (
              <div className={styles.section}>
                <div className={styles.sectionHeader}>
                  <span>文件夹</span>
                  <span>{folders.length}</span>
                </div>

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
                          <span className={styles.folderName} title={folder.name}>
                            {folder.name}
                          </span>
                          <span className={styles.folderCount}>{folderNotes.length}</span>
                        </button>

                        <Dropdown
                          menu={{ items: buildFolderMenuItems(folder) }}
                          trigger={['click']}
                          placement="bottomRight"
                        >
                          <Button
                            type="text"
                            size="small"
                            icon={<MoreOutlined />}
                            className={styles.folderMenuBtn}
                            aria-label={`目录操作：${folder.name}`}
                            data-testid={`folder-menu-${folder.id}`}
                          />
                        </Dropdown>
                      </div>

                      {isExpanded && (
                        <div
                          className={styles.folderChildren}
                          data-testid={`folder-children-${folder.id}`}
                        >
                          {folderNotes.length === 0 ? (
                            <div className={styles.folderEmpty}>暂无笔记</div>
                          ) : (
                            folderNotes.map((note) => (
                              <NoteListItem
                                key={note.id}
                                note={note}
                                displayTitle={getDisplayTitle(note)}
                                isActive={activeNoteId === note.id}
                                indented
                                saveStatus={saveStatusByNoteId[note.id]}
                                onSelect={(id) => void selectNote(id)}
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
              </div>
            )}

            <div className={styles.section} data-testid="root-notes-section">
              <div className={styles.sectionHeader}>
                <span>根目录笔记</span>
                <span>{rootNotes.length}</span>
              </div>

              {rootNotes.length === 0 ? (
                <div className={styles.folderEmpty}>根目录暂无笔记</div>
              ) : (
                rootNotes.map((note) => (
                  <NoteListItem
                    key={note.id}
                    note={note}
                    displayTitle={getDisplayTitle(note)}
                    isActive={activeNoteId === note.id}
                    saveStatus={saveStatusByNoteId[note.id]}
                    onSelect={(id) => void selectNote(id)}
                    onTogglePin={(id) => void handleTogglePin(id)}
                    onRequestMove={(target) => setMoveTargetNote(target)}
                    onRequestRename={(target) => setRenameTargetNote(target)}
                    onDelete={(id) => void handleDeleteNote(id)}
                  />
                ))
              )}
            </div>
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
