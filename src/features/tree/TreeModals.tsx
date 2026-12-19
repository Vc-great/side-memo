import { Alert, Input, Modal, Radio, Select } from 'antd';
import { useState } from 'react';
import type { FolderDeleteNoteAction } from '@/repositories/folderRepository';
import type { Folder, Note } from '@/schemas/notes';
import styles from './TreeModals.module.css';

const ROOT_SELECT_VALUE = '__SIDEMEMO_ROOT__';

export interface FolderNameModalProps {
  mode: 'create' | 'rename';
  initialName?: string;
  onCancel: () => void;
  onSubmit: (name: string) => Promise<void>;
}

export function FolderNameModal({
  mode,
  initialName = '',
  onCancel,
  onSubmit,
}: FolderNameModalProps) {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleConfirm = async () => {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setError('文件夹名称不能为空');
      return;
    }
    if (trimmed.length > 100) {
      setError('文件夹名称不能超过 100 个字符');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(trimmed);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '操作失败，请重试');
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open
      title={mode === 'create' ? '新建文件夹' : '重命名文件夹'}
      okText="确定"
      cancelText="取消"
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={() => void handleConfirm()}
    >
      <div className={styles.fieldGroup}>
        <Input
          autoFocus
          value={name}
          maxLength={100}
          placeholder="请输入文件夹名称"
          data-testid="folder-name-input"
          onChange={(event) => {
            setName(event.target.value);
            if (error !== null) {
              setError(null);
            }
          }}
          onPressEnter={() => void handleConfirm()}
        />
        <p className={styles.helperText}>文件夹仅支持一级目录结构，最多 100 个字符。</p>
        {error && (
          <p className={styles.errorText} role="alert" data-testid="folder-name-error">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

export interface RenameNoteModalProps {
  note: Note;
  initialTitle: string;
  onCancel: () => void;
  onSubmit: (title: string) => Promise<void>;
}

export function RenameNoteModal({ initialTitle, onCancel, onSubmit }: RenameNoteModalProps) {
  const [title, setTitle] = useState(initialTitle);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleConfirm = async () => {
    if (title.length > 200) {
      setError('笔记标题不能超过 200 个字符');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(title);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '重命名失败，请重试');
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open
      title="重命名笔记"
      okText="确定"
      cancelText="取消"
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={() => void handleConfirm()}
    >
      <div className={styles.fieldGroup}>
        <Input
          autoFocus
          value={title}
          maxLength={200}
          placeholder="无标题笔记"
          data-testid="rename-note-input"
          onChange={(event) => {
            setTitle(event.target.value);
            if (error !== null) {
              setError(null);
            }
          }}
          onPressEnter={() => void handleConfirm()}
        />
        <p className={styles.helperText}>留空将显示为「无标题笔记」，最多 200 个字符。</p>
        {error && (
          <p className={styles.errorText} role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

export interface MoveNoteModalProps {
  note: Note;
  folders: readonly Folder[];
  onCancel: () => void;
  onSubmit: (folderId: string | null) => Promise<void>;
}

export function MoveNoteModal({ note, folders, onCancel, onSubmit }: MoveNoteModalProps) {
  const [selectedValue, setSelectedValue] = useState<string>(note.folderId ?? ROOT_SELECT_VALUE);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const options = [
    { value: ROOT_SELECT_VALUE, label: '根目录' },
    ...folders.map((folder) => ({
      value: folder.id,
      label: folder.name,
    })),
  ];

  const handleConfirm = async () => {
    const targetFolderId = selectedValue === ROOT_SELECT_VALUE ? null : selectedValue;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(targetFolderId);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '移动笔记失败，请重试');
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open
      title="移动笔记到目录"
      okText="移动"
      cancelText="取消"
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={() => void handleConfirm()}
    >
      <div className={styles.fieldGroup}>
        <p className={styles.helperText}>
          选择「{note.title.trim() || '无标题笔记'}」的新位置（移动后保留原有笔记 ID）：
        </p>
        <Select
          value={selectedValue}
          options={options}
          className={styles.selectFull}
          data-testid="move-note-select"
          onChange={(value: string) => setSelectedValue(value)}
        />
        {error && (
          <p className={styles.errorText} role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

export interface DeleteFolderModalProps {
  folder: Folder;
  childNoteCount: number;
  onCancel: () => void;
  onConfirm: (noteAction: FolderDeleteNoteAction) => Promise<void>;
}

export function DeleteFolderModal({
  folder,
  childNoteCount,
  onCancel,
  onConfirm,
}: DeleteFolderModalProps) {
  const [noteAction, setNoteAction] = useState<FolderDeleteNoteAction>('move-to-root');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleConfirm = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(childNoteCount > 0 ? noteAction : 'move-to-root');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '删除目录失败，请重试');
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open
      title="删除目录"
      okText="删除目录"
      cancelText="取消"
      okButtonProps={{ danger: true }}
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={() => void handleConfirm()}
    >
      <div className={styles.fieldGroup} data-testid="delete-folder-modal-body">
        {childNoteCount > 0 ? (
          <>
            <Alert
              type="warning"
              showIcon
              title={`目录「${folder.name}」内包含 ${childNoteCount} 篇笔记，请选择这些笔记的处理方式：`}
            />
            <Radio.Group
              value={noteAction}
              onChange={(event) => setNoteAction(event.target.value as FolderDeleteNoteAction)}
              className={styles.radioGroup}
              data-testid="delete-folder-action-group"
            >
              <Radio value="move-to-root" className={styles.radioOption}>
                将目录内笔记移动到根目录（默认，推荐）
              </Radio>
              <Radio value="move-to-trash" className={styles.radioOption}>
                连同目录内笔记一并移入回收站
              </Radio>
            </Radio.Group>
          </>
        ) : (
          <p className={styles.helperText}>确定删除空目录「{folder.name}」吗？</p>
        )}
        {error && (
          <p className={styles.errorText} role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
