import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntdApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import SidepanelApp from '@/entrypoints/sidepanel/App';
import { folderRepository } from '@/repositories/folderRepository';
import { noteRepository } from '@/repositories/noteRepository';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { sideMemoTheme } from '@/styles/theme';
import { mockBrowserI18nLocale } from './i18nTestUtils';

function renderSidepanelApp() {
  return render(
    <ConfigProvider
      locale={zhCN}
      theme={{
        ...sideMemoTheme,
        token: {
          ...sideMemoTheme.token,
          motion: false,
        },
      }}
    >
      <AntdApp>
        <SidepanelApp />
      </AntdApp>
    </ConfigProvider>,
  );
}

async function findVisibleMenuItem(label: string) {
  return waitFor(() => {
    const items = screen
      .getAllByRole('menuitem', { name: new RegExp(label) })
      .filter((el) => el.closest('.ant-dropdown-hidden') === null);
    expect(items.length).toBeGreaterThan(0);
    return items[items.length - 1]!;
  });
}

async function clickVisibleMenuItem(label: string) {
  const item = await findVisibleMenuItem(label);
  fireEvent.click(item);
}

describe('Side Panel Notes Workspace', () => {
  beforeAll(async () => {
    // Pre-warm lazy Milkdown Crepe chunk so individual test timeouts stay predictable on CI.
    await import('@/features/editor/MarkdownEditor');
  });

  beforeEach(() => {
    fakeBrowser.reset();
    // fakeBrowser.reset() drops the setup-level i18n mock, so re-apply the default zh-CN catalog.
    mockBrowserI18nLocale('zh-CN');
    useWorkspaceStore.getState().reset();
  });

  afterEach(() => {
    // Unmount before restoring the i18n spies so late re-renders never hit the unimplemented fake getMessage.
    cleanup();
    useWorkspaceStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('removes Phase 1 probe card and renders compact icon-first two-level notes workspace (R01, R07)', async () => {
    renderSidepanelApp();

    expect(await screen.findByTestId('tree-empty-state')).toBeInTheDocument();
    expect(screen.getByTestId('workspace-main')).toBeInTheDocument();
    expect(screen.queryByTestId('workspace-foundation-card')).not.toBeInTheDocument();
    expect(screen.queryByText('工作区基础')).not.toBeInTheDocument();

    // High-frequency toolbar actions are icon-only with accessible aria-labels.
    const optionsBtn = screen.getByTestId('open-options-btn');
    const newNoteBtn = screen.getByTestId('new-note-btn');
    const newFolderBtn = screen.getByTestId('new-folder-btn');
    const trashBtn = screen.getByTestId('trash-toggle-btn');

    expect(optionsBtn).toHaveAttribute('aria-label', '设置');
    expect(optionsBtn.textContent?.trim()).toBe('');
    expect(newNoteBtn).toHaveAttribute('aria-label', '新建笔记');
    expect(newNoteBtn.textContent?.trim()).toBe('');
    expect(newFolderBtn).toHaveAttribute('aria-label', '新建文件夹');
    expect(newFolderBtn.textContent?.trim()).toBe('');
    expect(trashBtn).toHaveAttribute('aria-label', '回收站');
    expect(screen.getByTestId('global-search-input')).toBeInTheDocument();
  });

  it('creates a folder without nested subfolder option, uses direct folder quick-new-note icon (R02), edits and autosaves', async () => {
    const user = userEvent.setup();
    renderSidepanelApp();

    await screen.findByTestId('tree-empty-state');

    // Create a folder via modal.
    await user.click(screen.getByTestId('new-folder-btn'));
    const folderInput = await screen.findByTestId('folder-name-input');
    fireEvent.change(folderInput, { target: { value: '产品灵感' } });
    await user.click(screen.getByRole('button', { name: '确 定' }));

    const folders = await waitFor(async () => {
      const list = await folderRepository.list();
      expect(list).toHaveLength(1);
      return list;
    });
    const createdFolder = folders[0]!;
    expect(createdFolder.name).toBe('产品灵感');

    // No redundant group section titles ("文件夹" / "根目录笔记") in unified compact tree (R07).
    expect(screen.queryByText('根目录笔记')).not.toBeInTheDocument();

    // Open folder menu and verify strictly NO "新建子目录" option exists.
    await user.click(screen.getByTestId(`folder-menu-${createdFolder.id}`));
    expect(await findVisibleMenuItem('重命名')).toBeInTheDocument();
    expect(await findVisibleMenuItem('删除目录')).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /新建子/ })).not.toBeInTheDocument();

    // Collapse folder first, then click the direct folder-row quick-new-note icon (R02) without opening any menu!
    await user.click(screen.getByTestId(`folder-toggle-${createdFolder.id}`));
    expect(screen.getByTestId(`folder-toggle-${createdFolder.id}`)).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    const quickNewNoteBtn = screen.getByTestId(`folder-new-note-${createdFolder.id}`);
    expect(quickNewNoteBtn).toHaveAttribute('aria-label', '在此目录新建笔记：产品灵感');
    await user.click(quickNewNoteBtn);

    // Folder auto-expands and enters edit mode for the new note inside the folder.
    expect(screen.getByTestId(`folder-toggle-${createdFolder.id}`)).toHaveAttribute(
      'aria-expanded',
      'true',
    );

    const titleInput = await screen.findByTestId('note-title-input');
    const wysiwygHost = await screen.findByTestId('wysiwyg-editor-host', {}, { timeout: 5000 });
    expect(wysiwygHost).toBeInTheDocument();
    expect(screen.getByTestId('editor-folder-tag')).toHaveTextContent('产品灵感');

    fireEvent.change(titleInput, { target: { value: '周会纪要' } });

    // Switch to Markdown source mode via the "更多" menu and type body content.
    await user.click(screen.getByTestId('note-more-menu-btn'));
    await clickVisibleMenuItem('查看 Markdown 源码');

    const sourceTextarea = await screen.findByTestId('markdown-source-textarea');
    fireEvent.change(sourceTextarea, {
      target: { value: '需要推进 Phase 2A 侧边栏 Markdown 编辑器上线。' },
    });

    // Wait for debounce autosave (450ms) to persist to storage.
    await waitFor(
      async () => {
        const persistedNotes = await noteRepository.list();
        expect(persistedNotes).toHaveLength(1);
        expect(persistedNotes[0]?.title).toBe('周会纪要');
        expect(persistedNotes[0]?.content).toBe('需要推进 Phase 2A 侧边栏 Markdown 编辑器上线。');
        expect(persistedNotes[0]?.folderId).toBe(createdFolder.id);
      },
      { timeout: 3000 },
    );

    expect(screen.getByTestId('save-status')).toHaveTextContent('已保存');

    // Return to WYSIWYG mode and verify content renders inside ProseMirror.
    await user.click(screen.getByTestId('exit-source-mode-btn'));
    await waitFor(
      () => {
        expect(wysiwygHost.querySelector('.ProseMirror')?.textContent).toContain(
          '需要推进 Phase 2A 侧边栏 Markdown 编辑器上线。',
        );
      },
      { timeout: 5000 },
    );
  });

  it('searches across title and body showing folder name and supports trash/restore flow', async () => {
    const user = userEvent.setup();

    const folder = await folderRepository.create({ name: '技术调研' });
    const noteInFolder = await noteRepository.create({
      folderId: folder.id,
      title: 'Milkdown 研究',
      content: '对比 ProseMirror 与 Remark 离线打包体积。',
    });
    const rootNote = await noteRepository.create({
      folderId: null,
      title: '购物清单',
      content: '牛奶、面包和咖啡豆。',
    });

    renderSidepanelApp();

    await screen.findByTestId(`folder-row-${folder.id}`);
    expect(screen.getByTestId(`note-item-${rootNote.id}`)).toBeInTheDocument();

    // Expand folder to verify level-2 child note renders inside.
    await user.click(screen.getByTestId(`folder-toggle-${folder.id}`));
    expect(await screen.findByTestId(`note-item-${noteInFolder.id}`)).toBeInTheDocument();

    // Global search by body keyword in folder note.
    const searchInput = screen.getByTestId('global-search-input');
    fireEvent.change(searchInput, { target: { value: 'ProseMirror' } });

    const resultItems = await screen.findAllByTestId('search-result-item');
    expect(resultItems).toHaveLength(1);
    const firstResult = resultItems[0]!;
    expect(within(firstResult).getByText('Milkdown 研究')).toBeInTheDocument();
    expect(within(firstResult).getByTestId('search-result-folder')).toHaveTextContent('技术调研');
    expect(within(firstResult).getByTestId('search-result-snippet')).toHaveTextContent(
      'ProseMirror',
    );

    // Clear search and test soft-delete -> trash view -> restore.
    fireEvent.change(searchInput, { target: { value: '' } });

    await user.click(screen.getByTestId(`note-menu-${rootNote.id}`));
    await clickVisibleMenuItem('删除');

    await waitFor(() => {
      expect(screen.queryByTestId(`note-item-${rootNote.id}`)).not.toBeInTheDocument();
    });

    // Open Trash view and restore the deleted note.
    await user.click(screen.getByTestId('trash-toggle-btn'));
    const trashItem = await screen.findByTestId(`trash-item-${rootNote.id}`);
    expect(within(trashItem).getByText('购物清单')).toBeInTheDocument();

    await user.click(within(trashItem).getByTestId('trash-restore-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId(`trash-item-${rootNote.id}`)).not.toBeInTheDocument();
    });

    await user.click(screen.getByTestId('trash-back-btn'));
    expect(await screen.findByTestId(`note-item-${rootNote.id}`)).toBeInTheDocument();
  });

  it('retains unsaved draft on save failure and recovers via retry button', async () => {
    const user = userEvent.setup();
    await noteRepository.create({
      folderId: null,
      title: '初始标题',
      content: '初始内容',
    });

    renderSidepanelApp();

    await screen.findByTestId('wysiwyg-editor-host', {}, { timeout: 5000 });
    await user.click(screen.getByTestId('note-more-menu-btn'));
    await clickVisibleMenuItem('查看 Markdown 源码');

    const contentEditor = await screen.findByTestId('markdown-source-textarea');

    const failSpy = vi
      .spyOn(noteRepository, 'updateContent')
      .mockRejectedValueOnce(new Error('模拟磁盘配额已满'));

    fireEvent.change(contentEditor, { target: { value: '写入失败也必须保留的重要草稿' } });

    const errorAlert = await screen.findByTestId('save-error-alert', {}, { timeout: 3000 });
    expect(errorAlert).toHaveTextContent('模拟磁盘配额已满');
    expect(contentEditor).toHaveValue('写入失败也必须保留的重要草稿');
    expect(screen.getByTestId('save-status')).toHaveTextContent('保存失败');

    failSpy.mockRestore();

    await user.click(screen.getByTestId('retry-save-btn'));

    await waitFor(async () => {
      expect(screen.queryByTestId('save-error-alert')).not.toBeInTheDocument();
      const notes = await noteRepository.list();
      expect(notes[0]?.content).toBe('写入失败也必须保留的重要草稿');
    });
    expect(screen.getByTestId('save-status')).toHaveTextContent('已保存');
  });

  it('defaults non-empty folder deletion modal to moving notes to root', async () => {
    const user = userEvent.setup();
    const folder = await folderRepository.create({ name: '归档目录' });
    const childNote = await noteRepository.create({
      folderId: folder.id,
      title: '需要保留的笔记',
      content: '正文内容',
    });

    renderSidepanelApp();

    await screen.findByTestId(`folder-row-${folder.id}`);
    await user.click(screen.getByTestId(`folder-menu-${folder.id}`));
    await clickVisibleMenuItem('删除目录');

    const modalBody = await screen.findByTestId('delete-folder-modal-body');
    expect(modalBody).toHaveTextContent('包含 1 篇笔记');
    expect(modalBody).toHaveTextContent('将目录内笔记移动到根目录（默认，推荐）');

    const moveToRootRadio = within(modalBody).getByRole('radio', {
      name: /将目录内笔记移动到根目录/,
    });
    expect(moveToRootRadio).toBeChecked();

    await user.click(screen.getByRole('button', { name: '删除目录' }));

    await waitFor(async () => {
      expect(screen.queryByTestId(`folder-row-${folder.id}`)).not.toBeInTheDocument();
      const activeNotes = await noteRepository.list();
      expect(activeNotes).toHaveLength(1);
      expect(activeNotes[0]?.id).toBe(childNote.id);
      expect(activeNotes[0]?.folderId).toBeNull();
    });

    expect(screen.getByTestId(`note-item-${childNote.id}`)).toBeInTheDocument();
  });

  it('R03: supports one-click copy from tree, editor bar, and search results without switching active note or appending title', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const folder = await folderRepository.create({ name: '知识库' });
    const activeNote = await noteRepository.create({
      folderId: folder.id,
      title: '当前正在编辑的笔记',
      content: '旧正文内容',
    });
    const otherNote = await noteRepository.create({
      folderId: null,
      title: '另一篇根目录笔记',
      content: '## 仅正文\n\n- 不应附加标题',
    });

    renderSidepanelApp();

    await screen.findByTestId('wysiwyg-editor-host', {}, { timeout: 5000 });
    await user.click(screen.getByTestId(`folder-toggle-${folder.id}`));

    // Select activeNote and type an unsaved draft in source mode.
    await user.click(
      within(screen.getByTestId(`note-item-${activeNote.id}`)).getByText('当前正在编辑的笔记'),
    );
    await user.click(screen.getByTestId('note-more-menu-btn'));
    await clickVisibleMenuItem('查看 Markdown 源码');

    const textarea = await screen.findByTestId('markdown-source-textarea');
    fireEvent.change(textarea, { target: { value: '# 最新草稿正文\n\n尚未落盘的最新文本' } });

    // 1. Editor top bar fixed-visible copy icon copies latest unsaved draft (without title).
    const editorCopyBtn = screen.getByTestId('editor-copy-btn');
    await user.click(editorCopyBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenLastCalledWith('# 最新草稿正文\n\n尚未落盘的最新文本');
      expect(editorCopyBtn).toHaveAttribute('data-copied', 'true');
    });

    // 2. File tree row copy icon on inactive note copies its exact body WITHOUT switching active note!
    const otherCopyBtn = screen.getByTestId(`note-copy-${otherNote.id}`);
    await user.click(otherCopyBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenLastCalledWith('## 仅正文\n\n- 不应附加标题');
      expect(otherCopyBtn).toHaveAttribute('data-copied', 'true');
    });
    expect(useWorkspaceStore.getState().activeNoteId).toBe(activeNote.id);
    expect(screen.getByTestId('note-title-input')).toHaveValue('当前正在编辑的笔记');

    // 3. Search result copy icon copies matched note body WITHOUT switching active note!
    fireEvent.change(screen.getByTestId('global-search-input'), {
      target: { value: '不应附加标题' },
    });
    const searchCopyBtn = await screen.findByTestId(`search-copy-${otherNote.id}`);
    await user.click(searchCopyBtn);
    await waitFor(() => {
      expect(writeText).toHaveBeenLastCalledWith('## 仅正文\n\n- 不应附加标题');
      expect(searchCopyBtn).toHaveAttribute('data-copied', 'true');
    });
    expect(useWorkspaceStore.getState().activeNoteId).toBe(activeNote.id);

    // 4. Clipboard write failure keeps button un-checked and surfaces error feedback.
    writeText.mockRejectedValueOnce(new Error('Clipboard blocked'));
    await user.click(screen.getByTestId(`search-copy-${otherNote.id}`));
    await waitFor(() => {
      expect(screen.getByText(/Clipboard blocked/)).toBeInTheDocument();
    });
  });

  it('R06: asks for explicit confirmation before deleting a note whose autosave failed', async () => {
    const note = await noteRepository.create({
      folderId: null,
      title: '草稿保护笔记',
      content: '初始正文',
    });

    renderSidepanelApp();

    await screen.findByTestId('wysiwyg-editor-host', {}, { timeout: 5000 });
    fireEvent.click(screen.getByTestId('note-more-menu-btn'));
    await clickVisibleMenuItem('查看 Markdown 源码');

    const textarea = await screen.findByTestId('markdown-source-textarea');
    const failSpy = vi
      .spyOn(noteRepository, 'updateContent')
      .mockRejectedValue(new Error('Storage quota reached'));

    fireEvent.change(textarea, { target: { value: '保存失败的草稿内容' } });
    await screen.findByTestId('save-error-alert', {}, { timeout: 3000 });

    // Attempting to delete must show confirmation modal instead of silently dropping draft.
    fireEvent.click(screen.getByTestId(`note-menu-${note.id}`));
    await clickVisibleMenuItem('删除');

    const confirmText = await screen.findByText(
      '该笔记自动保存失败，继续删除将丢失未保存草稿。是否放弃修改并删除？',
    );
    expect(confirmText).toBeInTheDocument();
    const confirmModal = confirmText.closest('.ant-modal-confirm') as HTMLElement;
    expect(confirmModal).not.toBeNull();
    expect(within(confirmModal).getByText('放弃修改并删除')).toBeInTheDocument();

    // Cancel preserves note & draft.
    fireEvent.click(within(confirmModal).getByText(/取\s*消/));
    await waitFor(() => {
      expect(
        screen.queryByText('该笔记自动保存失败，继续删除将丢失未保存草稿。是否放弃修改并删除？'),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByTestId(`note-item-${note.id}`)).toBeInTheDocument();
    expect(textarea).toHaveValue('保存失败的草稿内容');

    // Confirming "放弃修改并删除" completes soft delete.
    fireEvent.click(screen.getByTestId(`note-menu-${note.id}`));
    await clickVisibleMenuItem('删除');
    const secondConfirmBtn = await screen.findByText('放弃修改并删除');
    fireEvent.click(secondConfirmBtn);

    await waitFor(() => {
      expect(screen.queryByTestId(`note-item-${note.id}`)).not.toBeInTheDocument();
    });
    failSpy.mockRestore();
  });

  it('R09: locks title, WYSIWYG, source mode, and tree writes during import and surfaces explicit reload recovery on reload failure', async () => {
    const note = await noteRepository.create({
      folderId: null,
      title: '锁定前标题',
      content: '锁定前正文',
    });

    renderSidepanelApp();

    const wysiwygHost = await screen.findByTestId('wysiwyg-editor-host', {}, { timeout: 5000 });
    await waitFor(() => {
      expect(wysiwygHost.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'true');
    });

    // Trigger external import prepare lock directly on workspaceStore.
    const prep = await useWorkspaceStore.getState().prepareExternalImport('ui-lock-import');
    expect(prep).toEqual({ ok: true, flushed: true });

    // Verify UI banner, disabled title, readonly WYSIWYG, and disabled toolbar write buttons.
    expect(await screen.findByTestId('import-lock-banner')).toBeInTheDocument();
    expect(screen.getByTestId('note-title-input')).toBeDisabled();
    expect(screen.getByTestId('new-note-btn')).toBeDisabled();
    expect(screen.getByTestId('new-folder-btn')).toBeDisabled();
    await waitFor(() => {
      expect(wysiwygHost).toHaveAttribute('data-readonly', 'true');
      expect(wysiwygHost.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'false');
    });

    // Switch to source view during import -> textarea must be disabled & readOnly.
    await useWorkspaceStore.getState().setSourceViewMode(true);
    const sourceTextarea = await screen.findByTestId('markdown-source-textarea');
    expect(sourceTextarea).toBeDisabled();
    expect(sourceTextarea).toHaveAttribute('readonly');

    // Simulate external storage update followed by a post-import reload failure.
    await noteRepository.updateContent(note.id, {
      title: '外部导入后新标题',
      content: '外部导入后新正文',
    });
    const listFailSpy = vi
      .spyOn(noteRepository, 'list')
      .mockRejectedValueOnce(new Error('Reload storage I/O error'));

    await useWorkspaceStore.getState().completeExternalImport('ui-lock-import');

    // Reload failure alert with explicit recovery button appears; editing stays locked!
    const reloadAlert = await screen.findByTestId('import-reload-error-alert');
    expect(reloadAlert).toHaveTextContent('Reload storage I/O error');
    expect(screen.getByTestId('note-title-input')).toBeDisabled();
    expect(screen.getByTestId('markdown-source-textarea')).toBeDisabled();

    // Restore storage and click explicit recovery button "重新加载工作区".
    listFailSpy.mockRestore();
    fireEvent.click(screen.getByTestId('retry-import-reload-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('import-reload-error-alert')).not.toBeInTheDocument();
      expect(screen.getByTestId('note-title-input')).not.toBeDisabled();
      expect(screen.getByTestId('note-title-input')).toHaveValue('外部导入后新标题');
      expect(screen.getByTestId('markdown-source-textarea')).not.toBeDisabled();
      expect(screen.getByTestId('markdown-source-textarea')).toHaveValue('外部导入后新正文');
    });
  });

  it('renders delete-folder modal safely in zh-CN when folder name contains " | "', async () => {
    const user = userEvent.setup();
    const pipeFolder = await folderRepository.create({ name: 'A | B' });
    await noteRepository.create({
      folderId: pipeFolder.id,
      title: '目录内笔记',
      content: '正文',
    });

    renderSidepanelApp();
    await screen.findByTestId(`folder-row-${pipeFolder.id}`);

    await user.click(screen.getByTestId(`folder-menu-${pipeFolder.id}`));
    await clickVisibleMenuItem('删除目录');
    const modalBody = await screen.findByTestId('delete-folder-modal-body');
    expect(modalBody).toHaveTextContent('目录「A | B」内包含 1 篇笔记，请选择这些笔记的处理方式：');
  });

  describe.each([
    ['en', 'en'],
    ['fr (unsupported -> English fallback)', 'fr'],
    ['zh-TW (Traditional Chinese -> English fallback)', 'zh-TW'],
  ])('English UI for browser language %s', { timeout: 40_000 }, (_label, uiLanguage) => {
    const hasCjk = (text: string) => /[\u4e00-\u9fff]/.test(text);

    beforeEach(() => {
      mockBrowserI18nLocale(uiLanguage);
    });

    it('renders English toolbar, ARIA, empty state and footer without Chinese residue or raw keys', async () => {
      renderSidepanelApp();

      expect(await screen.findByTestId('tree-empty-state')).toHaveTextContent(
        'No notes or folders yet',
      );
      expect(screen.getByRole('img', { name: 'SideMemo icon' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'New note' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'New folder' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Trash' })).toBeInTheDocument();
      expect(screen.getByPlaceholderText('Search notes...')).toBeInTheDocument();
      expect(screen.getByTestId('editor-empty-state')).toHaveTextContent(
        'Start capturing your ideas',
      );
      expect(screen.getByTestId('save-status')).toHaveTextContent('Local-first · Autosave');
      expect(screen.getByTestId('note-count-stat')).toHaveTextContent('0 notes');

      const shell = screen.getByTestId('workspace-header').parentElement as HTMLElement;
      expect(hasCjk(shell.textContent ?? '')).toBe(false);
      expect(shell.textContent ?? '').not.toMatch(/\b(sidepanel|tree)\.[a-zA-Z]+/);
    });

    it('keeps existing Chinese user data untouched while chrome is English, and derives defaults lazily', async () => {
      const folder = await folderRepository.create({ name: '我的目录' });
      const note = await noteRepository.create({
        folderId: folder.id,
        title: '中文笔记标题',
        content: '中文正文内容',
      });
      const blank = await noteRepository.create({ folderId: null, title: '', content: '' });

      renderSidepanelApp();

      fireEvent.click(await screen.findByTestId(`folder-toggle-${folder.id}`));
      const noteItem = await screen.findByTestId(`note-item-${note.id}`);
      expect(noteItem).toHaveTextContent('中文笔记标题');
      expect(screen.getByTestId(`folder-row-${folder.id}`)).toHaveTextContent('我的目录');
      expect(screen.getByTestId(`note-item-${blank.id}`)).toHaveTextContent('Untitled note');
      expect(
        screen.getByRole('button', { name: 'Copy Markdown: 中文笔记标题' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'New note in this folder: 我的目录' }),
      ).toBeInTheDocument();
      expect(screen.getByTestId('note-count-stat')).toHaveTextContent('2 notes');

      // Stored data is never localized or rewritten.
      const stored = await noteRepository.list();
      expect(stored.find((item) => item.id === blank.id)?.title).toBe('');
      expect(stored.find((item) => item.id === note.id)?.title).toBe('中文笔记标题');
      expect((await folderRepository.list())[0]?.name).toBe('我的目录');

      // New notes keep an empty stored title; the English fallback is render-only.
      fireEvent.click(screen.getByTestId('new-note-btn'));
      await waitFor(async () => {
        expect((await noteRepository.list()).length).toBe(3);
      });
      expect((await noteRepository.list()).every((item) => !item.title.includes('Untitled'))).toBe(
        true,
      );
    });

    it('localizes search, copy feedback, trash and folder dialogs', async () => {
      const user = userEvent.setup();
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: vi.fn().mockResolvedValue(undefined) },
      });
      const folder = await folderRepository.create({ name: 'Archive' });
      const note = await noteRepository.create({
        folderId: folder.id,
        title: 'Alpha',
        content: 'findme body',
      });

      renderSidepanelApp();

      await screen.findByTestId(`folder-row-${folder.id}`);
      await user.click(screen.getByTestId(`folder-toggle-${folder.id}`));
      await screen.findByTestId(`note-item-${note.id}`);
      await user.type(screen.getByTestId('global-search-input'), 'findme');
      expect(await screen.findByText('1 matching note found')).toBeInTheDocument();
      await user.click(screen.getByTestId(`search-copy-${note.id}`));
      expect(await screen.findByText('Markdown content copied')).toBeInTheDocument();

      await user.clear(screen.getByTestId('global-search-input'));
      await user.type(screen.getByTestId('global-search-input'), 'zzzz');
      expect(await screen.findByTestId('search-empty-state')).toHaveTextContent(
        'No notes found containing "zzzz"',
      );
      await user.clear(screen.getByTestId('global-search-input'));

      // Trash flow
      await user.click(screen.getByTestId(`note-menu-${note.id}`));
      await clickVisibleMenuItem('Delete');
      expect(await screen.findByText('Moved to trash')).toBeInTheDocument();
      await user.click(screen.getByTestId('trash-toggle-btn'));
      const trash = await screen.findByTestId('trash-panel');
      expect(trash).toHaveTextContent('Trash');
      expect(within(trash).getByTestId('empty-trash-btn')).toHaveTextContent('Empty trash');
      expect(within(trash).getByTestId('empty-trash-btn')).toBeEnabled();
      expect(within(trash).getByText(/^Deleted /)).toBeInTheDocument();
      await user.click(within(trash).getByTestId('empty-trash-btn'));
      expect(
        await screen.findByText('Permanently empty 1 note from the trash? This cannot be undone.'),
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      await user.click(screen.getByTestId('trash-back-btn'));

      // Folder delete modal (empty folder variant + non-empty plural)
      await user.click(screen.getByTestId(`folder-menu-${folder.id}`));
      await clickVisibleMenuItem('Delete folder');
      expect(await screen.findByTestId('delete-folder-modal-body')).toHaveTextContent(
        'Delete the empty folder "Archive"?',
      );
    });

    it('renders delete-folder confirmation safely when folder name contains " | " (single and multiple notes)', async () => {
      const user = userEvent.setup();
      const pipeFolder = await folderRepository.create({ name: 'A | B' });
      await noteRepository.create({
        folderId: pipeFolder.id,
        title: 'First Note',
        content: 'body 1',
      });

      renderSidepanelApp();
      await screen.findByTestId(`folder-row-${pipeFolder.id}`);

      await user.click(screen.getByTestId(`folder-menu-${pipeFolder.id}`));
      await clickVisibleMenuItem('Delete folder');
      const modalBody = await screen.findByTestId('delete-folder-modal-body');
      expect(modalBody).toHaveTextContent(
        'Folder "A | B" contains 1 note. Choose what to do with it:',
      );
      await user.click(screen.getByRole('button', { name: 'Cancel' }));

      // Add a second note and verify the plural variant also renders safely
      await user.click(screen.getByTestId(`folder-new-note-${pipeFolder.id}`));
      await waitFor(async () => {
        expect((await noteRepository.list({ folderId: pipeFolder.id })).length).toBe(2);
      });
      await user.click(screen.getByTestId(`folder-menu-${pipeFolder.id}`));
      await clickVisibleMenuItem('Delete folder');
      const pluralBody = await screen.findByTestId('delete-folder-modal-body');
      expect(pluralBody).toHaveTextContent(
        'Folder "A | B" contains 2 notes. Choose what to do with them:',
      );
    });

    it('shows English save failure, retry and unsaved-delete confirmation', async () => {
      const user = userEvent.setup();
      const note = await noteRepository.create({
        folderId: null,
        title: '草稿',
        content: 'init',
      });

      renderSidepanelApp();

      await screen.findByTestId('wysiwyg-editor-host', {}, { timeout: 5000 });
      await user.click(screen.getByTestId('note-more-menu-btn'));
      await clickVisibleMenuItem('View Markdown source');
      const textarea = await screen.findByTestId('markdown-source-textarea');
      const failSpy = vi
        .spyOn(noteRepository, 'updateContent')
        .mockRejectedValue(new Error('Storage quota reached'));
      fireEvent.change(textarea, { target: { value: 'draft that failed' } });

      const alert = await screen.findByTestId('save-error-alert', {}, { timeout: 3000 });
      expect(alert).toHaveTextContent('Save failed: Storage quota reached');
      expect(screen.getByTestId('save-status')).toHaveTextContent('Save failed');
      expect(screen.getByTestId('retry-save-btn')).toHaveTextContent('Retry now');
      expect(screen.getByTestId('footer-retry-save-btn')).toHaveTextContent('Retry');

      await user.click(screen.getByTestId(`note-menu-${note.id}`));
      await clickVisibleMenuItem('Delete');
      const confirmText = await screen.findByText(
        'Autosave failed for this note. Deleting it will lose the unsaved draft. Discard changes and delete?',
      );
      const modalEl = confirmText.closest('.ant-modal-confirm') as HTMLElement;
      expect(within(modalEl).getByText('Discard changes and delete')).toBeInTheDocument();
      expect(within(modalEl).getByText('Cancel')).toBeInTheDocument();
      fireEvent.click(within(modalEl).getByText('Cancel'));
      expect(textarea).toHaveValue('draft that failed');

      failSpy.mockRestore();
      await user.click(screen.getByTestId('retry-save-btn'));
      await waitFor(() => {
        expect(screen.queryByTestId('save-error-alert')).not.toBeInTheDocument();
      });
      expect(screen.getByTestId('save-status')).toHaveTextContent('Saved');
    });

    it('shows English import lock banner and reload recovery', async () => {
      const note = await noteRepository.create({ folderId: null, title: 'T', content: 'c' });
      renderSidepanelApp();
      await screen.findByTestId('wysiwyg-editor-host', {}, { timeout: 5000 });

      await useWorkspaceStore.getState().prepareExternalImport('en-lock');
      expect(await screen.findByTestId('import-lock-banner')).toHaveTextContent(
        'An external backup import is running.',
      );
      expect(screen.getByTestId('save-status')).toHaveTextContent(
        'Syncing external import (writes locked)...',
      );
      expect(screen.getByTestId('new-note-btn')).toBeDisabled();

      await noteRepository.updateContent(note.id, { title: 'T2', content: 'c2' });
      const listFailSpy = vi
        .spyOn(noteRepository, 'list')
        .mockRejectedValueOnce(new Error('io error'));
      await useWorkspaceStore.getState().completeExternalImport('en-lock');

      const reloadAlert = await screen.findByTestId('import-reload-error-alert');
      expect(reloadAlert).toHaveTextContent('Kept read-only to protect your data');
      expect(screen.getByTestId('retry-import-reload-btn')).toHaveTextContent('Reload workspace');
      expect(screen.getByTestId('save-status')).toHaveTextContent(
        'Workspace reload failed (editing locked)',
      );

      listFailSpy.mockRestore();
      fireEvent.click(screen.getByTestId('retry-import-reload-btn'));
      await waitFor(() => {
        expect(screen.queryByTestId('import-reload-error-alert')).not.toBeInTheDocument();
      });
      expect(await screen.findByText('Reloaded the latest workspace data')).toBeInTheDocument();
    });
  });
});
