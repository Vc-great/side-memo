import { t } from '@/i18n';
import { createFolderRepository } from '@/repositories/folderRepository';
import { createNoteRepository } from '@/repositories/noteRepository';
import {
  buildFolderStorageKey,
  buildNoteStorageKey,
  FOLDERS_KEY_PREFIX,
  NOTES_KEY_PREFIX,
  REPLACE_RECOVERY_KEY,
} from '@/repositories/notesStorageKeys';
import { chromeLocalStorageClient } from '@/repositories/storageClient';
import { createWorkspacePrefsRepository } from '@/repositories/workspacePrefsRepository';
import {
  BackupPayloadSchema,
  FolderSchema,
  NoteSchema,
  SCHEMA_VERSION,
  type BackupPayload,
  type Folder,
  type Note,
} from '@/schemas/notes';
import type { StorageClient } from '@/types/storage';

export type BackupImportMode = 'merge' | 'replace';

export type BackupValidationErrorCode =
  'INVALID_JSON' | 'INVALID_SCHEMA' | 'DUPLICATE_FOLDER_ID' | 'DUPLICATE_NOTE_ID';

export type BackupImportErrorCode =
  | 'SNAPSHOT_FAILED'
  | 'PENDING_RECOVERY'
  | 'WRITE_FAILED'
  | 'CLEANUP_FAILED'
  | 'VERIFICATION_FAILED'
  | 'ROLLBACK_FAILED';

export type ReplaceRecoveryPhase = 'writing' | 'cleaning' | 'rollback-failed';

export interface ReplaceImportRecoveryRecord {
  importId: string;
  schemaVersion: typeof SCHEMA_VERSION;
  phase: ReplaceRecoveryPhase;
  createdAt: string;
  updatedAt: string;
  previousEntries: Record<string, unknown>;
  newlyAddedKeys: string[];
  expectedTargetKeys: string[];
  lastError: string | null;
}

export interface ReplaceImportRecoverySummary {
  importId: string;
  phase: ReplaceRecoveryPhase;
  createdAt: string;
  updatedAt: string;
  folderCount: number;
  noteCount: number;
  lastError: string | null;
}

export interface ReplaceRecoveryResult {
  restoredFolders: number;
  restoredNotes: number;
  removedExtraKeys: number;
}

export class BackupValidationError extends Error {
  readonly code: BackupValidationErrorCode;
  readonly issues: string[];

  constructor(code: BackupValidationErrorCode, message: string, issues: string[] = []) {
    super(message);
    this.name = 'BackupValidationError';
    this.code = code;
    this.issues = issues;
  }
}

export class BackupImportError extends Error {
  readonly code: BackupImportErrorCode;
  readonly recovered: boolean;
  readonly snapshotPreserved: boolean;

  constructor(
    code: BackupImportErrorCode,
    message: string,
    recovered: boolean,
    snapshotPreserved = false,
  ) {
    super(message);
    this.name = 'BackupImportError';
    this.code = code;
    this.recovered = recovered;
    this.snapshotPreserved = snapshotPreserved;
  }
}

export interface BackupPreview {
  folderCount: number;
  trashedFolderCount: number;
  activeNoteCount: number;
  trashedNoteCount: number;
  orphanFolderRefsNormalized: number;
  payload: BackupPayload;
}

export interface BackupImportResult {
  mode: BackupImportMode;
  importedFolders: number;
  importedNotes: number;
  skippedFolders: number;
  skippedNotes: number;
  orphanFolderRefsNormalized: number;
}

export interface BackupImportOptions {
  importId?: string;
}

