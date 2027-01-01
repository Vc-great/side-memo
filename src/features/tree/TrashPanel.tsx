import { ArrowLeftOutlined, DeleteOutlined, RollbackOutlined } from '@ant-design/icons';
import { Button, Modal, Popconfirm, Tooltip } from 'antd';
import { useState } from 'react';
import { formatDateTime, formatNumber, t } from '@/i18n';
import type { Note } from '@/schemas/notes';
import styles from './TrashPanel.module.css';

export interface TrashPanelProps {
  trashedNotes: readonly Note[];
  writeLocked?: boolean;
  onBackToTree: () => void;
  onRestore: (noteId: string) => Promise<void>;
  onHardDelete: (noteId: string) => Promise<void>;
  onEmptyTrash: () => Promise<void>;
}

function formatDeletedAt(iso: string | null): string {
  if (iso === null) {
    return t('tree.trash.unknownTime');
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return formatDateTime(date, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function TrashPanel({
  trashedNotes,
  writeLocked = false,
  onBackToTree,
  onRestore,
  onHardDelete,
  onEmptyTrash,
}: TrashPanelProps) {
  const [confirmEmptyOpen, setConfirmEmptyOpen] = useState(false);
  const [emptying, setEmptying] = useState(false);

  const handleEmptyTrash = async () => {
    setEmptying(true);
    try {
      await onEmptyTrash();
      setConfirmEmptyOpen(false);
    } finally {
      setEmptying(false);
    }
  };

  return (
    <div className={styles.container} data-testid="trash-panel">
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <Tooltip title={t('tree.trash.back')} mouseEnterDelay={0.2}>
            <Button
              type="text"
              icon={<ArrowLeftOutlined />}
              className={styles.backIconBtn}
              aria-label={t('tree.trash.back')}
              onClick={onBackToTree}
              data-testid="trash-back-btn"
            />
          </Tooltip>
          <h2 className={styles.title}>{t('tree.trash.title')}</h2>
          <span className={styles.countBadge}>({trashedNotes.length})</span>
        </div>

        <Button
          danger
          disabled={trashedNotes.length === 0 || writeLocked}
          icon={<DeleteOutlined />}
          onClick={() => setConfirmEmptyOpen(true)}
          data-testid="empty-trash-btn"
        >
          {t('tree.trash.emptyAction')}
        </Button>
      </div>

      {trashedNotes.length === 0 ? (
        <div className={styles.emptyState} data-testid="trash-empty-state">
          {t('tree.trash.emptyState')}
        </div>
      ) : (
        <div className={styles.list}>
          {trashedNotes.map((note) => {
            const titleLabel = note.title.trim().length > 0 ? note.title : t('tree.untitledNote');
            return (
              <div key={note.id} className={styles.item} data-testid={`trash-item-${note.id}`}>
                <div className={styles.itemHeader}>
                  <div className={styles.itemTitle} title={titleLabel}>
                    {titleLabel}
                  </div>
                  <div className={styles.itemMeta}>
                    {t('tree.trash.deletedAt', [formatDeletedAt(note.deletedAt)])}
                  </div>
                </div>
                <div className={styles.itemActions}>
                  <Button
                    icon={<RollbackOutlined />}
                    disabled={writeLocked}
                    onClick={() => void onRestore(note.id)}
                    data-testid="trash-restore-btn"
                  >
                    {t('tree.trash.restore')}
                  </Button>
                  <Popconfirm
                    title={t('tree.trash.hardDeleteTitle')}
                    description={t('tree.trash.hardDeleteDesc')}
                    okText={t('tree.trash.hardDelete')}
                    cancelText={t('tree.cancel')}
                    disabled={writeLocked}
                    okButtonProps={{ danger: true }}
                    onConfirm={() => void onHardDelete(note.id)}
                  >
                    <Button
                      danger
                      disabled={writeLocked}
                      icon={<DeleteOutlined />}
                      data-testid="trash-hard-delete-btn"
                    >
                      {t('tree.trash.hardDelete')}
                    </Button>
                  </Popconfirm>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {confirmEmptyOpen && (
        <Modal
          open
          title={t('tree.trash.emptyAction')}
          okText={t('tree.trash.emptyOk')}
          cancelText={t('tree.cancel')}
          okButtonProps={{ danger: true }}
          confirmLoading={emptying}
          onCancel={() => setConfirmEmptyOpen(false)}
          onOk={() => void handleEmptyTrash()}
        >
          <p style={{ margin: 0 }}>
            {t(
              trashedNotes.length === 1
                ? 'tree.trash.emptyConfirmOne'
                : 'tree.trash.emptyConfirmOther',
              [formatNumber(trashedNotes.length)],
            )}
          </p>
        </Modal>
      )}
    </div>
  );
}
