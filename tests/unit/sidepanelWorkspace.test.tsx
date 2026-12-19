import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

function renderSidepanelApp() {
  return render(
    <ConfigProvider locale={zhCN} theme={sideMemoTheme}>
      <AntdApp>
        <SidepanelApp />
      </AntdApp>
    </ConfigProvider>,
  );
}

async function findVisibleMenuItem(label: string) {
  return screen.findByRole('menuitem', { name: new RegExp(label) });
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
    useWorkspaceStore.getState().reset();
  });

  afterEach(() => {
    useWorkspaceStore.getState().reset();
    vi.restoreAllMocks();
  });

  it('removes Phase 1 probe card and renders a clean two-level notes workspace', async () => {
    renderSidepanelApp();

    expect(await screen.findByTestId('tree-empty-state')).toBeInTheDocument();
    expect(screen.getByTestId('workspace-main')).toBeInTheDocument();
    expect(screen.queryByTestId('workspace-foundation-card')).not.toBeInTheDocument();
    expect(screen.queryByText('工作区基础')).not.toBeInTheDocument();
    expect(screen.getByTestId('open-options-btn')).toBeInTheDocument();
    expect(screen.getByTestId('global-search-input')).toBeInTheDocument();
    expect(screen.getByTestId('new-folder-btn')).toBeInTheDocument();
    expect(screen.getByTestId('new-note-btn')).toBeInTheDocument();
  });

  it('creates a folder without nested subfolder option, creates a note, edits and autosaves', async () => {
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

    // Open folder menu and verify strictly NO "新建子目录" option exists.
    await user.click(screen.getByTestId(`folder-menu-${createdFolder.id}`));
    expect(await findVisibleMenuItem('在此目录新建笔记')).toBeInTheDocument();
    expect(await findVisibleMenuItem('重命名')).toBeInTheDocument();
    expect(await findVisibleMenuItem('删除目录')).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /新建子/ })).not.toBeInTheDocument();

    // Create note inside the folder from menu.
    await clickVisibleMenuItem('在此目录新建笔记');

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
});