export interface BackupRepository {
  exportBackup(): Promise<BackupPayload>;
  parseAndValidateBackup(rawJson: string): BackupPreview;
  importBackup(
    payload: BackupPayload,
    mode: BackupImportMode,
    options?: BackupImportOptions,
  ): Promise<BackupImportResult>;
  getPendingReplaceRecovery(): Promise<ReplaceImportRecoverySummary | null>;
  recoverInterruptedReplaceImport(): Promise<ReplaceRecoveryResult>;
  exportPendingReplaceRecoveryBackup(): Promise<BackupPayload | null>;
  dismissPendingReplaceRecovery(): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isReplaceRecoveryPhase(value: unknown): value is ReplaceRecoveryPhase {
  return value === 'writing' || value === 'cleaning' || value === 'rollback-failed';
}

function compareIsoTimestamps(a: string, b: string): number {
  const timeA = Date.parse(a);
  const timeB = Date.parse(b);
  if (timeA !== timeB) {
    return timeA - timeB;
  }
  return a.localeCompare(b);
}

function normalizeAndValidatePayload(candidate: unknown): BackupPreview {
  const parsed = BackupPayloadSchema.safeParse(candidate);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : 'root';
      return `${path}: ${issue.message}`;
    });
    throw new BackupValidationError(
      'INVALID_SCHEMA',
      t('backup.repo.validationFailed', [issues[0] ?? t('backup.repo.invalidStructure')]),
      issues,
    );
  }

  const folderMap = new Map<string, Folder>();
  for (const folder of parsed.data.folders) {
    if (folderMap.has(folder.id)) {
      throw new BackupValidationError(
        'DUPLICATE_FOLDER_ID',
        t('backup.repo.duplicateFolder', [folder.id]),
      );
    }
    folderMap.set(folder.id, folder);
  }

  const seenNoteIds = new Set<string>();
  let orphanFolderRefsNormalized = 0;
  const normalizedNotes: Note[] = [];

  for (const note of parsed.data.notes) {
    if (seenNoteIds.has(note.id)) {
      throw new BackupValidationError(
        'DUPLICATE_NOTE_ID',
        t('backup.repo.duplicateNote', [note.id]),
      );
    }
    seenNoteIds.add(note.id);

    if (note.folderId !== null) {
      const targetFolder = folderMap.get(note.folderId);
      const isMissing = targetFolder === undefined;
      const isActiveNotePointingToDeletedFolder =
        note.deletedAt === null && targetFolder !== undefined && targetFolder.deletedAt !== null;

      if (isMissing || isActiveNotePointingToDeletedFolder) {
        orphanFolderRefsNormalized += 1;
        normalizedNotes.push({ ...note, folderId: null });
        continue;
      }
    }

    normalizedNotes.push(note);
  }

  const normalizedPayload: BackupPayload = {
    ...parsed.data,
    notes: normalizedNotes,
  };

  let folderCount = 0;
  let trashedFolderCount = 0;
  for (const folder of normalizedPayload.folders) {
    if (folder.deletedAt === null) {
      folderCount += 1;
    } else {
      trashedFolderCount += 1;
    }
  }

  let activeNoteCount = 0;
  let trashedNoteCount = 0;
  for (const note of normalizedPayload.notes) {
    if (note.deletedAt === null) {
      activeNoteCount += 1;
    } else {
      trashedNoteCount += 1;
    }
  }

  return {
    folderCount,
    trashedFolderCount,
    activeNoteCount,
    trashedNoteCount,
    orphanFolderRefsNormalized,
    payload: normalizedPayload,
  };
}

function isManagedBackupKey(key: string): boolean {
  return key.startsWith(FOLDERS_KEY_PREFIX) || key.startsWith(NOTES_KEY_PREFIX);
}

function getErrorReason(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message.trim()
    : fallback;
}

function areValuesDeepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a !== typeof b || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    return a.every((item, index) => areValuesDeepEqual(item, b[index]));
  }
  if (isRecord(a) && isRecord(b)) {
    const keysA = Object.keys(a).filter((key) => a[key] !== undefined);
    const keysB = Object.keys(b).filter((key) => b[key] !== undefined);
    if (keysA.length !== keysB.length) {
      return false;
    }
    for (const key of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, key)) {
        return false;
      }
      if (!areValuesDeepEqual(a[key], b[key])) {
        return false;
      }
    }
    return true;
  }
  return false;
}

function areManagedSnapshotsEqual(
  actual: Record<string, unknown>,
  expected: Record<string, unknown>,
): boolean {
  const actualKeys = Object.keys(actual).filter(isManagedBackupKey);
  const expectedKeys = Object.keys(expected).filter(isManagedBackupKey);
  if (actualKeys.length !== expectedKeys.length) {
    return false;
  }
  for (const key of expectedKeys) {
    if (!Object.prototype.hasOwnProperty.call(actual, key)) {
      return false;
    }
    if (!areValuesDeepEqual(actual[key], expected[key])) {
      return false;
    }
  }
  return true;
}

