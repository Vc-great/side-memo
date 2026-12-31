import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createFolderRepository, FOLDERS_KEY_PREFIX } from '@/repositories/folderRepository';
import { createNoteRepository } from '@/repositories/noteRepository';
import { createWorkspacePrefsRepository, META_KEY } from '@/repositories/workspacePrefsRepository';
import { mockBrowserI18nLocale } from './i18nTestUtils';

describe('folderRepository', () => {
  const folderRepository = createFolderRepository();
  const noteRepository = createNoteRepository();
  const prefsRepository = createWorkspacePrefsRepository();

  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
    mockBrowserI18nLocale('zh-CN');
  });

  it('creates folders with stable UUID, incremental sortOrder, no parentId, and initializes schema meta', async () => {
    const first = await folderRepository.create({ name: '  项目文档  ' });
    const second = await folderRepository.create({ name: '日常灵感' });

    expect(first.name).toBe('项目文档');
    expect(first.sortOrder).toBe(0);
    expect(first.deletedAt).toBeNull();
    expect('parentId' in first).toBe(false);

    expect(second.sortOrder).toBe(1);
    expect(second.id).not.toBe(first.id);

    const listed = await folderRepository.list();
    expect(listed.map((folder) => folder.id)).toEqual([first.id, second.id]);

    const meta = await prefsRepository.getSchemaMeta();
    expect(meta?.schemaVersion).toBe(1);
    const rawMeta = await fakeBrowser.storage.local.get(META_KEY);
    expect(rawMeta[META_KEY]).toBeDefined();
  });

  it('renames a folder while preserving its UUID and rejects invalid names', async () => {
    const folder = await folderRepository.create({ name: '旧名称' });

    const renamed = await folderRepository.rename(folder.id, '  新名称  ');
    expect(renamed.id).toBe(folder.id);
    expect(renamed.name).toBe('新名称');
    expect(renamed.sortOrder).toBe(folder.sortOrder);
    expect(renamed.createdAt).toBe(folder.createdAt);

    const fetched = await folderRepository.getById(folder.id);
    expect(fetched?.name).toBe('新名称');

    await expect(folderRepository.rename(folder.id, '   ')).rejects.toThrow();
    await expect(folderRepository.rename(crypto.randomUUID(), '不存在')).rejects.toThrow(
      /文件夹不存在/,
    );
  });

  it('defaults non-empty folder softDelete to moving active child notes to root while preserving note IDs', async () => {
    const folder = await folderRepository.create({ name: '研发' });
    const childNoteA = await noteRepository.create({
      title: '需求拆解',
      content: '# 需求',
      folderId: folder.id,
    });
    const childNoteB = await noteRepository.create({
      title: '排期记录',
      content: '- 周一',
      folderId: folder.id,
    });
    const unrelatedNote = await noteRepository.create({
      title: '根目录随笔',
      content: '保持不变',
      folderId: null,
    });

    const result = await folderRepository.softDelete(folder.id);

    expect(result.folder.id).toBe(folder.id);
    expect(result.folder.deletedAt).not.toBeNull();
    expect(result.affectedNoteIds.sort()).toEqual([childNoteA.id, childNoteB.id].sort());

    await expect(folderRepository.list()).resolves.toEqual([]);
    await expect(folderRepository.list({ includeDeleted: true })).resolves.toHaveLength(1);

    const updatedA = await noteRepository.getById(childNoteA.id);
    const updatedB = await noteRepository.getById(childNoteB.id);
    const untouched = await noteRepository.getById(unrelatedNote.id);

    expect(updatedA?.id).toBe(childNoteA.id);
    expect(updatedA?.folderId).toBeNull();
    expect(updatedA?.deletedAt).toBeNull();
    expect(updatedA?.revision).toBe(childNoteA.revision + 1);

    expect(updatedB?.id).toBe(childNoteB.id);
    expect(updatedB?.folderId).toBeNull();
    expect(updatedB?.deletedAt).toBeNull();
    expect(updatedB?.revision).toBe(childNoteB.revision + 1);

    expect(untouched?.revision).toBe(unrelatedNote.revision);
  });

  it('supports softDelete with noteAction=move-to-trash to soft-delete child notes together', async () => {
    const folder = await folderRepository.create({ name: '归档' });
    const childNote = await noteRepository.create({
      title: '旧会议纪要',
      content: '正文',
      folderId: folder.id,
    });

    const result = await folderRepository.softDelete(folder.id, { noteAction: 'move-to-trash' });
    expect(result.affectedNoteIds).toEqual([childNote.id]);

    const trashedNote = await noteRepository.getById(childNote.id);
    expect(trashedNote?.deletedAt).not.toBeNull();
    expect(trashedNote?.folderId).toBe(folder.id);
    expect(trashedNote?.revision).toBe(childNote.revision + 1);
  });

  it('supports restore and hardDelete (rescuing any remaining active child notes)', async () => {
    const folder = await folderRepository.create({ name: '临时目录' });
    await folderRepository.softDelete(folder.id);

    const restored = await folderRepository.restore(folder.id);
    expect(restored.deletedAt).toBeNull();
    await expect(folderRepository.list()).resolves.toHaveLength(1);

    const note = await noteRepository.create({ title: '目录内笔记', folderId: folder.id });
    await folderRepository.hardDelete(folder.id);

    await expect(folderRepository.getById(folder.id)).resolves.toBeNull();
    const rescuedNote = await noteRepository.getById(note.id);
    expect(rescuedNote?.folderId).toBeNull();
    expect(rescuedNote?.deletedAt).toBeNull();
  });

  it('defensively skips corrupted folder entries without crashing', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const validFolder = await folderRepository.create({ name: '正常文件夹' });

    await fakeBrowser.storage.local.set({
      [`${FOLDERS_KEY_PREFIX}corrupt-1`]: { id: 'bad-id', name: '', parentId: 'forbidden' },
      [`${FOLDERS_KEY_PREFIX}corrupt-2`]: 'not-an-object',
    });

    const folders = await folderRepository.list({ includeDeleted: true });
    expect(folders).toEqual([validFolder]);
    await expect(folderRepository.getById('corrupt-1')).resolves.toBeNull();
    expect(warnSpy).toHaveBeenCalled();
  });

  it('localizes repository and validation error messages in English without Chinese characters', async () => {
    mockBrowserI18nLocale('en');
    const missingId = crypto.randomUUID();

    await expect(folderRepository.rename(missingId, 'Valid')).rejects.toThrow(
      `Folder not found or deleted: ${missingId}`,
    );
    await expect(folderRepository.softDelete(missingId)).rejects.toThrow(
      `Folder not found: ${missingId}`,
    );
    await expect(folderRepository.create({ name: '   ' })).rejects.toThrow(
      /Folder name cannot be empty/,
    );
  });
});
