import {
  CheckOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  FileTextOutlined,
  FolderOutlined,
  MoreOutlined,
  PushpinFilled,
  PushpinOutlined,
} from '@ant-design/icons';
import { Button, Dropdown, Tooltip, type MenuProps } from 'antd';
import type { SaveStatus } from '@/features/autosave/autosaveCoordinator';
import type { Note } from '@/schemas/notes';
import styles from './NoteListItem.module.css';

export interface NoteListItemProps {
  note: Note;
  displayTitle: string;
  isActive: boolean;
  isCopied?: boolean;
  indented?: boolean;
  writeLocked?: boolean;
  saveStatus?: SaveStatus;
  onSelect: (noteId: string) => void;
  onCopy: (noteId: string) => void;
  onTogglePin: (noteId: string) => void;
  onRequestMove: (note: Note) => void;
  onRequestRename: (note: Note) => void;
  onDelete: (noteId: string) => void;
}

export function NoteListItem({
  note,
  displayTitle,
  isActive,
  isCopied = false,
  indented = false,
  writeLocked = false,
  saveStatus,
  onSelect,
  onCopy,
  onTogglePin,
  onRequestMove,
  onRequestRename,
  onDelete,
}: NoteListItemProps) {
  const titleLabel = displayTitle.trim().length > 0 ? displayTitle : '无标题笔记';

  const menuItems: MenuProps['items'] = [
    {
      key: 'pin',
      icon: note.pinned ? <PushpinFilled /> : <PushpinOutlined />,
      label: note.pinned ? '取消置顶' : '置顶',
      disabled: writeLocked,
      onClick: () => onTogglePin(note.id),
    },
    {
      key: 'move',
      icon: <FolderOutlined />,
      label: '移动到...',
      disabled: writeLocked,
      onClick: () => onRequestMove(note),
    },
    {
      key: 'rename',
      icon: <EditOutlined />,
      label: '重命名',
      disabled: writeLocked,
      onClick: () => onRequestRename(note),
    },
    {
      type: 'divider',
    },
    {
      key: 'delete',
      icon: <DeleteOutlined />,
      label: '删除',
      danger: true,
      disabled: writeLocked,
      onClick: () => onDelete(note.id),
    },
  ];

  const rowClassName = [
    styles.row,
    isActive ? styles.rowActive : '',
    indented ? styles.indented : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={rowClassName}
      data-testid={`note-item-${note.id}`}
      data-note-id={note.id}
      data-active={isActive ? 'true' : 'false'}
    >
      <Tooltip title={titleLabel} mouseEnterDelay={0.5} placement="topLeft">
        <button
          type="button"
          className={styles.selectBtn}
          onClick={() => onSelect(note.id)}
          aria-current={isActive ? 'page' : undefined}
        >
          {note.pinned ? (
            <PushpinFilled className={styles.pinIcon} aria-label="已置顶" />
          ) : (
            <FileTextOutlined className={styles.noteIcon} aria-hidden="true" />
          )}
          <span className={styles.titleText}>{titleLabel}</span>
          {saveStatus === 'error' && (
            <span className={styles.statusDotError} title="保存失败" aria-label="保存失败" />
          )}
          {(saveStatus === 'dirty' || saveStatus === 'saving') && (
            <span className={styles.statusDotDirty} title="未保存修改" aria-label="未保存修改" />
          )}
        </button>
      </Tooltip>

      <div className={styles.rowActions}>
        <Tooltip title={isCopied ? '已复制' : '复制 Markdown 正文'} mouseEnterDelay={0.2}>
          <Button
            type="text"
            size="small"
            icon={isCopied ? <CheckOutlined /> : <CopyOutlined />}
            className={`${styles.actionIconBtn} ${isCopied ? styles.actionIconBtnSuccess : ''}`}
            aria-label={`复制 Markdown：${titleLabel}`}
            data-testid={`note-copy-${note.id}`}
            data-copied={isCopied ? 'true' : 'false'}
            onClick={(event) => {
              event.stopPropagation();
              onCopy(note.id);
            }}
          />
        </Tooltip>

        <Dropdown menu={{ items: menuItems }} trigger={['click']} placement="bottomRight">
          <Tooltip title="更多操作" mouseEnterDelay={0.3}>
            <Button
              type="text"
              size="small"
              icon={<MoreOutlined />}
              className={`${styles.actionIconBtn} ${styles.menuBtn}`}
              aria-label={`更多操作：${titleLabel}`}
              data-testid={`note-menu-${note.id}`}
            />
          </Tooltip>
        </Dropdown>
      </div>
    </div>
  );
}
