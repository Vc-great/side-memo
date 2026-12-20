import { ArrowLeftOutlined, DeleteOutlined, RollbackOutlined } from '@ant-design/icons';
import { Button, Modal, Popconfirm, Tooltip } from 'antd';
import { useState } from 'react';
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
    return '未知时间';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString('zh-CN', {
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
          <Tooltip title="返回文件树" mouseEnterDelay={0.2}>
            <Button
              type="text"
              icon={<ArrowLeftOutlined />}
              className={styles.backIconBtn}
              aria-label="返回文件树"
              onClick={onBackToTree}
              data-testid="trash-back-btn"
            />
          </Tooltip>
          <h2 className={styles.title}>回收站</h2>
          <span className={styles.countBadge}>({trashedNotes.length})</span>
        </div>

        <Button
          danger
          disabled={trashedNotes.length === 0 || writeLocked}
          icon={<DeleteOutlined />}
          onClick={() => setConfirmEmptyOpen(true)}
          data-testid="empty-trash-btn"
        >
          清空回收站
        </Button>
      </div>

      {trashedNotes.length === 0 ? (
        <div className={styles.emptyState} data-testid="trash-empty-state">
          回收站为空，已删除的笔记会暂存在这里。
        </div>
      ) : (
        <div className={styles.list}>
          {trashedNotes.map((note) => {
            const titleLabel = note.title.trim().length > 0 ? note.title : '无标题笔记';
            return (
              <div key={note.id} className={styles.item} data-testid={`trash-item-${note.id}`}>
                <div className={styles.itemHeader}>
                  <div className={styles.itemTitle} title={titleLabel}>
                    {titleLabel}
                  </div>
                  <div className={styles.itemMeta}>删除于 {formatDeletedAt(note.deletedAt)}</div>
                </div>
                <div className={styles.itemActions}>
                  <Button
                    icon={<RollbackOutlined />}
                    disabled={writeLocked}
                    onClick={() => void onRestore(note.id)}
                    data-testid="trash-restore-btn"
                  >
                    恢复
                  </Button>
                  <Popconfirm
                    title="彻底删除这条笔记？"
                    description="彻底删除后将无法恢复。"
                    okText="彻底删除"
                    cancelText="取消"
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
                      彻底删除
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
          title="清空回收站"
          okText="确认清空"
          cancelText="取消"
          okButtonProps={{ danger: true }}
          confirmLoading={emptying}
          onCancel={() => setConfirmEmptyOpen(false)}
          onOk={() => void handleEmptyTrash()}
        >
          <p style={{ margin: 0 }}>
            确定永久清空回收站中的 {trashedNotes.length} 篇笔记吗？此操作无法撤销。
          </p>
        </Modal>
      )}
    </div>
  );
}
