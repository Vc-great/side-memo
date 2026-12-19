import { create } from 'zustand';
import {
  createAutosaveCoordinator,
  type AutosaveCoordinator,
  type NoteDraftSnapshot,
  type SaveStatus,
} from '@/features/autosave/autosaveCoordinator';
import {
  folderRepository,
  type FolderDeleteNoteAction,
  type FolderRepository,
} from '@/repositories/folderRepository';
import { noteRepository, type NoteRepository } from '@/repositories/noteRepository';
import {
  workspacePrefsRepository,
  type WorkspacePrefsRepository,
} from '@/repositories/workspacePrefsRepository';
import type { Folder, Note } from '@/schemas/notes';

export type SidebarView = 'tree' | 'trash';
export type MobilePane = 'tree' | 'editor';

export interface NoteSearchResult {
  note: Note;
  folderName: string;
  snippet: string;
  matchedInTitle: boolean;
  matchedInContent: boolean;
}

export interface WorkspaceStoreDependencies {
  folderRepository: FolderRepository;
  noteRepository: NoteRepository;
  workspacePrefsRepository: WorkspacePrefsRepository;
  autosaveDebounceMs?: number;
}

export interface WorkspaceState {
  initialized: boolean;
  loading: boolean;
  error: string | null;
  folders: Folder[];
  notes: Note[];
  trashedNotes: Note[];
  activeNoteId: string | null;
  drafts: Record<string, NoteDraftSnapshot>;
  saveStatusByNoteId: Record<string, SaveStatus>;
  saveErrorByNoteId: Record<string, string | null>;
  expandedFolderIds: string[];
  searchQuery: string;
  sidebarView: SidebarView;
  mobilePane: MobilePane;
  sourceViewMode: boolean;

  initialize: () => Promise<void>;
  createFolder: (name: string) => Promise<Folder>;
  renameFolder: (id: string, name: string) => Promise<Folder>;
  deleteFolder: (id: string, noteAction?: FolderDeleteNoteAction) => Promise<void>;
  toggleFolderExpanded: (id: string) => Promise<void>;

  createNote: (folderId?: string | null) => Promise<Note>;
  selectNote: (id: string) => Promise<void>;
  updateActiveDraft: (patch: { title?: string; content?: string }) => void;
  renameNote: (id: string, title: string) => Promise<Note>;
  flushActiveNote: () => Promise<boolean>;
  flushAllNotes: () => Promise<boolean>;
  retrySaveActiveNote: () => Promise<boolean>;
  moveNote: (id: string, folderId: string | null) => Promise<Note>;
  togglePinNote: (id: string) => Promise<Note>;
  deleteNote: (id: string) => Promise<void>;
  restoreNote: (id: string) => Promise<Note>;
  hardDeleteNote: (id: string) => Promise<void>;
  emptyTrash: () => Promise<void>;

  setSearchQuery: (query: string) => void;
  setSidebarView: (view: SidebarView) => void;
  setMobilePane: (pane: MobilePane) => void;
  setSourceViewMode: (enabled: boolean) => Promise<void>;
  toggleSourceViewMode: () => Promise<void>;
  reset: () => void;
}

const ROOT_FOLDER_LABEL = '根目录';
const SNIPPET_BEFORE_CHARS = 24;
const SNIPPET_AFTER_CHARS = 60;
const SNIPPET_FALLBACK_MAX_CHARS = 84;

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

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function buildSearchSnippet(content: string, lowerQuery: string): string {
  const normalized = collapseWhitespace(content);
  if (normalized.length === 0) {
    return '（正文为空）';
  }

  const matchIndex = normalized.toLowerCase().indexOf(lowerQuery);
  if (matchIndex === -1) {
    if (normalized.length <= SNIPPET_FALLBACK_MAX_CHARS) {
      return normalized;
    }
    return `${normalized.slice(0, SNIPPET_FALLBACK_MAX_CHARS)}…`;
  }

  const start = Math.max(0, matchIndex - SNIPPET_BEFORE_CHARS);
  const end = Math.min(normalized.length, matchIndex + lowerQuery.length + SNIPPET_AFTER_CHARS);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < normalized.length ? '…' : '';
  return `${prefix}${normalized.slice(start, end)}${suffix}`;
}

