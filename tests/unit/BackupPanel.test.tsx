import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntdApp, ConfigProvider } from 'antd';
import enUS from 'antd/locale/en_US';
import zhCN from 'antd/locale/zh_CN';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { BackupPanel } from '@/features/backup/BackupPanel';
import { backupRepository, createBackupRepository } from '@/repositories/backupRepository';
import { folderRepository } from '@/repositories/folderRepository';
import { noteRepository } from '@/repositories/noteRepository';
import {
  buildNoteStorageKey,
  NOTES_KEY_PREFIX,
  REPLACE_RECOVERY_KEY,
} from '@/repositories/notesStorageKeys';
import { storageProbeRepository } from '@/repositories/storageProbeRepository';
import { SCHEMA_VERSION, type BackupPayload } from '@/schemas/notes';
import { subscribeWorkspaceImportSync } from '@/services/workspaceImportSync';
import { createWorkspaceStore } from '@/stores/workspaceStore';
import { sideMemoTheme } from '@/styles/theme';
import { mockBrowserI18nLocale } from './i18nTestUtils';

function renderBackupPanel(onDataChanged?: () => void) {
  return render(
    <ConfigProvider locale={zhCN} theme={sideMemoTheme}>
      <AntdApp>
        <BackupPanel onDataChanged={onDataChanged} />
      </AntdApp>
    </ConfigProvider>,
  );
}

function createJsonFile(content: string, name = 'backup.json'): File {
  return new File([content], name, { type: 'application/json' });
}

