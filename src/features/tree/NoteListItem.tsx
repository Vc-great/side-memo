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
import { t } from '@/i18n';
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
  const titleLabel = displayTitle.trim().length > 0 ? displayTitle : t('tree.untitledNote');

  const menuItems: MenuProps['items'] = [
    {
      key: 'pin',
      icon: note.pinned ? <PushpinFilled /> : <PushpinOutlined />,
      label: note.pinned ? t('tree.note.unpin') : t('tree.note.pin'),
      disabled: writeLocked,
      onClick: () => onTogglePin(note.id),
    },
    {
      key: 'move',
      icon: <FolderOutlined />,
      label: t('tree.note.move'),
      disabled: writeLocked,
      onClick: () => onRequestMove(note),
    },
    {
      key: 'rename',
      icon: <EditOutlined />,
      label: t('tree.note.rename'),
      disabled: writeLocked,
      onClick: () => onRequestRename(note),
    },
    {
      type: 'divider',
    },
    {
      key: 'delete',
      icon: <DeleteOutlined />,
      label: t('tree.note.delete'),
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
            <PushpinFilled className={styles.pinIcon} aria-label={t('sidepanel.pinned')} />
          ) : (
            <FileTextOutlined className={styles.noteIcon} aria-hidden="true" />
          )}
          <span className={styles.titleText}>{titleLabel}</span>
          {saveStatus === 'error' && (
            <span
              className={styles.statusDotError}
              title={t('tree.note.saveFailed')}
              aria-label={t('tree.note.saveFailed')}
            />
          )}
          {(saveStatus === 'dirty' || saveStatus === 'saving') && (
            <span
              className={styles.statusDotDirty}
              title={t('tree.note.unsaved')}
              aria-label={t('tree.note.unsaved')}
            />
          )}
        </button>
      </Tooltip>

      <div className={styles.rowActions}>
        <Tooltip
          title={isCopied ? t('sidepanel.copied') : t('sidepanel.copyMarkdown')}
          mouseEnterDelay={0.2}
        >
          <Button
            type="text"
            size="small"
            icon={isCopied ? <CheckOutlined /> : <CopyOutlined />}
            className={`${styles.actionIconBtn} ${isCopied ? styles.actionIconBtnSuccess : ''}`}
            aria-label={t('tree.note.copyAria', [titleLabel])}
            data-testid={`note-copy-${note.id}`}
            data-copied={isCopied ? 'true' : 'false'}
            onClick={(event) => {
              event.stopPropagation();
              onCopy(note.id);
            }}
          />
        </Tooltip>

        <Dropdown menu={{ items: menuItems }} trigger={['click']} placement="bottomRight">
          <Tooltip title={t('sidepanel.moreActions')} mouseEnterDelay={0.3}>
            <Button
              type="text"
              size="small"
              icon={<MoreOutlined />}
              className={`${styles.actionIconBtn} ${styles.menuBtn}`}
              aria-label={t('tree.note.moreAria', [titleLabel])}
              data-testid={`note-menu-${note.id}`}
            />
          </Tooltip>
        </Dropdown>
      </div>
    </div>
  );
}
