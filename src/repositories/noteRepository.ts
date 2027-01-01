import { t } from '@/i18n';
import { chromeLocalStorageClient } from '@/repositories/storageClient';
import {
  buildFolderStorageKey,
  buildNoteStorageKey,
  FOLDERS_KEY_PREFIX,
  NOTES_KEY_PREFIX,
} from '@/repositories/notesStorageKeys';
import { createWorkspacePrefsRepository } from '@/repositories/workspacePrefsRepository';
import { FolderSchema, NoteSchema, NoteTitleSchema, type Note } from '@/schemas/notes';
import type { StorageClient } from '@/types/storage';

export { NOTES_KEY_PREFIX };

export interface ListNotesOptions {
  includeDeleted?: boolean;
  onlyDeleted?: boolean;
  folderId?: string | null;
}

export interface CreateNoteInput {
  title?: string;
  content?: string;
  folderId?: string | null;
  pinned?: boolean;
}

export interface UpdateNoteContentPatch {
  title?: string;
  content?: string;
  expectedMinRevision?: number;
}

export interface EmptyTrashResult {
  deletedNoteCount: number;
  deletedFolderCount: number;
}

export interface NoteRepository {
  list(options?: ListNotesOptions): Promise<Note[]>;
  getById(id: string): Promise<Note | null>;
  create(input?: CreateNoteInput): Promise<Note>;
  updateContent(id: string, patch: UpdateNoteContentPatch): Promise<Note>;
  moveToFolder(id: string, folderId: string | null): Promise<Note>;
  setPinned(id: string, pinned: boolean): Promise<Note>;
  softDelete(id: string): Promise<Note>;
  restore(id: string): Promise<Note>;
  hardDelete(id: string): Promise<void>;
  emptyTrash(): Promise<EmptyTrashResult>;
}

function compareNotes(a: Note, b: Note): number {
  if (a.pinned !== b.pinned) {
    return a.pinned ? -1 : 1;
  }
  const updatedDiff = b.updatedAt.localeCompare(a.updatedAt);
  if (updatedDiff !== 0) {
    return updatedDiff;
  }
  const createdDiff = b.createdAt.localeCompare(a.createdAt);
  if (createdDiff !== 0) {
    return createdDiff;
  }
  return a.id.localeCompare(b.id);
}