describe('BackupPanel', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('displays local stats and exports a valid JSON backup file', async () => {
    const user = userEvent.setup();
    const folder = await folderRepository.create({ name: '工作目录' });
    await noteRepository.create({
      title: '周报',
      content: '# 本周进展',
      folderId: folder.id,
    });
    const trashed = await noteRepository.create({
      title: '废弃草稿',
      content: '已软删除',
    });
    await noteRepository.softDelete(trashed.id);

    let exportedBlob: Blob | null = null;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((obj) => {
      exportedBlob = obj as Blob;
      return 'blob:sidememo-export';
    });
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    renderBackupPanel();

    await waitFor(() => {
      expect(screen.getByTestId('backup-stat-folders')).toHaveTextContent('1');
      expect(screen.getByTestId('backup-stat-notes')).toHaveTextContent('1');
      expect(screen.getByTestId('backup-stat-trash')).toHaveTextContent('1');
      expect(screen.getByTestId('backup-stat-schema')).toHaveTextContent(`v${SCHEMA_VERSION}`);
    });

    await user.click(screen.getByTestId('backup-export-btn'));

    const successAlert = await screen.findByTestId('backup-success-alert');
    expect(successAlert).toHaveTextContent('JSON 备份已导出');
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith('blob:sidememo-export');
    expect(exportedBlob).not.toBeNull();
  });

  it('rejects malformed JSON with a clear Chinese error alert and does not touch existing data', async () => {
    const user = userEvent.setup();
    const existingNote = await noteRepository.create({
      title: '本地重要笔记',
      content: '绝不能被损坏文件覆盖',
    });

    renderBackupPanel();

    await waitFor(() => {
      expect(screen.getByTestId('backup-stat-notes')).toHaveTextContent('1');
    });

    const input = screen.getByTestId('backup-file-input') as HTMLInputElement;
    await user.upload(input, createJsonFile('{ invalid json !!!', 'broken.json'));

    const errorAlert = await screen.findByTestId('backup-error-alert');
    expect(errorAlert).toHaveTextContent('备份文件校验未通过');
    expect(errorAlert).toHaveTextContent('不是有效的 JSON');
    expect(screen.queryByTestId('backup-import-confirm-modal')).not.toBeInTheDocument();

    const persisted = await noteRepository.getById(existingNote.id);
    expect(persisted?.title).toBe('本地重要笔记');
    expect(persisted?.content).toBe('绝不能被损坏文件覆盖');
  });

  it('opens confirmation modal with preview and orphan warning, and merges notes by default', async () => {
    const user = userEvent.setup();
    const onDataChanged = vi.fn();

    const existingLocalNote = await noteRepository.create({
      title: '本地原有笔记',
      content: '保持存在',
    });

    const now = '2026-12-19T13:00:00.000Z';
    const incomingFolderId = crypto.randomUUID();
    const incomingNoteId = crypto.randomUUID();
    const orphanNoteId = crypto.randomUUID();
    const trashedNoteId = crypto.randomUUID();

    const payload: BackupPayload = {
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
          title: '导入的活跃笔记',
          content: '内容 A',
          pinned: false,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          deletedAt: null,
        },
        {
          id: orphanNoteId,
          folderId: crypto.randomUUID(),
          title: '孤立目录笔记',
          content: '原目录丢失',
          pinned: false,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          deletedAt: null,
        },
        {
          id: trashedNoteId,
          folderId: null,
          title: '备份中的回收站笔记',
          content: '已删除',
          pinned: false,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          deletedAt: now,
        },
      ],
    };

    renderBackupPanel(onDataChanged);

    await waitFor(() => {
      expect(screen.getByTestId('backup-stat-notes')).toHaveTextContent('1');
    });

    const input = screen.getByTestId('backup-file-input') as HTMLInputElement;
    await user.upload(input, createJsonFile(JSON.stringify(payload), 'merge-backup.json'));

    const modal = await screen.findByTestId('backup-import-confirm-modal');
    expect(modal).toHaveTextContent('merge-backup.json');
    expect(modal).toHaveTextContent('活跃目录数');
    expect(modal).toHaveTextContent('活跃笔记数');
    expect(modal).toHaveTextContent('回收站笔记数');
    expect(within(modal).getByTestId('backup-orphan-warning')).toHaveTextContent('根目录');
    expect(within(modal).queryByTestId('backup-replace-warning')).not.toBeInTheDocument();

    // 默认选中 merge 模式，点击确认
    await user.click(within(modal).getByTestId('backup-confirm-import-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('backup-import-confirm-modal')).not.toBeInTheDocument();
      expect(screen.getByTestId('backup-success-alert')).toHaveTextContent('合并导入已完成');
      expect(screen.getByTestId('backup-stat-folders')).toHaveTextContent('1');
      expect(screen.getByTestId('backup-stat-notes')).toHaveTextContent('3');
      expect(screen.getByTestId('backup-stat-trash')).toHaveTextContent('1');
    });

    expect(onDataChanged).toHaveBeenCalledTimes(1);
    await expect(noteRepository.getById(existingLocalNote.id)).resolves.toMatchObject({
      title: '本地原有笔记',
    });
    await expect(noteRepository.getById(orphanNoteId)).resolves.toMatchObject({
      title: '孤立目录笔记',
      folderId: null,
    });
  });

  it('shows warning in replace mode and replaces notes without touching unrelated namespaces', async () => {
    const user = userEvent.setup();
    const onDataChanged = vi.fn();

    await storageProbeRepository.create('probe-must-survive');
    await fakeBrowser.storage.local.set({ 'external:custom:flag': 'keep-me' });

    const oldFolder = await folderRepository.create({ name: '旧目录' });
    const oldNote = await noteRepository.create({
      title: '将被替换的旧笔记',
      folderId: oldFolder.id,
    });

    const now = '2026-12-19T14:00:00.000Z';
    const newFolderId = crypto.randomUUID();
    const newNoteId = crypto.randomUUID();

    const payload: BackupPayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: now,
      folders: [
        {
          id: newFolderId,
          name: '全新备份目录',
          sortOrder: 0,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        },
      ],
      notes: [
        {
          id: newNoteId,
          folderId: newFolderId,
          title: '全新备份笔记',
          content: '# 覆盖完成',
          pinned: true,
          createdAt: now,
          updatedAt: now,
          revision: 3,
          deletedAt: null,
        },
      ],
    };

    renderBackupPanel(onDataChanged);

    await waitFor(() => {
      expect(screen.getByTestId('backup-stat-notes')).toHaveTextContent('1');
    });

    const input = screen.getByTestId('backup-file-input') as HTMLInputElement;
    await user.upload(input, createJsonFile(JSON.stringify(payload), 'replace-backup.json'));

    const modal = await screen.findByTestId('backup-import-confirm-modal');
    await user.click(within(modal).getByTestId('backup-mode-replace'));

    const warningAlert = await within(modal).findByTestId('backup-replace-warning');
    expect(warningAlert).toHaveTextContent('覆盖导入将替换现有本地目录与笔记');

    await user.click(within(modal).getByTestId('backup-confirm-import-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('backup-import-confirm-modal')).not.toBeInTheDocument();
      expect(screen.getByTestId('backup-success-alert')).toHaveTextContent('覆盖导入已完成');
      expect(screen.getByTestId('backup-stat-folders')).toHaveTextContent('1');
      expect(screen.getByTestId('backup-stat-notes')).toHaveTextContent('1');
      expect(screen.getByTestId('backup-stat-trash')).toHaveTextContent('0');
    });

    expect(onDataChanged).toHaveBeenCalledTimes(1);
    await expect(noteRepository.getById(oldNote.id)).resolves.toBeNull();
    await expect(noteRepository.getById(newNoteId)).resolves.toMatchObject({
      title: '全新备份笔记',
    });

    const probe = await storageProbeRepository.read();
    expect(probe?.value).toBe('probe-must-survive');
    const external = await fakeBrowser.storage.local.get('external:custom:flag');
    expect(external['external:custom:flag']).toBe('keep-me');
  });

  it('R05: flushes open Side Panel drafts before merge import, blocks stale writes, and refreshes Side Panel after import', async () => {
    const user = userEvent.setup();
    const store = createWorkspaceStore({ autosaveDebounceMs: 1000 });
    await store.getState().initialize();

    const localNote = await store.getState().createNote(null);
    // Keep unsaved draft in Side Panel memory (before 1000ms debounce fires)
    store.getState().updateActiveDraft({
      title: '侧边栏未落盘标题',
      content: '侧边栏正在编辑的最新草稿',
    });

    const unsubscribe = subscribeWorkspaceImportSync({
      onPrepare: (importId) => store.getState().prepareExternalImport(importId),
      onCompleted: (importId) => store.getState().completeExternalImport(importId),
      onAborted: (importId) => store.getState().abortExternalImport(importId),
    });

    try {
      const now = '2026-12-19T16:00:00.000Z';
      const importedNoteId = crypto.randomUUID();
      const payload: BackupPayload = {
        app: 'SideMemo',
        schemaVersion: 1,
        exportedAt: now,
        folders: [],
        notes: [
          {
            id: importedNoteId,
            folderId: null,
            title: '跨页面导入笔记',
            content: '# 来自 Options 的导入内容',
            pinned: false,
            createdAt: now,
            updatedAt: now,
            revision: 1,
            deletedAt: null,
          },
        ],
      };

      renderBackupPanel();
      await waitFor(() => {
        expect(screen.getByTestId('backup-stat-notes')).toHaveTextContent('1');
      });

      const input = screen.getByTestId('backup-file-input') as HTMLInputElement;
      await user.upload(input, createJsonFile(JSON.stringify(payload), 'cross-page.json'));

      const modal = await screen.findByTestId('backup-import-confirm-modal');
      await user.click(within(modal).getByTestId('backup-confirm-import-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('backup-success-alert')).toHaveTextContent('合并导入已完成');
        expect(screen.getByTestId('backup-stat-notes')).toHaveTextContent('2');
      });

      // Open Side Panel store must have reloaded both the flushed local draft AND the imported note!
      await waitFor(() => {
        const titles = store.getState().notes.map((n) => n.title);
        expect(titles).toContain('侧边栏未落盘标题');
        expect(titles).toContain('跨页面导入笔记');
        expect(store.getState().notes.find((n) => n.id === localNote.id)?.content).toBe(
          '侧边栏正在编辑的最新草稿',
        );
        expect(store.getState().externalImportInProgress).toBe(false);
        expect(store.getState().syncGeneration).toBeGreaterThanOrEqual(1);
      });
    } finally {
      unsubscribe();
      store.getState().reset();
    }
  });

  it('R05: pauses import without modifying storage when open Side Panel fails to flush unsaved draft', async () => {
    const user = userEvent.setup();
    const store = createWorkspaceStore({ autosaveDebounceMs: 1000 });
    await store.getState().initialize();

    const localNote = await store.getState().createNote(null);
    store.getState().updateActiveDraft({ content: '落盘失败的草稿' });

    const failSpy = vi
      .spyOn(noteRepository, 'updateContent')
      .mockRejectedValueOnce(new Error('Storage full'));

    const unsubscribe = subscribeWorkspaceImportSync({
      onPrepare: (importId) => store.getState().prepareExternalImport(importId),
      onCompleted: (importId) => store.getState().completeExternalImport(importId),
      onAborted: (importId) => store.getState().abortExternalImport(importId),
    });

    try {
      const now = '2026-12-19T16:30:00.000Z';
      const payload: BackupPayload = {
        app: 'SideMemo',
        schemaVersion: 1,
        exportedAt: now,
        folders: [],
        notes: [
          {
            id: crypto.randomUUID(),
            folderId: null,
            title: '不应被写入的导入笔记',
            content: '不应被写入',
            pinned: false,
            createdAt: now,
            updatedAt: now,
            revision: 1,
            deletedAt: null,
          },
        ],
      };

      renderBackupPanel();
      await waitFor(() => {
        expect(screen.getByTestId('backup-stat-notes')).toHaveTextContent('1');
      });

      const input = screen.getByTestId('backup-file-input') as HTMLInputElement;
      await user.upload(input, createJsonFile(JSON.stringify(payload), 'blocked.json'));

      const modal = await screen.findByTestId('backup-import-confirm-modal');
      await user.click(within(modal).getByTestId('backup-confirm-import-btn'));

      const errorAlert = await screen.findByTestId('backup-error-alert');
      expect(errorAlert).toHaveTextContent('导入已暂停，未修改本地数据');
      expect(errorAlert).toHaveTextContent('重试保存');

      // Only original note remains in storage; failed draft stays intact in Side Panel memory.
      const storedNotes = await noteRepository.list();
      expect(storedNotes.map((n) => n.id)).toEqual([localNote.id]);
      expect(store.getState().drafts[localNote.id]?.content).toBe('落盘失败的草稿');
    } finally {
      failSpy.mockRestore();
      unsubscribe();
      store.getState().reset();
    }
  });

  it('R10: surfaces interrupted replace recovery banner and restores original notes cleanly', async () => {
    const user = userEvent.setup();
    const originalNote = await noteRepository.create({
      title: '中断前的原始笔记',
      content: '恢复后必须完整回来',
    });
    const leftoverId = crypto.randomUUID();
    const now = '2026-12-20T09:30:00.000Z';

    await fakeBrowser.storage.local.set({
      [REPLACE_RECOVERY_KEY]: {
        importId: 'interrupted-replace-ui',
        schemaVersion: SCHEMA_VERSION,
        phase: 'rollback-failed',
        createdAt: now,
        updatedAt: now,
        previousEntries: {
          [buildNoteStorageKey(originalNote.id)]: originalNote,
        },
        newlyAddedKeys: [`${NOTES_KEY_PREFIX}${leftoverId}`],
        expectedTargetKeys: [`${NOTES_KEY_PREFIX}${leftoverId}`],
        lastError: 'Simulated disk busy during rollback',
      },
      [`${NOTES_KEY_PREFIX}${leftoverId}`]: {
        id: leftoverId,
        folderId: null,
        title: '残留导入笔记',
        content: '应被恢复清除',
        pinned: false,
        createdAt: now,
        updatedAt: now,
        revision: 1,
        deletedAt: null,
      },
      [buildNoteStorageKey(originalNote.id)]: {
        ...originalNote,
        title: '被覆盖一半的标题',
      },
    });

    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:recovery-export');
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    renderBackupPanel();

    const recoveryAlert = await screen.findByTestId('backup-recovery-alert');
    expect(recoveryAlert).toHaveTextContent('覆盖导入自动回滚未完全成功');
    expect(recoveryAlert).toHaveTextContent('上次恢复操作遇到存储异常');
    expect(recoveryAlert).not.toHaveTextContent('Simulated disk busy during rollback');

    // First verify user can export recovery snapshot as JSON.
    await user.click(screen.getByTestId('backup-export-recovery-btn'));
    expect(await screen.findByTestId('backup-success-alert')).toHaveTextContent(
      '已导出原数据恢复快照',
    );
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith('blob:recovery-export');

    // Then click restore to recover original notes and clear the banner.
    await user.click(screen.getByTestId('backup-recover-snapshot-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('backup-recovery-alert')).not.toBeInTheDocument();
      expect(screen.getByTestId('backup-success-alert')).toHaveTextContent(
        '已从恢复快照还原原数据',
      );
      expect(screen.getByTestId('backup-stat-notes')).toHaveTextContent('1');
    });

    const notes = await noteRepository.list();
    expect(notes).toHaveLength(1);
    expect(notes[0]?.title).toBe('中断前的原始笔记');
    expect(notes[0]?.content).toBe('恢复后必须完整回来');
  });

  it('R09: rejects concurrent import when two Options BackupPanel instances submit simultaneously', async () => {
    const user = userEvent.setup();
    const now = '2026-12-20T10:00:00.000Z';

    const payloadA: BackupPayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: now,
      folders: [],
      notes: [
        {
          id: crypto.randomUUID(),
          folderId: null,
          title: '选项页 A 导入笔记',
          content: '来自 A',
          pinned: false,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          deletedAt: null,
        },
      ],
    };

    const payloadB: BackupPayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: now,
      folders: [],
      notes: [
        {
          id: crypto.randomUUID(),
          folderId: null,
          title: '选项页 B 导入笔记',
          content: '不应并发写入',
          pinned: false,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          deletedAt: null,
        },
      ],
    };

    let releaseFirstImport!: () => void;
    const firstImportStarted = new Promise<void>((resolve) => {
      releaseFirstImport = resolve;
    });
    let allowFirstImportFinish!: () => void;
    const finishGate = new Promise<void>((resolve) => {
      allowFirstImportFinish = resolve;
    });

    const slowRepoA = createBackupRepository();
    const realImportA = slowRepoA.importBackup.bind(slowRepoA);
    const wrappedRepoA = {
      ...slowRepoA,
      async importBackup(
        payload: BackupPayload,
        mode: 'merge' | 'replace',
        opts?: { importId?: string },
      ) {
        releaseFirstImport();
        await finishGate;
        return realImportA(payload, mode, opts);
      },
    };

    const repoBImportSpy = vi.spyOn(backupRepository, 'importBackup');

    render(
      <ConfigProvider locale={zhCN} theme={sideMemoTheme}>
        <AntdApp>
          <div data-testid="options-page-a">
            <BackupPanel backupRepo={wrappedRepoA} />
          </div>
          <div data-testid="options-page-b">
            <BackupPanel backupRepo={backupRepository} />
          </div>
        </AntdApp>
      </ConfigProvider>,
    );

    const panelA = screen.getByTestId('options-page-a');
    const panelB = screen.getByTestId('options-page-b');

    // Open confirm modals in BOTH Options pages before starting.
    await user.upload(
      within(panelA).getByTestId('backup-file-input') as HTMLInputElement,
      createJsonFile(JSON.stringify(payloadA), 'a.json'),
    );
    await user.upload(
      within(panelB).getByTestId('backup-file-input') as HTMLInputElement,
      createJsonFile(JSON.stringify(payloadB), 'b.json'),
    );

    const confirmButtons = await screen.findAllByTestId('backup-confirm-import-btn');
    expect(confirmButtons).toHaveLength(2);

    // Trigger Panel A import first, wait until it enters importBackup holding the lock.
    await user.click(confirmButtons[0]!);
    await firstImportStarted;

    // Now Panel B attempts to confirm import concurrently -> must be blocked immediately!
    await user.click(confirmButtons[1]!);

    await waitFor(() => {
      expect(within(panelB).getByTestId('backup-error-alert')).toHaveTextContent(
        '已有另一项备份导入正在进行中',
      );
    });
    expect(repoBImportSpy).not.toHaveBeenCalled();

    // Release Panel A -> Panel A succeeds cleanly.
    allowFirstImportFinish();
    await waitFor(() => {
      expect(within(panelA).getByTestId('backup-success-alert')).toHaveTextContent(
        '合并导入已完成',
      );
    });

    const storedTitles = (await noteRepository.list()).map((n) => n.title);
    expect(storedTitles).toContain('选项页 A 导入笔记');
    expect(storedTitles).not.toContain('选项页 B 导入笔记');
  });

  it('localizes Zod built-in type validation errors in zh-CN without raw English Zod wording', async () => {
    const user = userEvent.setup();
    const invalidTypePayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: '2026-12-21T10:00:00.000Z',
      folders: 'not-an-array',
      notes: [],
    };

    renderBackupPanel();
    await user.upload(
      screen.getByTestId('backup-file-input') as HTMLInputElement,
      createJsonFile(JSON.stringify(invalidTypePayload), 'bad-type.json'),
    );

    const errorAlert = await screen.findByTestId('backup-error-alert');
    expect(errorAlert).toHaveTextContent('folders: 字段类型无效');
    expect(errorAlert.textContent ?? '').not.toMatch(/Invalid input|expected array/i);
  });
});