function parseReplaceRecoveryRecord(raw: unknown): ReplaceImportRecoveryRecord | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (
    typeof raw.importId !== 'string' ||
    raw.schemaVersion !== SCHEMA_VERSION ||
    !isReplaceRecoveryPhase(raw.phase) ||
    typeof raw.createdAt !== 'string' ||
    typeof raw.updatedAt !== 'string' ||
    !isRecord(raw.previousEntries) ||
    !isStringArray(raw.newlyAddedKeys) ||
    !isStringArray(raw.expectedTargetKeys) ||
    (raw.lastError !== null && typeof raw.lastError !== 'string')
  ) {
    return null;
  }

  const sanitizedPreviousEntries: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw.previousEntries)) {
    if (isManagedBackupKey(key)) {
      sanitizedPreviousEntries[key] = value;
    }
  }

  return {
    importId: raw.importId,
    schemaVersion: SCHEMA_VERSION,
    phase: raw.phase,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    previousEntries: sanitizedPreviousEntries,
    newlyAddedKeys: raw.newlyAddedKeys.filter(isManagedBackupKey),
    expectedTargetKeys: raw.expectedTargetKeys.filter(isManagedBackupKey),
    lastError: raw.lastError,
  };
}

async function readReplaceRecoveryRecord(
  client: StorageClient,
): Promise<ReplaceImportRecoveryRecord | null> {
  const raw = await client.get<unknown>(REPLACE_RECOVERY_KEY);
  if (raw === null) {
    return null;
  }
  const parsed = parseReplaceRecoveryRecord(raw);
  if (parsed === null) {
    console.warn('[SideMemo] 检测到格式损坏的覆盖导入恢复记录，已安全忽略。');
    return null;
  }
  return parsed;
}

async function readManagedEntriesSnapshot(client: StorageClient): Promise<Record<string, unknown>> {
  const [folderEntries, noteEntries] = await Promise.all([
    client.getByPrefix(FOLDERS_KEY_PREFIX),
    client.getByPrefix(NOTES_KEY_PREFIX),
  ]);
  return {
    ...folderEntries,
    ...noteEntries,
  };
}

function summarizeRecoveryRecord(
  record: ReplaceImportRecoveryRecord,
): ReplaceImportRecoverySummary {
  let folderCount = 0;
  let noteCount = 0;
  for (const key of Object.keys(record.previousEntries)) {
    if (key.startsWith(FOLDERS_KEY_PREFIX)) {
      folderCount += 1;
    } else if (key.startsWith(NOTES_KEY_PREFIX)) {
      noteCount += 1;
    }
  }
  return {
    importId: record.importId,
    phase: record.phase,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    folderCount,
    noteCount,
    lastError: record.lastError,
  };
}

function buildBackupPayloadFromEntries(
  entries: Record<string, unknown>,
  exportedAt: string,
): BackupPayload {
  const folders: Folder[] = [];
  const notes: Note[] = [];

  for (const [key, value] of Object.entries(entries)) {
    if (key.startsWith(FOLDERS_KEY_PREFIX)) {
      const parsed = FolderSchema.safeParse(value);
      if (parsed.success) {
        folders.push(parsed.data);
      }
    } else if (key.startsWith(NOTES_KEY_PREFIX)) {
      const parsed = NoteSchema.safeParse(value);
      if (parsed.success) {
        notes.push(parsed.data);
      }
    }
  }

  return BackupPayloadSchema.parse({
    app: 'SideMemo',
    schemaVersion: SCHEMA_VERSION,
    exportedAt,
    folders,
    notes,
  });
}

async function markRecoveryRollbackFailed(
  client: StorageClient,
  record: ReplaceImportRecoveryRecord,
  errorDetail: string,
): Promise<void> {
  try {
    await client.set(REPLACE_RECOVERY_KEY, {
      ...record,
      phase: 'rollback-failed',
      updatedAt: new Date().toISOString(),
      lastError: errorDetail,
    } satisfies ReplaceImportRecoveryRecord);
  } catch (markError: unknown) {
    console.warn('[SideMemo] 更新恢复快照回滚失败状态时出错（原快照已保留）：', markError);
  }
}

interface RollbackExecutionOutcome {
  ok: boolean;
  restoredFolders: number;
  restoredNotes: number;
  removedExtraKeys: number;
  errorDetail?: string;
}

/**
 * Restores managed folder/note namespaces strictly from a persisted recovery record,
 * verifies post-rollback consistency, and removes the recovery record only after verified recovery.
 * Never deletes the recovery record when rollback fails so the user retains a recovery path.
 */
