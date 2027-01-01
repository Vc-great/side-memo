import { t } from '@/i18n';
import { chromeLocalStorageClient } from '@/repositories/storageClient';
import {
  buildFolderStorageKey,
  buildNoteStorageKey,
  FOLDERS_KEY_PREFIX,
  NOTES_KEY_PREFIX,
} from '@/repositories/notesStorageKeys';
import { createWorkspacePrefsRepository } from '@/repositories/workspacePrefsRepository';
import { FolderNameSchema, FolderSchema, NoteSchema, type Folder } from '@/schemas/notes';
import type { StorageClient } from '@/types/storage';

export { FOLDERS_KEY_PREFIX };

export interface ListFoldersOptions {
  includeDeleted?: boolean;
  onlyDeleted?: boolean;
}

export interface CreateFolderInput {
  name: string;
}

export type FolderDeleteNoteAction = 'move-to-root' | 'move-to-trash';

export interface SoftDeleteFolderOptions {
  noteAction?: FolderDeleteNoteAction;
}

export interface SoftDeleteFolderResult {
  folder: Folder;
  affectedNoteIds: string[];
}

export interface FolderRepository {
  list(options?: ListFoldersOptions): Promise<Folder[]>;
  getById(id: string): Promise<Folder | null>;
  create(input: CreateFolderInput): Promise<Folder>;
  rename(id: string, name: string): Promise<Folder>;
  softDelete(id: string, options?: SoftDeleteFolderOptions): Promise<SoftDeleteFolderResult>;
  restore(id: string): Promise<Folder>;
  hardDelete(id: string): Promise<void>;
}

function compareFolders(a: Folder, b: Folder): number {
  if (a.sortOrder !== b.sortOrder) {
    return a.sortOrder - b.sortOrder;
  }
  const createdDiff = a.createdAt.localeCompare(b.createdAt);
  if (createdDiff !== 0) {
    return createdDiff;
  }
  return a.id.localeCompare(b.id);
}

