export const NOTES_STORAGE_NAMESPACE = 'sidememo:v1:';
export const FOLDERS_KEY_PREFIX = `${NOTES_STORAGE_NAMESPACE}folders:`;
export const NOTES_KEY_PREFIX = `${NOTES_STORAGE_NAMESPACE}notes:`;
export const META_KEY = `${NOTES_STORAGE_NAMESPACE}meta:schema`;
export const IMPORT_SYNC_KEY = `${NOTES_STORAGE_NAMESPACE}meta:import-sync`;
export const IMPORT_LOCK_KEY = `${NOTES_STORAGE_NAMESPACE}meta:import-lock`;
export const REPLACE_RECOVERY_KEY = `${NOTES_STORAGE_NAMESPACE}meta:replace-recovery`;
export const PREFS_KEY = `${NOTES_STORAGE_NAMESPACE}prefs:workspace`;

export function buildFolderStorageKey(id: string): string {
  return `${FOLDERS_KEY_PREFIX}${id}`;
}

export function buildNoteStorageKey(id: string): string {
  return `${NOTES_KEY_PREFIX}${id}`;
}