async function executeRollbackFromRecord(
  client: StorageClient,
  record: ReplaceImportRecoveryRecord,
): Promise<RollbackExecutionOutcome> {
  try {
    const currentEntries = await readManagedEntriesSnapshot(client);

    const extraKeysToRemove = Object.keys(currentEntries).filter(
      (key) =>
        isManagedBackupKey(key) &&
        !Object.prototype.hasOwnProperty.call(record.previousEntries, key),
    );
    if (extraKeysToRemove.length > 0) {
      await client.remove(extraKeysToRemove);
    }

    const entriesToRestore: Record<string, unknown> = {};
    for (const [key, prevValue] of Object.entries(record.previousEntries)) {
      if (!isManagedBackupKey(key)) {
        continue;
      }
      const hasCurrent = Object.prototype.hasOwnProperty.call(currentEntries, key);
      if (!hasCurrent || !areValuesDeepEqual(currentEntries[key], prevValue)) {
        entriesToRestore[key] = prevValue;
      }
    }

    if (Object.keys(entriesToRestore).length > 0) {
      await client.setMany(entriesToRestore);
    }

    const verifiedAfterRollback = await readManagedEntriesSnapshot(client);
    if (!areManagedSnapshotsEqual(verifiedAfterRollback, record.previousEntries)) {
      throw new Error(t('backup.repo.rollbackMismatch'));
    }

    await client.remove(REPLACE_RECOVERY_KEY);

    let restoredFolders = 0;
    let restoredNotes = 0;
    for (const key of Object.keys(record.previousEntries)) {
      if (key.startsWith(FOLDERS_KEY_PREFIX)) {
        restoredFolders += 1;
      } else if (key.startsWith(NOTES_KEY_PREFIX)) {
        restoredNotes += 1;
      }
    }

    return {
      ok: true,
      restoredFolders,
      restoredNotes,
      removedExtraKeys: extraKeysToRemove.length,
    };
  } catch (rollbackError: unknown) {
    const detail = getErrorReason(rollbackError, t('backup.repo.rollbackFailedDefault'));
    console.error('[SideMemo] 覆盖导入恢复快照回滚未能完成：', rollbackError);
    await markRecoveryRollbackFailed(client, record, detail);
    return {
      ok: false,
      restoredFolders: 0,
      restoredNotes: 0,
      removedExtraKeys: 0,
      errorDetail: detail,
    };
  }
}

