import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { noteRepository } from '@/repositories/noteRepository';
import { workspacePrefsRepository } from '@/repositories/workspacePrefsRepository';
import { createWorkspaceStore, searchNotes, useWorkspaceStore } from '@/stores/workspaceStore';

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
});
