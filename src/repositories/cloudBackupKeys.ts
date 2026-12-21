import { NOTES_STORAGE_NAMESPACE } from '@/repositories/notesStorageKeys';

export const CLOUD_BACKUP_NAMESPACE = `${NOTES_STORAGE_NAMESPACE}cloud:` as const;
export const CLOUD_DEVICE_ID_KEY = `${CLOUD_BACKUP_NAMESPACE}device-id` as const;
export const DROPBOX_SESSION_KEY = `${CLOUD_BACKUP_NAMESPACE}dropbox:session` as const;
export const DROPBOX_STATE_KEY = `${CLOUD_BACKUP_NAMESPACE}dropbox:state` as const;
export const CLOUD_BACKUP_LOCK_KEY = `${CLOUD_BACKUP_NAMESPACE}backup-lock` as const;
