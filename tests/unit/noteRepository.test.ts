import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createFolderRepository } from '@/repositories/folderRepository';
import { createNoteRepository, NOTES_KEY_PREFIX } from '@/repositories/noteRepository';
import { mockBrowserI18nLocale } from './i18nTestUtils';

describe('noteRepository', () => {
  const folderRepository = createFolderRepository();
  const noteRepository = createNoteRepository();

  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
    mockBrowserI18nLocale('zh-CN');
  });

  it('creates root and folder notes, validates folder existence, and starts revision at 1', async () => {
    const folder = await folderRepository.create({ name: '技术笔记' });
    const rootNote = await noteRepository.create({
      title: '快速记录',
      content: '今天要完成 Phase 2A 数据层。',
    });
    const folderNote = await noteRepository.create({
      title: '架构草图',
      content: '## 模块划分',
      folderId: folder.id,
      pinned: true,
    });

    expect(rootNote.folderId).toBeNull();
    expect(rootNote.revision).toBe(1);
    expect(rootNote.deletedAt).toBeNull();

    expect(folderNote.folderId).toBe(folder.id);
    expect(folderNote.pinned).toBe(true);
    expect(folderNote.revision).toBe(1);

    await expect(
      noteRepository.create({ title: '无效目录', folderId: crypto.randomUUID() }),
    ).rejects.toThrow(/目标文件夹不存在或已删除/);

    await folderRepository.softDelete(folder.id);
    await expect(noteRepository.create({ title: '已删目录', folderId: folder.id })).rejects.toThrow(
      /目标文件夹不存在或已删除/,
    );
  });

  it('updates title/content while preserving UUID, incrementing revision monotonically, and enforcing expectedMinRevision', async () => {
    const created = await noteRepository.create({ title: '初始标题', content: 'v1' });

    const updated1 = await noteRepository.updateContent(created.id, {
      title: '修改后标题',
      content: 'v2',
      expectedMinRevision: 1,
    });
    expect(updated1.id).toBe(created.id);
    expect(updated1.title).toBe('修改后标题');
    expect(updated1.content).toBe('v2');
    expect(updated1.revision).toBe(2);

    const updated2 = await noteRepository.updateContent(created.id, {
      content: 'v3',
    });
    expect(updated2.title).toBe('修改后标题');
    expect(updated2.content).toBe('v3');
    expect(updated2.revision).toBe(3);

    await expect(
      noteRepository.updateContent(created.id, { content: 'stale', expectedMinRevision: 10 }),
    ).rejects.toThrow(/版本低于预期/);
  });

  it('moves notes between folders and root while preserving UUID and incrementing revision', async () => {
    const folderA = await folderRepository.create({ name: '目录 A' });
    const folderB = await folderRepository.create({ name: '目录 B' });
    const note = await noteRepository.create({ title: '可移动笔记', folderId: null });

    const movedToA = await noteRepository.moveToFolder(note.id, folderA.id);
    expect(movedToA.id).toBe(note.id);
    expect(movedToA.folderId).toBe(folderA.id);
    expect(movedToA.revision).toBe(2);

    const movedToB = await noteRepository.moveToFolder(note.id, folderB.id);
    expect(movedToB.id).toBe(note.id);
    expect(movedToB.folderId).toBe(folderB.id);
    expect(movedToB.revision).toBe(3);

    const movedToRoot = await noteRepository.moveToFolder(note.id, null);
    expect(movedToRoot.id).toBe(note.id);
    expect(movedToRoot.folderId).toBeNull();
    expect(movedToRoot.revision).toBe(4);

    await expect(noteRepository.moveToFolder(note.id, crypto.randomUUID())).rejects.toThrow(
      /目标文件夹不存在或已删除/,
    );
  });

  it('pins and unpins notes and sorts pinned notes before unpinned notes', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-19T10:00:00.000Z'));
      const older = await noteRepository.create({ title: '较早笔记' });

      vi.setSystemTime(new Date('2026-12-19T11:00:00.000Z'));
      const newer = await noteRepository.create({ title: '较新笔记' });

      let listed = await noteRepository.list();
      expect(listed.map((n) => n.id)).toEqual([newer.id, older.id]);

      vi.setSystemTime(new Date('2026-12-19T10:30:00.000Z'));
      const pinnedOlder = await noteRepository.setPinned(older.id, true);
      expect(pinnedOlder.pinned).toBe(true);
      expect(pinnedOlder.revision).toBe(2);

      listed = await noteRepository.list();
      expect(listed.map((n) => n.id)).toEqual([older.id, newer.id]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('soft-deletes and restores notes, falling back to root when original folder is deleted or missing', async () => {
    const activeFolder = await folderRepository.create({ name: '保留目录' });
    const doomedFolder = await folderRepository.create({ name: '将被删除的目录' });

    const noteInActive = await noteRepository.create({
      title: '留在原目录',
      folderId: activeFolder.id,
    });
    const noteInDoomed = await noteRepository.create({
      title: '目录删除后归根',
      folderId: doomedFolder.id,
    });

    await noteRepository.softDelete(noteInActive.id);
    await noteRepository.softDelete(noteInDoomed.id);
    await folderRepository.softDelete(doomedFolder.id);

    const trashed = await noteRepository.list({ onlyDeleted: true });
    expect(trashed).toHaveLength(2);
    await expect(noteRepository.list()).resolves.toEqual([]);

    const restoredActive = await noteRepository.restore(noteInActive.id);
    expect(restoredActive.deletedAt).toBeNull();
    expect(restoredActive.folderId).toBe(activeFolder.id);

    const restoredOrphaned = await noteRepository.restore(noteInDoomed.id);
    expect(restoredOrphaned.deletedAt).toBeNull();
    expect(restoredOrphaned.folderId).toBeNull();
  });

  it('supports hardDelete and emptyTrash without touching active notes or unrelated keys', async () => {
    await fakeBrowser.storage.local.set({
      'sidememo:phase1:probe:record': { keep: true },
    });

    const folderToDelete = await folderRepository.create({ name: '废纸篓目录' });
    const activeNote = await noteRepository.create({ title: '正常笔记' });
    const trashedNoteA = await noteRepository.create({ title: '待彻底删除 A' });
    const trashedNoteB = await noteRepository.create({ title: '待彻底删除 B' });

    await noteRepository.softDelete(trashedNoteA.id);
    await noteRepository.softDelete(trashedNoteB.id);
    await folderRepository.softDelete(folderToDelete.id);

    await noteRepository.hardDelete(trashedNoteA.id);
    await expect(noteRepository.getById(trashedNoteA.id)).resolves.toBeNull();

    const emptyResult = await noteRepository.emptyTrash();
    expect(emptyResult).toEqual({ deletedNoteCount: 1, deletedFolderCount: 1 });

    await expect(noteRepository.list({ includeDeleted: true })).resolves.toEqual([activeNote]);
    await expect(folderRepository.list({ includeDeleted: true })).resolves.toEqual([]);

    const untouched = await fakeBrowser.storage.local.get('sidememo:phase1:probe:record');
    expect(untouched['sidememo:phase1:probe:record']).toEqual({ keep: true });
  });

  it('defensively skips corrupted note entries without crashing', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const validNote = await noteRepository.create({ title: '完好笔记', content: 'ok' });

    await fakeBrowser.storage.local.set({
      [`${NOTES_KEY_PREFIX}corrupt-1`]: { id: 'not-uuid', revision: -5 },
      [`${NOTES_KEY_PREFIX}corrupt-2`]: null,
    });

    const notes = await noteRepository.list({ includeDeleted: true });
    expect(notes).toEqual([validNote]);
    await expect(noteRepository.getById('corrupt-1')).resolves.toBeNull();
    expect(warnSpy).toHaveBeenCalled();
  });

  it('localizes repository and revision error messages in English without Chinese characters', async () => {
    mockBrowserI18nLocale('en');
    const missingId = crypto.randomUUID();

    await expect(noteRepository.create({ title: 'Test', folderId: missingId })).rejects.toThrow(
      `Target folder not found or deleted: ${missingId}`,
    );
    await expect(noteRepository.updateContent(missingId, { content: 'x' })).rejects.toThrow(
      `Note not found or deleted: ${missingId}`,
    );
    await expect(noteRepository.softDelete(missingId)).rejects.toThrow(
      `Note not found: ${missingId}`,
    );

    const created = await noteRepository.create({ title: 'Doc', content: 'v1' });
    await expect(
      noteRepository.updateContent(created.id, { content: 'stale', expectedMinRevision: 9 }),
    ).rejects.toThrow('Note revision is older than expected (current revision=1, expected >= 9)');
  });
});