export function createFolderRepository(
  client: StorageClient = chromeLocalStorageClient,
): FolderRepository {
  const prefsRepository = createWorkspacePrefsRepository(client);

  async function readAllValidFolders(): Promise<Folder[]> {
    const rawEntries = await client.getByPrefix(FOLDERS_KEY_PREFIX);
    const folders: Folder[] = [];

    for (const [key, value] of Object.entries(rawEntries)) {
      const parsed = FolderSchema.safeParse(value);
      if (!parsed.success) {
        console.warn(`[SideMemo] 跳过损坏的文件夹记录 (${key})。`, parsed.error.issues);
        continue;
      }
      folders.push(parsed.data);
    }

    return folders.sort(compareFolders);
  }

  return {
    async list(options?: ListFoldersOptions): Promise<Folder[]> {
      const allFolders = await readAllValidFolders();
      if (options?.onlyDeleted) {
        return allFolders.filter((folder) => folder.deletedAt !== null);
      }
      if (options?.includeDeleted) {
        return allFolders;
      }
      return allFolders.filter((folder) => folder.deletedAt === null);
    },

    async getById(id: string): Promise<Folder | null> {
      const raw = await client.get<unknown>(buildFolderStorageKey(id));
      if (raw === null) {
        return null;
      }
      const parsed = FolderSchema.safeParse(raw);
      if (!parsed.success) {
        console.warn(
          `[SideMemo] 检测到损坏的文件夹记录 (${buildFolderStorageKey(id)})，已返回 null。`,
          parsed.error.issues,
        );
        return null;
      }
      return parsed.data;
    },

    async create(input: CreateFolderInput): Promise<Folder> {
      const validatedName = FolderNameSchema.parse(input.name);
      await prefsRepository.ensureSchemaMeta();

      const existingFolders = await readAllValidFolders();
      const maxSortOrder = existingFolders.reduce(
        (max, folder) => (folder.sortOrder > max ? folder.sortOrder : max),
        -1,
      );

      const now = new Date().toISOString();
      const folder: Folder = FolderSchema.parse({
        id: crypto.randomUUID(),
        name: validatedName,
        sortOrder: maxSortOrder + 1,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      });

      await client.set(buildFolderStorageKey(folder.id), folder);
      return folder;
    },

    async rename(id: string, name: string): Promise<Folder> {
      const validatedName = FolderNameSchema.parse(name);
      const existing = await this.getById(id);
      if (existing === null || existing.deletedAt !== null) {
        throw new Error(t('tree.errors.folderNotFoundOrDeleted', [id]));
      }

      const updated: Folder = FolderSchema.parse({
        ...existing,
        name: validatedName,
        updatedAt: new Date().toISOString(),
      });

      await client.set(buildFolderStorageKey(id), updated);
      return updated;
    },

    async softDelete(
      id: string,
      options?: SoftDeleteFolderOptions,
    ): Promise<SoftDeleteFolderResult> {
      const existing = await this.getById(id);
      if (existing === null) {
        throw new Error(t('tree.errors.folderNotFound', [id]));
      }
      if (existing.deletedAt !== null) {
        return { folder: existing, affectedNoteIds: [] };
      }

      const noteAction: FolderDeleteNoteAction = options?.noteAction ?? 'move-to-root';
      const now = new Date().toISOString();

      const deletedFolder: Folder = FolderSchema.parse({
        ...existing,
        deletedAt: now,
        updatedAt: now,
      });

      const entriesToSave: Record<string, unknown> = {
        [buildFolderStorageKey(id)]: deletedFolder,
      };
      const affectedNoteIds: string[] = [];

      const rawNotes = await client.getByPrefix(NOTES_KEY_PREFIX);
      for (const [key, value] of Object.entries(rawNotes)) {
        const parsedNote = NoteSchema.safeParse(value);
        if (!parsedNote.success) {
          console.warn(`[SideMemo] 删除文件夹时跳过损坏的笔记记录 (${key})。`);
          continue;
        }
        const note = parsedNote.data;
        if (note.deletedAt !== null || note.folderId !== id) {
          continue;
        }

        const updatedNote =
          noteAction === 'move-to-trash'
            ? NoteSchema.parse({
                ...note,
                deletedAt: now,
                revision: note.revision + 1,
                updatedAt: now,
              })
            : NoteSchema.parse({
                ...note,
                folderId: null,
                revision: note.revision + 1,
                updatedAt: now,
              });

        entriesToSave[buildNoteStorageKey(note.id)] = updatedNote;
        affectedNoteIds.push(note.id);
      }

      await client.setMany(entriesToSave);
      return { folder: deletedFolder, affectedNoteIds };
    },

    async restore(id: string): Promise<Folder> {
      const existing = await this.getById(id);
      if (existing === null) {
        throw new Error(t('tree.errors.folderNotFound', [id]));
      }
      if (existing.deletedAt === null) {
        return existing;
      }

      const restored: Folder = FolderSchema.parse({
        ...existing,
        deletedAt: null,
        updatedAt: new Date().toISOString(),
      });

      await client.set(buildFolderStorageKey(id), restored);
      return restored;
    },

    async hardDelete(id: string): Promise<void> {
      const rawNotes = await client.getByPrefix(NOTES_KEY_PREFIX);
      const now = new Date().toISOString();
      const rescuedNotes: Record<string, unknown> = {};

      for (const [key, value] of Object.entries(rawNotes)) {
        const parsedNote = NoteSchema.safeParse(value);
        if (!parsedNote.success) {
          console.warn(`[SideMemo] 彻底删除文件夹时跳过损坏的笔记记录 (${key})。`);
          continue;
        }
        const note = parsedNote.data;
        if (note.deletedAt === null && note.folderId === id) {
          rescuedNotes[buildNoteStorageKey(note.id)] = NoteSchema.parse({
            ...note,
            folderId: null,
            revision: note.revision + 1,
            updatedAt: now,
          });
        }
      }

      if (Object.keys(rescuedNotes).length > 0) {
        await client.setMany(rescuedNotes);
      }

      await client.remove(buildFolderStorageKey(id));
    },
  };
}

export const folderRepository: FolderRepository = createFolderRepository();
