import { create } from 'zustand';
import {
  createAutosaveCoordinator,
  type AutosaveCoordinator,
  type NoteDraftSnapshot,
  type SaveStatus,
} from '@/features/autosave/autosaveCoordinator';
import { cloudBackupCoordinator } from '@/features/cloudBackup/cloudBackupCoordinator';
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
import {
  isImportLockFresh,
  readImportSyncMarker,
  readWorkspaceImportLock,
  type ImportSyncMarker,
  type WorkspaceImportLockRecord,
} from '@/services/workspaceImportSync';
import type { WorkspaceImportPrepareResponse } from '@/types/messages';

export type SidebarView = 'tree' | 'trash';
export type MobilePane = 'tree' | 'editor';
export type WorkspaceLockReason = 'import-in-progress' | 'reload-failed';

export class WorkspaceWriteLockedError extends Error {
  readonly code = 'WORKSPACE_WRITE_LOCKED' as const;
  readonly reason: WorkspaceLockReason;

  constructor(reason: WorkspaceLockReason, message: string) {
    super(message);
    this.name = 'WorkspaceWriteLockedError';
    this.reason = reason;
  }
}

export type UnsavedDraftOperation =
  | 'delete-note'
  | 'delete-folder'
  | 'select-note'
  | 'create-note'
  | 'rename-note'
  | 'move-note'
  | 'toggle-pin-note';

export class UnsavedDraftError extends Error {
  readonly code = 'UNSAVED_DRAFT_FLUSH_FAILED' as const;
  readonly operation: UnsavedDraftOperation;
  readonly failedNoteIds: string[];

  constructor(operation: UnsavedDraftOperation, failedNoteIds: string[], message: string) {
    super(message);
    this.name = 'UnsavedDraftError';
    this.operation = operation;
    this.failedNoteIds = failedNoteIds;
  }
}

export interface DiscardUnsavedOptions {
  forceDiscardUnsaved?: boolean;
}

export interface SwitchOnSaveErrorOptions {
  forceSwitchOnSaveError?: boolean;
}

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
  importLockCheckIntervalMs?: number;
  readImportLock?: () => Promise<WorkspaceImportLockRecord | null>;
  readSyncMarker?: () => Promise<ImportSyncMarker | null>;
  onLocalDataMutated?: () => Promise<void> | void;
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
  syncGeneration: number;
  externalImportInProgress: boolean;
  activeImportId: string | null;
  importSyncError: string | null;

  initialize: () => Promise<void>;
  createFolder: (name: string) => Promise<Folder>;
  renameFolder: (id: string, name: string) => Promise<Folder>;
  deleteFolder: (
    id: string,
    noteAction?: FolderDeleteNoteAction,
    options?: DiscardUnsavedOptions,
  ) => Promise<void>;
  toggleFolderExpanded: (id: string) => Promise<void>;

  createNote: (folderId?: string | null, options?: SwitchOnSaveErrorOptions) => Promise<Note>;
  selectNote: (id: string, options?: SwitchOnSaveErrorOptions) => Promise<void>;
  updateActiveDraft: (patch: { title?: string; content?: string }) => void;
  renameNote: (id: string, title: string) => Promise<Note>;
  flushActiveNote: () => Promise<boolean>;
  flushAllNotes: () => Promise<boolean>;
  retrySaveActiveNote: () => Promise<boolean>;
  moveNote: (id: string, folderId: string | null) => Promise<Note>;
  togglePinNote: (id: string) => Promise<Note>;
  deleteNote: (id: string, options?: DiscardUnsavedOptions) => Promise<void>;
  restoreNote: (id: string) => Promise<Note>;
  hardDeleteNote: (id: string) => Promise<void>;
  emptyTrash: () => Promise<void>;

  prepareExternalImport: (importId: string) => Promise<WorkspaceImportPrepareResponse>;
  completeExternalImport: (importId?: string) => Promise<boolean>;
  reloadAfterExternalImport: () => Promise<boolean>;
  abortExternalImport: (importId?: string, requiresReload?: boolean) => Promise<void>;
  syncExternalImportLock: (lock: WorkspaceImportLockRecord | null) => void;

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
    syncGeneration: 0,
    externalImportInProgress: false,
    activeImportId: null as string | null,
    importSyncError: null as string | null,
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