export function createNoteRepository(
  client: StorageClient = chromeLocalStorageClient,
): NoteRepository {
  const prefsRepository = createWorkspacePrefsRepository(client);

  async function isActiveFolder(folderId: string): Promise<boolean> {
    const raw = await client.get<unknown>(buildFolderStorageKey(folderId));
    if (raw === null) {
      return false;
    }
    const parsed = FolderSchema.safeParse(raw);
    return parsed.success && parsed.data.deletedAt === null;
  }

  async function assertActiveFolderIfProvided(folderId: string | null): Promise<void> {
    if (folderId === null) {
      return;
    }
    const active = await isActiveFolder(folderId);
    if (!active) {
      throw new Error(t('tree.errors.targetFolderNotFoundOrDeleted', [folderId]));
    }
  }

  async function readAllValidNotes(): Promise<Note[]> {
    const rawEntries = await client.getByPrefix(NOTES_KEY_PREFIX);
    const notes: Note[] = [];

    for (const [key, value] of Object.entries(rawEntries)) {
      const parsed = NoteSchema.safeParse(value);
      if (!parsed.success) {
        console.warn(`[SideMemo] 跳过损坏的笔记记录 (${key})。`, parsed.error.issues);
        continue;
      }
      notes.push(parsed.data);
    }

    return notes.sort(compareNotes);
  }

  return {
    async list(options?: ListNotesOptions): Promise<Note[]> {
      const allNotes = await readAllValidNotes();

      let filtered: Note[];
      if (options?.onlyDeleted) {
        filtered = allNotes.filter((note) => note.deletedAt !== null);
      } else if (options?.includeDeleted) {
        filtered = allNotes;
      } else {
        filtered = allNotes.filter((note) => note.deletedAt === null);
      }

      if (options !== undefined && options.folderId !== undefined) {
        filtered = filtered.filter((note) => note.folderId === options.folderId);
      }

      return filtered;
    },

    async getById(id: string): Promise<Note | null> {
      const raw = await client.get<unknown>(buildNoteStorageKey(id));
      if (raw === null) {
        return null;
      }
      const parsed = NoteSchema.safeParse(raw);
      if (!parsed.success) {
        console.warn(
          `[SideMemo] 检测到损坏的笔记记录 (${buildNoteStorageKey(id)})，已返回 null。`,
          parsed.error.issues,
        );
        return null;
      }
      return parsed.data;
    },

    async create(input?: CreateNoteInput): Promise<Note> {
      await prefsRepository.ensureSchemaMeta();

      const folderId = input?.folderId ?? null;
      await assertActiveFolderIfProvided(folderId);

      const title = NoteTitleSchema.parse(input?.title ?? '');
      const content = input?.content ?? '';
      const pinned = input?.pinned ?? false;
      const now = new Date().toISOString();

      const note: Note = NoteSchema.parse({
        id: crypto.randomUUID(),
        folderId,
        title,
        content,
        pinned,
        createdAt: now,
        updatedAt: now,
        revision: 1,
        deletedAt: null,
      });

      await client.set(buildNoteStorageKey(note.id), note);
      return note;
    },

    async updateContent(id: string, patch: UpdateNoteContentPatch): Promise<Note> {
      const existing = await this.getById(id);
      if (existing === null || existing.deletedAt !== null) {
        throw new Error(t('sidepanel.errors.noteNotFoundOrDeleted', [id]));
      }

      if (
        patch.expectedMinRevision !== undefined &&
        existing.revision < patch.expectedMinRevision
      ) {
        throw new Error(
          t('sidepanel.errors.noteRevisionStale', [
            String(existing.revision),
            String(patch.expectedMinRevision),
          ]),
        );
      }

      const nextTitle =
        patch.title !== undefined ? NoteTitleSchema.parse(patch.title) : existing.title;
      const nextContent = patch.content !== undefined ? patch.content : existing.content;

      const updated: Note = NoteSchema.parse({
        ...existing,
        title: nextTitle,
        content: nextContent,
        revision: existing.revision + 1,
        updatedAt: new Date().toISOString(),
      });

      await client.set(buildNoteStorageKey(id), updated);
      return updated;
    },

    async moveToFolder(id: string, folderId: string | null): Promise<Note> {
      const existing = await this.getById(id);
      if (existing === null || existing.deletedAt !== null) {
        throw new Error(t('sidepanel.errors.noteNotFoundOrDeleted', [id]));
      }

      await assertActiveFolderIfProvided(folderId);

      const updated: Note = NoteSchema.parse({
        ...existing,
        folderId,
        revision: existing.revision + 1,
        updatedAt: new Date().toISOString(),
      });

      await client.set(buildNoteStorageKey(id), updated);
      return updated;
    },

    async setPinned(id: string, pinned: boolean): Promise<Note> {
      const existing = await this.getById(id);
      if (existing === null || existing.deletedAt !== null) {
        throw new Error(t('sidepanel.errors.noteNotFoundOrDeleted', [id]));
      }

      const updated: Note = NoteSchema.parse({
        ...existing,
        pinned,
        revision: existing.revision + 1,
        updatedAt: new Date().toISOString(),
      });

      await client.set(buildNoteStorageKey(id), updated);
      return updated;
    },

    async softDelete(id: string): Promise<Note> {
      const existing = await this.getById(id);
      if (existing === null) {
        throw new Error(t('sidepanel.errors.noteNotFound', [id]));
      }
      if (existing.deletedAt !== null) {
        return existing;
      }

      const now = new Date().toISOString();
      const deleted: Note = NoteSchema.parse({
        ...existing,
        deletedAt: now,
        revision: existing.revision + 1,
        updatedAt: now,
      });

      await client.set(buildNoteStorageKey(id), deleted);
      return deleted;
    },

    async restore(id: string): Promise<Note> {
      const existing = await this.getById(id);
      if (existing === null) {
        throw new Error(t('sidepanel.errors.noteNotFound', [id]));
      }
      if (existing.deletedAt === null) {
        return existing;
      }

      let targetFolderId = existing.folderId;
      if (targetFolderId !== null) {
        const folderStillActive = await isActiveFolder(targetFolderId);
        if (!folderStillActive) {
          targetFolderId = null;
        }
      }

      const restored: Note = NoteSchema.parse({
        ...existing,
        folderId: targetFolderId,
        deletedAt: null,
        revision: existing.revision + 1,
        updatedAt: new Date().toISOString(),
      });

      await client.set(buildNoteStorageKey(id), restored);
      return restored;
    },

    async hardDelete(id: string): Promise<void> {
      await client.remove(buildNoteStorageKey(id));
    },

    async emptyTrash(): Promise<EmptyTrashResult> {
      const rawNotes = await client.getByPrefix(NOTES_KEY_PREFIX);
      const rawFolders = await client.getByPrefix(FOLDERS_KEY_PREFIX);

      const keysToRemove: string[] = [];
      let deletedNoteCount = 0;
      let deletedFolderCount = 0;

      for (const [key, value] of Object.entries(rawNotes)) {
        const parsed = NoteSchema.safeParse(value);
        if (!parsed.success) {
          continue;
        }
        if (parsed.data.deletedAt !== null) {
          keysToRemove.push(key);
          deletedNoteCount += 1;
        }
      }

      for (const [key, value] of Object.entries(rawFolders)) {
        const parsed = FolderSchema.safeParse(value);
        if (!parsed.success) {
          continue;
        }
        if (parsed.data.deletedAt !== null) {
          keysToRemove.push(key);
          deletedFolderCount += 1;
        }
      }

      if (keysToRemove.length > 0) {
        await client.remove(keysToRemove);
      }

      return { deletedNoteCount, deletedFolderCount };
    },
  };
}

export const noteRepository: NoteRepository = createNoteRepository();
