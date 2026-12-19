import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { BackupValidationError, createBackupRepository } from '@/repositories/backupRepository';
import { createFolderRepository } from '@/repositories/folderRepository';
import { createNoteRepository } from '@/repositories/noteRepository';
import {
  createWorkspacePrefsRepository,
  META_KEY,
  PREFS_KEY,
} from '@/repositories/workspacePrefsRepository';
import { SCHEMA_VERSION, type BackupPayload } from '@/schemas/notes';

describe('backupRepository and workspacePrefsRepository', () => {
  const folderRepository = createFolderRepository();
  const noteRepository = createNoteRepository();
  const backupRepository = createBackupRepository();
  const prefsRepository = createWorkspacePrefsRepository();

  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
  });

  it('exports full backup payload including active and soft-deleted folders and notes', async () => {
    const folder = await folderRepository.create({ name: '工作' });
    const activeNote = await noteRepository.create({
      title: '周报',
      content: '已完成核心数据层。',
      folderId: folder.id,
    });
    const trashedNote = await noteRepository.create({
      title: '草稿',
      content: '待删除',
    });
    await noteRepository.softDelete(trashedNote.id);

    const backup = await backupRepository.exportBackup();

    expect(backup.app).toBe('SideMemo');
    expect(backup.schemaVersion).toBe(SCHEMA_VERSION);
    expect(backup.folders).toHaveLength(1);
    expect(backup.notes).toHaveLength(2);

    const preview = backupRepository.parseAndValidateBackup(JSON.stringify(backup));
    expect(preview.folderCount).toBe(1);
    expect(preview.trashedFolderCount).toBe(0);
    expect(preview.activeNoteCount).toBe(1);
    expect(preview.trashedNoteCount).toBe(1);
    expect(preview.orphanFolderRefsNormalized).toBe(0);
    expect(preview.payload.notes.map((n) => n.id)).toContain(activeNote.id);
  });

  it('rejects malformed JSON, invalid schema, nested parentId, and duplicate IDs', () => {
    expect(() => backupRepository.parseAndValidateBackup('{not valid json')).toThrow(
      BackupValidationError,
    );

    try {
      backupRepository.parseAndValidateBackup('{not valid json');
    } catch (error) {
      expect(error).toBeInstanceOf(BackupValidationError);
      expect((error as BackupValidationError).code).toBe('INVALID_JSON');
    }

    const baseTimestamp = '2026-12-19T12:00:00.000Z';
    const folderId = crypto.randomUUID();
    const noteId = crypto.randomUUID();

    // 不支持的 schemaVersion
    expect(() =>
      backupRepository.parseAndValidateBackup(
        JSON.stringify({
          app: 'SideMemo',
          schemaVersion: 99,
          exportedAt: baseTimestamp,
          folders: [],
          notes: [],
        }),
      ),
    ).toThrow(/格式校验失败/);

    // 禁止文件夹包含 parentId
    expect(() =>
      backupRepository.parseAndValidateBackup(
        JSON.stringify({
          app: 'SideMemo',
          schemaVersion: 1,
          exportedAt: baseTimestamp,
          folders: [
            {
              id: folderId,
              parentId: crypto.randomUUID(),
              name: '违规子目录',
              sortOrder: 0,
              createdAt: baseTimestamp,
              updatedAt: baseTimestamp,
              deletedAt: null,
            },
          ],
          notes: [],
        }),
      ),
    ).toThrow(/格式校验失败/);

    // 重复文件夹 ID
    expect(() =>
      backupRepository.parseAndValidateBackup(
        JSON.stringify({
          app: 'SideMemo',
          schemaVersion: 1,
          exportedAt: baseTimestamp,
          folders: [
            {
              id: folderId,
              name: '目录 1',
              sortOrder: 0,
              createdAt: baseTimestamp,
              updatedAt: baseTimestamp,
              deletedAt: null,
            },
            {
              id: folderId,
              name: '目录 2',
              sortOrder: 1,
              createdAt: baseTimestamp,
              updatedAt: baseTimestamp,
              deletedAt: null,
            },
          ],
          notes: [],
        }),
      ),
    ).toThrow(/重复的文件夹 ID/);

    // 重复笔记 ID
    expect(() =>
      backupRepository.parseAndValidateBackup(
        JSON.stringify({
          app: 'SideMemo',
          schemaVersion: 1,
          exportedAt: baseTimestamp,
          folders: [],
          notes: [
            {
              id: noteId,
              folderId: null,
              title: 'A',
              content: '',
              pinned: false,
              createdAt: baseTimestamp,
              updatedAt: baseTimestamp,
              revision: 1,
              deletedAt: null,
            },
            {
              id: noteId,
              folderId: null,
              title: 'B',
              content: '',
              pinned: false,
              createdAt: baseTimestamp,
              updatedAt: baseTimestamp,
              revision: 1,
              deletedAt: null,
            },
          ],
        }),
      ),
    ).toThrow(/重复的笔记 ID/);
  });

  it('normalizes orphan folderId references safely during backup validation', () => {
    const now = '2026-12-19T12:00:00.000Z';
    const rawBackup: BackupPayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: now,
      folders: [],
      notes: [
        {
          id: crypto.randomUUID(),
          folderId: crypto.randomUUID(),
          title: '孤儿笔记',
          content: '原目录丢失',
          pinned: false,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          deletedAt: null,
        },
      ],
    };

    const preview = backupRepository.parseAndValidateBackup(JSON.stringify(rawBackup));
    expect(preview.orphanFolderRefsNormalized).toBe(1);
    expect(preview.payload.notes[0]?.folderId).toBeNull();
  });

  it('replace import replaces only folders and notes namespaces without touching unrelated keys', async () => {
    await fakeBrowser.storage.local.set({
      'sidememo:phase1:probe:record': { id: 'probe-primary', value: 'keep' },
      'other:custom:key': 'untouched',
    });

    const oldFolder = await folderRepository.create({ name: '旧目录' });
    await noteRepository.create({ title: '旧笔记', folderId: oldFolder.id });

    const now = '2026-12-19T14:00:00.000Z';
    const incomingFolderId = crypto.randomUUID();
    const incomingNoteId = crypto.randomUUID();
    const incomingPayload: BackupPayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: now,
      folders: [
        {
          id: incomingFolderId,
          name: '导入目录',
          sortOrder: 0,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        },
      ],
      notes: [
        {
          id: incomingNoteId,
          folderId: incomingFolderId,
          title: '导入笔记',
          content: '# 恢复成功',
          pinned: true,
          createdAt: now,
          updatedAt: now,
          revision: 2,
          deletedAt: null,
        },
      ],
    };

    const result = await backupRepository.importBackup(incomingPayload, 'replace');
    expect(result.mode).toBe('replace');
    expect(result.importedFolders).toBe(1);
    expect(result.importedNotes).toBe(1);

    const folders = await folderRepository.list({ includeDeleted: true });
    const notes = await noteRepository.list({ includeDeleted: true });
    expect(folders.map((f) => f.id)).toEqual([incomingFolderId]);
    expect(notes.map((n) => n.id)).toEqual([incomingNoteId]);

    const probe = await fakeBrowser.storage.local.get('sidememo:phase1:probe:record');
    const external = await fakeBrowser.storage.local.get('other:custom:key');
    expect(probe['sidememo:phase1:probe:record']).toEqual({ id: 'probe-primary', value: 'keep' });
    expect(external['other:custom:key']).toBe('untouched');
  });

  it('merge import keeps non-conflicting local data and resolves ID conflicts by newer updatedAt', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-19T10:00:00.000Z'));
      const localOnlyNote = await noteRepository.create({ title: '仅本地存在' });
      const olderLocalNote = await noteRepository.create({ title: '本地较旧版本', content: 'old' });

      vi.setSystemTime(new Date('2026-12-19T12:00:00.000Z'));
      const newerLocalNote = await noteRepository.create({
        title: '本地较新版本',
        content: 'local-new',
      });

      const remoteOnlyNoteId = crypto.randomUUID();
      const incomingPayload: BackupPayload = {
        app: 'SideMemo',
        schemaVersion: 1,
        exportedAt: '2026-12-19T13:00:00.000Z',
        folders: [],
        notes: [
          {
            ...olderLocalNote,
            title: '备份较新版本',
            content: 'backup-new',
            updatedAt: '2026-12-19T11:00:00.000Z',
            revision: 2,
          },
          {
            ...newerLocalNote,
            title: '备份较旧版本',
            content: 'backup-old',
            updatedAt: '2026-12-19T11:30:00.000Z',
            revision: 1,
          },
          {
            id: remoteOnlyNoteId,
            folderId: null,
            title: '仅备份存在',
            content: 'remote',
            pinned: false,
            createdAt: '2026-12-19T09:00:00.000Z',
            updatedAt: '2026-12-19T09:00:00.000Z',
            revision: 1,
            deletedAt: null,
          },
        ],
      };

      const result = await backupRepository.importBackup(incomingPayload, 'merge');
      expect(result.importedNotes).toBe(2);
      expect(result.skippedNotes).toBe(1);

      await expect(noteRepository.getById(localOnlyNote.id)).resolves.toMatchObject({
        title: '仅本地存在',
      });
      await expect(noteRepository.getById(olderLocalNote.id)).resolves.toMatchObject({
        title: '备份较新版本',
        content: 'backup-new',
      });
      await expect(noteRepository.getById(newerLocalNote.id)).resolves.toMatchObject({
        title: '本地较新版本',
        content: 'local-new',
      });
      await expect(noteRepository.getById(remoteOnlyNoteId)).resolves.toMatchObject({
        title: '仅备份存在',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('persists workspace prefs and safely falls back when prefs or meta are corrupted', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const initialPrefs = await prefsRepository.getWorkspacePrefs();
    expect(initialPrefs.expandedFolderIds).toEqual([]);
    expect(initialPrefs.lastActiveNoteId).toBeNull();

    const folderId = crypto.randomUUID();
    const noteId = crypto.randomUUID();
    const saved = await prefsRepository.saveWorkspacePrefs({
      expandedFolderIds: [folderId, folderId],
      lastActiveNoteId: noteId,
    });
    expect(saved.expandedFolderIds).toEqual([folderId]);
    expect(saved.lastActiveNoteId).toBe(noteId);

    const reloaded = await prefsRepository.getWorkspacePrefs();
    expect(reloaded.expandedFolderIds).toEqual([folderId]);
    expect(reloaded.lastActiveNoteId).toBe(noteId);

    // 写入损坏数据验证防御性回退
    await fakeBrowser.storage.local.set({
      [PREFS_KEY]: { expandedFolderIds: 'corrupt', lastActiveNoteId: 123 },
      [META_KEY]: { schemaVersion: 'broken' },
    });

    const fallbackPrefs = await prefsRepository.getWorkspacePrefs();
    expect(fallbackPrefs.expandedFolderIds).toEqual([]);
    expect(fallbackPrefs.lastActiveNoteId).toBeNull();

    const recoveredMeta = await prefsRepository.ensureSchemaMeta();
    expect(recoveredMeta.schemaVersion).toBe(SCHEMA_VERSION);
    expect(warnSpy).toHaveBeenCalled();
  });
});
