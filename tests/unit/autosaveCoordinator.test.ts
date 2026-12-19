import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAutosaveCoordinator,
  type NoteDraftSnapshot,
  type SaveStatusEvent,
} from '@/features/autosave/autosaveCoordinator';
import type { Note } from '@/schemas/notes';

function makeNote(id: string, snapshot: NoteDraftSnapshot, revision = 2): Note {
  const now = new Date().toISOString();
  return {
    id,
    folderId: null,
    title: snapshot.title,
    content: snapshot.content,
    pinned: false,
    createdAt: now,
    updatedAt: now,
    revision,
    deletedAt: null,
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('autosaveCoordinator', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces rapid edits within debounce window into a single persist call', async () => {
    const events: SaveStatusEvent[] = [];
    const persistNote = vi.fn(async (noteId: string, snapshot: NoteDraftSnapshot) =>
      makeNote(noteId, snapshot),
    );

    const coordinator = createAutosaveCoordinator({
      debounceMs: 450,
      persistNote,
      onStatusChange: (event) => events.push(event),
    });

    coordinator.scheduleSave('note-1', { title: '草稿', content: 'H' });
    await vi.advanceTimersByTimeAsync(200);
    coordinator.scheduleSave('note-1', { title: '草稿', content: 'He' });
    await vi.advanceTimersByTimeAsync(200);
    coordinator.scheduleSave('note-1', { title: '最终标题', content: 'Hello World' });

    expect(persistNote).not.toHaveBeenCalled();
    expect(coordinator.getStatus('note-1')).toBe('dirty');

    await vi.advanceTimersByTimeAsync(450);

    expect(persistNote).toHaveBeenCalledTimes(1);
    expect(persistNote).toHaveBeenCalledWith('note-1', {
      title: '最终标题',
      content: 'Hello World',
    });
    expect(coordinator.getStatus('note-1')).toBe('saved');
    expect(coordinator.hasUnsavedChanges('note-1')).toBe(false);
    expect(events[events.length - 1]?.status).toBe('saved');
  });

  it('serializes writes per note and prevents stale write from marking newer edit as saved', async () => {
    const firstWrite = createDeferred<Note>();
    const secondWrite = createDeferred<Note>();
    const startedSnapshots: NoteDraftSnapshot[] = [];
    const statuses: SaveStatusEvent[] = [];

    let callIndex = 0;
    const persistNote = vi.fn((_noteId: string, snapshot: NoteDraftSnapshot) => {
      startedSnapshots.push({ ...snapshot });
      callIndex += 1;
      if (callIndex === 1) {
        return firstWrite.promise;
      }
      return secondWrite.promise;
    });

    const coordinator = createAutosaveCoordinator({
      debounceMs: 300,
      persistNote,
      onStatusChange: (event) => statuses.push(event),
    });

    // Trigger first write and let debounce fire so write #1 is in flight.
    coordinator.scheduleSave('note-1', { title: 'V1', content: 'old content' });
    await vi.advanceTimersByTimeAsync(300);

    expect(persistNote).toHaveBeenCalledTimes(1);
    expect(startedSnapshots[0]).toEqual({ title: 'V1', content: 'old content' });
    expect(coordinator.getStatus('note-1')).toBe('saving');

    // User edits again while write #1 is still in flight.
    coordinator.scheduleSave('note-1', { title: 'V2', content: 'newer content' });
    // Even after write #2's debounce expires, write #2 must wait for write #1 to finish!
    await vi.advanceTimersByTimeAsync(300);
    expect(persistNote).toHaveBeenCalledTimes(1);

    // Finish write #1: status MUST NOT become 'saved' because editSeq (2) !== savedSeq (1).
    firstWrite.resolve(makeNote('note-1', { title: 'V1', content: 'old content' }, 2));
    await vi.advanceTimersByTimeAsync(0);

    expect(statuses.some((event) => event.status === 'saved')).toBe(false);
    expect(persistNote).toHaveBeenCalledTimes(2);
    expect(startedSnapshots[1]).toEqual({ title: 'V2', content: 'newer content' });

    // Now finish write #2: only now should note be marked 'saved'.
    secondWrite.resolve(makeNote('note-1', { title: 'V2', content: 'newer content' }, 3));
    await vi.advanceTimersByTimeAsync(0);

    expect(coordinator.getStatus('note-1')).toBe('saved');
    expect(coordinator.hasUnsavedChanges('note-1')).toBe(false);
    expect(statuses[statuses.length - 1]?.status).toBe('saved');
  });

  it('flushes immediately on flushNote and flushAll without waiting for debounce', async () => {
    const persistNote = vi.fn(async (noteId: string, snapshot: NoteDraftSnapshot) =>
      makeNote(noteId, snapshot),
    );

    const coordinator = createAutosaveCoordinator({
      debounceMs: 500,
      persistNote,
    });

    coordinator.scheduleSave('note-a', { title: 'A', content: 'alpha' });
    coordinator.scheduleSave('note-b', { title: 'B', content: 'beta' });

    expect(persistNote).not.toHaveBeenCalled();

    const flushedA = await coordinator.flushNote('note-a');
    expect(flushedA).toBe(true);
    expect(persistNote).toHaveBeenCalledTimes(1);
    expect(persistNote).toHaveBeenCalledWith('note-a', { title: 'A', content: 'alpha' });
    expect(coordinator.getStatus('note-a')).toBe('saved');
    expect(coordinator.getStatus('note-b')).toBe('dirty');

    const flushedAll = await coordinator.flushAll();
    expect(flushedAll).toBe(true);
    expect(persistNote).toHaveBeenCalledTimes(2);
    expect(persistNote).toHaveBeenLastCalledWith('note-b', { title: 'B', content: 'beta' });
    expect(coordinator.hasUnsavedChanges()).toBe(false);
  });

  it('retains unsaved draft in memory on persist failure and recovers on retryNote', async () => {
    const events: SaveStatusEvent[] = [];
    const persistNote = vi
      .fn<(noteId: string, snapshot: NoteDraftSnapshot) => Promise<Note>>()
      .mockRejectedValueOnce(new Error('QUOTA_BYTES exceeded'))
      .mockImplementationOnce(async (noteId, snapshot) => makeNote(noteId, snapshot, 3));

    const coordinator = createAutosaveCoordinator({
      debounceMs: 200,
      persistNote,
      onStatusChange: (event) => events.push(event),
    });

    coordinator.scheduleSave('note-err', {
      title: '重要草稿',
      content: '不能丢失的正文内容',
    });

    await vi.advanceTimersByTimeAsync(200);

    expect(coordinator.getStatus('note-err')).toBe('error');
    expect(coordinator.hasUnsavedChanges('note-err')).toBe(true);
    expect(coordinator.getPendingDraft('note-err')).toEqual({
      title: '重要草稿',
      content: '不能丢失的正文内容',
    });

    const lastErrorEvent = events[events.length - 1];
    expect(lastErrorEvent?.status).toBe('error');
    expect(lastErrorEvent?.error).toContain('保存失败');
    expect(lastErrorEvent?.error).toContain('QUOTA_BYTES exceeded');

    const retried = await coordinator.retryNote('note-err');
    expect(retried).toBe(true);
    expect(persistNote).toHaveBeenCalledTimes(2);
    expect(persistNote).toHaveBeenLastCalledWith('note-err', {
      title: '重要草稿',
      content: '不能丢失的正文内容',
    });
    expect(coordinator.getStatus('note-err')).toBe('saved');
    expect(coordinator.getPendingDraft('note-err')).toBeNull();
  });

  it('cancels pending timers and ignores stale completions after cancelNote', async () => {
    const deferred = createDeferred<Note>();
    const events: SaveStatusEvent[] = [];
    const persistNote = vi.fn(() => deferred.promise);

    const coordinator = createAutosaveCoordinator({
      debounceMs: 200,
      persistNote,
      onStatusChange: (event) => events.push(event),
    });

    coordinator.scheduleSave('note-del', { title: '待删除', content: 'body' });
    await vi.advanceTimersByTimeAsync(200);
    expect(persistNote).toHaveBeenCalledTimes(1);

    coordinator.cancelNote('note-del');
    const eventCountAfterCancel = events.length;

    deferred.resolve(makeNote('note-del', { title: '待删除', content: 'body' }));
    await Promise.resolve();
    await Promise.resolve();

    expect(events.length).toBe(eventCountAfterCancel);
    expect(coordinator.getStatus('note-del')).toBe('idle');
  });
});
