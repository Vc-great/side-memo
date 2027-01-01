import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  BackupImportError,
  BackupValidationError,
  createBackupRepository,
} from '@/repositories/backupRepository';
import { createFolderRepository } from '@/repositories/folderRepository';
import { createNoteRepository } from '@/repositories/noteRepository';
import {
  FOLDERS_KEY_PREFIX,
  NOTES_KEY_PREFIX,
  REPLACE_RECOVERY_KEY,
} from '@/repositories/notesStorageKeys';
import { createChromeLocalStorageClient } from '@/repositories/storageClient';
import {
  createWorkspacePrefsRepository,
  META_KEY,
  PREFS_KEY,
} from '@/repositories/workspacePrefsRepository';
import { SCHEMA_VERSION, type BackupPayload } from '@/schemas/notes';
import type { StorageClient } from '@/types/storage';
import { mockBrowserI18nLocale } from './i18nTestUtils';

describe('backupRepository and workspacePrefsRepository', () => {
  const folderRepository = createFolderRepository();
  const noteRepository = createNoteRepository();
  const backupRepository = createBackupRepository();
  const prefsRepository = createWorkspacePrefsRepository();

  beforeEach(() => {
    fakeBrowser.reset();
    vi.restoreAllMocks();
    mockBrowserI18nLocale('zh-CN');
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

  it('R04/R10: persists recovery snapshot first, writes incoming data BEFORE removing obsolete keys, and cleans up snapshot last', async () => {
    const baseClient = createChromeLocalStorageClient();
    const operationLog: string[] = [];
    const trackedClient: StorageClient = {
      ...baseClient,
      async set(key, value) {
        if (key === REPLACE_RECOVERY_KEY) {
          const phase = (value as { phase?: string }).phase ?? 'unknown';
          operationLog.push(`set:recovery:${phase}`);
        }
        return baseClient.set(key, value);
      },
      async setMany(entries) {
        operationLog.push('setMany');
        return baseClient.setMany(entries);
      },
      async remove(keys) {
        const keyList = Array.isArray(keys) ? keys : [keys];
        if (keyList.length === 1 && keyList[0] === REPLACE_RECOVERY_KEY) {
          operationLog.push('remove:recovery');
        } else {
          operationLog.push('remove:obsolete');
        }
        return baseClient.remove(keys);
      },
      async clearByPrefix(prefix) {
        operationLog.push(`clearByPrefix:${prefix}`);
        return baseClient.clearByPrefix(prefix);
      },
    };

    const repo = createBackupRepository(trackedClient);
    const oldFolder = await folderRepository.create({ name: '旧目录' });
    await noteRepository.create({ title: '旧笔记', folderId: oldFolder.id });

    const now = '2026-12-19T14:00:00.000Z';
    const incomingPayload: BackupPayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: now,
      folders: [
        {
          id: crypto.randomUUID(),
          name: '新目录',
          sortOrder: 0,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        },
      ],
      notes: [
        {
          id: crypto.randomUUID(),
          folderId: null,
          title: '新笔记',
          content: '新正文',
          pinned: false,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          deletedAt: null,
        },
      ],
    };

    await repo.importBackup(incomingPayload, 'replace');
    expect(operationLog).toEqual([
      'set:recovery:writing',
      'setMany',
      'set:recovery:cleaning',
      'remove:obsolete',
      'remove:recovery',
    ]);
    await expect(repo.getPendingReplaceRecovery()).resolves.toBeNull();
  });

  it('R04 fault injection: preserves existing data intact when replace setMany fails due to quota exceeded', async () => {
    const baseClient = createChromeLocalStorageClient();
    const existingFolder = await folderRepository.create({ name: '现有重要目录' });
    const existingNote = await noteRepository.create({
      title: '现有重要笔记',
      content: '绝不能在配额不足时被提前清空',
      folderId: existingFolder.id,
    });

    const removedKeys: string[] = [];
    const faultyClient: StorageClient = {
      ...baseClient,
      async setMany() {
        throw new Error('QUOTA_BYTES quota exceeded');
      },
      async remove(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        removedKeys.push(...list);
        return baseClient.remove(keys);
      },
    };

    const repo = createBackupRepository(faultyClient);
    const now = '2026-12-19T15:00:00.000Z';
    const incomingPayload: BackupPayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: now,
      folders: [],
      notes: [
        {
          id: crypto.randomUUID(),
          folderId: null,
          title: '过大备份笔记',
          content: 'x'.repeat(1024),
          pinned: false,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          deletedAt: null,
        },
      ],
    };

    await expect(repo.importBackup(incomingPayload, 'replace')).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof BackupImportError &&
        error.code === 'WRITE_FAILED' &&
        error.recovered === true &&
        error.message.includes('已保留原有数据'),
    );

    // No folder or note keys were removed; only the temporary recovery record was cleaned up.
    expect(
      removedKeys.filter(
        (key) => key.startsWith(FOLDERS_KEY_PREFIX) || key.startsWith(NOTES_KEY_PREFIX),
      ),
    ).toEqual([]);
    expect(removedKeys).toEqual([REPLACE_RECOVERY_KEY]);
    const folders = await folderRepository.list({ includeDeleted: true });
    const notes = await noteRepository.list({ includeDeleted: true });
    expect(folders.map((f) => f.id)).toEqual([existingFolder.id]);
    expect(notes.map((n) => n.id)).toEqual([existingNote.id]);
    expect(notes[0]?.content).toBe('绝不能在配额不足时被提前清空');
  });

  it('R04 fault injection: rolls back partially written entries when setMany partially fails', async () => {
    const baseClient = createChromeLocalStorageClient();
    const existingNote = await noteRepository.create({
      title: '原始笔记',
      content: '原始内容必须恢复',
    });

    let failFirstSetMany = true;
    const partialFailClient: StorageClient = {
      ...baseClient,
      async setMany(entries) {
        if (failFirstSetMany) {
          failFirstSetMany = false;
          // Simulate non-atomic partial write of both an overlapping key and a brand-new key before failing
          await baseClient.setMany(entries);
          throw new Error('Simulated mid-write I/O error');
        }
        return baseClient.setMany(entries);
      },
    };

    const repo = createBackupRepository(partialFailClient);
    const now = '2026-12-19T15:00:00.000Z';
    const extraNewId = crypto.randomUUID();
    const incomingPayload: BackupPayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: now,
      folders: [],
      notes: [
        {
          ...existingNote,
          title: '被覆盖一半的标题',
          content: '被覆盖一半的正文',
          updatedAt: now,
          revision: 2,
        },
        {
          id: extraNewId,
          folderId: null,
          title: '多写入的新笔记',
          content: '应被回滚删除',
          pinned: false,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          deletedAt: null,
        },
      ],
    };

    await expect(repo.importBackup(incomingPayload, 'replace')).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof BackupImportError &&
        error.code === 'WRITE_FAILED' &&
        error.recovered === true,
    );

    const notes = await noteRepository.list({ includeDeleted: true });
    expect(notes).toHaveLength(1);
    expect(notes[0]?.id).toBe(existingNote.id);
    expect(notes[0]?.title).toBe('原始笔记');
    expect(notes[0]?.content).toBe('原始内容必须恢复');
  });

  it('R04 fault injection: rolls back to original snapshot when obsolete cleanup remove fails', async () => {
    const baseClient = createChromeLocalStorageClient();
    const existingFolder = await folderRepository.create({ name: '旧目录' });
    const existingNote = await noteRepository.create({
      title: '旧笔记',
      content: '清理失败时应完整恢复',
      folderId: existingFolder.id,
    });

    let failFirstRemove = true;
    const removeFailClient: StorageClient = {
      ...baseClient,
      async remove(keys) {
        if (failFirstRemove) {
          failFirstRemove = false;
          throw new Error('Simulated cleanup remove error');
        }
        return baseClient.remove(keys);
      },
    };

    const repo = createBackupRepository(removeFailClient);
    const now = '2026-12-19T15:30:00.000Z';
    const incomingPayload: BackupPayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: now,
      folders: [],
      notes: [
        {
          id: crypto.randomUUID(),
          folderId: null,
          title: '新备份笔记',
          content: '不应残留',
          pinned: false,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          deletedAt: null,
        },
      ],
    };

    await expect(repo.importBackup(incomingPayload, 'replace')).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof BackupImportError &&
        error.code === 'CLEANUP_FAILED' &&
        error.recovered === true &&
        error.message.includes('已自动回滚并恢复原有数据'),
    );

    const folders = await folderRepository.list({ includeDeleted: true });
    const notes = await noteRepository.list({ includeDeleted: true });
    expect(folders.map((f) => f.id)).toEqual([existingFolder.id]);
    expect(notes.map((n) => n.id)).toEqual([existingNote.id]);
    expect(notes[0]?.content).toBe('清理失败时应完整恢复');
  });

  it('R04 fault injection: reports ROLLBACK_FAILED when both cleanup and rollback fail', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const baseClient = createChromeLocalStorageClient();
    await noteRepository.create({ title: '旧笔记', content: '旧内容' });

    const brokenRemoveClient: StorageClient = {
      ...baseClient,
      async remove() {
        throw new Error('Persistent storage removal failure');
      },
    };

    const repo = createBackupRepository(brokenRemoveClient);
    const now = '2026-12-19T16:00:00.000Z';
    const incomingPayload: BackupPayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: now,
      folders: [],
      notes: [
        {
          id: crypto.randomUUID(),
          folderId: null,
          title: '新笔记',
          content: '新内容',
          pinned: false,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          deletedAt: null,
        },
      ],
    };

    await expect(repo.importBackup(incomingPayload, 'replace')).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof BackupImportError &&
        error.code === 'ROLLBACK_FAILED' &&
        error.recovered === false &&
        error.snapshotPreserved === true,
    );
    expect(errorSpy).toHaveBeenCalled();

    // Recovery snapshot MUST remain preserved in storage so user can export or retry recovery later!
    const pending = await backupRepository.getPendingReplaceRecovery();
    expect(pending).not.toBeNull();
    expect(pending?.phase).toBe('rollback-failed');
    expect(pending?.noteCount).toBe(1);

    // User can export the preserved recovery snapshot even while storage removals are failing.
    const exportedSnapshot = await backupRepository.exportPendingReplaceRecoveryBackup();
    expect(exportedSnapshot?.notes).toHaveLength(1);
    expect(exportedSnapshot?.notes[0]?.title).toBe('旧笔记');

    // Once storage recovers, running recoverInterruptedReplaceImport restores original data and cleans snapshot.
    const recoveryResult = await backupRepository.recoverInterruptedReplaceImport();
    expect(recoveryResult.restoredNotes).toBe(1);
    expect(recoveryResult.removedExtraKeys).toBe(1);
    await expect(backupRepository.getPendingReplaceRecovery()).resolves.toBeNull();

    const restoredNotes = await noteRepository.list({ includeDeleted: true });
    expect(restoredNotes).toHaveLength(1);
    expect(restoredNotes[0]?.title).toBe('旧笔记');
    expect(restoredNotes[0]?.content).toBe('旧内容');
  });

  it('R10 fault injection: forbids replace import when creating recovery snapshot fails without touching existing data', async () => {
    const baseClient = createChromeLocalStorageClient();
    const existingFolder = await folderRepository.create({ name: '原目录' });
    const existingNote = await noteRepository.create({
      title: '原笔记',
      content: '快照失败时不得修改原数据',
      folderId: existingFolder.id,
    });
    await fakeBrowser.storage.local.set({
      'sidememo:phase1:probe:record': { id: 'probe-primary', value: 'keep' },
    });

    const setManySpy = vi.fn();
    const removeSpy = vi.fn();
    const snapshotFailClient: StorageClient = {
      ...baseClient,
      async set(key, value) {
        if (key === REPLACE_RECOVERY_KEY) {
          throw new Error('QUOTA_BYTES quota exceeded while writing recovery snapshot');
        }
        return baseClient.set(key, value);
      },
      async setMany(entries) {
        setManySpy(entries);
        return baseClient.setMany(entries);
      },
      async remove(keys) {
        removeSpy(keys);
        return baseClient.remove(keys);
      },
    };

    const repo = createBackupRepository(snapshotFailClient);
    const now = '2026-12-20T09:00:00.000Z';
    const incomingPayload: BackupPayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: now,
      folders: [],
      notes: [
        {
          id: crypto.randomUUID(),
          folderId: null,
          title: '新笔记',
          content: '不应被写入',
          pinned: false,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          deletedAt: null,
        },
      ],
    };

    await expect(repo.importBackup(incomingPayload, 'replace')).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof BackupImportError &&
        error.code === 'SNAPSHOT_FAILED' &&
        error.recovered === true &&
        error.snapshotPreserved === false,
    );

    expect(setManySpy).not.toHaveBeenCalled();
    expect(removeSpy).not.toHaveBeenCalled();
    await expect(folderRepository.list({ includeDeleted: true })).resolves.toHaveLength(1);
    await expect(noteRepository.getById(existingNote.id)).resolves.toMatchObject({
      title: '原笔记',
      content: '快照失败时不得修改原数据',
    });
    const probe = await fakeBrowser.storage.local.get('sidememo:phase1:probe:record');
    expect(probe['sidememo:phase1:probe:record']).toEqual({ id: 'probe-primary', value: 'keep' });
  });

  it('R10 fault injection: recovers cleanly after simulated abrupt interruption mid-write and mid-cleanup without affecting non-note namespaces', async () => {
    await fakeBrowser.storage.local.set({
      'sidememo:phase1:probe:record': { id: 'probe-primary', value: 'keep-probe' },
      'external:custom:key': 'keep-external',
    });

    const originalFolder = await folderRepository.create({ name: '重要原目录' });
    const originalNote = await noteRepository.create({
      title: '重要原笔记',
      content: '中断后必须通过持久化恢复快照还原',
      folderId: originalFolder.id,
    });
    const newNoteId = crypto.randomUUID();
    const now = '2026-12-20T09:15:00.000Z';

    // Simulate Options page abruptly closing mid-replace (snapshot persisted, partial incoming key written, obsolete keys mixed in).
    const snapshotBeforeCrash = await createChromeLocalStorageClient().getByPrefix('sidememo:v1:');
    const managedBeforeCrash: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(snapshotBeforeCrash)) {
      if (key.startsWith(FOLDERS_KEY_PREFIX) || key.startsWith(NOTES_KEY_PREFIX)) {
        managedBeforeCrash[key] = value;
      }
    }

    await fakeBrowser.storage.local.set({
      [REPLACE_RECOVERY_KEY]: {
        importId: 'crashed-import-1',
        schemaVersion: SCHEMA_VERSION,
        phase: 'cleaning',
        createdAt: now,
        updatedAt: now,
        previousEntries: managedBeforeCrash,
        newlyAddedKeys: [`${NOTES_KEY_PREFIX}${newNoteId}`],
        expectedTargetKeys: [`${NOTES_KEY_PREFIX}${newNoteId}`],
        lastError: null,
      },
      // Simulate dirty mid-crash state: incoming note written AND original note corrupted/overwritten.
      [`${NOTES_KEY_PREFIX}${newNoteId}`]: {
        id: newNoteId,
        folderId: null,
        title: '半成品新笔记',
        content: '中断残留',
        pinned: false,
        createdAt: now,
        updatedAt: now,
        revision: 1,
        deletedAt: null,
      },
      [`${NOTES_KEY_PREFIX}${originalNote.id}`]: {
        ...originalNote,
        title: '被覆盖一半的脏标题',
        content: '被覆盖一半的脏内容',
      },
    });

    // Starting another replace import while a pending recovery snapshot exists MUST be blocked!
    await expect(
      backupRepository.importBackup(
        {
          app: 'SideMemo',
          schemaVersion: SCHEMA_VERSION,
          exportedAt: now,
          folders: [],
          notes: [],
        },
        'replace',
      ),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof BackupImportError &&
        error.code === 'PENDING_RECOVERY' &&
        error.snapshotPreserved === true,
    );

    const summary = await backupRepository.getPendingReplaceRecovery();
    expect(summary).toMatchObject({
      importId: 'crashed-import-1',
      phase: 'cleaning',
      folderCount: 1,
      noteCount: 1,
    });

    const recovered = await backupRepository.recoverInterruptedReplaceImport();
    expect(recovered).toEqual({
      restoredFolders: 1,
      restoredNotes: 1,
      removedExtraKeys: 1,
    });

    // Verify original data restored 100%, extra key removed, snapshot cleaned up, non-note namespaces untouched.
    await expect(backupRepository.getPendingReplaceRecovery()).resolves.toBeNull();
    const folders = await folderRepository.list({ includeDeleted: true });
    const notes = await noteRepository.list({ includeDeleted: true });
    expect(folders.map((f) => f.id)).toEqual([originalFolder.id]);
    expect(notes.map((n) => n.id)).toEqual([originalNote.id]);
    expect(notes[0]?.title).toBe('重要原笔记');
    expect(notes[0]?.content).toBe('中断后必须通过持久化恢复快照还原');

    const probe = await fakeBrowser.storage.local.get('sidememo:phase1:probe:record');
    const external = await fakeBrowser.storage.local.get('external:custom:key');
    expect(probe['sidememo:phase1:probe:record']).toEqual({
      id: 'probe-primary',
      value: 'keep-probe',
    });
    expect(external['external:custom:key']).toBe('keep-external');
  });

  it('R10: passes post-import consistency check when Chrome storage returns objects with sorted property keys', async () => {
    const baseClient = createChromeLocalStorageClient();
    const sortKeysRecursively = (val: unknown): unknown => {
      if (Array.isArray(val)) {
        return val.map(sortKeysRecursively);
      }
      if (typeof val === 'object' && val !== null) {
        const sorted: Record<string, unknown> = {};
        for (const k of Object.keys(val as Record<string, unknown>).sort()) {
          sorted[k] = sortKeysRecursively((val as Record<string, unknown>)[k]);
        }
        return sorted;
      }
      return val;
    };

    const chromeKeySortedClient: StorageClient = {
      ...baseClient,
      async getByPrefix(prefix) {
        const raw = await baseClient.getByPrefix(prefix);
        const reordered: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(raw)) {
          reordered[key] = sortKeysRecursively(value);
        }
        return reordered;
      },
    };

    const repo = createBackupRepository(chromeKeySortedClient);
    await noteRepository.create({ title: '旧笔记', content: '旧内容' });

    const now = '2026-12-20T10:30:00.000Z';
    const incomingId = crypto.randomUUID();
    const incomingPayload: BackupPayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: now,
      folders: [],
      notes: [
        {
          id: incomingId,
          folderId: null,
          title: '键顺序重排兼容笔记',
          content: '# Chrome LevelDB 键序重排测试',
          pinned: false,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          deletedAt: null,
        },
      ],
    };

    const result = await repo.importBackup(incomingPayload, 'replace');
    expect(result.importedNotes).toBe(1);
    await expect(repo.getPendingReplaceRecovery()).resolves.toBeNull();
    await expect(noteRepository.getById(incomingId)).resolves.toMatchObject({
      title: '键顺序重排兼容笔记',
    });
  });

  it('localizes Zod schema validation errors in English without Chinese residue', () => {
    mockBrowserI18nLocale('en');
    const raw = JSON.stringify({
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: '2026-12-21T10:00:00.000Z',
      folders: [
        {
          id: 'invalid-uuid',
          name: 'Broken',
          sortOrder: 0,
          createdAt: '2026-12-21T10:00:00.000Z',
          updatedAt: '2026-12-21T10:00:00.000Z',
          deletedAt: null,
        },
      ],
      notes: [],
    });

    let caught: unknown;
    try {
      backupRepository.parseAndValidateBackup(raw);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BackupValidationError);
    expect((caught as BackupValidationError).code).toBe('INVALID_SCHEMA');
    expect((caught as BackupValidationError).message).toContain(
      'folders.0.id: Must be a valid UUID',
    );
    expect((caught as BackupValidationError).message).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('localizes Zod built-in type errors in both zh-CN and en', () => {
    const raw = JSON.stringify({
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: '2026-12-21T10:00:00.000Z',
      folders: 'not-an-array',
      notes: [],
    });

    mockBrowserI18nLocale('zh-CN');
    expect(() => backupRepository.parseAndValidateBackup(raw)).toThrow(/folders: 字段类型无效/);
    try {
      backupRepository.parseAndValidateBackup(raw);
    } catch (error) {
      expect((error as Error).message).not.toMatch(/Invalid input|expected array/i);
    }

    mockBrowserI18nLocale('en');
    expect(() => backupRepository.parseAndValidateBackup(raw)).toThrow(
      /folders: Invalid field type/,
    );
    try {
      backupRepository.parseAndValidateBackup(raw);
    } catch (error) {
      expect((error as Error).message).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });
});