export function searchNotes(
  notes: readonly Note[],
  folders: readonly Folder[],
  query: string,
  drafts?: Readonly<Record<string, NoteDraftSnapshot>>,
): NoteSearchResult[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return [];
  }

  const lowerQuery = trimmed.toLowerCase();
  const folderNameById = new Map<string, string>();
  for (const folder of folders) {
    folderNameById.set(folder.id, folder.name);
  }

  const results: NoteSearchResult[] = [];
  for (const note of notes) {
    const draft = drafts?.[note.id];
    const effectiveTitle = draft ? draft.title : note.title;
    const effectiveContent = draft ? draft.content : note.content;

    const matchedInTitle = effectiveTitle.toLowerCase().includes(lowerQuery);
    const matchedInContent = effectiveContent.toLowerCase().includes(lowerQuery);

    if (!matchedInTitle && !matchedInContent) {
      continue;
    }

    const folderName =
      note.folderId !== null
        ? (folderNameById.get(note.folderId) ?? ROOT_FOLDER_LABEL)
        : ROOT_FOLDER_LABEL;

    results.push({
      note: {
        ...note,
        title: effectiveTitle,
        content: effectiveContent,
      },
      folderName,
      snippet: buildSearchSnippet(effectiveContent, lowerQuery),
      matchedInTitle,
      matchedInContent,
    });
  }

  return results;
}

function createInitialDataState() {
  return {
    initialized: false,
    loading: false,
    error: null as string | null,
    folders: [] as Folder[],
    notes: [] as Note[],
    trashedNotes: [] as Note[],
    activeNoteId: null as string | null,
    drafts: {} as Record<string, NoteDraftSnapshot>,
    saveStatusByNoteId: {} as Record<string, SaveStatus>,
    saveErrorByNoteId: {} as Record<string, string | null>,
    expandedFolderIds: [] as string[],
    searchQuery: '',
    sidebarView: 'tree' as SidebarView,
    mobilePane: 'tree' as MobilePane,
    sourceViewMode: false,
  };
}

function omitRecordKeys<T>(
  record: Record<string, T>,
  keysToRemove: readonly string[],
): Record<string, T> {
  if (keysToRemove.length === 0) {
    return record;
  }
  const removeSet = new Set(keysToRemove);
  const next: Record<string, T> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!removeSet.has(key)) {
      next[key] = value;
    }
  }
  return next;
}

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : fallback;
}

