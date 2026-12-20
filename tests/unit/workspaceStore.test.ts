import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { folderRepository } from '@/repositories/folderRepository';
import { noteRepository } from '@/repositories/noteRepository';
import { workspacePrefsRepository } from '@/repositories/workspacePrefsRepository';
import {
  createWorkspaceStore,
  searchNotes,
  UnsavedDraftError,
  useWorkspaceStore,
  WorkspaceWriteLockedError,
} from '@/stores/workspaceStore';

describe('workspaceStore', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    useWorkspaceStore.getState().reset();
  });

  afterEach(() => {
    useWorkspaceStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('supports folder CRUD and defaults non-empty folder delete to move-to-root', async () => {
    const store = createWorkspaceStore({ autosaveDebounceMs: 50 });
    await store.getState().initialize();

    const folder = await store.getState().createFolder('工作目录');
    expect(store.getState().folders).toHaveLength(1);
    expect(store.getState().expandedFolderIds).toContain(folder.id);

    const renamed = await store.getState().renameFolder(folder.id, '研发笔记');
    expect(renamed.id).toBe(folder.id);
    expect(store.getState().folders[0]?.name).toBe('研发笔记');

    const childNote = await store.getState().createNote(folder.id);
    expect(childNote.folderId).toBe(folder.id);

    // Default deleteFolder action must preserve notes by moving them to root (folderId = null).
    await store.getState().deleteFolder(folder.id);

    expect(store.getState().folders).toHaveLength(0);
    expect(store.getState().expandedFolderIds).not.toContain(folder.id);

    const movedNote = store.getState().notes.find((n) => n.id === childNote.id);
    expect(movedNote).toBeDefined();
    expect(movedNote?.folderId).toBeNull();
    expect(movedNote?.id).toBe(childNote.id);
    expect(store.getState().trashedNotes).toHaveLength(0);
  });

  it('supports deleting non-empty folder with move-to-trash option', async () => {
    const store = createWorkspaceStore({ autosaveDebounceMs: 50 });
    await store.getState().initialize();

    const folder = await store.getState().createFolder('临时目录');
    const note = await store.getState().createNote(folder.id);

    await store.getState().deleteFolder(folder.id, 'move-to-trash');

    expect(store.getState().folders).toHaveLength(0);
    expect(store.getState().notes).toHaveLength(0);
    expect(store.getState().trashedNotes.map((item) => item.id)).toContain(note.id);
    expect(store.getState().activeNoteId).toBeNull();
  });

  it('supports note CRUD, move preserving UUID, pin sorting, soft delete, restore and emptyTrash', async () => {
    const store = createWorkspaceStore({ autosaveDebounceMs: 50 });
    await store.getState().initialize();

    const folderA = await store.getState().createFolder('目录 A');
    const folderB = await store.getState().createFolder('目录 B');

    const note1 = await store.getState().createNote(folderA.id);
    await store.getState().renameNote(note1.id, '笔记一');

    const note2 = await store.getState().createNote(null);
    await store.getState().renameNote(note2.id, '笔记二');

    // Pin note1 -> note1 should sort ahead of note2 even if note2 was updated later.
    await store.getState().togglePinNote(note1.id);
    expect(store.getState().notes[0]?.id).toBe(note1.id);
    expect(store.getState().notes[0]?.pinned).toBe(true);

    // Move note1 to folderB -> UUID preserved.
    const moved = await store.getState().moveNote(note1.id, folderB.id);
    expect(moved.id).toBe(note1.id);
    expect(moved.folderId).toBe(folderB.id);

    // Soft delete note1 -> moves to trashedNotes, activeNoteId remains valid.
    await store.getState().deleteNote(note1.id);
    expect(store.getState().notes.map((n) => n.id)).not.toContain(note1.id);
    expect(store.getState().trashedNotes.map((n) => n.id)).toContain(note1.id);

    // Restore note1 -> comes back to active notes.
    const restored = await store.getState().restoreNote(note1.id);
    expect(restored.deletedAt).toBeNull();
    expect(store.getState().notes.map((n) => n.id)).toContain(note1.id);
    expect(store.getState().trashedNotes).toHaveLength(0);

    // Delete both and empty trash.
    await store.getState().deleteNote(note1.id);
    await store.getState().deleteNote(note2.id);
    expect(store.getState().trashedNotes).toHaveLength(2);

    await store.getState().hardDeleteNote(note1.id);
    expect(store.getState().trashedNotes).toHaveLength(1);

    await store.getState().emptyTrash();
    expect(store.getState().trashedNotes).toHaveLength(0);
  });

  it('flushes unsaved edits before switching notes and recovers after save error', async () => {
    const store = createWorkspaceStore({ autosaveDebounceMs: 500 });
    await store.getState().initialize();

    const note1 = await store.getState().createNote(null);
    const note2 = await store.getState().createNote(null);

    await store.getState().selectNote(note1.id);
    store.getState().updateActiveDraft({
      title: '切换前编辑的标题',
      content: '切换前未等待防抖的正文',
    });

    // Switch immediately to note2 -> must flush note1 first!
    await store.getState().selectNote(note2.id);
    const persistedNote1 = await noteRepository.getById(note1.id);
    expect(persistedNote1?.title).toBe('切换前编辑的标题');
    expect(persistedNote1?.content).toBe('切换前未等待防抖的正文');

    // Simulate persistence failure on note2 -> draft must stay intact in memory and recover on retry.
    const updateSpy = vi
      .spyOn(noteRepository, 'updateContent')
      .mockRejectedValueOnce(new Error('Storage full'));

    store.getState().updateActiveDraft({
      title: '失败保护标题',
      content: '失败时绝不能丢失的草稿',
    });

    const flushResult = await store.getState().flushActiveNote();
    expect(flushResult).toBe(false);
    expect(store.getState().saveStatusByNoteId[note2.id]).toBe('error');
    expect(store.getState().saveErrorByNoteId[note2.id]).toContain('Storage full');
    expect(store.getState().drafts[note2.id]).toEqual({
      title: '失败保护标题',
      content: '失败时绝不能丢失的草稿',
    });

    updateSpy.mockRestore();

    const retryResult = await store.getState().retrySaveActiveNote();
    expect(retryResult).toBe(true);
    expect(store.getState().saveStatusByNoteId[note2.id]).toBe('saved');

    const persistedNote2 = await noteRepository.getById(note2.id);
    expect(persistedNote2?.title).toBe('失败保护标题');
    expect(persistedNote2?.content).toBe('失败时绝不能丢失的草稿');
  });

  it('restores expandedFolderIds and lastActiveNoteId across re-initialization', async () => {
    const store1 = createWorkspaceStore({ autosaveDebounceMs: 50 });
    await store1.getState().initialize();

    const folder1 = await store1.getState().createFolder('目录一');
    const folder2 = await store1.getState().createFolder('目录二');
    // Collapse folder1 so only folder2 remains expanded.
    await store1.getState().toggleFolderExpanded(folder1.id);

    const noteA = await store1.getState().createNote(folder2.id);
    const noteB = await store1.getState().createNote(null);
    await store1.getState().selectNote(noteA.id);

    // Fresh store instance simulating sidepanel reload.
    const store2 = createWorkspaceStore({ autosaveDebounceMs: 50 });
    await store2.getState().initialize();

    expect(store2.getState().expandedFolderIds).toEqual([folder2.id]);
    expect(store2.getState().activeNoteId).toBe(noteA.id);

    // If lastActiveNoteId no longer exists, fallback cleanly to first active note.
    await noteRepository.softDelete(noteA.id);
    const prefs = await workspacePrefsRepository.getWorkspacePrefs();
    expect(prefs.lastActiveNoteId).toBe(noteA.id);

    const store3 = createWorkspaceStore({ autosaveDebounceMs: 50 });
    await store3.getState().initialize();
    expect(store3.getState().activeNoteId).toBe(noteB.id);
  });

  it('searches across note title, body, and unsaved drafts while returning folderName and snippet', async () => {
    const store = createWorkspaceStore({ autosaveDebounceMs: 500 });
    await store.getState().initialize();

    const projectFolder = await store.getState().createFolder('项目资料');
    const folderNote = await store.getState().createNote(projectFolder.id);
    await store.getState().renameNote(folderNote.id, '架构方案 Architecture');
    store.getState().updateActiveDraft({
      content: '这是详细说明：使用 IndexedDB 还是 chrome.storage.local 持久化。',
    });
    await store.getState().flushActiveNote();

    const rootNote = await store.getState().createNote(null);
    await store.getState().renameNote(rootNote.id, '随手记');
    store.getState().updateActiveDraft({
      content: '今天学习了 Chrome SidePanel API 和 Manifest V3。',
    });
    // Keep rootNote as unsaved draft to verify live draft search!

    const state = store.getState();

    // Case-insensitive title match in folder.
    const titleResults = searchNotes(state.notes, state.folders, 'architecture', state.drafts);
    expect(titleResults).toHaveLength(1);
    expect(titleResults[0]?.note.id).toBe(folderNote.id);
    expect(titleResults[0]?.folderName).toBe('项目资料');
    expect(titleResults[0]?.matchedInTitle).toBe(true);

    // Case-insensitive body match in root note draft.
    const bodyResults = searchNotes(state.notes, state.folders, 'sidepanel', state.drafts);
    expect(bodyResults).toHaveLength(1);
    expect(bodyResults[0]?.note.id).toBe(rootNote.id);
    expect(bodyResults[0]?.folderName).toBe('根目录');
    expect(bodyResults[0]?.matchedInContent).toBe(true);
    expect(bodyResults[0]?.snippet).toContain('SidePanel');
  });

  it('R06: blocks deleteNote when flush fails and only deletes after explicit forceDiscardUnsaved confirmation', async () => {
    const store = createWorkspaceStore({ autosaveDebounceMs: 500 });
    await store.getState().initialize();

    const note = await store.getState().createNote(null);
    store.getState().updateActiveDraft({ title: '已保存标题', content: '已保存正文' });
    await store.getState().flushActiveNote();

    const updateSpy = vi
      .spyOn(noteRepository, 'updateContent')
      .mockRejectedValueOnce(new Error('Disk quota exceeded'));

    store.getState().updateActiveDraft({ content: '尚未落盘的珍贵草稿' });

    await expect(store.getState().deleteNote(note.id)).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof UnsavedDraftError &&
        error.operation === 'delete-note' &&
        error.failedNoteIds.includes(note.id),
    );

    // Note must NOT be deleted and unsaved draft must remain intact!
    expect(store.getState().notes.some((item) => item.id === note.id)).toBe(true);
    expect(store.getState().trashedNotes).toHaveLength(0);
    expect(store.getState().drafts[note.id]?.content).toBe('尚未落盘的珍贵草稿');
    expect(store.getState().saveStatusByNoteId[note.id]).toBe('error');

    // Explicit user confirmation to discard unsaved edits proceeds safely.
    updateSpy.mockRejectedValueOnce(new Error('Still failing'));
    await store.getState().deleteNote(note.id, { forceDiscardUnsaved: true });

    expect(store.getState().notes).toHaveLength(0);
    expect(store.getState().trashedNotes.map((item) => item.id)).toContain(note.id);
    expect(store.getState().drafts[note.id]).toBeUndefined();
  });

  it('R06: blocks deleteFolder when a child note flush fails and protects child draft until explicit confirmation', async () => {
    const store = createWorkspaceStore({ autosaveDebounceMs: 500 });
    await store.getState().initialize();

    const folder = await store.getState().createFolder('重要目录');
    const childNote = await store.getState().createNote(folder.id);

    const updateSpy = vi
      .spyOn(noteRepository, 'updateContent')
      .mockRejectedValueOnce(new Error('Storage write failed'));

    store.getState().updateActiveDraft({ title: '目录内草稿', content: '不能静默丢失的正文' });

    await expect(store.getState().deleteFolder(folder.id, 'move-to-trash')).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof UnsavedDraftError &&
        error.operation === 'delete-folder' &&
        error.failedNoteIds.includes(childNote.id),
    );

    // Folder and child note remain intact.
    expect(store.getState().folders.map((f) => f.id)).toEqual([folder.id]);
    expect(store.getState().notes.map((n) => n.id)).toEqual([childNote.id]);
    expect(store.getState().drafts[childNote.id]?.content).toBe('不能静默丢失的正文');

    // Also blocks move-to-root when child draft failed to flush.
    updateSpy.mockRejectedValueOnce(new Error('Storage write failed again'));
    await expect(store.getState().deleteFolder(folder.id, 'move-to-root')).rejects.toBeInstanceOf(
      UnsavedDraftError,
    );
    expect(store.getState().folders).toHaveLength(1);

    // Explicit confirmation allows folder deletion.
    updateSpy.mockRejectedValueOnce(new Error('Still failing'));
    await store.getState().deleteFolder(folder.id, 'move-to-trash', { forceDiscardUnsaved: true });
    expect(store.getState().folders).toHaveLength(0);
    expect(store.getState().trashedNotes.map((n) => n.id)).toContain(childNote.id);
  });

  it('R06: blocks rapid selectNote and note mutations when flush fails, preserving active draft until retry or explicit switch', async () => {
    const store = createWorkspaceStore({ autosaveDebounceMs: 500 });
    await store.getState().initialize();

    const noteA = await store.getState().createNote(null);
    const noteB = await store.getState().createNote(null);
    await store.getState().selectNote(noteA.id);

    const updateSpy = vi
      .spyOn(noteRepository, 'updateContent')
      .mockRejectedValue(new Error('Temporary storage lock'));

    store.getState().updateActiveDraft({ content: '快速切换时的未保存内容' });

    // Rapid switch to noteB is blocked to keep save error & draft visible.
    await expect(store.getState().selectNote(noteB.id)).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof UnsavedDraftError &&
        error.operation === 'select-note' &&
        error.failedNoteIds.includes(noteA.id),
    );
    expect(store.getState().activeNoteId).toBe(noteA.id);
    expect(store.getState().drafts[noteA.id]?.content).toBe('快速切换时的未保存内容');

    // Mutating operations (rename/move/pin) must also block instead of masking save failure as 'saved'.
    await expect(store.getState().renameNote(noteA.id, '新标题')).rejects.toBeInstanceOf(
      UnsavedDraftError,
    );
    await expect(store.getState().togglePinNote(noteA.id)).rejects.toBeInstanceOf(
      UnsavedDraftError,
    );
    expect(store.getState().saveStatusByNoteId[noteA.id]).toBe('error');

    // Explicit forceSwitchOnSaveError switches active note while still keeping noteA draft in memory.
    await store.getState().selectNote(noteB.id, { forceSwitchOnSaveError: true });
    expect(store.getState().activeNoteId).toBe(noteB.id);
    expect(store.getState().drafts[noteA.id]?.content).toBe('快速切换时的未保存内容');
    expect(store.getState().saveStatusByNoteId[noteA.id]).toBe('error');

    // Once storage recovers, returning and retrying saves cleanly.
    updateSpy.mockRestore();
    await store.getState().selectNote(noteA.id);
    await expect(store.getState().retrySaveActiveNote()).resolves.toBe(true);
    await expect(noteRepository.getById(noteA.id)).resolves.toMatchObject({
      content: '快速切换时的未保存内容',
    });
  });

  it('R05: coordinates external import prepare/lock/complete and rejects prepare when draft flush fails', async () => {
    const store = createWorkspaceStore({ autosaveDebounceMs: 500 });
    await store.getState().initialize();

    const note = await store.getState().createNote(null);
    store.getState().updateActiveDraft({ title: '导入前未落盘标题', content: '导入前未落盘正文' });

    // If flush fails during prepare, import must be rejected and draft preserved.
    const failSpy = vi
      .spyOn(noteRepository, 'updateContent')
      .mockRejectedValueOnce(new Error('Storage busy'));
    const failedPrep = await store.getState().prepareExternalImport('import-1');
    expect(failedPrep.ok).toBe(false);
    expect(store.getState().externalImportInProgress).toBe(false);
    expect(store.getState().drafts[note.id]?.content).toBe('导入前未落盘正文');
    failSpy.mockRestore();

    // When storage is healthy, prepare flushes draft and pauses new writes.
    const okPrep = await store.getState().prepareExternalImport('import-2');
    expect(okPrep).toEqual({ ok: true, flushed: true });
    expect(store.getState().externalImportInProgress).toBe(true);

    const flushed = await noteRepository.getById(note.id);
    expect(flushed?.content).toBe('导入前未落盘正文');

    // Draft updates during import window are ignored so stale writes cannot race the import.
    store.getState().updateActiveDraft({ content: '导入期间不应写入的脏数据' });
    expect(store.getState().drafts[note.id]).toBeUndefined();

    // Simulate Options updating storage externally, then completing import.
    await noteRepository.updateContent(note.id, { content: '外部导入覆盖后的正文' });
    const prevGen = store.getState().syncGeneration;
    await store.getState().completeExternalImport('import-2');

    expect(store.getState().externalImportInProgress).toBe(false);
    expect(store.getState().syncGeneration).toBe(prevGen + 1);
    expect(store.getState().notes.find((item) => item.id === note.id)?.content).toBe(
      '外部导入覆盖后的正文',
    );
  });

  it('R11 fault injection: preserves unsaved draft and retry capability when both autosave and deleteNote fail', async () => {
    const store = createWorkspaceStore({ autosaveDebounceMs: 500 });
    await store.getState().initialize();

    const note = await store.getState().createNote(null);
    store.getState().updateActiveDraft({ title: '已保存标题', content: '已保存正文' });
    await store.getState().flushActiveNote();

    // Fault inject: autosave fails AND subsequent forced softDelete also fails.
    const updateSpy = vi
      .spyOn(noteRepository, 'updateContent')
      .mockRejectedValue(new Error('Storage I/O error'));
    const softDeleteSpy = vi
      .spyOn(noteRepository, 'softDelete')
      .mockRejectedValueOnce(new Error('Soft delete storage write failed'));

    store.getState().updateActiveDraft({
      title: '删除失败必须保留的标题',
      content: '删除失败时不能清理草稿和重试能力',
    });

    // First delete attempt blocked by UnsavedDraftError.
    await expect(store.getState().deleteNote(note.id)).rejects.toBeInstanceOf(UnsavedDraftError);

    // User chooses forceDiscardUnsaved, but softDelete itself fails!
    await expect(
      store.getState().deleteNote(note.id, { forceDiscardUnsaved: true }),
    ).rejects.toThrow('Soft delete storage write failed');

    // Note, draft, error status, and autosave coordinator entry MUST remain intact!
    expect(store.getState().notes.some((item) => item.id === note.id)).toBe(true);
    expect(store.getState().trashedNotes).toHaveLength(0);
    expect(store.getState().drafts[note.id]).toEqual({
      title: '删除失败必须保留的标题',
      content: '删除失败时不能清理草稿和重试能力',
    });
    expect(store.getState().saveStatusByNoteId[note.id]).toBe('error');

    // Once storage recovers, retrying save MUST succeed and persist the preserved draft.
    updateSpy.mockRestore();
    softDeleteSpy.mockRestore();

    await expect(store.getState().retrySaveActiveNote()).resolves.toBe(true);
    expect(store.getState().saveStatusByNoteId[note.id]).toBe('saved');
    expect(store.getState().drafts[note.id]).toBeUndefined();

    const persisted = await noteRepository.getById(note.id);
    expect(persisted?.title).toBe('删除失败必须保留的标题');
    expect(persisted?.content).toBe('删除失败时不能清理草稿和重试能力');
  });

  it('R11 fault injection: preserves child draft and retry capability when folder softDelete fails after forceDiscardUnsaved', async () => {
    const store = createWorkspaceStore({ autosaveDebounceMs: 500 });
    await store.getState().initialize();

    const folder = await store.getState().createFolder('故障目录');
    const childNote = await store.getState().createNote(folder.id);

    const updateSpy = vi
      .spyOn(noteRepository, 'updateContent')
      .mockRejectedValue(new Error('Autosave failed'));
    const folderDeleteSpy = vi
      .spyOn(folderRepository, 'softDelete')
      .mockRejectedValueOnce(new Error('Folder softDelete failed'));

    store.getState().updateActiveDraft({ content: '目录删除失败后应可继续重试保存' });

    await expect(
      store.getState().deleteFolder(folder.id, 'move-to-trash', { forceDiscardUnsaved: true }),
    ).rejects.toThrow('Folder softDelete failed');

    expect(store.getState().folders.some((item) => item.id === folder.id)).toBe(true);
    expect(store.getState().drafts[childNote.id]?.content).toBe('目录删除失败后应可继续重试保存');

    updateSpy.mockRestore();
    folderDeleteSpy.mockRestore();

    await expect(store.getState().retrySaveActiveNote()).resolves.toBe(true);
    const persisted = await noteRepository.getById(childNote.id);
    expect(persisted?.content).toBe('目录删除失败后应可继续重试保存');
  });

  it('R09: enforces unified store-level write protection for all mutations during import lock', async () => {
    const store = createWorkspaceStore({ autosaveDebounceMs: 500 });
    await store.getState().initialize();

    const folder = await store.getState().createFolder('目录一');
    const note = await store.getState().createNote(folder.id);
    const trashed = await store.getState().createNote(null);
    await store.getState().deleteNote(trashed.id);

    const prep = await store.getState().prepareExternalImport('lock-guard-import');
    expect(prep).toEqual({ ok: true, flushed: true });
    expect(store.getState().externalImportInProgress).toBe(true);

    // Every single data-mutating store operation must reject with WorkspaceWriteLockedError!
    await expect(store.getState().createFolder('新目录')).rejects.toBeInstanceOf(
      WorkspaceWriteLockedError,
    );
    await expect(store.getState().renameFolder(folder.id, '改名')).rejects.toBeInstanceOf(
      WorkspaceWriteLockedError,
    );
    await expect(store.getState().deleteFolder(folder.id)).rejects.toBeInstanceOf(
      WorkspaceWriteLockedError,
    );
    await expect(store.getState().createNote(null)).rejects.toBeInstanceOf(
      WorkspaceWriteLockedError,
    );
    await expect(store.getState().renameNote(note.id, '改标题')).rejects.toBeInstanceOf(
      WorkspaceWriteLockedError,
    );
    await expect(store.getState().moveNote(note.id, null)).rejects.toBeInstanceOf(
      WorkspaceWriteLockedError,
    );
    await expect(store.getState().togglePinNote(note.id)).rejects.toBeInstanceOf(
      WorkspaceWriteLockedError,
    );
    await expect(store.getState().deleteNote(note.id)).rejects.toBeInstanceOf(
      WorkspaceWriteLockedError,
    );
    await expect(store.getState().restoreNote(trashed.id)).rejects.toBeInstanceOf(
      WorkspaceWriteLockedError,
    );
    await expect(store.getState().hardDeleteNote(trashed.id)).rejects.toBeInstanceOf(
      WorkspaceWriteLockedError,
    );
    await expect(store.getState().emptyTrash()).rejects.toBeInstanceOf(WorkspaceWriteLockedError);

    // Draft updates and save retries are also blocked while locked.
    store.getState().updateActiveDraft({ title: '不应写入', content: '不应写入' });
    expect(store.getState().drafts).toEqual({});
    await expect(store.getState().retrySaveActiveNote()).resolves.toBe(false);

    store.getState().reset();
  });

  it('R09: keeps workspace locked when post-import reload fails and only unlocks after reloadAfterExternalImport succeeds', async () => {
    const store = createWorkspaceStore({ autosaveDebounceMs: 500 });
    await store.getState().initialize();

    const note = await store.getState().createNote(null);
    await store.getState().prepareExternalImport('reload-fail-import');

    await noteRepository.updateContent(note.id, { content: '外部导入后的最新正文' });

    // Fault inject: storage read fails when Side Panel attempts to reload after import completes.
    const listSpy = vi
      .spyOn(noteRepository, 'list')
      .mockRejectedValueOnce(new Error('Storage read timeout after import'));

    const reloaded = await store.getState().completeExternalImport('reload-fail-import');
    expect(reloaded).toBe(false);
    expect(store.getState().externalImportInProgress).toBe(false);
    expect(store.getState().importSyncError).toContain('Storage read timeout after import');

    // Workspace MUST remain write-locked until reload succeeds!
    await expect(store.getState().createNote(null)).rejects.toSatisfy(
      (err: unknown) => err instanceof WorkspaceWriteLockedError && err.reason === 'reload-failed',
    );
    await expect(store.getState().deleteNote(note.id)).rejects.toBeInstanceOf(
      WorkspaceWriteLockedError,
    );
    await expect(store.getState().moveNote(note.id, null)).rejects.toBeInstanceOf(
      WorkspaceWriteLockedError,
    );
    store.getState().updateActiveDraft({ content: '重载失败期间不可编辑' });
    expect(store.getState().drafts[note.id]).toBeUndefined();

    // Restore storage read and run explicit recovery action.
    listSpy.mockRestore();
    await expect(store.getState().reloadAfterExternalImport()).resolves.toBe(true);
    expect(store.getState().importSyncError).toBeNull();
    expect(store.getState().notes.find((n) => n.id === note.id)?.content).toBe(
      '外部导入后的最新正文',
    );

    // Editing and writes now succeed normally again.
    await expect(store.getState().createNote(null)).resolves.toBeDefined();
    store.getState().reset();
  });
});