export function createBackupRepository(
  client: StorageClient = chromeLocalStorageClient,
): BackupRepository {
  const folderRepository = createFolderRepository(client);
  const noteRepository = createNoteRepository(client);
  const prefsRepository = createWorkspacePrefsRepository(client);

  return {
    async exportBackup(): Promise<BackupPayload> {
      const [folders, notes] = await Promise.all([
        folderRepository.list({ includeDeleted: true }),
        noteRepository.list({ includeDeleted: true }),
      ]);

      return BackupPayloadSchema.parse({
        app: 'SideMemo',
        schemaVersion: SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        folders,
        notes,
      });
    },

    parseAndValidateBackup(rawJson: string): BackupPreview {
      let decoded: unknown;
      try {
        decoded = JSON.parse(rawJson);
      } catch (error) {
        const reason = error instanceof Error ? error.message : t('backup.repo.jsonParseFailed');
        throw new BackupValidationError('INVALID_JSON', t('backup.repo.invalidJson', [reason]));
      }

      return normalizeAndValidatePayload(decoded);
    },

    async getPendingReplaceRecovery(): Promise<ReplaceImportRecoverySummary | null> {
      const record = await readReplaceRecoveryRecord(client);
      return record ? summarizeRecoveryRecord(record) : null;
    },

    async recoverInterruptedReplaceImport(): Promise<ReplaceRecoveryResult> {
      const record = await readReplaceRecoveryRecord(client);
      if (!record) {
        throw new Error(t('backup.repo.noRecovery'));
      }

      const outcome = await executeRollbackFromRecord(client, record);
      if (!outcome.ok) {
        throw new BackupImportError(
          'ROLLBACK_FAILED',
          t('backup.repo.restoreFailed', [
            outcome.errorDetail ?? t('backup.repo.unknownStorageError'),
          ]),
          false,
          true,
        );
      }

      return {
        restoredFolders: outcome.restoredFolders,
        restoredNotes: outcome.restoredNotes,
        removedExtraKeys: outcome.removedExtraKeys,
      };
    },

    async exportPendingReplaceRecoveryBackup(): Promise<BackupPayload | null> {
      const record = await readReplaceRecoveryRecord(client);
      if (!record) {
        return null;
      }
      return buildBackupPayloadFromEntries(record.previousEntries, record.createdAt);
    },

    async dismissPendingReplaceRecovery(): Promise<void> {
      await client.remove(REPLACE_RECOVERY_KEY);
    },

    async importBackup(
      payload: BackupPayload,
      mode: BackupImportMode,
      options?: BackupImportOptions,
    ): Promise<BackupImportResult> {
      const preview = normalizeAndValidatePayload(payload);
      await prefsRepository.ensureSchemaMeta();

      if (mode === 'replace') {
        const existingRecovery = await readReplaceRecoveryRecord(client);
        if (existingRecovery !== null) {
          throw new BackupImportError(
            'PENDING_RECOVERY',
            t('backup.repo.pendingRecoveryBlocks'),
            false,
            true,
          );
        }

        const previousEntries = await readManagedEntriesSnapshot(client);
        const previousKeys = new Set(Object.keys(previousEntries));

        const nextEntries: Record<string, unknown> = {};
        for (const folder of preview.payload.folders) {
          nextEntries[buildFolderStorageKey(folder.id)] = folder;
        }
        for (const note of preview.payload.notes) {
          nextEntries[buildNoteStorageKey(note.id)] = note;
        }

        const nextKeys = new Set(Object.keys(nextEntries));
        const obsoleteKeys = Array.from(previousKeys).filter(
          (key) => isManagedBackupKey(key) && !nextKeys.has(key),
        );
        const newlyAddedKeys = Array.from(nextKeys).filter(
          (key) => isManagedBackupKey(key) && !previousKeys.has(key),
        );

        const now = new Date().toISOString();
        const recoveryRecord: ReplaceImportRecoveryRecord = {
          importId: options?.importId ?? crypto.randomUUID(),
          schemaVersion: SCHEMA_VERSION,
          phase: 'writing',
          createdAt: now,
          updatedAt: now,
          previousEntries,
          newlyAddedKeys,
          expectedTargetKeys: Array.from(nextKeys),
          lastError: null,
        };

        // Phase 0: Persist recovery snapshot BEFORE touching any folder/note records.
        // If persisting the recovery snapshot fails (e.g. tight Chrome Storage quota), forbid replace import.
        try {
          await client.set(REPLACE_RECOVERY_KEY, recoveryRecord);
        } catch (snapshotError: unknown) {
          const reason = getErrorReason(snapshotError, t('backup.repo.snapshotWriteFailedDefault'));
          throw new BackupImportError(
            'SNAPSHOT_FAILED',
            t('backup.repo.snapshotCreateFailed', [reason]),
            true,
            false,
          );
        }

        // Phase 1: Write incoming entries FIRST without deleting existing records.
        try {
          await client.setMany(nextEntries);
        } catch (writeError: unknown) {
          const reason = getErrorReason(writeError, t('backup.repo.storageWriteFailedDefault'));
          const rollback = await executeRollbackFromRecord(client, recoveryRecord);
          if (!rollback.ok) {
            throw new BackupImportError(
              'ROLLBACK_FAILED',
              t('backup.repo.writeFailedRollbackFailed', [reason]),
              false,
              true,
            );
          }
          throw new BackupImportError(
            'WRITE_FAILED',
            t('backup.repo.writeFailed', [reason]),
            true,
            false,
          );
        }

        // Phase 2: Only after new data is written, advance recovery state and prune obsolete keys.
        if (obsoleteKeys.length > 0) {
          const cleaningRecord: ReplaceImportRecoveryRecord = {
            ...recoveryRecord,
            phase: 'cleaning',
            updatedAt: new Date().toISOString(),
          };
          try {
            await client.set(REPLACE_RECOVERY_KEY, cleaningRecord);
            await client.remove(obsoleteKeys);
          } catch (cleanupError: unknown) {
            const reason = getErrorReason(cleanupError, t('backup.repo.cleanupFailedDefault'));
            const rollback = await executeRollbackFromRecord(client, cleaningRecord);
            if (!rollback.ok) {
              throw new BackupImportError(
                'ROLLBACK_FAILED',
                t('backup.repo.cleanupFailedRollbackFailed', [reason]),
                false,
                true,
              );
            }
            throw new BackupImportError(
              'CLEANUP_FAILED',
              t('backup.repo.cleanupFailed', [reason]),
              true,
              false,
            );
          }
        }

        // Phase 3: Verify post-import consistency before removing the recovery snapshot.
        let consistent = false;
        try {
          const verifiedEntries = await readManagedEntriesSnapshot(client);
          consistent = areManagedSnapshotsEqual(verifiedEntries, nextEntries);
        } catch {
          // Leave consistent as false so rollback executes below.
        }

        if (!consistent) {
          const rollback = await executeRollbackFromRecord(client, recoveryRecord);
          if (!rollback.ok) {
            throw new BackupImportError(
              'ROLLBACK_FAILED',
              t('backup.repo.verifyFailedRollbackFailed'),
              false,
              true,
            );
          }
          throw new BackupImportError(
            'VERIFICATION_FAILED',
            t('backup.repo.verifyFailed'),
            true,
            false,
          );
        }

        // Phase 4: Clean up persisted recovery snapshot ONLY after confirmed consistency.
        try {
          await client.remove(REPLACE_RECOVERY_KEY);
        } catch (cleanupSnapshotError: unknown) {
          console.warn('[SideMemo] 清理已完成的覆盖导入恢复快照失败：', cleanupSnapshotError);
        }

        return {
          mode,
          importedFolders: preview.payload.folders.length,
          importedNotes: preview.payload.notes.length,
          skippedFolders: 0,
          skippedNotes: 0,
          orphanFolderRefsNormalized: preview.orphanFolderRefsNormalized,
        };
      }

      const [existingFolders, existingNotes] = await Promise.all([
        folderRepository.list({ includeDeleted: true }),
        noteRepository.list({ includeDeleted: true }),
      ]);

      const mergedFolders = new Map<string, Folder>(
        existingFolders.map((folder) => [folder.id, folder]),
      );
      const mergedNotes = new Map<string, Note>(existingNotes.map((note) => [note.id, note]));

      const entriesToWrite: Record<string, unknown> = {};
      let importedFolders = 0;
      let skippedFolders = 0;
      let importedNotes = 0;
      let skippedNotes = 0;
      let orphanFolderRefsNormalized = preview.orphanFolderRefsNormalized;

      for (const incomingFolder of preview.payload.folders) {
        const existing = mergedFolders.get(incomingFolder.id);
        if (
          existing === undefined ||
          compareIsoTimestamps(incomingFolder.updatedAt, existing.updatedAt) > 0
        ) {
          mergedFolders.set(incomingFolder.id, incomingFolder);
          entriesToWrite[buildFolderStorageKey(incomingFolder.id)] = incomingFolder;
          importedFolders += 1;
        } else {
          skippedFolders += 1;
        }
      }

      for (const incomingNote of preview.payload.notes) {
        const existing = mergedNotes.get(incomingNote.id);
        const shouldUseIncoming =
          existing === undefined ||
          compareIsoTimestamps(incomingNote.updatedAt, existing.updatedAt) > 0 ||
          (compareIsoTimestamps(incomingNote.updatedAt, existing.updatedAt) === 0 &&
            incomingNote.revision > existing.revision);

        if (shouldUseIncoming) {
          mergedNotes.set(incomingNote.id, incomingNote);
          entriesToWrite[buildNoteStorageKey(incomingNote.id)] = incomingNote;
          importedNotes += 1;
        } else {
          skippedNotes += 1;
        }
      }

      // 确保合并后的所有活跃笔记均不会指向缺失或已删除的文件夹
      for (const note of mergedNotes.values()) {
        if (note.folderId === null) {
          continue;
        }
        const targetFolder = mergedFolders.get(note.folderId);
        const isMissing = targetFolder === undefined;
        const isActivePointingToDeleted =
          note.deletedAt === null && targetFolder !== undefined && targetFolder.deletedAt !== null;

        if (isMissing || isActivePointingToDeleted) {
          const normalizedNote: Note = { ...note, folderId: null };
          mergedNotes.set(note.id, normalizedNote);
          entriesToWrite[buildNoteStorageKey(note.id)] = normalizedNote;
          orphanFolderRefsNormalized += 1;
        }
      }

      await client.setMany(entriesToWrite);

      return {
        mode,
        importedFolders,
        importedNotes,
        skippedFolders,
        skippedNotes,
        orphanFolderRefsNormalized,
      };
    },
  };
}

export const backupRepository: BackupRepository = createBackupRepository();
