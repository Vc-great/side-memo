import { Alert, Input, Modal, Radio, Select } from 'antd';
import { useState } from 'react';
import { formatNumber, t } from '@/i18n';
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
      setError(t('tree.modal.folder.emptyError'));
      return;
    }
    if (trimmed.length > 100) {
      setError(t('tree.modal.folder.tooLongError'));
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(trimmed);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('tree.modal.folder.failed'));
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open
      title={
        mode === 'create' ? t('tree.modal.folder.createTitle') : t('tree.modal.folder.renameTitle')
      }
      okText={t('tree.modal.ok')}
      cancelText={t('tree.cancel')}
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={() => void handleConfirm()}
    >
      <div className={styles.fieldGroup}>
        <Input
          autoFocus
          value={name}
          maxLength={100}
          placeholder={t('tree.modal.folder.placeholder')}
          data-testid="folder-name-input"
          onChange={(event) => {
            setName(event.target.value);
            if (error !== null) {
              setError(null);
            }
          }}
          onPressEnter={() => void handleConfirm()}
        />
        <p className={styles.helperText}>{t('tree.modal.folder.helper')}</p>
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
      setError(t('tree.modal.rename.tooLongError'));
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(title);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('tree.modal.rename.failed'));
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open
      title={t('tree.modal.rename.title')}
      okText={t('tree.modal.ok')}
      cancelText={t('tree.cancel')}
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={() => void handleConfirm()}
    >
      <div className={styles.fieldGroup}>
        <Input
          autoFocus
          value={title}
          maxLength={200}
          placeholder={t('tree.untitledNote')}
          data-testid="rename-note-input"
          onChange={(event) => {
            setTitle(event.target.value);
            if (error !== null) {
              setError(null);
            }
          }}
          onPressEnter={() => void handleConfirm()}
        />
        <p className={styles.helperText}>
          {t('tree.modal.rename.helper', [t('tree.untitledNote')])}
        </p>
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
    { value: ROOT_SELECT_VALUE, label: t('tree.rootFolder') },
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
      setError(err instanceof Error ? err.message : t('tree.modal.move.failed'));
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open
      title={t('tree.modal.move.title')}
      okText={t('tree.modal.move.ok')}
      cancelText={t('tree.cancel')}
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={() => void handleConfirm()}
    >
      <div className={styles.fieldGroup}>
        <p className={styles.helperText}>
          {t('tree.modal.move.desc', [note.title.trim() || t('tree.untitledNote')])}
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
      setError(err instanceof Error ? err.message : t('tree.modal.deleteFolder.failed'));
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open
      title={t('tree.modal.deleteFolder.title')}
      okText={t('tree.modal.deleteFolder.ok')}
      cancelText={t('tree.cancel')}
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
              title={t(
                childNoteCount === 1
                  ? 'tree.modal.deleteFolder.withNotesOne'
                  : 'tree.modal.deleteFolder.withNotesOther',
                [folder.name, formatNumber(childNoteCount)],
              )}
            />
            <Radio.Group
              value={noteAction}
              onChange={(event) => setNoteAction(event.target.value as FolderDeleteNoteAction)}
              className={styles.radioGroup}
              data-testid="delete-folder-action-group"
            >
              <Radio value="move-to-root" className={styles.radioOption}>
                {t('tree.modal.deleteFolder.toRoot')}
              </Radio>
              <Radio value="move-to-trash" className={styles.radioOption}>
                {t('tree.modal.deleteFolder.toTrash')}
              </Radio>
            </Radio.Group>
          </>
        ) : (
          <p className={styles.helperText}>{t('tree.modal.deleteFolder.empty', [folder.name])}</p>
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