describe.each([['en'], ['de']])('BackupPanel in English (ui language %s)', (uiLanguage) => {
  beforeEach(() => {
    fakeBrowser.reset();
    mockBrowserI18nLocale(uiLanguage);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function renderEnglishPanel() {
    return render(
      <ConfigProvider locale={enUS} theme={sideMemoTheme}>
        <AntdApp>
          <BackupPanel />
        </AntdApp>
      </ConfigProvider>,
    );
  }

  it('localizes stats, export success and invalid JSON validation errors', async () => {
    const user = userEvent.setup();
    await noteRepository.create({ title: 'Weekly', content: 'notes' });
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:sidememo-export');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const { container } = renderEnglishPanel();
    await waitFor(() => {
      expect(screen.getByTestId('backup-stat-notes')).toHaveTextContent('1');
    });
    expect(screen.getByTestId('backup-export-btn')).toHaveTextContent('Export JSON backup');
    expect(screen.getByTestId('backup-import-btn')).toHaveTextContent('Import JSON backup');

    await user.click(screen.getByTestId('backup-export-btn'));
    const success = await screen.findByTestId('backup-success-alert');
    expect(success).toHaveTextContent('JSON backup exported');
    expect(success).toHaveTextContent('1 active notes');

    await user.upload(
      screen.getByTestId('backup-file-input') as HTMLInputElement,
      createJsonFile('{ invalid json !!!', 'broken.json'),
    );
    const error = await screen.findByTestId('backup-error-alert');
    expect(error).toHaveTextContent('Backup file validation failed; local data was not changed');
    expect(error).toHaveTextContent('is not valid JSON');
    expect(container.textContent ?? '').not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('shows honest replace-import risk wording and an explicit English confirm button', async () => {
    const user = userEvent.setup();
    const now = '2026-12-19T13:00:00.000Z';
    const payload: BackupPayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: now,
      folders: [],
      notes: [
        {
          id: crypto.randomUUID(),
          folderId: crypto.randomUUID(),
          title: 'Orphan',
          content: 'x',
          pinned: false,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          deletedAt: null,
        },
      ],
    };
    renderEnglishPanel();
    await user.upload(
      screen.getByTestId('backup-file-input') as HTMLInputElement,
      createJsonFile(JSON.stringify(payload)),
    );
    const modal = await screen.findByTestId('backup-import-confirm-modal');
    expect(within(modal).getByTestId('backup-confirm-import-btn')).toHaveTextContent(
      'Confirm merge import',
    );
    expect(within(modal).getByTestId('backup-orphan-warning')).toHaveTextContent(
      '1 notes have a missing or deleted folder',
    );
    expect(modal).toHaveTextContent('Merge import (recommended)');

    await user.click(within(modal).getByTestId('backup-mode-replace'));
    const warning = within(modal).getByTestId('backup-replace-warning');
    expect(warning).toHaveTextContent('Warning: replace import overwrites');
    expect(warning).toHaveTextContent('no cross-key atomic transactions');
    expect(warning).toHaveTextContent('Export a backup of your current data first');
    expect(within(modal).getByTestId('backup-confirm-import-btn')).toHaveTextContent(
      'Confirm replace import',
    );
    expect(modal.textContent ?? '').not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('localizes repository error messages while keeping stable error codes', () => {
    let caught: unknown;
    try {
      backupRepository.parseAndValidateBackup('not json');
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: 'INVALID_JSON' });
    expect((caught as Error).message).toMatch(/^The backup file is not valid JSON: /);
  });

  it('localizes schema UUID validation errors in English with zero Chinese characters', async () => {
    const user = userEvent.setup();
    const invalidPayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: '2026-12-21T10:00:00.000Z',
      folders: [
        {
          id: 'not-a-uuid',
          name: 'Broken Folder',
          sortOrder: 0,
          createdAt: '2026-12-21T10:00:00.000Z',
          updatedAt: '2026-12-21T10:00:00.000Z',
          deletedAt: null,
        },
      ],
      notes: [],
    };

    renderEnglishPanel();
    await user.upload(
      screen.getByTestId('backup-file-input') as HTMLInputElement,
      createJsonFile(JSON.stringify(invalidPayload), 'invalid-uuid.json'),
    );

    const errorAlert = await screen.findByTestId('backup-error-alert');
    expect(errorAlert).toHaveTextContent(
      'Backup file validation failed; local data was not changed',
    );
    expect(errorAlert).toHaveTextContent('folders.0.id: Must be a valid UUID');
    expect(errorAlert.textContent ?? '').not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('hides persisted Chinese lastError residue in English recovery snapshot alert', async () => {
    const note = await noteRepository.create({ title: 'Existing', content: 'keep' });
    const now = '2026-12-21T10:00:00.000Z';

    await fakeBrowser.storage.local.set({
      [REPLACE_RECOVERY_KEY]: {
        importId: 'legacy-zh-error',
        schemaVersion: SCHEMA_VERSION,
        phase: 'rollback-failed',
        createdAt: now,
        updatedAt: now,
        previousEntries: {
          [buildNoteStorageKey(note.id)]: note,
        },
        newlyAddedKeys: [],
        expectedTargetKeys: [],
        lastError: '自动回滚失败：磁盘空间不足',
      },
    });

    renderEnglishPanel();
    const recoveryAlert = await screen.findByTestId('backup-recovery-alert');
    expect(recoveryAlert).toHaveTextContent('Replace import rollback did not fully succeed');
    expect(recoveryAlert).toHaveTextContent(
      'The previous rollback encountered a storage error; retry restoring or export the recovery snapshot.',
    );
    expect(recoveryAlert.textContent ?? '').not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('localizes Zod built-in type validation errors in English with zero Chinese characters', async () => {
    const user = userEvent.setup();
    const invalidTypePayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: '2026-12-21T10:00:00.000Z',
      folders: 'not-an-array',
      notes: [],
    };

    renderEnglishPanel();
    await user.upload(
      screen.getByTestId('backup-file-input') as HTMLInputElement,
      createJsonFile(JSON.stringify(invalidTypePayload), 'bad-type-en.json'),
    );

    const errorAlert = await screen.findByTestId('backup-error-alert');
    expect(errorAlert).toHaveTextContent('folders: Invalid field type');
    expect(errorAlert.textContent ?? '').not.toMatch(/[\u4e00-\u9fff]/);
  });
});
