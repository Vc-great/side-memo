import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createFolderRepository } from '@/repositories/folderRepository';
import { createNoteRepository } from '@/repositories/noteRepository';
import { IMPORT_LOCK_KEY } from '@/repositories/notesStorageKeys';
import {
  readActiveWorkspaceImportLock,
  runExclusiveWorkspaceImport,
  subscribeWorkspaceImportSync,
  type WorkspaceImportLockRecord,
} from '@/services/workspaceImportSync';
import { createWorkspaceStore, WorkspaceWriteLockedError } from '@/stores/workspaceStore';
import { mockBrowserI18nLocale } from './i18nTestUtils';

describe('workspaceImportSync (R09 multi-instance & exclusive lock)', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    // reset() drops the setup-level i18n mock; the store localizes its lock errors via t().
    vi.restoreAllMocks();
    mockBrowserI18nLocale('zh-CN');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('aborts import when ANY one of multiple open Side Panel instances fails to flush its unsaved draft', async () => {
    const noteRepoA = createNoteRepository();
    const noteRepoB = createNoteRepository();
    const folderRepo = createFolderRepository();

    const storeA = createWorkspaceStore({
      folderRepository: folderRepo,
      noteRepository: noteRepoA,
      autosaveDebounceMs: 2000,
    });
    const storeB = createWorkspaceStore({
      folderRepository: folderRepo,
      noteRepository: noteRepoB,
      autosaveDebounceMs: 2000,
    });

    await storeA.getState().initialize();
    const noteA = await storeA.getState().createNote(null);
    await storeA.getState().renameNote(noteA.id, '实例 A 干净笔记');

    await storeB.getState().initialize();
    const noteB = await storeB.getState().createNote(null);

    // Instance B has an unsaved draft whose persistence fails after a delay (Instance A replies ok first!).
    vi.spyOn(noteRepoB, 'updateContent').mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
      throw new Error('Instance B storage quota exceeded');
    });
    storeB.getState().updateActiveDraft({
      title: '实例 B 未保存标题',
      content: '实例 B 无法落盘的草稿',
    });

    const unsubA = subscribeWorkspaceImportSync({
      onPrepare: (importId) => storeA.getState().prepareExternalImport(importId),
      onCompleted: (importId) => storeA.getState().completeExternalImport(importId),
      onAborted: (importId, requiresReload) =>
        storeA.getState().abortExternalImport(importId, requiresReload),
    });
    const unsubB = subscribeWorkspaceImportSync({
      onPrepare: (importId) => storeB.getState().prepareExternalImport(importId),
      onCompleted: (importId) => storeB.getState().completeExternalImport(importId),
      onAborted: (importId, requiresReload) =>
        storeB.getState().abortExternalImport(importId, requiresReload),
    });

    const executeSpy = vi.fn().mockResolvedValue('should-not-run');

    try {
      const outcome = await runExclusiveWorkspaceImport({
        mode: 'merge',
        discoveryWindowMs: 80,
        execute: executeSpy,
      });

      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(outcome.reason).toBe('PREPARE_FAILED');
        expect(outcome.error).toContain('Instance B storage quota exceeded');
      }
      expect(executeSpy).not.toHaveBeenCalled();

      // Wait briefly for BroadcastChannel ABORTED message to reach Instance A.
      await new Promise((resolve) => setTimeout(resolve, 30));

      // Instance A must have been cleanly unlocked; Instance B must keep its draft intact!
      expect(storeA.getState().externalImportInProgress).toBe(false);
      expect(storeB.getState().externalImportInProgress).toBe(false);
      expect(storeB.getState().drafts[noteB.id]?.content).toBe('实例 B 无法落盘的草稿');
      await expect(readActiveWorkspaceImportLock()).resolves.toBeNull();
    } finally {
      unsubA();
      unsubB();
      storeA.getState().reset();
      storeB.getState().reset();
    }
  });

  it('flushes drafts across multiple healthy Side Panel instances and reloads all of them on completion', async () => {
    const storeA = createWorkspaceStore({ autosaveDebounceMs: 2000 });
    const storeB = createWorkspaceStore({ autosaveDebounceMs: 2000 });

    await storeA.getState().initialize();
    const note1 = await storeA.getState().createNote(null);
    const note2 = await storeA.getState().createNote(null);
    await storeA.getState().selectNote(note1.id);

    await storeB.getState().initialize();
    await storeB.getState().selectNote(note2.id);

    storeA.getState().updateActiveDraft({ content: '面板 A 最新未落盘草稿' });
    storeB.getState().updateActiveDraft({ content: '面板 B 最新未落盘草稿' });

    const unsubA = subscribeWorkspaceImportSync({
      onPrepare: (importId) => storeA.getState().prepareExternalImport(importId),
      onCompleted: (importId) => storeA.getState().completeExternalImport(importId),
      onAborted: (importId, requiresReload) =>
        storeA.getState().abortExternalImport(importId, requiresReload),
    });
    const unsubB = subscribeWorkspaceImportSync({
      onPrepare: (importId) => storeB.getState().prepareExternalImport(importId),
      onCompleted: (importId) => storeB.getState().completeExternalImport(importId),
      onAborted: (importId, requiresReload) =>
        storeB.getState().abortExternalImport(importId, requiresReload),
    });

    try {
      const noteRepo = createNoteRepository();
      const outcome = await runExclusiveWorkspaceImport({
        mode: 'merge',
        discoveryWindowMs: 80,
        execute: async () => {
          // Both panels must have flushed before execute runs, and both must be locked!
          expect(storeA.getState().externalImportInProgress).toBe(true);
          expect(storeB.getState().externalImportInProgress).toBe(true);
          await expect(noteRepo.getById(note1.id)).resolves.toMatchObject({
            content: '面板 A 最新未落盘草稿',
          });
          await expect(noteRepo.getById(note2.id)).resolves.toMatchObject({
            content: '面板 B 最新未落盘草稿',
          });
          await noteRepo.create({ title: '导入新增笔记', content: '来自外部备份' });
          return 'done';
        },
      });

      expect(outcome.ok).toBe(true);

      await new Promise((resolve) => setTimeout(resolve, 40));

      expect(storeA.getState().externalImportInProgress).toBe(false);
      expect(storeB.getState().externalImportInProgress).toBe(false);
      expect(storeA.getState().notes.map((n) => n.title)).toContain('导入新增笔记');
      expect(storeB.getState().notes.map((n) => n.title)).toContain('导入新增笔记');
    } finally {
      unsubA();
      unsubB();
      storeA.getState().reset();
      storeB.getState().reset();
    }
  });

  it('prevents concurrent imports from two Options contexts (both same-process and cross-tab storage lock)', async () => {
    let releaseFirstImport: (() => void) | null = null;
    const firstStarted = new Promise<void>((resolve) => {
      releaseFirstImport = resolve;
    });

    let finishExecute!: () => void;
    const executeGate = new Promise<void>((resolve) => {
      finishExecute = resolve;
    });

    const firstImportPromise = runExclusiveWorkspaceImport({
      mode: 'merge',
      discoveryWindowMs: 20,
      execute: async () => {
        releaseFirstImport?.();
        await executeGate;
        return 'first-ok';
      },
    });

    await firstStarted;

    // Concurrent attempt #1: same-process simultaneous invocation
    const secondExecuteSpy = vi.fn().mockResolvedValue('second-should-not-run');
    const secondOutcome = await runExclusiveWorkspaceImport({
      mode: 'replace',
      discoveryWindowMs: 20,
      execute: secondExecuteSpy,
    });

    expect(secondOutcome.ok).toBe(false);
    if (!secondOutcome.ok) {
      expect(secondOutcome.reason).toBe('CONCURRENT_IMPORT');
    }
    expect(secondExecuteSpy).not.toHaveBeenCalled();

    finishExecute();
    const firstOutcome = await firstImportPromise;
    expect(firstOutcome.ok).toBe(true);

    // Concurrent attempt #2: cross-tab scenario where another Options tab holds a fresh storage lock
    const foreignLock: WorkspaceImportLockRecord = {
      importId: 'other-tab-import',
      ownerId: 'other-tab-owner',
      mode: 'replace',
      phase: 'importing',
      startedAt: new Date().toISOString(),
      heartbeatAt: new Date().toISOString(),
      leaseDurationMs: 15_000,
    };
    await fakeBrowser.storage.local.set({ [IMPORT_LOCK_KEY]: foreignLock });

    const crossTabExecuteSpy = vi.fn();
    const crossTabOutcome = await runExclusiveWorkspaceImport({
      mode: 'merge',
      discoveryWindowMs: 20,
      execute: crossTabExecuteSpy,
    });

    expect(crossTabOutcome.ok).toBe(false);
    if (!crossTabOutcome.ok) {
      expect(crossTabOutcome.reason).toBe('CONCURRENT_IMPORT');
    }
    expect(crossTabExecuteSpy).not.toHaveBeenCalled();
    // Foreign lock must NOT have been deleted by the rejected attempt!
    await expect(readActiveWorkspaceImportLock()).resolves.toMatchObject({
      importId: 'other-tab-import',
    });
  });

  it('keeps Side Panel locked beyond 15 seconds while import heartbeat stays fresh, and unlocks only after reload', async () => {
    vi.useFakeTimers();

    const store = createWorkspaceStore({
      autosaveDebounceMs: 500,
      importLockCheckIntervalMs: 3_000,
    });
    await store.getState().initialize();
    const existingNote = await store.getState().createNote(null);

    const unsub = subscribeWorkspaceImportSync({
      onPrepare: (importId) => store.getState().prepareExternalImport(importId),
      onCompleted: (importId) => store.getState().completeExternalImport(importId),
      onAborted: (importId, requiresReload) =>
        store.getState().abortExternalImport(importId, requiresReload),
    });

    let resolveLongImport!: () => void;
    const longImportGate = new Promise<void>((resolve) => {
      resolveLongImport = resolve;
    });

    try {
      const importPromise = runExclusiveWorkspaceImport({
        mode: 'merge',
        discoveryWindowMs: 50,
        heartbeatIntervalMs: 4_000,
        leaseDurationMs: 15_000,
        execute: async () => {
          await longImportGate;
          const repo = createNoteRepository();
          await repo.updateContent(existingNote.id, { content: '22 秒慢导入最终结果' });
          return 'slow-ok';
        },
      });

      // Advance through discovery window and 22 seconds (> 15s!) of active import work.
      await vi.advanceTimersByTimeAsync(100);
      expect(store.getState().externalImportInProgress).toBe(true);

      for (let sec = 0; sec < 22; sec += 2) {
        await vi.advanceTimersByTimeAsync(2_000);
        expect(store.getState().externalImportInProgress).toBe(true);
        expect(store.getState().importSyncError).toBeNull();
      }

      // Past 22 seconds: writes MUST still be strictly locked!
      await expect(store.getState().createNote(null)).rejects.toBeInstanceOf(
        WorkspaceWriteLockedError,
      );
      await expect(store.getState().deleteNote(existingNote.id)).rejects.toBeInstanceOf(
        WorkspaceWriteLockedError,
      );

      // Finish the long import -> Side Panel reloads and unlocks cleanly.
      resolveLongImport();
      const outcome = await importPromise;
      expect(outcome.ok).toBe(true);

      await vi.advanceTimersByTimeAsync(100);
      expect(store.getState().externalImportInProgress).toBe(false);
      expect(store.getState().importSyncError).toBeNull();
      expect(store.getState().notes.find((n) => n.id === existingNote.id)?.content).toBe(
        '22 秒慢导入最终结果',
      );
    } finally {
      unsub();
      store.getState().reset();
    }
  });

  it('transitions to reload-required lock (never silently resumes stale state) if import lock heartbeat expires after a crash', async () => {
    vi.useFakeTimers();

    const store = createWorkspaceStore({
      autosaveDebounceMs: 500,
      importLockCheckIntervalMs: 2_000,
    });
    await store.getState().initialize();

    const crashedLock: WorkspaceImportLockRecord = {
      importId: 'crashed-options-import',
      ownerId: 'dead-options-tab',
      mode: 'replace',
      phase: 'importing',
      startedAt: new Date().toISOString(),
      heartbeatAt: new Date().toISOString(),
      leaseDurationMs: 6_000,
    };
    await fakeBrowser.storage.local.set({ [IMPORT_LOCK_KEY]: crashedLock });

    const prep = await store.getState().prepareExternalImport('crashed-options-import');
    expect(prep).toEqual({ ok: true, flushed: true });
    expect(store.getState().externalImportInProgress).toBe(true);

    // Heartbeat stops (Options tab crashed): after leaseDurationMs passes, monitor flags importSyncError
    // instead of silently unlocking stale state!
    await vi.advanceTimersByTimeAsync(8_000);

    expect(store.getState().externalImportInProgress).toBe(false);
    expect(store.getState().importSyncError).toContain('重新加载工作区');
    await expect(store.getState().createNote(null)).rejects.toBeInstanceOf(
      WorkspaceWriteLockedError,
    );

    // Explicit reload recovers cleanly.
    await expect(store.getState().reloadAfterExternalImport()).resolves.toBe(true);
    expect(store.getState().importSyncError).toBeNull();
    await expect(store.getState().createNote(null)).resolves.toBeDefined();

    store.getState().reset();
  });
});
