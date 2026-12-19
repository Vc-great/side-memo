import type { Note } from '@/schemas/notes';

export type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

export interface NoteDraftSnapshot {
  title: string;
  content: string;
}

export interface SaveStatusEvent {
  noteId: string;
  status: SaveStatus;
  error: string | null;
  savedNote?: Note;
}

export interface AutosaveCoordinatorOptions {
  debounceMs?: number;
  persistNote: (noteId: string, snapshot: NoteDraftSnapshot) => Promise<Note>;
  onStatusChange?: (event: SaveStatusEvent) => void;
}

export interface AutosaveCoordinator {
  scheduleSave: (noteId: string, snapshot: NoteDraftSnapshot) => void;
  flushNote: (noteId: string) => Promise<boolean>;
  flushAll: () => Promise<boolean>;
  retryNote: (noteId: string) => Promise<boolean>;
  cancelNote: (noteId: string) => void;
  getPendingDraft: (noteId: string) => NoteDraftSnapshot | null;
  getStatus: (noteId: string) => SaveStatus;
  hasUnsavedChanges: (noteId?: string) => boolean;
  reset: () => void;
}

interface NoteSaveEntry {
  latestSnapshot: NoteDraftSnapshot;
  editSeq: number;
  savedSeq: number;
  timer: ReturnType<typeof setTimeout> | null;
  queue: Promise<void>;
  status: SaveStatus;
  lastError: string | null;
  cancelled: boolean;
  generation: number;
}

const DEFAULT_DEBOUNCE_MS = 450;

function formatSaveError(error: unknown): string {
  const detail =
    error instanceof Error && error.message.trim().length > 0
      ? error.message.trim()
      : '本地存储写入失败';
  if (detail.startsWith('保存失败')) {
    return detail;
  }
  return `保存失败：${detail}`;
}

export function createAutosaveCoordinator(
  options: AutosaveCoordinatorOptions,
): AutosaveCoordinator {
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const entries = new Map<string, NoteSaveEntry>();

  function emitStatus(
    noteId: string,
    status: SaveStatus,
    error: string | null,
    savedNote?: Note,
  ): void {
    options.onStatusChange?.({
      noteId,
      status,
      error,
      savedNote,
    });
  }

  function clearEntryTimer(entry: NoteSaveEntry): void {
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
  }

  function enqueueWrite(noteId: string, entry: NoteSaveEntry): Promise<void> {
    const capturedGeneration = entry.generation;

    const nextQueue = entry.queue.then(async () => {
      if (entry.cancelled || entry.generation !== capturedGeneration) {
        return;
      }
      if (entries.get(noteId) !== entry) {
        return;
      }
      if (entry.savedSeq >= entry.editSeq) {
        return;
      }

      const targetSeq = entry.editSeq;
      const snapshotToPersist: NoteDraftSnapshot = {
        title: entry.latestSnapshot.title,
        content: entry.latestSnapshot.content,
      };

      entry.status = 'saving';
      entry.lastError = null;
      emitStatus(noteId, 'saving', null);

      try {
        const savedNote = await options.persistNote(noteId, snapshotToPersist);

        if (
          entry.cancelled ||
          entry.generation !== capturedGeneration ||
          entries.get(noteId) !== entry
        ) {
          return;
        }

        entry.savedSeq = Math.max(entry.savedSeq, targetSeq);

        if (entry.editSeq === entry.savedSeq) {
          entry.status = 'saved';
          entry.lastError = null;
          emitStatus(noteId, 'saved', null, savedNote);
        } else {
          // Newer edits arrived while this write was in flight: keep dirty until latest edit persists.
          entry.status = 'dirty';
          entry.lastError = null;
          emitStatus(noteId, 'dirty', null, savedNote);
        }
      } catch (error: unknown) {
        if (
          entry.cancelled ||
          entry.generation !== capturedGeneration ||
          entries.get(noteId) !== entry
        ) {
          return;
        }

        const errorMessage = formatSaveError(error);
        entry.status = 'error';
        entry.lastError = errorMessage;
        emitStatus(noteId, 'error', errorMessage);
      }
    });

    entry.queue = nextQueue;
    return nextQueue;
  }

  return {
    scheduleSave(noteId: string, snapshot: NoteDraftSnapshot): void {
      let entry = entries.get(noteId);
      if (!entry) {
        entry = {
          latestSnapshot: { title: snapshot.title, content: snapshot.content },
          editSeq: 0,
          savedSeq: 0,
          timer: null,
          queue: Promise.resolve(),
          status: 'idle',
          lastError: null,
          cancelled: false,
          generation: 1,
        };
        entries.set(noteId, entry);
      } else {
        entry.latestSnapshot = { title: snapshot.title, content: snapshot.content };
      }

      clearEntryTimer(entry);
      entry.editSeq += 1;
      entry.status = 'dirty';
      entry.lastError = null;
      emitStatus(noteId, 'dirty', null);

      const activeEntry = entry;
      activeEntry.timer = setTimeout(() => {
        activeEntry.timer = null;
        if (activeEntry.cancelled || entries.get(noteId) !== activeEntry) {
          return;
        }
        void enqueueWrite(noteId, activeEntry);
      }, debounceMs);
    },

    async flushNote(noteId: string): Promise<boolean> {
      const entry = entries.get(noteId);
      if (!entry || entry.cancelled) {
        return true;
      }

      clearEntryTimer(entry);
      await entry.queue;

      while (!entry.cancelled && entries.get(noteId) === entry) {
        if (entry.editSeq <= entry.savedSeq) {
          return entry.status !== 'error';
        }
        await enqueueWrite(noteId, entry);
        if (entry.status === 'error') {
          return false;
        }
      }

      return true;
    },

    async flushAll(): Promise<boolean> {
      const noteIds = Array.from(entries.keys());
      if (noteIds.length === 0) {
        return true;
      }
      const results = await Promise.all(noteIds.map((noteId) => this.flushNote(noteId)));
      return results.every(Boolean);
    },

    async retryNote(noteId: string): Promise<boolean> {
      const entry = entries.get(noteId);
      if (!entry || entry.cancelled) {
        return false;
      }
      if (entry.editSeq <= entry.savedSeq) {
        return true;
      }
      return this.flushNote(noteId);
    },

    cancelNote(noteId: string): void {
      const entry = entries.get(noteId);
      if (!entry) {
        return;
      }
      clearEntryTimer(entry);
      entry.cancelled = true;
      entry.generation += 1;
      entries.delete(noteId);
    },

    getPendingDraft(noteId: string): NoteDraftSnapshot | null {
      const entry = entries.get(noteId);
      if (!entry || entry.cancelled || entry.editSeq <= entry.savedSeq) {
        return null;
      }
      return {
        title: entry.latestSnapshot.title,
        content: entry.latestSnapshot.content,
      };
    },

    getStatus(noteId: string): SaveStatus {
      const entry = entries.get(noteId);
      if (!entry || entry.cancelled) {
        return 'idle';
      }
      return entry.status;
    },

    hasUnsavedChanges(noteId?: string): boolean {
      if (noteId !== undefined) {
        const entry = entries.get(noteId);
        return entry !== undefined && !entry.cancelled && entry.editSeq > entry.savedSeq;
      }
      for (const entry of entries.values()) {
        if (!entry.cancelled && entry.editSeq > entry.savedSeq) {
          return true;
        }
      }
      return false;
    },

    reset(): void {
      for (const entry of entries.values()) {
        clearEntryTimer(entry);
        entry.cancelled = true;
        entry.generation += 1;
      }
      entries.clear();
    },
  };
}
