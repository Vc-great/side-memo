import { createFolderRepository } from '@/repositories/folderRepository';
import { createNoteRepository } from '@/repositories/noteRepository';
import {
  buildFolderStorageKey,
  buildNoteStorageKey,
  FOLDERS_KEY_PREFIX,
  NOTES_KEY_PREFIX,
} from '@/repositories/notesStorageKeys';
import { chromeLocalStorageClient } from '@/repositories/storageClient';
import { createWorkspacePrefsRepository } from '@/repositories/workspacePrefsRepository';
import {
  BackupPayloadSchema,
  SCHEMA_VERSION,
  type BackupPayload,
  type Folder,
  type Note,
} from '@/schemas/notes';
import type { StorageClient } from '@/types/storage';

export type BackupImportMode = 'merge' | 'replace';

export type BackupValidationErrorCode =
  'INVALID_JSON' | 'INVALID_SCHEMA' | 'DUPLICATE_FOLDER_ID' | 'DUPLICATE_NOTE_ID';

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

export interface BackupRepository {
  exportBackup(): Promise<BackupPayload>;
  parseAndValidateBackup(rawJson: string): BackupPreview;
  importBackup(payload: BackupPayload, mode: BackupImportMode): Promise<BackupImportResult>;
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
      `备份数据格式校验失败：${issues[0] ?? '结构无效'}`,
      issues,
    );
  }

  const folderMap = new Map<string, Folder>();
  for (const folder of parsed.data.folders) {
    if (folderMap.has(folder.id)) {
      throw new BackupValidationError(
        'DUPLICATE_FOLDER_ID',
        `备份文件中存在重复的文件夹 ID：${folder.id}`,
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
        `备份文件中存在重复的笔记 ID：${note.id}`,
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
        const reason = error instanceof Error ? error.message : 'JSON 解析失败';
        throw new BackupValidationError('INVALID_JSON', `备份文件不是有效的 JSON：${reason}`);
      }

      return normalizeAndValidatePayload(decoded);
    },

    async importBackup(
      payload: BackupPayload,
      mode: BackupImportMode,
    ): Promise<BackupImportResult> {
      const preview = normalizeAndValidatePayload(payload);
      await prefsRepository.ensureSchemaMeta();

      if (mode === 'replace') {
        await client.clearByPrefix(FOLDERS_KEY_PREFIX);
        await client.clearByPrefix(NOTES_KEY_PREFIX);

        const entries: Record<string, unknown> = {};
        for (const folder of preview.payload.folders) {
          entries[buildFolderStorageKey(folder.id)] = folder;
        }
        for (const note of preview.payload.notes) {
          entries[buildNoteStorageKey(note.id)] = note;
        }

        await client.setMany(entries);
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