export function createWorkspaceStore(deps?: Partial<WorkspaceStoreDependencies>) {
  const folderRepo = deps?.folderRepository ?? folderRepository;
  const noteRepo = deps?.noteRepository ?? noteRepository;
  const prefsRepo = deps?.workspacePrefsRepository ?? workspacePrefsRepository;

  let coordinator: AutosaveCoordinator | null = null;

  const store = create<WorkspaceState>((set, get) => {
    coordinator = createAutosaveCoordinator({
      debounceMs: deps?.autosaveDebounceMs,
      persistNote: (noteId, snapshot) =>
        noteRepo.updateContent(noteId, {
          title: snapshot.title,
          content: snapshot.content,
        }),
      onStatusChange: (event) => {
        set((state) => {
          const nextSaveStatus = {
            ...state.saveStatusByNoteId,
            [event.noteId]: event.status,
          };
          const nextSaveError = {
            ...state.saveErrorByNoteId,
            [event.noteId]: event.error,
          };

          let nextNotes = state.notes;
          let nextDrafts = state.drafts;

          if (event.savedNote !== undefined) {
            const saved = event.savedNote;
            const exists = state.notes.some((item) => item.id === saved.id);
            if (exists) {
              nextNotes = state.notes
                .map((item) => (item.id === saved.id ? saved : item))
                .sort(compareNotes);
            }

            if (event.status === 'saved') {
              const currentDraft = state.drafts[saved.id];
              if (
                currentDraft !== undefined &&
                currentDraft.title === saved.title &&
                currentDraft.content === saved.content
              ) {
                nextDrafts = omitRecordKeys(state.drafts, [saved.id]);
              }
            }
          }

          return {
            notes: nextNotes,
            drafts: nextDrafts,
            saveStatusByNoteId: nextSaveStatus,
            saveErrorByNoteId: nextSaveError,
          };
        });
      },
    });

    function getCoordinator(): AutosaveCoordinator {
      if (coordinator === null) {
        throw new Error('Autosave coordinator not initialized.');
      }
      return coordinator;
    }

    return {
      ...createInitialDataState(),

      async initialize(): Promise<void> {
        set({ loading: true, error: null });
        try {
          const [folders, notes, trashedNotes, prefs] = await Promise.all([
            folderRepo.list(),
            noteRepo.list(),
            noteRepo.list({ onlyDeleted: true }),
            prefsRepo.getWorkspacePrefs(),
          ]);

          const activeFolderIds = new Set(folders.map((folder) => folder.id));
          const validExpandedFolderIds = prefs.expandedFolderIds.filter((id) =>
            activeFolderIds.has(id),
          );

          const hasLastActive =
            prefs.lastActiveNoteId !== null &&
            notes.some((note) => note.id === prefs.lastActiveNoteId);
          const resolvedActiveNoteId = hasLastActive
            ? prefs.lastActiveNoteId
            : (notes[0]?.id ?? null);

          set({
            initialized: true,
            loading: false,
            error: null,
            folders: [...folders].sort(compareFolders),
            notes: [...notes].sort(compareNotes),
            trashedNotes,
            expandedFolderIds: validExpandedFolderIds,
            activeNoteId: resolvedActiveNoteId,
          });
        } catch (error: unknown) {
          set({
            initialized: true,
            loading: false,
            error: getErrorMessage(error, '加载笔记工作区失败'),
          });
        }
      },

      async createFolder(name: string): Promise<Folder> {
        const created = await folderRepo.create({ name });
        const nextFolders = [...get().folders, created].sort(compareFolders);
        const nextExpanded = Array.from(new Set([...get().expandedFolderIds, created.id]));

        set({
          folders: nextFolders,
          expandedFolderIds: nextExpanded,
          error: null,
        });

        await prefsRepo.setExpandedFolderIds(nextExpanded);
        return created;
      },

      async renameFolder(id: string, name: string): Promise<Folder> {
        const updated = await folderRepo.rename(id, name);
        set((state) => ({
          folders: state.folders
            .map((folder) => (folder.id === id ? updated : folder))
            .sort(compareFolders),
          error: null,
        }));
        return updated;
      },

      async deleteFolder(
        id: string,
        noteAction: FolderDeleteNoteAction = 'move-to-root',
      ): Promise<void> {
        await getCoordinator().flushAll();
        const result = await folderRepo.softDelete(id, { noteAction });

        if (noteAction === 'move-to-trash') {
          for (const affectedId of result.affectedNoteIds) {
            getCoordinator().cancelNote(affectedId);
          }
        }

        const [folders, notes, trashedNotes] = await Promise.all([
          folderRepo.list(),
          noteRepo.list(),
          noteRepo.list({ onlyDeleted: true }),
        ]);

        const state = get();
        const nextExpanded = state.expandedFolderIds.filter((folderId) => folderId !== id);
        const activeStillExists =
          state.activeNoteId !== null && notes.some((note) => note.id === state.activeNoteId);
        const nextActiveNoteId = activeStillExists ? state.activeNoteId : (notes[0]?.id ?? null);

        const keysToDrop = noteAction === 'move-to-trash' ? result.affectedNoteIds : [];

        set({
          folders: [...folders].sort(compareFolders),
          notes: [...notes].sort(compareNotes),
          trashedNotes,
          expandedFolderIds: nextExpanded,
          activeNoteId: nextActiveNoteId,
          drafts: omitRecordKeys(state.drafts, keysToDrop),
          saveStatusByNoteId: omitRecordKeys(state.saveStatusByNoteId, keysToDrop),
          saveErrorByNoteId: omitRecordKeys(state.saveErrorByNoteId, keysToDrop),
          error: null,
        });

        await prefsRepo.saveWorkspacePrefs({
          expandedFolderIds: nextExpanded,
          lastActiveNoteId: nextActiveNoteId,
        });
      },

      async toggleFolderExpanded(id: string): Promise<void> {
        const current = get().expandedFolderIds;
        const isExpanded = current.includes(id);
        const nextExpanded = isExpanded
          ? current.filter((folderId) => folderId !== id)
          : [...current, id];

        set({ expandedFolderIds: nextExpanded });
        await prefsRepo.setExpandedFolderIds(nextExpanded);
      },

      async createNote(folderId: string | null = null): Promise<Note> {
        await get().flushActiveNote();

        const created = await noteRepo.create({ folderId });
        const state = get();
        const nextNotes = [created, ...state.notes].sort(compareNotes);
        const shouldExpandFolder = folderId !== null && !state.expandedFolderIds.includes(folderId);
        const nextExpanded = shouldExpandFolder
          ? [...state.expandedFolderIds, folderId]
          : state.expandedFolderIds;

        set({
          notes: nextNotes,
          activeNoteId: created.id,
          expandedFolderIds: nextExpanded,
          sidebarView: 'tree',
          mobilePane: 'editor',
          saveStatusByNoteId: {
            ...state.saveStatusByNoteId,
            [created.id]: 'saved',
          },
          saveErrorByNoteId: {
            ...state.saveErrorByNoteId,
            [created.id]: null,
          },
          error: null,
        });

        await prefsRepo.saveWorkspacePrefs({
          expandedFolderIds: nextExpanded,
          lastActiveNoteId: created.id,
        });

        return created;
      },

      async selectNote(id: string): Promise<void> {
        const currentActiveId = get().activeNoteId;
        if (currentActiveId === id) {
          set({ mobilePane: 'editor' });
          return;
        }

        await get().flushActiveNote();

        const exists = get().notes.some((note) => note.id === id);
        if (!exists) {
          return;
        }

        set({
          activeNoteId: id,
          mobilePane: 'editor',
        });

        await prefsRepo.setLastActiveNoteId(id);
      },

      updateActiveDraft(patch: { title?: string; content?: string }): void {
        const state = get();
        const activeId = state.activeNoteId;
        if (activeId === null) {
          return;
        }

        const baseNote = state.notes.find((note) => note.id === activeId);
        if (!baseNote) {
          return;
        }

        const currentDraft = state.drafts[activeId] ?? {
          title: baseNote.title,
          content: baseNote.content,
        };

        const nextDraft: NoteDraftSnapshot = {
          title: patch.title !== undefined ? patch.title : currentDraft.title,
          content: patch.content !== undefined ? patch.content : currentDraft.content,
        };

        // Guard against no-op writes that would unnecessarily bump revision/updatedAt.
        if (nextDraft.title === currentDraft.title && nextDraft.content === currentDraft.content) {
          return;
        }

        set({
          drafts: {
            ...state.drafts,
            [activeId]: nextDraft,
          },
        });

        getCoordinator().scheduleSave(activeId, nextDraft);
      },

      async renameNote(id: string, title: string): Promise<Note> {
        await getCoordinator().flushNote(id);
        const updated = await noteRepo.updateContent(id, { title });

        set((state) => {
          const existingDraft = state.drafts[id];
          const nextDrafts =
            existingDraft !== undefined
              ? {
                  ...state.drafts,
                  [id]: { ...existingDraft, title: updated.title },
                }
              : state.drafts;

          return {
            notes: state.notes.map((note) => (note.id === id ? updated : note)).sort(compareNotes),
            drafts: nextDrafts,
            saveStatusByNoteId: {
              ...state.saveStatusByNoteId,
              [id]: 'saved',
            },
            saveErrorByNoteId: {
              ...state.saveErrorByNoteId,
              [id]: null,
            },
          };
        });

        return updated;
      },

      async flushActiveNote(): Promise<boolean> {
        const activeId = get().activeNoteId;
        if (activeId === null) {
          return true;
        }
        return getCoordinator().flushNote(activeId);
      },

      async flushAllNotes(): Promise<boolean> {
        return getCoordinator().flushAll();
      },

      async retrySaveActiveNote(): Promise<boolean> {
        const activeId = get().activeNoteId;
        if (activeId === null) {
          return false;
        }
        return getCoordinator().retryNote(activeId);
      },

      async moveNote(id: string, folderId: string | null): Promise<Note> {
        await getCoordinator().flushNote(id);
        const updated = await noteRepo.moveToFolder(id, folderId);

        const state = get();
        const nextNotes = state.notes
          .map((note) => (note.id === id ? updated : note))
          .sort(compareNotes);

        const shouldExpand = folderId !== null && !state.expandedFolderIds.includes(folderId);
        const nextExpanded = shouldExpand
          ? [...state.expandedFolderIds, folderId]
          : state.expandedFolderIds;

        set({
          notes: nextNotes,
          expandedFolderIds: nextExpanded,
          error: null,
        });

        if (shouldExpand) {
          await prefsRepo.setExpandedFolderIds(nextExpanded);
        }

        return updated;
      },

      async togglePinNote(id: string): Promise<Note> {
        await getCoordinator().flushNote(id);
        const target = get().notes.find((note) => note.id === id);
        if (!target) {
          throw new Error(`笔记不存在：${id}`);
        }

        const updated = await noteRepo.setPinned(id, !target.pinned);
        set((state) => ({
          notes: state.notes.map((note) => (note.id === id ? updated : note)).sort(compareNotes),
          error: null,
        }));
        return updated;
      },

      async deleteNote(id: string): Promise<void> {
        // Best-effort flush before soft-delete so latest edits survive if user restores from trash.
        await getCoordinator().flushNote(id);
        getCoordinator().cancelNote(id);

        await noteRepo.softDelete(id);

        const [notes, trashedNotes] = await Promise.all([
          noteRepo.list(),
          noteRepo.list({ onlyDeleted: true }),
        ]);

        const state = get();
        const isDeletingActive = state.activeNoteId === id;
        const nextActiveNoteId = isDeletingActive ? (notes[0]?.id ?? null) : state.activeNoteId;

        set({
          notes: [...notes].sort(compareNotes),
          trashedNotes,
          activeNoteId: nextActiveNoteId,
          drafts: omitRecordKeys(state.drafts, [id]),
          saveStatusByNoteId: omitRecordKeys(state.saveStatusByNoteId, [id]),
          saveErrorByNoteId: omitRecordKeys(state.saveErrorByNoteId, [id]),
          error: null,
        });

        if (isDeletingActive) {
          await prefsRepo.setLastActiveNoteId(nextActiveNoteId);
        }
      },

      async restoreNote(id: string): Promise<Note> {
        const restored = await noteRepo.restore(id);
        const [notes, trashedNotes] = await Promise.all([
          noteRepo.list(),
          noteRepo.list({ onlyDeleted: true }),
        ]);

        const state = get();
        const nextActiveNoteId = state.activeNoteId ?? restored.id;

        set({
          notes: [...notes].sort(compareNotes),
          trashedNotes,
          activeNoteId: nextActiveNoteId,
          error: null,
        });

        if (state.activeNoteId === null) {
          await prefsRepo.setLastActiveNoteId(nextActiveNoteId);
        }

        return restored;
      },

      async hardDeleteNote(id: string): Promise<void> {
        await noteRepo.hardDelete(id);
        const trashedNotes = await noteRepo.list({ onlyDeleted: true });
        set({ trashedNotes, error: null });
      },

      async emptyTrash(): Promise<void> {
        await noteRepo.emptyTrash();
        const trashedNotes = await noteRepo.list({ onlyDeleted: true });
        set({ trashedNotes, error: null });
      },

      setSearchQuery(query: string): void {
        set({ searchQuery: query });
      },

      setSidebarView(view: SidebarView): void {
        set({ sidebarView: view });
      },

      setMobilePane(pane: MobilePane): void {
        set({ mobilePane: pane });
      },

      async setSourceViewMode(enabled: boolean): Promise<void> {
        if (get().sourceViewMode === enabled) {
          return;
        }
        await get().flushActiveNote();
        set({ sourceViewMode: enabled });
      },

      async toggleSourceViewMode(): Promise<void> {
        await get().setSourceViewMode(!get().sourceViewMode);
      },

      reset(): void {
        getCoordinator().reset();
        set(createInitialDataState());
      },
    };
  });

  return store;
}

export const useWorkspaceStore = createWorkspaceStore();