const DEFAULT_IMPORT_LOCK_CHECK_INTERVAL_MS = 5_000;

export function createWorkspaceStore(deps?: Partial<WorkspaceStoreDependencies>) {
  const folderRepo = deps?.folderRepository ?? folderRepository;
  const noteRepo = deps?.noteRepository ?? noteRepository;
  const prefsRepo = deps?.workspacePrefsRepository ?? workspacePrefsRepository;
  const importLockCheckIntervalMs =
    deps?.importLockCheckIntervalMs ?? DEFAULT_IMPORT_LOCK_CHECK_INTERVAL_MS;
  const readImportLock = deps?.readImportLock ?? readWorkspaceImportLock;
  const readSyncMarker = deps?.readSyncMarker ?? readImportSyncMarker;
  const notifyLocalDataMutated = () => {
    try {
      const result = deps?.onLocalDataMutated
        ? deps.onLocalDataMutated()
        : cloudBackupCoordinator.notifyLocalDataChanged();
      void Promise.resolve(result).catch(() => undefined);
    } catch {
      // Never allow cloud backup notification errors to affect local workspace operations.
    }
  };

  let coordinator: AutosaveCoordinator | null = null;
  let importLockMonitorTimer: ReturnType<typeof setInterval> | null = null;
  let missingLockCycles = 0;

  function clearImportLockMonitor(): void {
    if (importLockMonitorTimer !== null) {
      clearInterval(importLockMonitorTimer);
      importLockMonitorTimer = null;
    }
    missingLockCycles = 0;
  }

  const store = create<WorkspaceState>((set, get) => {
    coordinator = createAutosaveCoordinator({
      debounceMs: deps?.autosaveDebounceMs,
      persistNote: async (noteId, snapshot) => {
        const saved = await noteRepo.updateContent(noteId, {
          title: snapshot.title,
          content: snapshot.content,
        });
        notifyLocalDataMutated();
        return saved;
      },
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

    function isWorkspaceWriteLocked(): boolean {
      const state = get();
      return state.externalImportInProgress || state.importSyncError !== null;
    }

    function assertWorkspaceWritable(): void {
      const state = get();
      if (state.externalImportInProgress) {
        throw new WorkspaceWriteLockedError(
          'import-in-progress',
          '正在同步外部备份导入，导入完成前已暂停编辑与数据写入。',
        );
      }
      if (state.importSyncError !== null) {
        throw new WorkspaceWriteLockedError(
          'reload-failed',
          '外部导入后尚未完成工作区重新加载，请先点击“重新加载工作区”恢复一致状态。',
        );
      }
    }

    function startImportLockMonitor(importId: string): void {
      clearImportLockMonitor();
      missingLockCycles = 0;

      importLockMonitorTimer = setInterval(() => {
        void (async () => {
          const state = get();
          if (!state.externalImportInProgress || state.activeImportId !== importId) {
            clearImportLockMonitor();
            return;
          }

          const lock = await readImportLock();
          const latestState = get();
          if (!latestState.externalImportInProgress || latestState.activeImportId !== importId) {
            clearImportLockMonitor();
            return;
          }

          if (lock !== null && isImportLockFresh(lock)) {
            missingLockCycles = 0;
            if (lock.importId !== importId) {
              set({ activeImportId: lock.importId });
              startImportLockMonitor(lock.importId);
            }
            return;
          }

          const syncMarker = await readSyncMarker();
          if (syncMarker !== null && syncMarker.importId === importId) {
            clearImportLockMonitor();
            await get().completeExternalImport(importId);
            return;
          }

          if (lock !== null && !isImportLockFresh(lock)) {
            clearImportLockMonitor();
            getCoordinator().pause();
            set({
              externalImportInProgress: false,
              activeImportId: null,
              importSyncError:
                '检测到外部备份导入心跳已超时，导入可能已异常中断。请点击“重新加载工作区”同步最新本地数据后再继续编辑。',
            });
            return;
          }

          // Lock was removed without a completion/abort message arriving yet; allow one grace cycle
          // for in-flight cross-page messages before entering recovery-required lock state.
          missingLockCycles += 1;
          if (missingLockCycles >= 2) {
            clearImportLockMonitor();
            getCoordinator().pause();
            set({
              externalImportInProgress: false,
              activeImportId: null,
              importSyncError:
                '外部备份导入已结束但未收到完成确认，请点击“重新加载工作区”同步最新本地数据后再继续编辑。',
            });
          }
        })();
      }, importLockCheckIntervalMs);
    }

    return {
      ...createInitialDataState(),

      async initialize(): Promise<void> {
        set({ loading: true, error: null });
        try {
          const [folders, notes, trashedNotes, prefs, currentLock] = await Promise.all([
            folderRepo.list(),
            noteRepo.list(),
            noteRepo.list({ onlyDeleted: true }),
            prefsRepo.getWorkspacePrefs(),
            readImportLock(),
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

          const hasFreshImportLock = currentLock !== null && isImportLockFresh(currentLock);
          if (hasFreshImportLock) {
            getCoordinator().pause();
            startImportLockMonitor(currentLock.importId);
          }

          set({
            initialized: true,
            loading: false,
            error: null,
            folders: [...folders].sort(compareFolders),
            notes: [...notes].sort(compareNotes),
            trashedNotes,
            expandedFolderIds: validExpandedFolderIds,
            activeNoteId: resolvedActiveNoteId,
            externalImportInProgress: hasFreshImportLock,
            activeImportId: hasFreshImportLock ? currentLock.importId : null,
            importSyncError: null,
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
        assertWorkspaceWritable();
        const created = await folderRepo.create({ name });
        const nextFolders = [...get().folders, created].sort(compareFolders);
        const nextExpanded = Array.from(new Set([...get().expandedFolderIds, created.id]));

        set({
          folders: nextFolders,
          expandedFolderIds: nextExpanded,
          error: null,
        });

        await prefsRepo.setExpandedFolderIds(nextExpanded);
        notifyLocalDataMutated();
        return created;
      },

      async renameFolder(id: string, name: string): Promise<Folder> {
        assertWorkspaceWritable();
        const updated = await folderRepo.rename(id, name);
        set((state) => ({
          folders: state.folders
            .map((folder) => (folder.id === id ? updated : folder))
            .sort(compareFolders),
          error: null,
        }));
        notifyLocalDataMutated();
        return updated;
      },

      async deleteFolder(
        id: string,
        noteAction: FolderDeleteNoteAction = 'move-to-root',
        options?: DiscardUnsavedOptions,
      ): Promise<void> {
        assertWorkspaceWritable();
        const childNoteIds = get()
          .notes.filter((note) => note.folderId === id)
          .map((note) => note.id);

        const failedNoteIds: string[] = [];
        for (const childId of childNoteIds) {
          const flushed = await getCoordinator().flushNote(childId);
          if (!flushed) {
            failedNoteIds.push(childId);
          }
        }

        if (failedNoteIds.length > 0 && !options?.forceDiscardUnsaved) {
          throw new UnsavedDraftError(
            'delete-folder',
            failedNoteIds,
            '该目录内存在保存失败的笔记草稿，已阻止删除目录以防止丢失修改。',
          );
        }

        const result = await folderRepo.softDelete(id, { noteAction });

        const keysToDrop = Array.from(
          new Set([
            ...(noteAction === 'move-to-trash' ? result.affectedNoteIds : []),
            ...(options?.forceDiscardUnsaved ? failedNoteIds : []),
          ]),
        );
        for (const noteIdToCancel of keysToDrop) {
          getCoordinator().cancelNote(noteIdToCancel);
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
        notifyLocalDataMutated();
      },

      async toggleFolderExpanded(id: string): Promise<void> {
        const current = get().expandedFolderIds;
        const isExpanded = current.includes(id);
        const nextExpanded = isExpanded
          ? current.filter((folderId) => folderId !== id)
          : [...current, id];

        set({ expandedFolderIds: nextExpanded });
        if (!isWorkspaceWriteLocked()) {
          await prefsRepo.setExpandedFolderIds(nextExpanded);
        }
      },

      async createNote(
        folderId: string | null = null,
        options?: SwitchOnSaveErrorOptions,
      ): Promise<Note> {
        assertWorkspaceWritable();
        const currentActiveId = get().activeNoteId;
        const flushed = await get().flushActiveNote();
        if (!flushed && !options?.forceSwitchOnSaveError) {
          throw new UnsavedDraftError(
            'create-note',
            currentActiveId !== null ? [currentActiveId] : [],
            '当前笔记存在未保存修改且自动保存失败，请先重试保存后再新建笔记。',
          );
        }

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

        notifyLocalDataMutated();
        return created;
      },

      async selectNote(id: string, options?: SwitchOnSaveErrorOptions): Promise<void> {
        if (isWorkspaceWriteLocked()) {
          return;
        }
        const currentActiveId = get().activeNoteId;
        if (currentActiveId === id) {
          set({ mobilePane: 'editor' });
          return;
        }

        const flushed = await get().flushActiveNote();
        if (!flushed && !options?.forceSwitchOnSaveError) {
          throw new UnsavedDraftError(
            'select-note',
            currentActiveId !== null ? [currentActiveId] : [],
            '当前笔记存在未保存修改且自动保存失败，已阻止切换笔记以保护草稿。',
          );
        }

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
        if (isWorkspaceWriteLocked()) {
          return;
        }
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
        assertWorkspaceWritable();
        const flushed = await getCoordinator().flushNote(id);
        if (!flushed) {
          throw new UnsavedDraftError(
            'rename-note',
            [id],
            '当前笔记存在未保存修改且自动保存失败，请先重试保存后再重命名。',
          );
        }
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

        notifyLocalDataMutated();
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
        if (isWorkspaceWriteLocked()) {
          return false;
        }
        const activeId = get().activeNoteId;
        if (activeId === null) {
          return false;
        }
        return getCoordinator().retryNote(activeId);
      },

      async moveNote(id: string, folderId: string | null): Promise<Note> {
        assertWorkspaceWritable();
        const flushed = await getCoordinator().flushNote(id);
        if (!flushed) {
          throw new UnsavedDraftError(
            'move-note',
            [id],
            '当前笔记存在未保存修改且自动保存失败，请先重试保存后再移动。',
          );
        }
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

        notifyLocalDataMutated();
        return updated;
      },

      async togglePinNote(id: string): Promise<Note> {
        assertWorkspaceWritable();
        const flushed = await getCoordinator().flushNote(id);
        if (!flushed) {
          throw new UnsavedDraftError(
            'toggle-pin-note',
            [id],
            '当前笔记存在未保存修改且自动保存失败，请先重试保存后再修改置顶状态。',
          );
        }
        const target = get().notes.find((note) => note.id === id);
        if (!target) {
          throw new Error(`笔记不存在：${id}`);
        }

        const updated = await noteRepo.setPinned(id, !target.pinned);
        set((state) => ({
          notes: state.notes.map((note) => (note.id === id ? updated : note)).sort(compareNotes),
          error: null,
        }));
        notifyLocalDataMutated();
        return updated;
      },

      async deleteNote(id: string, options?: DiscardUnsavedOptions): Promise<void> {
        assertWorkspaceWritable();
        const flushed = await getCoordinator().flushNote(id);
        if (!flushed && !options?.forceDiscardUnsaved) {
          throw new UnsavedDraftError(
            'delete-note',
            [id],
            '当前笔记存在未保存修改且自动保存失败，已阻止删除以防止丢失草稿。',
          );
        }

        await noteRepo.softDelete(id);

        getCoordinator().cancelNote(id);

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
        notifyLocalDataMutated();
      },

      async restoreNote(id: string): Promise<Note> {
        assertWorkspaceWritable();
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

        notifyLocalDataMutated();
        return restored;
      },

      async hardDeleteNote(id: string): Promise<void> {
        assertWorkspaceWritable();
        await noteRepo.hardDelete(id);
        const trashedNotes = await noteRepo.list({ onlyDeleted: true });
        set({ trashedNotes, error: null });
        notifyLocalDataMutated();
      },

      async emptyTrash(): Promise<void> {
        assertWorkspaceWritable();
        await noteRepo.emptyTrash();
        const trashedNotes = await noteRepo.list({ onlyDeleted: true });
        set({ trashedNotes, error: null });
        notifyLocalDataMutated();
      },

      async prepareExternalImport(importId: string): Promise<WorkspaceImportPrepareResponse> {
        const currentState = get();
        if (
          currentState.externalImportInProgress &&
          currentState.activeImportId !== null &&
          currentState.activeImportId !== importId
        ) {
          return {
            ok: false,
            reason: 'FLUSH_FAILED',
            error: '当前已有另一项备份导入正在进行中，请等待其完成后再试。',
          };
        }

        const activeCoordinator = getCoordinator();

        // Immediately lock UI editing and store mutations so no new user input can race the flush.
        set({
          externalImportInProgress: true,
          activeImportId: importId,
          importSyncError: null,
        });

        for (let attempt = 0; attempt < 3; attempt += 1) {
          const flushed = await activeCoordinator.flushAll();
          if (!flushed) {
            const failedIds = activeCoordinator.getUnsavedNoteIds();
            const firstError =
              failedIds
                .map((noteId) => get().saveErrorByNoteId[noteId])
                .find((msg): msg is string => typeof msg === 'string' && msg.length > 0) ?? null;

            set({
              externalImportInProgress: false,
              activeImportId: null,
            });

            return {
              ok: false,
              reason: 'FLUSH_FAILED',
              error: firstError
                ? `侧边栏存在未能保存的草稿（${firstError}），已暂停导入。请先在侧边栏重试保存后再试。`
                : '侧边栏存在未保存的草稿且自动保存失败，已暂停导入。请先在侧边栏重试保存后再试。',
            };
          }
          if (!activeCoordinator.hasUnsavedChanges()) {
            break;
          }
        }

        if (activeCoordinator.hasUnsavedChanges()) {
          set({
            externalImportInProgress: false,
            activeImportId: null,
          });
          return {
            ok: false,
            reason: 'FLUSH_FAILED',
            error: '侧边栏仍有正在编辑的未保存草稿，请稍后重试导入。',
          };
        }

        activeCoordinator.pause();
        startImportLockMonitor(importId);

        return { ok: true, flushed: true };
      },

      async completeExternalImport(_importId?: string): Promise<boolean> {
        clearImportLockMonitor();
        const activeCoordinator = getCoordinator();
        // Keep autosave paused until reload actually succeeds so stale drafts cannot write back.
        activeCoordinator.pause();

        try {
          const [folders, notes, trashedNotes, prefs] = await Promise.all([
            folderRepo.list(),
            noteRepo.list(),
            noteRepo.list({ onlyDeleted: true }),
            prefsRepo.getWorkspacePrefs(),
          ]);

          const sortedFolders = [...folders].sort(compareFolders);
          const sortedNotes = [...notes].sort(compareNotes);
          const activeFolderIds = new Set(sortedFolders.map((folder) => folder.id));

          const prevState = get();
          const candidateExpanded = Array.from(
            new Set([...prevState.expandedFolderIds, ...prefs.expandedFolderIds]),
          ).filter((folderId) => activeFolderIds.has(folderId));

          const prevActiveStillExists =
            prevState.activeNoteId !== null &&
            sortedNotes.some((note) => note.id === prevState.activeNoteId);
          const prefsActiveStillExists =
            prefs.lastActiveNoteId !== null &&
            sortedNotes.some((note) => note.id === prefs.lastActiveNoteId);

          const resolvedActiveNoteId = prevActiveStillExists
            ? prevState.activeNoteId
            : prefsActiveStillExists
              ? prefs.lastActiveNoteId
              : (sortedNotes[0]?.id ?? null);

          // Only after reload succeeded do we clear stale coordinator entries and restore editing.
          activeCoordinator.reset();

          set((state) => ({
            initialized: true,
            loading: false,
            error: null,
            folders: sortedFolders,
            notes: sortedNotes,
            trashedNotes,
            activeNoteId: resolvedActiveNoteId,
            expandedFolderIds: candidateExpanded,
            drafts: {},
            saveStatusByNoteId: {},
            saveErrorByNoteId: {},
            syncGeneration: state.syncGeneration + 1,
            externalImportInProgress: false,
            activeImportId: null,
            importSyncError: null,
          }));

          try {
            await prefsRepo.saveWorkspacePrefs({
              expandedFolderIds: candidateExpanded,
              lastActiveNoteId: resolvedActiveNoteId,
            });
          } catch (prefsError: unknown) {
            console.warn('[SideMemo] 刷新工作区偏好失败（已忽略，不影响数据重载）：', prefsError);
          }

          return true;
        } catch (error: unknown) {
          // Keep workspace write-locked & autosave paused until user retries and reload succeeds!
          activeCoordinator.pause();
          set({
            externalImportInProgress: false,
            activeImportId: null,
            importSyncError: getErrorMessage(error, '外部导入已完成，但重新加载工作区数据失败'),
          });
          return false;
        }
      },

      async reloadAfterExternalImport(): Promise<boolean> {
        const currentLock = await readImportLock();
        if (currentLock !== null && isImportLockFresh(currentLock)) {
          getCoordinator().pause();
          startImportLockMonitor(currentLock.importId);
          set({
            externalImportInProgress: true,
            activeImportId: currentLock.importId,
            importSyncError: null,
          });
          return false;
        }
        return get().completeExternalImport();
      },

      async abortExternalImport(importId?: string, requiresReload = false): Promise<void> {
        const state = get();
        if (
          importId !== undefined &&
          state.activeImportId !== null &&
          state.activeImportId !== importId
        ) {
          return;
        }
        clearImportLockMonitor();
        if (requiresReload) {
          await get().completeExternalImport(importId);
          return;
        }
        getCoordinator().resume();
        set({
          externalImportInProgress: false,
          activeImportId: null,
          importSyncError: null,
        });
      },

      syncExternalImportLock(lock: WorkspaceImportLockRecord | null): void {
        if (lock === null || !isImportLockFresh(lock)) {
          return;
        }
        const state = get();
        if (state.externalImportInProgress && state.activeImportId === lock.importId) {
          return;
        }
        if (lock.phase === 'importing') {
          getCoordinator().pause();
          startImportLockMonitor(lock.importId);
          set({
            externalImportInProgress: true,
            activeImportId: lock.importId,
            importSyncError: null,
          });
        }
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
        if (!isWorkspaceWriteLocked()) {
          await get().flushActiveNote();
        }
        set({ sourceViewMode: enabled });
      },

      async toggleSourceViewMode(): Promise<void> {
        await get().setSourceViewMode(!get().sourceViewMode);
      },

      reset(): void {
        clearImportLockMonitor();
        getCoordinator().reset();
        set(createInitialDataState());
      },
    };
  });

  return store;
}

export const useWorkspaceStore = createWorkspaceStore();
