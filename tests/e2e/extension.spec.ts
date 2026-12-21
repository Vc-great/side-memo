import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, EXTENSION_PATH, test } from './fixtures';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'test-results/screenshots/phase-2a');
const RESPONSIVE_WIDTHS = [320, 400, 600, 900, 1200, 1600] as const;
const CONTINUOUS_DRAG_WIDTHS = [320, 400, 600, 900, 1200, 1600, 400, 900] as const;
const UNDO_SHORTCUT = process.platform === 'darwin' ? 'Meta+z' : 'Control+z';
const REDO_SHORTCUT = process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+Shift+z';
const PASTE_SHORTCUT = process.platform === 'darwin' ? 'Meta+v' : 'Control+v';

interface BuiltManifest {
  manifest_version: number;
  name: string;
  minimum_chrome_version?: string;
  icons?: Record<string, string>;
  permissions?: string[];
  optional_permissions?: string[];
  host_permissions?: string[];
  optional_host_permissions?: string[];
  content_scripts?: unknown[];
  action?: {
    default_title?: string;
    default_icon?: Record<string, string>;
    default_popup?: string;
  };
  side_panel?: {
    default_path?: string;
  };
  options_ui?: {
    page?: string;
    open_in_tab?: boolean;
  };
  background?: {
    service_worker?: string;
  };
}

interface BackupPayloadJson {
  app: string;
  schemaVersion: number;
  exportedAt: string;
  folders: Array<{
    id: string;
    name: string;
    deletedAt: string | null;
  }>;
  notes: Array<{
    id: string;
    title: string;
    content: string;
    folderId: string | null;
    deletedAt: string | null;
  }>;
}

interface SafetyMonitors {
  assertClean: () => void;
}

function attachSafetyMonitors(page: Page): SafetyMonitors {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const externalRequests: string[] = [];

  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  page.on('request', (request) => {
    const url = request.url();
    const allowed =
      url.startsWith('chrome-extension://') || url.startsWith('data:') || url.startsWith('blob:');
    if (!allowed) {
      externalRequests.push(`${request.method()} ${url}`);
    }
  });

  return {
    assertClean() {
      expect(pageErrors, `Unexpected page errors: ${pageErrors.join(' | ')}`).toEqual([]);
      expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
      expect(
        externalRequests,
        `Unexpected external network requests: ${externalRequests.join(' | ')}`,
      ).toEqual([]);
    },
  };
}

function visibleDropdownMenu(page: Page): Locator {
  return page
    .locator('.ant-dropdown:not(.ant-dropdown-hidden):not([class*="-leave"]) .ant-dropdown-menu')
    .first();
}

async function clickVisibleDropdownItem(page: Page, label: string): Promise<void> {
  const menu = visibleDropdownMenu(page);
  await expect(menu).toBeVisible();
  await menu.locator('.ant-dropdown-menu-item', { hasText: label }).first().click();
  await expect(menu).toBeHidden();
}

async function waitForEditorReady(page: Page): Promise<Locator> {
  const editor = page.locator('[data-testid="wysiwyg-editor-host"] .ProseMirror');
  await expect(editor).toBeVisible();
  return editor;
}

async function waitForSaved(page: Page): Promise<void> {
  await expect(page.getByTestId('save-status')).toContainText('已保存');
}

async function createFolderViaUi(page: Page, name: string): Promise<string> {
  await page.getByTestId('new-folder-btn').click();
  const input = page.getByTestId('folder-name-input');
  await expect(input).toBeVisible();
  await input.fill(name);
  await page
    .locator('.ant-modal-wrap:visible')
    .getByRole('button', { name: /确\s*定/ })
    .click();

  const row = page.locator('[data-testid^="folder-row-"]', { hasText: name }).first();
  await expect(row).toBeVisible();
  const testId = await row.getAttribute('data-testid');
  if (!testId || !testId.startsWith('folder-row-')) {
    throw new Error(`Unable to extract folder ID from data-testid="${String(testId)}"`);
  }
  return testId.slice('folder-row-'.length);
}

async function setMarkdownViaSourceMode(page: Page, markdown: string): Promise<void> {
  await page.getByTestId('note-more-menu-btn').click();
  await clickVisibleDropdownItem(page, '查看 Markdown 源码');
  const textarea = page.getByTestId('markdown-source-textarea');
  await expect(textarea).toBeVisible();
  await textarea.fill(markdown);
  await page.getByTestId('exit-source-mode-btn').click();
  await waitForEditorReady(page);
}

async function readMarkdownViaSourceMode(page: Page): Promise<string> {
  await page.getByTestId('note-more-menu-btn').click();
  await clickVisibleDropdownItem(page, '查看 Markdown 源码');
  const textarea = page.getByTestId('markdown-source-textarea');
  await expect(textarea).toBeVisible();
  const value = await textarea.inputValue();
  await page.getByTestId('exit-source-mode-btn').click();
  await waitForEditorReady(page);
  return value;
}

async function readClipboardViaRealPaste(page: Page): Promise<string> {
  await page.evaluate(() => {
    const existing = document.getElementById('__sm_e2e_clipboard_probe__');
    existing?.remove();
    const probe = document.createElement('textarea');
    probe.id = '__sm_e2e_clipboard_probe__';
    probe.style.position = 'fixed';
    probe.style.top = '0';
    probe.style.left = '0';
    probe.style.width = '1px';
    probe.style.height = '1px';
    probe.style.opacity = '0.01';
    document.body.appendChild(probe);
    probe.focus();
  });

  await page.keyboard.press(PASTE_SHORTCUT);

  return page.evaluate(() => {
    const probe = document.getElementById(
      '__sm_e2e_clipboard_probe__',
    ) as HTMLTextAreaElement | null;
    const text = probe?.value ?? '';
    probe?.remove();
    return text;
  });
}

async function selectMoveTarget(page: Page, folderLabel: string): Promise<void> {
  await page.getByTestId('move-note-select').click();
  const dropdown = page.locator('.ant-select-dropdown:not(.ant-select-dropdown-hidden)').last();
  await expect(dropdown).toBeVisible();
  await dropdown.locator('.ant-select-item-option', { hasText: folderLabel }).first().click();
  await page
    .locator('.ant-modal-wrap:visible')
    .getByRole('button', { name: /移\s*动/ })
    .click();
}

test.describe('SideMemo Phase 2A Chrome Extension E2E Acceptance (A01–A15)', () => {
  test('Test 1 — Strict MV3 manifest, minimal permissions & active Background SW (A01, A15)', async ({
    backgroundWorker,
  }) => {
    const manifestRaw = readFileSync(path.join(EXTENSION_PATH, 'manifest.json'), 'utf-8');
    const manifest = JSON.parse(manifestRaw) as BuiltManifest;

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.name).toBe('SideMemo');
    expect(manifest.minimum_chrome_version).toBe('116');
    expect(manifest.icons).toEqual({
      '16': 'icon/16.png',
      '24': 'icon/24.png',
      '32': 'icon/32.png',
      '48': 'icon/48.png',
      '128': 'icon/128.png',
    });
    expect(manifest.action?.default_icon).toEqual({
      '16': 'icon/16.png',
      '24': 'icon/24.png',
      '32': 'icon/32.png',
    });
    expect([...(manifest.permissions ?? [])].sort()).toEqual(['sidePanel', 'storage']);
    expect(manifest.optional_permissions).toEqual(['identity']);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.optional_host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.action?.default_popup).toBeUndefined();
    expect(manifest.side_panel?.default_path).toBe('sidepanel.html');
    expect(manifest.options_ui?.page).toBe('options.html');
    expect(manifest.options_ui?.open_in_tab).toBe(true);
    expect(manifest.background?.service_worker).toBe('background.js');

    expect(backgroundWorker.url()).toContain('background.js');

    const behavior = await backgroundWorker.evaluate(async () => {
      const chromeGlobal = globalThis as unknown as {
        chrome: {
          sidePanel: {
            getPanelBehavior: () => Promise<{ openPanelOnActionClick?: boolean }>;
          };
        };
      };
      return chromeGlobal.chrome.sidePanel.getPanelBehavior();
    });

    expect(behavior.openPanelOnActionClick).toBe(true);
  });

  test('Test 1B — Extension management icon, page favicons, unified BrandMark, and privacy policy entry', async ({
    context,
    extensionId,
  }) => {
    const extPage = await context.newPage();
    await extPage.goto('chrome://extensions/', { waitUntil: 'networkidle' });
    await extPage.waitForTimeout(800);

    const extIconState = await extPage.evaluate((targetId) => {
      const mgr = document.querySelector('extensions-manager');
      const itemList = mgr?.shadowRoot?.querySelector('extensions-item-list');
      const items = Array.from(itemList?.shadowRoot?.querySelectorAll('extensions-item') ?? []);
      const target = items.find((el) => el.getAttribute('id') === targetId);
      const img = target?.shadowRoot?.querySelector('#icon') as HTMLImageElement | null;
      return {
        found: Boolean(target),
        complete: Boolean(img?.complete),
        naturalWidth: img?.naturalWidth ?? 0,
        naturalHeight: img?.naturalHeight ?? 0,
      };
    }, extensionId);

    expect(extIconState.found).toBe(true);
    expect(extIconState.complete).toBe(true);
    expect(extIconState.naturalWidth).toBeGreaterThanOrEqual(48);
    expect(extIconState.naturalHeight).toBeGreaterThanOrEqual(48);
    await extPage.close();

    for (const pageName of ['sidepanel.html', 'options.html'] as const) {
      const page = await context.newPage();
      const monitors = attachSafetyMonitors(page);
      await page.goto(`chrome-extension://${extensionId}/${pageName}`, {
        waitUntil: 'networkidle',
      });

      const faviconHrefs = await page.evaluate(() =>
        Array.from(document.querySelectorAll('link[rel="icon"]')).map((el) =>
          el.getAttribute('href'),
        ),
      );
      expect(faviconHrefs).toContain('/favicon.svg');
      expect(faviconHrefs).toContain('/icon/32.png');

      const brandImg = page.locator('img[alt="SideMemo 图标"]').first();
      await expect(brandImg).toBeVisible();
      const loaded = await brandImg.evaluate((el) => {
        const img = el as HTMLImageElement;
        return img.complete && img.naturalWidth > 0;
      });
      expect(loaded).toBe(true);

      if (pageName === 'options.html') {
        const privacyLink = page.getByTestId('options-privacy-policy-link');
        await expect(privacyLink).toBeVisible();
        await expect(privacyLink).toHaveAttribute(
          'href',
          'https://github.com/Vc-great/side-memo/blob/main/PRIVACY.md',
        );
      }

      monitors.assertClean();
      await page.close();
    }
  });

  test('Test 2 — Two-level tree, folder/note CRUD, move, pin, non-empty folder delete & trash restore (A02, A03, A04, A11)', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1000, height: 820 });
    const monitors = attachSafetyMonitors(page);

    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await expect(page.getByTestId('file-tree-panel')).toBeVisible();

    // 1. Create folder "工作笔记" and verify two-level constraint (no "新建子目录")
    const folderId = await createFolderViaUi(page, '工作笔记');

    // Verify no redundant section titles ("根目录笔记") in unified compact file tree (R07)
    await expect(page.getByTestId('file-tree-list')).not.toContainText('根目录笔记');

    await page.getByTestId(`folder-menu-${folderId}`).click();
    const folderMenu = visibleDropdownMenu(page);
    await expect(folderMenu).toBeVisible();
    await expect(folderMenu).toContainText('重命名');
    await expect(folderMenu).toContainText('删除目录');
    await expect(folderMenu.getByText('新建子目录')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(folderMenu).toBeHidden();

    // 2. Collapse folder, then create note via direct folder-row quick-new-note icon (R02, no menu needed!)
    await page.getByTestId(`folder-toggle-${folderId}`).click();
    await expect(page.getByTestId(`folder-toggle-${folderId}`)).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await page.getByTestId(`folder-new-note-${folderId}`).click();
    await expect(page.getByTestId(`folder-toggle-${folderId}`)).toHaveAttribute(
      'aria-expanded',
      'true',
    );

    const weeklyEditor = await waitForEditorReady(page);
    await page.getByTestId('note-title-input').fill('周报计划');
    await weeklyEditor.click();
    await page.keyboard.type('本周完成目录树与编辑器集成。');
    await waitForSaved(page);

    const weeklyNoteId = await page.getByTestId('markdown-editor').getAttribute('data-note-id');
    expect(weeklyNoteId).toBeTruthy();
    if (!weeklyNoteId) {
      throw new Error('Expected weeklyNoteId to be defined');
    }
    await expect(
      page.getByTestId(`folder-children-${folderId}`).getByTestId(`note-item-${weeklyNoteId}`),
    ).toHaveAttribute('data-note-id', weeklyNoteId);

    // 3. Create root note "灵感速记" and another root note "日常记录" to verify pin sorting
    await page.getByTestId('new-note-btn').click();
    const ideaEditor = await waitForEditorReady(page);
    await page.getByTestId('note-title-input').fill('灵感速记');
    await ideaEditor.click();
    await page.keyboard.type('侧边栏快速记录产品灵感。');
    await waitForSaved(page);

    const ideaNoteId = await page.getByTestId('markdown-editor').getAttribute('data-note-id');
    expect(ideaNoteId).toBeTruthy();
    if (!ideaNoteId) {
      throw new Error('Expected ideaNoteId to be defined');
    }

    await page.getByTestId('new-note-btn').click();
    await waitForEditorReady(page);
    await page.getByTestId('note-title-input').fill('日常记录');
    await waitForSaved(page);

    // 4. Pin "灵感速记" -> verify pin tag appears & pinned note sorted first in root section
    await page.getByTestId(`note-item-${ideaNoteId}`).locator('button').first().click();
    await waitForEditorReady(page);
    await page.getByTestId(`note-menu-${ideaNoteId}`).click();
    await clickVisibleDropdownItem(page, '置顶');

    await expect(page.getByTestId('editor-pin-tag')).toBeVisible();
    await expect(page.getByTestId('editor-pin-tag')).toHaveAttribute('aria-label', '已置顶');
    const firstRootNote = page
      .getByTestId('root-notes-section')
      .locator('[data-testid^="note-item-"]')
      .first();
    await expect(firstRootNote).toHaveAttribute('data-note-id', ideaNoteId);

    // 5. Rename folder "工作笔记" -> "项目资料", verify child note UUID unchanged
    await page.getByTestId(`folder-menu-${folderId}`).click();
    await clickVisibleDropdownItem(page, '重命名');
    const renameInput = page.getByTestId('folder-name-input');
    await expect(renameInput).toBeVisible();
    await renameInput.fill('项目资料');
    await page
      .locator('.ant-modal-wrap:visible')
      .getByRole('button', { name: /确\s*定/ })
      .click();

    await expect(page.getByTestId(`folder-row-${folderId}`)).toContainText('项目资料');
    await expect(
      page.getByTestId(`folder-children-${folderId}`).getByTestId(`note-item-${weeklyNoteId}`),
    ).toHaveAttribute('data-note-id', weeklyNoteId);

    // 6. Move "灵感速记" into "项目资料", then back to "根目录", verifying UUID never changes
    await page.getByTestId(`note-menu-${ideaNoteId}`).click();
    await clickVisibleDropdownItem(page, '移动到...');
    await selectMoveTarget(page, '项目资料');

    await expect(
      page.getByTestId(`folder-children-${folderId}`).getByTestId(`note-item-${ideaNoteId}`),
    ).toHaveAttribute('data-note-id', ideaNoteId);
    await expect(page.getByTestId('editor-folder-tag')).toContainText('项目资料');

    await page.getByTestId(`note-menu-${ideaNoteId}`).click();
    await clickVisibleDropdownItem(page, '移动到...');
    await selectMoveTarget(page, '根目录');

    await expect(
      page.getByTestId('root-notes-section').getByTestId(`note-item-${ideaNoteId}`),
    ).toHaveAttribute('data-note-id', ideaNoteId);
    await expect(page.getByTestId('editor-folder-tag')).toContainText('根目录');

    // 7. Delete non-empty folder "项目资料" -> verify warning & default move-to-root preserves "周报计划"
    await page.getByTestId(`folder-menu-${folderId}`).click();
    await clickVisibleDropdownItem(page, '删除目录');

    const deleteBody = page.getByTestId('delete-folder-modal-body');
    await expect(deleteBody).toBeVisible();
    await expect(deleteBody).toContainText('项目资料');
    await expect(deleteBody).toContainText('包含 1 篇笔记');
    await expect(deleteBody.locator('input[type="radio"][value="move-to-root"]')).toBeChecked();

    await page.locator('.ant-modal-wrap:visible').getByRole('button', { name: '删除目录' }).click();

    await expect(page.getByTestId(`folder-row-${folderId}`)).toHaveCount(0);
    await expect(
      page.getByTestId('root-notes-section').getByTestId(`note-item-${weeklyNoteId}`),
    ).toBeVisible();
    await expect(
      page.getByTestId('root-notes-section').getByTestId(`note-item-${weeklyNoteId}`),
    ).toContainText('周报计划');

    // 8. Soft-delete "周报计划" -> open Trash -> verify -> restore -> verify back in root tree
    await page.getByTestId(`note-menu-${weeklyNoteId}`).click();
    await clickVisibleDropdownItem(page, '删除');
    await expect(
      page.getByTestId('root-notes-section').getByTestId(`note-item-${weeklyNoteId}`),
    ).toHaveCount(0);

    await page.getByTestId('trash-toggle-btn').click();
    await expect(page.getByTestId('trash-panel')).toBeVisible();
    const trashedItem = page.getByTestId(`trash-item-${weeklyNoteId}`);
    await expect(trashedItem).toBeVisible();
    await expect(trashedItem).toContainText('周报计划');

    await trashedItem.getByTestId('trash-restore-btn').click();
    await expect(page.getByTestId(`trash-item-${weeklyNoteId}`)).toHaveCount(0);

    await page.getByTestId('trash-back-btn').click();
    await expect(
      page.getByTestId('root-notes-section').getByTestId(`note-item-${weeklyNoteId}`),
    ).toBeVisible();

    monitors.assertClean();
    await page.close();
  });

  test('Test 3 — WYSIWYG Markdown editor, code block, table, floating toolbar, source view, IME & link security (A05, A06, A15)', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1080, height: 860 });
    const monitors = attachSafetyMonitors(page);

    // Intercept safe external link so verification works offline/in CI without touching real internet
    await context.route('https://example.com/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><body><h1>Safe External Target</h1></body></html>',
      });
    });

    const dialogs: string[] = [];
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.message());
      void dialog.dismiss();
    });

    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await page.getByTestId('new-note-btn').click();
    await waitForEditorReady(page);
    await page.getByTestId('note-title-input').fill('富文本编辑器验证');

    const richMarkdown = [
      '# 一级主标题',
      '',
      '## 二级小标题',
      '',
      '这是包含 **粗体**、*斜体*、~~删除线~~、`inlineCode`、选中加粗目标 以及 [安全外链](https://example.com) 的段落。',
      '',
      '> 这是一条引用内容',
      '',
      '- 无序列表项一',
      '- 无序列表项二',
      '',
      '1. 有序列表项一',
      '2. 有序列表项二',
      '',
      '- [ ] 待办任务一',
      '- [x] 已完成任务',
      '',
      '```ts',
      'const greeting: string = "SideMemo";',
      'export function run(value: number): number {',
      '  return value + 1;',
      '}',
      '```',
      '',
      '| 模块 | 状态 |',
      '| --- | --- |',
      '| 编辑器 | 进行中 |',
      '',
      '<!-- keep-comment -->',
      '',
      '[[双链保留]]',
    ].join('\n');

    await setMarkdownViaSourceMode(page, richMarkdown);
    const proseMirror = await waitForEditorReady(page);

    // 1. Verify rendered rich Markdown elements in WYSIWYG
    await expect(proseMirror.locator('h1')).toContainText('一级主标题');
    await expect(proseMirror.locator('h2')).toContainText('二级小标题');
    await expect(proseMirror.locator('strong')).toContainText('粗体');
    await expect(proseMirror.locator('em')).toContainText('斜体');
    await expect(proseMirror.locator('del')).toContainText('删除线');
    await expect(proseMirror.locator('code')).toContainText('inlineCode');
    await expect(proseMirror.locator('blockquote')).toContainText('这是一条引用内容');
    await expect(proseMirror).toContainText('无序列表项一');
    await expect(proseMirror).toContainText('有序列表项一');

    // 2. Verify CodeMirror fenced TypeScript code block renders with syntax highlight tokens
    const codeBlock = page.locator('.milkdown-code-block .cm-content').first();
    await expect(codeBlock).toBeVisible();
    await expect(codeBlock).toContainText('const greeting');
    const highlightTokenCount = await page
      .locator('.milkdown-code-block .cm-content .cm-line span[class]')
      .count();
    expect(highlightTokenCount).toBeGreaterThan(0);

    // 3. Toggle task list checkbox in WYSIWYG -> verify Markdown updates `- [ ]` to `- [x]`
    const uncheckedTaskItem = page
      .locator('.milkdown-list-item-block', { hasText: '待办任务一' })
      .first();
    await expect(uncheckedTaskItem).toBeVisible();
    await uncheckedTaskItem.locator('.label-wrapper .unchecked').first().click();
    await expect(uncheckedTaskItem.locator('.label-wrapper .checked')).toBeVisible();

    // 4. Verify GFM table renders & editing a cell persists back to Markdown
    const tableCell = page.locator('.milkdown-table-block table.children td').nth(1);
    await expect(tableCell).toBeVisible();
    await expect(tableCell).toContainText('进行中');
    await tableCell.click();
    await page.keyboard.type('已核验');
    await expect(tableCell).toContainText('已核验');

    // 5. Select text in WYSIWYG -> verify floating toolbar with Chinese labels -> apply bold
    await proseMirror.evaluate((root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node) {
        const text = node.textContent ?? '';
        const idx = text.indexOf('选中加粗目标');
        if (idx >= 0) {
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, idx + '选中加粗目标'.length);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
          document.dispatchEvent(new Event('selectionchange'));
          break;
        }
        node = walker.nextNode();
      }
    });

    const floatingToolbar = page.locator('.milkdown-toolbar[data-show="true"]');
    await expect(floatingToolbar).toBeVisible();
    const boldBtn = floatingToolbar.locator('button[data-toolbar-item="bold"]');
    await expect(boldBtn).toHaveAttribute('aria-label', '粗体');
    await expect(floatingToolbar.locator('button[data-toolbar-item="italic"]')).toHaveAttribute(
      'aria-label',
      '斜体',
    );
    await boldBtn.click();
    await expect(proseMirror.locator('strong', { hasText: '选中加粗目标' })).toBeVisible();

    // 6. Verify Undo / Redo works in WYSIWYG
    const lastParagraph = proseMirror.locator('p', { hasText: '[[双链保留]]' }).first();
    await lastParagraph.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('撤销重做测试标记');
    await expect(proseMirror).toContainText('撤销重做测试标记');

    await page.keyboard.press(UNDO_SHORTCUT);
    await expect(proseMirror).not.toContainText('撤销重做测试标记');

    await page.keyboard.press(REDO_SHORTCUT);
    await expect(proseMirror).toContainText('撤销重做测试标记');

    // 7. Verify Markdown source mode round-trip preserves changes & raw syntax
    const syncedSource = await readMarkdownViaSourceMode(page);
    expect(syncedSource).toContain('- [x] 待办任务一');
    expect(syncedSource).toContain('已核验');
    expect(syncedSource).toContain('**选中加粗目标**');
    expect(syncedSource).toContain('<!-- keep-comment -->');
    expect(syncedSource).toContain('[[双链保留]]');

    await setMarkdownViaSourceMode(page, `${syncedSource}\n\n源码模式新增同步段落`);
    await expect(proseMirror).toContainText('源码模式新增同步段落');

    // 8. Test Chinese IME composition via CDP Input.imeSetComposition + Input.insertText
    const syncParagraph = proseMirror.locator('p', { hasText: '源码模式新增同步段落' }).first();
    await syncParagraph.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');

    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.imeSetComposition', {
      text: 'zhong',
      selectionStart: 5,
      selectionEnd: 5,
    });
    await cdp.send('Input.imeSetComposition', {
      text: 'zhongwen',
      selectionStart: 8,
      selectionEnd: 8,
    });
    await cdp.send('Input.insertText', { text: '中文输入法测试' });
    await cdp.detach();

    await expect(proseMirror).toContainText('中文输入法测试');
    const editorTextAfterIme = (await proseMirror.textContent()) ?? '';
    expect(editorTextAfterIme).not.toContain('zhongwen');
    expect(editorTextAfterIme).not.toContain('中文输入法测试中文输入法测试');
    await waitForSaved(page);

    // 9. Link security: safe https link opens separate tab without navigating sidepanel away; javascript: blocked
    const originalUrl = page.url();
    const safeLink = proseMirror.locator('a[href="https://example.com"]').first();
    await expect(safeLink).toBeVisible();

    const [popup] = await Promise.all([context.waitForEvent('page'), safeLink.click()]);
    await popup.waitForLoadState('domcontentloaded');
    expect(popup.url()).toContain('https://example.com');
    expect(page.url()).toBe(originalUrl);
    await popup.close();

    // Inject an unsafe javascript: anchor inside editor host and verify click handler blocks it safely
    const pagesBeforeUnsafeClick = context.pages().length;
    await page.evaluate(() => {
      const host = document.querySelector('[data-testid="wysiwyg-editor-host"] > div');
      if (!host) {
        throw new Error('WYSIWYG mount node not found');
      }
      const unsafeLink = document.createElement('a');
      unsafeLink.setAttribute('href', 'javascript:alert("xss")');
      unsafeLink.setAttribute('data-testid', 'unsafe-js-link');
      unsafeLink.textContent = '危险链接';
      host.appendChild(unsafeLink);
    });
    await page.getByTestId('unsafe-js-link').click();
    expect(page.url()).toBe(originalUrl);
    expect(context.pages().length).toBe(pagesBeforeUnsafeClick);
    expect(dialogs).toEqual([]);

    monitors.assertClean();
    await page.close();
  });

  test('Test 4 — Autosave ordering, rapid note switching, global search, one-click copy (R03), page reopen & SW restart persistence (A07, A08, A09, A10)', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1000, height: 820 });
    const monitors = attachSafetyMonitors(page);

    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    // 1. Create folder "技术文档" + Note A ("前端架构设计") via direct folder quick-new-note icon (R02) and root Note B ("生活清单")
    const techFolderId = await createFolderViaUi(page, '技术文档');
    await page.getByTestId(`folder-new-note-${techFolderId}`).click();
    const editorAInit = await waitForEditorReady(page);
    await page.getByTestId('note-title-input').fill('前端架构设计');
    await editorAInit.click();
    await page.keyboard.type('初始架构草稿');
    await waitForSaved(page);
    const noteAId = await page.getByTestId('markdown-editor').getAttribute('data-note-id');
    if (!noteAId) {
      throw new Error('Expected noteAId to be defined');
    }

    await page.getByTestId('new-note-btn').click();
    const editorBInit = await waitForEditorReady(page);
    await page.getByTestId('note-title-input').fill('生活清单');
    await editorBInit.click();
    await page.keyboard.type('牛奶与鸡蛋');
    await waitForSaved(page);
    const noteBId = await page.getByTestId('markdown-editor').getAttribute('data-note-id');
    if (!noteBId) {
      throw new Error('Expected noteBId to be defined');
    }

    // 2. Rapidly edit Note A -> IMMEDIATELY switch to Note B before debounce -> rapidly edit Note B -> switch back
    await page.getByTestId(`note-item-${noteAId}`).locator('button').first().click();
    const editorA = await waitForEditorReady(page);
    await editorA.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' 微前端隔离方案最终版');

    // Immediately switch to Note B without waiting for debounce
    await page.getByTestId(`note-item-${noteBId}`).locator('button').first().click();
    const editorB = await waitForEditorReady(page);
    await editorB.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' 采购苹果与香蕉');

    // Immediately switch back to Note A and confirm zero stale overwrite
    await page.getByTestId(`note-item-${noteAId}`).locator('button').first().click();
    const editorACheck = await waitForEditorReady(page);
    await waitForSaved(page);
    await expect(editorACheck).toContainText('微前端隔离方案最终版');
    await expect(editorACheck).not.toContainText('采购苹果与香蕉');

    // 2.5. One-click copy verification (R03):
    // a) Edit live unsaved draft on Note A -> click editor top-bar copy icon -> clipboard gets latest draft (no title appended)
    await editorACheck.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' 最新未落盘复制校验');
    await page.getByTestId('editor-copy-btn').click();
    await expect(page.getByTestId('editor-copy-btn')).toHaveAttribute('data-copied', 'true');
    const copiedDraft = await readClipboardViaRealPaste(page);
    expect(copiedDraft).toContain('微前端隔离方案最终版 最新未落盘复制校验');
    expect(copiedDraft).not.toContain('前端架构设计');

    // b) Click file tree row copy icon on inactive Note B -> clipboard gets Note B body AND active note stays Note A!
    await page.getByTestId(`note-copy-${noteBId}`).click();
    await expect(page.getByTestId(`note-copy-${noteBId}`)).toHaveAttribute('data-copied', 'true');
    const copiedInactiveNote = await readClipboardViaRealPaste(page);
    expect(copiedInactiveNote).toContain('牛奶与鸡蛋 采购苹果与香蕉');
    expect(copiedInactiveNote).not.toContain('生活清单');
    await expect(page.getByTestId('note-title-input')).toHaveValue('前端架构设计');

    await waitForSaved(page);

    await page.getByTestId(`note-item-${noteBId}`).locator('button').first().click();
    const editorBCheck = await waitForEditorReady(page);
    await waitForSaved(page);
    await expect(editorBCheck).toContainText('采购苹果与香蕉');
    await expect(editorBCheck).not.toContainText('微前端隔离方案最终版');

    // 3. Global Search (A10) + Search Result One-Click Copy (R03)
    const searchInput = page.getByTestId('global-search-input');
    await searchInput.fill('微前端隔离方案');
    const bodySearchItem = page.getByTestId('search-result-item').first();
    await expect(bodySearchItem).toBeVisible();
    await expect(bodySearchItem).toContainText('前端架构设计');
    await expect(bodySearchItem.getByTestId('search-result-snippet')).toContainText(
      '微前端隔离方案',
    );
    await expect(bodySearchItem.getByTestId('search-result-folder')).toHaveText('技术文档');

    // Click search result copy icon -> copies Note A body WITHOUT switching away from active Note B!
    await page.getByTestId(`search-copy-${noteAId}`).click();
    await expect(page.getByTestId(`search-copy-${noteAId}`)).toHaveAttribute('data-copied', 'true');
    const copiedFromSearch = await readClipboardViaRealPaste(page);
    expect(copiedFromSearch).toContain('微前端隔离方案最终版 最新未落盘复制校验');
    expect(copiedFromSearch).not.toContain('前端架构设计');
    await expect(page.getByTestId('note-title-input')).toHaveValue('生活清单');

    await searchInput.fill('生活清单');
    const titleSearchItem = page.getByTestId('search-result-item').first();
    await expect(titleSearchItem).toBeVisible();
    await expect(titleSearchItem).toContainText('生活清单');
    await expect(titleSearchItem.getByTestId('search-result-folder')).toHaveText('根目录');

    await titleSearchItem.click();
    await expect(page.getByTestId('note-title-input')).toHaveValue('生活清单');
    await searchInput.fill('');

    // 4. Collapse folder "技术文档" & close/reopen sidepanel -> verify expand/collapse + active note + content persist (A08)
    const folderToggle = page.getByTestId(`folder-toggle-${techFolderId}`);
    await folderToggle.click();
    await expect(folderToggle).toHaveAttribute('aria-expanded', 'false');

    monitors.assertClean();
    await page.close();

    const reopenedPage = await context.newPage();
    await reopenedPage.setViewportSize({ width: 1000, height: 820 });
    const reopenedMonitors = attachSafetyMonitors(reopenedPage);
    await reopenedPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    await expect(reopenedPage.getByTestId(`folder-toggle-${techFolderId}`)).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(reopenedPage.getByTestId('note-title-input')).toHaveValue('生活清单');
    const reopenedEditorB = await waitForEditorReady(reopenedPage);
    await expect(reopenedEditorB).toContainText('采购苹果与香蕉');

    // Expand folder and verify Note A persisted intact
    await reopenedPage.getByTestId(`folder-toggle-${techFolderId}`).click();
    await expect(reopenedPage.getByTestId(`folder-toggle-${techFolderId}`)).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await reopenedPage.getByTestId(`note-item-${noteAId}`).locator('button').first().click();
    const reopenedEditorA = await waitForEditorReady(reopenedPage);
    await expect(reopenedEditorA).toContainText('微前端隔离方案最终版');

    // 5. Terminate Background Service Worker via CDP & verify clean restart + 100% intact data (A09)
    const cdp = await context.newCDPSession(reopenedPage);
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopAllWorkers');
    await cdp.detach();

    reopenedMonitors.assertClean();
    await reopenedPage.close();

    const afterSwPage = await context.newPage();
    await afterSwPage.setViewportSize({ width: 1000, height: 820 });
    const afterSwMonitors = attachSafetyMonitors(afterSwPage);
    await afterSwPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    const pingResult = await afterSwPage.evaluate(async () => {
      const chromeGlobal = globalThis as unknown as {
        chrome: {
          runtime: {
            sendMessage: (
              payload: unknown,
            ) => Promise<{ ok: boolean; swActive?: boolean; openPanelOnActionClick?: boolean }>;
          };
        };
      };
      return chromeGlobal.chrome.runtime.sendMessage({ type: 'PING_BACKGROUND' });
    });

    expect(pingResult.ok).toBe(true);
    expect(pingResult.swActive).toBe(true);
    expect(pingResult.openPanelOnActionClick).toBe(true);

    await expect(afterSwPage.getByTestId(`folder-row-${techFolderId}`)).toContainText('技术文档');
    await expect(afterSwPage.getByTestId('note-title-input')).toHaveValue('前端架构设计');
    const afterSwEditor = await waitForEditorReady(afterSwPage);
    await expect(afterSwEditor).toContainText('微前端隔离方案最终版');

    afterSwMonitors.assertClean();
    await afterSwPage.close();
  });

  test('Test 5 — Single-note .md export, Options page, JSON backup export/import validation & confirmation (A12, A15)', async ({
    context,
    extensionId,
  }) => {
    const sidepanel = await context.newPage();
    await sidepanel.setViewportSize({ width: 1000, height: 820 });
    const sidepanelMonitors = attachSafetyMonitors(sidepanel);

    await sidepanel.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    // 1. Seed folder & note and verify single-note .md export download
    const backupFolderId = await createFolderViaUi(sidepanel, '备份目录');
    await sidepanel.getByTestId(`folder-new-note-${backupFolderId}`).click();
    await waitForEditorReady(sidepanel);
    await sidepanel.getByTestId('note-title-input').fill('导出测试笔记');
    await setMarkdownViaSourceMode(sidepanel, '# 导出测试标题\n\n这是本地导出的 Markdown 正文。');
    await waitForSaved(sidepanel);

    const [mdDownload] = await Promise.all([
      sidepanel.waitForEvent('download'),
      (async () => {
        await sidepanel.getByTestId('note-more-menu-btn').click();
        await clickVisibleDropdownItem(sidepanel, '导出 Markdown（.md）');
      })(),
    ]);

    expect(mdDownload.suggestedFilename()).toMatch(/导出测试笔记.*\.md$/);
    const mdFilePath = await mdDownload.path();
    expect(mdFilePath).toBeTruthy();
    if (!mdFilePath) {
      throw new Error('Expected downloaded .md path to be available');
    }
    const mdContent = readFileSync(mdFilePath, 'utf-8');
    expect(mdContent).toContain('# 导出测试标题');
    expect(mdContent).toContain('这是本地导出的 Markdown 正文。');

    // 2. Open Options page -> verify lang, unified typography, minimal permissions, live counts
    const options = await context.newPage();
    await options.setViewportSize({ width: 1200, height: 860 });
    const optionsMonitors = attachSafetyMonitors(options);

    await options.goto(`chrome-extension://${extensionId}/options.html`);
    expect(await options.evaluate(() => document.documentElement.lang)).toBe('zh-CN');
    await expect(options.getByRole('heading', { name: 'SideMemo 设置' })).toBeVisible();
    await expect(options.getByTestId('options-permissions')).toContainText('sidePanel');
    await expect(options.getByTestId('options-permissions')).toContainText('storage');
    await expect(options.getByTestId('options-permissions').locator('.ant-tag')).toHaveCount(2);

    await expect(options.getByTestId('backup-stat-folders')).toHaveText('1');
    await expect(options.getByTestId('backup-stat-notes')).toHaveText('1');
    await expect(options.getByTestId('backup-stat-trash')).toHaveText('0');

    const optionsMetrics = await options.evaluate(() => {
      const heading = document.querySelector('h4');
      const subtitle = document.querySelector('[data-testid="options-subtitle"]');
      const cardTitles = Array.from(document.querySelectorAll('.ant-card-head-title'));
      const exportBtn = document.querySelector('[data-testid="backup-export-btn"]');
      const importBtn = document.querySelector('[data-testid="backup-import-btn"]');
      const refreshBtn = document.querySelector('[data-testid="options-refresh-probe-btn"]');

      return {
        bodyFontSize: getComputedStyle(document.body).fontSize,
        headingFontSize: heading ? getComputedStyle(heading).fontSize : null,
        subtitleFontSize: subtitle ? getComputedStyle(subtitle).fontSize : null,
        cardTitleFontSizes: cardTitles.map((el) => getComputedStyle(el).fontSize),
        exportBtnHeight: exportBtn ? Math.round(exportBtn.getBoundingClientRect().height) : null,
        importBtnHeight: importBtn ? Math.round(importBtn.getBoundingClientRect().height) : null,
        refreshBtnHeight: refreshBtn ? Math.round(refreshBtn.getBoundingClientRect().height) : null,
      };
    });

    expect(optionsMetrics.bodyFontSize).toBe('14px');
    expect(optionsMetrics.headingFontSize).toBe('18px');
    expect(optionsMetrics.subtitleFontSize).toBe('13px');
    for (const fontSize of optionsMetrics.cardTitleFontSizes) {
      expect(['15px', '16px']).toContain(fontSize);
    }
    expect(optionsMetrics.exportBtnHeight).toBe(32);
    expect(optionsMetrics.importBtnHeight).toBe(32);
    expect(optionsMetrics.refreshBtnHeight).toBe(32);

    // 3. Export JSON backup -> validate schema & data
    const [jsonDownload] = await Promise.all([
      options.waitForEvent('download'),
      options.getByTestId('backup-export-btn').click(),
    ]);

    expect(jsonDownload.suggestedFilename()).toMatch(/\.json$/);
    const jsonFilePath = await jsonDownload.path();
    expect(jsonFilePath).toBeTruthy();
    if (!jsonFilePath) {
      throw new Error('Expected downloaded .json path to be available');
    }
    const backupRaw = readFileSync(jsonFilePath, 'utf-8');
    const parsedBackup = JSON.parse(backupRaw) as BackupPayloadJson;

    expect(parsedBackup.app).toBe('SideMemo');
    expect(parsedBackup.schemaVersion).toBe(1);
    expect(parsedBackup.folders.some((f) => f.name === '备份目录')).toBe(true);
    expect(parsedBackup.notes.some((n) => n.title === '导出测试笔记')).toBe(true);

    // 4. Upload malformed JSON -> verify error alert & existing data untouched
    await options.getByTestId('backup-file-input').setInputFiles({
      name: 'corrupted.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{ not-valid-json', 'utf-8'),
    });
    await expect(options.getByTestId('backup-error-alert')).toBeVisible();
    await expect(options.getByTestId('backup-import-confirm-modal')).toHaveCount(0);
    await expect(options.getByTestId('backup-stat-folders')).toHaveText('1');
    await expect(options.getByTestId('backup-stat-notes')).toHaveText('1');

    // 5. Add a new local note with an UNSAVED draft while Side Panel stays open, then test cross-page merge import (R05)
    await sidepanel.getByTestId('new-note-btn').click();
    const extraEditor = await waitForEditorReady(sidepanel);
    await sidepanel.getByTestId('note-title-input').fill('本地新增笔记');
    await extraEditor.click();
    await sidepanel.keyboard.type('合并导入时应自动刷盘并保留本草稿。');
    // Intentionally do NOT wait for debounce — trigger merge import in Options immediately!

    await options.getByTestId('backup-file-input').setInputFiles({
      name: 'valid-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(backupRaw, 'utf-8'),
    });

    await expect(options.getByTestId('backup-import-confirm-modal')).toBeVisible();
    await expect(options.getByTestId('backup-confirm-import-btn')).toContainText('确认合并导入');
    await options.getByTestId('backup-confirm-import-btn').click();

    await expect(options.getByTestId('backup-success-alert')).toBeVisible();
    await expect(options.getByTestId('backup-stat-notes')).toHaveText('2');

    // Side Panel stayed open: verify the unsaved draft survived merge import cleanly without manual reload!
    await expect(sidepanel.getByTestId('file-tree-list')).toContainText('本地新增笔记');
    await expect(sidepanel.getByTestId('file-tree-list')).toContainText('导出测试笔记');
    await expect(
      sidepanel.locator('[data-testid="wysiwyg-editor-host"] .ProseMirror'),
    ).toContainText('合并导入时应自动刷盘并保留本草稿。');

    // 6. Test cross-page replace import while Side Panel remains open (R05) — NO sidepanel.reload() needed!
    await options.getByTestId('backup-file-input').setInputFiles({
      name: 'valid-backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(backupRaw, 'utf-8'),
    });

    await expect(options.getByTestId('backup-import-confirm-modal')).toBeVisible();
    await options.getByTestId('backup-mode-replace').click();
    await expect(options.getByTestId('backup-replace-warning')).toBeVisible();
    await expect(options.getByTestId('backup-confirm-import-btn')).toContainText('确认覆盖导入');
    await options.getByTestId('backup-confirm-import-btn').click();

    await expect(options.getByTestId('backup-success-alert')).toBeVisible();
    await expect(options.getByTestId('backup-stat-folders')).toHaveText('1');
    await expect(options.getByTestId('backup-stat-notes')).toHaveText('1');

    // Verify open Side Panel automatically refreshed to match replaced backup cleanly without manual reload!
    await expect(sidepanel.getByTestId('file-tree-list')).toContainText('导出测试笔记');
    await expect(sidepanel.getByTestId('file-tree-list')).not.toContainText('本地新增笔记');
    await expect(sidepanel.getByTestId('note-title-input')).toHaveValue('导出测试笔记');

    sidepanelMonitors.assertClean();
    optionsMonitors.assertClean();
    await options.close();
    await sidepanel.close();
  });

  test('Test 6 — Responsive 320–1600px, continuous width resize preserving editor DOM & content, and workspace screenshots (A13, A14)', async ({
    context,
    extensionId,
  }) => {
    mkdirSync(SCREENSHOT_DIR, { recursive: true });

    const page = await context.newPage();
    await page.setViewportSize({ width: 1200, height: 820 });
    const monitors = attachSafetyMonitors(page);

    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('zh-CN');

    // Seed realistic Chinese Markdown workspace: 2 folders + 4 notes (1 pinned + 1 rich Markdown note)
    const workFolderId = await createFolderViaUi(page, '工作笔记');
    const techFolderId = await createFolderViaUi(page, '技术资料');

    // Note 1 (root, pinned)
    await page.getByTestId('new-note-btn').click();
    const pinnedEditor = await waitForEditorReady(page);
    await page.getByTestId('note-title-input').fill('本周核心目标');
    await pinnedEditor.click();
    await page.keyboard.type('聚焦 Phase 2A 验收与本地数据稳定性测试。');
    await waitForSaved(page);
    const pinnedId = await page.getByTestId('markdown-editor').getAttribute('data-note-id');
    if (!pinnedId) {
      throw new Error('Expected pinnedId');
    }
    await page.getByTestId(`note-menu-${pinnedId}`).click();
    await clickVisibleDropdownItem(page, '置顶');
    await expect(page.getByTestId('editor-pin-tag')).toBeVisible();

    // Note 2 (in "工作笔记") via direct folder quick-new-note icon (R02)
    await page.getByTestId(`folder-new-note-${workFolderId}`).click();
    const meetingEditor = await waitForEditorReady(page);
    await page.getByTestId('note-title-input').fill('产品评审纪要');
    await meetingEditor.click();
    await page.keyboard.type('确认目录树二级上限、所见即所得表格与代码块体验。');
    await waitForSaved(page);

    // Note 3 (root)
    await page.getByTestId('new-note-btn').click();
    const readingEditor = await waitForEditorReady(page);
    await page.getByTestId('note-title-input').fill('阅读摘录');
    await readingEditor.click();
    await page.keyboard.type('Local-first 软件的核心价值在于低延迟与用户数据主权。');
    await waitForSaved(page);

    // Note 4 (in "技术资料", rich Markdown showcase) via direct folder quick-new-note icon (R02)
    await page.getByTestId(`folder-new-note-${techFolderId}`).click();
    await waitForEditorReady(page);
    await page.getByTestId('note-title-input').fill('SideMemo 架构与验收笔记');

    const showcaseMarkdown = [
      '# SideMemo Phase 2A 验收总览',
      '',
      '## 核心任务清单',
      '',
      '- [x] 两级目录树与根目录平铺笔记',
      '- [x] 所见即所得 Markdown 编辑与实时预览',
      '- [ ] 完成全宽度响应式与持久化验收',
      '',
      '## 核心类型示例',
      '',
      '```ts',
      'export interface LocalNote {',
      '  id: string;',
      '  title: string;',
      '  pinned: boolean;',
      '}',
      '```',
      '',
      '## 宽度断点矩阵',
      '',
      '| 区间 | 布局模式 | 目标体验 |',
      '| --- | --- | --- |',
      '| 320–767px | 单栏切换 | 窄侧边栏无横向溢出 |',
      '| 768–1600px | 双栏分屏 | 宽屏自由舒展阅读 |',
      '',
      '响应式验证正文：',
    ].join('\n');

    await setMarkdownViaSourceMode(page, showcaseMarkdown);
    const activeProseMirror = await waitForEditorReady(page);
    await waitForSaved(page);

    // Verify unified typography & icon-first toolbar control sizing metrics (R01, R07)
    const typographyMetrics = await page.evaluate(() => {
      const heading = document.querySelector('h4');
      const proseMirror = document.querySelector('.ProseMirror');
      const iconTestIds = [
        'open-options-btn',
        'new-note-btn',
        'new-folder-btn',
        'trash-toggle-btn',
        'editor-copy-btn',
        'note-more-menu-btn',
      ] as const;

      const iconButtons = iconTestIds.map((testId) => {
        const btn = document.querySelector(`[data-testid="${testId}"]`);
        const rect = btn?.getBoundingClientRect();
        const icon = btn?.querySelector('.anticon');
        return {
          testId,
          text: btn?.textContent?.trim() ?? '',
          ariaLabel: btn?.getAttribute('aria-label') ?? '',
          width: rect ? Math.round(rect.width) : null,
          height: rect ? Math.round(rect.height) : null,
          iconFontSize: icon ? getComputedStyle(icon).fontSize : null,
        };
      });

      const searchInput = document.querySelector('[data-testid="global-search-input"]');
      const searchWrapper = searchInput?.closest('.ant-input-affix-wrapper') ?? searchInput;

      return {
        bodyFontSize: getComputedStyle(document.body).fontSize,
        pageTitleFontSize: heading ? getComputedStyle(heading).fontSize : null,
        editorFontSize: proseMirror ? getComputedStyle(proseMirror).fontSize : null,
        iconButtons,
        searchHeight: searchWrapper
          ? Math.round(searchWrapper.getBoundingClientRect().height)
          : null,
      };
    });

    expect(typographyMetrics.bodyFontSize).toBe('14px');
    expect(typographyMetrics.pageTitleFontSize).toBe('18px');
    expect(['15px', '16px']).toContain(typographyMetrics.editorFontSize);
    expect(typographyMetrics.searchHeight).toBe(32);

    for (const btn of typographyMetrics.iconButtons) {
      expect(btn.text, `Icon button ${btn.testId} should have no visible text`).toBe('');
      expect(btn.ariaLabel.length, `Icon button ${btn.testId} missing aria-label`).toBeGreaterThan(
        0,
      );
      expect(btn.width, `Icon button ${btn.testId} width out of 28-32px`).toBeGreaterThanOrEqual(
        28,
      );
      expect(btn.width, `Icon button ${btn.testId} width out of 28-32px`).toBeLessThanOrEqual(32);
      expect(btn.height, `Icon button ${btn.testId} height out of 28-32px`).toBeGreaterThanOrEqual(
        28,
      );
      expect(btn.height, `Icon button ${btn.testId} height out of 28-32px`).toBeLessThanOrEqual(32);
      expect(['16px', '17px', '18px']).toContain(btn.iconFontSize);
    }

    // Type active text and pin live .ProseMirror DOM reference BEFORE continuous width resizing (A14)
    const charCountBeforeTyping = (await page.getByTestId('char-count-stat').textContent()) ?? '';
    const anchorParagraph = activeProseMirror.locator('p', { hasText: '响应式验证正文：' }).first();
    await anchorParagraph.click();
    await page.keyboard.press('End');
    await page.keyboard.type('拖拽宽窄切换不丢失内容验证');
    await expect(activeProseMirror).toContainText('拖拽宽窄切换不丢失内容验证');

    await page.evaluate(() => {
      const globalWin = window as unknown as { __smProseMirrorRef?: Element | null };
      globalWin.__smProseMirrorRef = document.querySelector('.ProseMirror');
    });

    // Continuously drag/resize across [320, 400, 600, 900, 1200, 1600, 400, 900]
    const wideEditorWidths = new Map<number, number>();

    for (const width of CONTINUOUS_DRAG_WIDTHS) {
      await page.setViewportSize({ width, height: 820 });

      const metrics = await page.evaluate(() => {
        const globalWin = window as unknown as { __smProseMirrorRef?: Element | null };
        const currentProseMirror = document.querySelector('.ProseMirror');
        const header = document.querySelector('[data-testid="workspace-header"]');
        const sidebar = document.querySelector('[data-testid="sidebar-pane"]');
        const editorPane = document.querySelector('[data-testid="editor-pane"]');
        const backBtn = document.querySelector('[data-testid="mobile-back-btn"]');
        const editorCopyBtn = document.querySelector('[data-testid="editor-copy-btn"]');

        const headerStyle = header ? getComputedStyle(header) : null;
        const sidebarStyle = sidebar ? getComputedStyle(sidebar) : null;
        const editorStyle = editorPane ? getComputedStyle(editorPane) : null;
        const backBtnStyle = backBtn ? getComputedStyle(backBtn) : null;
        const copyBtnStyle = editorCopyBtn ? getComputedStyle(editorCopyBtn) : null;

        return {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          sameProseMirrorInstance:
            currentProseMirror !== null && currentProseMirror === globalWin.__smProseMirrorRef,
          editorText: currentProseMirror?.textContent ?? '',
          headerDisplay: headerStyle?.display ?? 'none',
          sidebarDisplay: sidebarStyle?.display ?? 'none',
          editorDisplay: editorStyle?.display ?? 'none',
          backBtnDisplay: backBtnStyle?.display ?? 'none',
          copyBtnDisplay: copyBtnStyle?.display ?? 'none',
          sidebarRect: sidebar ? sidebar.getBoundingClientRect() : null,
          editorRect: editorPane ? editorPane.getBoundingClientRect() : null,
        };
      });

      // Zero horizontal overflow at every width
      expect(
        metrics.scrollWidth,
        `Horizontal overflow detected at width ${width}px: scrollWidth=${metrics.scrollWidth}, clientWidth=${metrics.clientWidth}`,
      ).toBeLessThanOrEqual(metrics.clientWidth);

      // Editor DOM node NEVER unmounted/remounted & content preserved
      expect(metrics.sameProseMirrorInstance, `Editor remounted at width ${width}px`).toBe(true);
      expect(metrics.editorText).toContain('拖拽宽窄切换不丢失内容验证');
      expect(metrics.copyBtnDisplay).not.toBe('none');

      if (width < 768) {
        // Single-pane layout (mobilePane === 'editor') with merged compact nav bar (R07)
        expect(metrics.headerDisplay).toBe('none');
        expect(metrics.editorDisplay).not.toBe('none');
        expect(metrics.sidebarDisplay).toBe('none');
        expect(metrics.backBtnDisplay).not.toBe('none');
      } else {
        // Split two-column layout
        expect(metrics.headerDisplay).not.toBe('none');
        expect(metrics.sidebarDisplay).not.toBe('none');
        expect(metrics.editorDisplay).not.toBe('none');
        expect(metrics.backBtnDisplay).toBe('none');
        expect(metrics.sidebarRect).not.toBeNull();
        expect(metrics.editorRect).not.toBeNull();
        if (metrics.sidebarRect && metrics.editorRect) {
          expect(metrics.editorRect.left).toBeGreaterThanOrEqual(metrics.sidebarRect.right - 2);
          if (!wideEditorWidths.has(width)) {
            wideEditorWidths.set(width, Math.round(metrics.editorRect.width));
          }
        }
      }
    }

    // Verify editor width grows beyond 720px cap on wide viewports
    const w900 = wideEditorWidths.get(900) ?? 0;
    const w1200 = wideEditorWidths.get(1200) ?? 0;
    const w1600 = wideEditorWidths.get(1600) ?? 0;
    expect(w1200).toBeGreaterThan(720);
    expect(w1600).toBeGreaterThan(w1200);
    expect(w1200).toBeGreaterThan(w900);

    // Blur editor to flush Milkdown's throttled markdownUpdated, wait for clean saved state & transient toasts to clear
    await page.getByTestId('note-title-input').focus();
    await page.getByTestId('note-title-input').blur();
    await expect(page.getByTestId('char-count-stat')).not.toHaveText(charCountBeforeTyping);
    await waitForSaved(page);
    await expect(page.locator('.ant-message-notice')).toHaveCount(0);

    // Scroll editor pane back to top so the title and rich Markdown heading render cleanly in screenshots
    await page.evaluate(() => {
      const editorPane = document.querySelector('[data-testid="editor-pane"]');
      const scrollables = editorPane ? Array.from(editorPane.querySelectorAll('div')) : [];
      for (const el of scrollables) {
        if (el.scrollTop > 0) {
          el.scrollTop = 0;
        }
      }
    });

    // Narrow screenshots & back-to-tree verification (320px, 400px, 600px)
    for (const width of [320, 400] as const) {
      await page.setViewportSize({ width, height: 820 });
      await expect(page.getByTestId('mobile-back-btn')).toBeVisible();
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `sidepanel-${width}px-editor.png`),
        fullPage: false,
      });

      await page.getByTestId('mobile-back-btn').click();
      await expect(page.getByTestId('sidebar-pane')).toBeVisible();
      const treeOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      );
      expect(treeOverflow, `Horizontal overflow in tree view at ${width}px`).toBe(true);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `sidepanel-${width}px-tree.png`),
        fullPage: false,
      });

      // Click active note in tree to return to editor (still same ProseMirror instance!)
      await page
        .locator('[data-testid^="note-item-"]', { hasText: 'SideMemo 架构与验收笔记' })
        .locator('button')
        .first()
        .click();
      await expect(page.getByTestId('editor-pane')).toBeVisible();
    }

    // 600px editor screenshot
    await page.setViewportSize({ width: 600, height: 820 });
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'sidepanel-600px-editor.png'),
      fullPage: false,
    });

    // Wide split screenshots: 900px, 1200px, 1600px
    for (const width of [900, 1200, 1600] as const) {
      await page.setViewportSize({ width, height: 820 });
      await expect(page.getByTestId('sidebar-pane')).toBeVisible();
      await expect(page.getByTestId('editor-pane')).toBeVisible();
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `sidepanel-${width}px.png`),
        fullPage: false,
      });
    }

    monitors.assertClean();

    // Options page responsive check & screenshots (400px, 1200px)
    const optionsPage = await context.newPage();
    const optionsMonitors = attachSafetyMonitors(optionsPage);
    await optionsPage.goto(`chrome-extension://${extensionId}/options.html`);
    await expect(optionsPage.getByTestId('backup-stat-folders')).toHaveText('2');
    await expect(optionsPage.getByTestId('backup-stat-notes')).toHaveText('4');

    for (const width of RESPONSIVE_WIDTHS) {
      await optionsPage.setViewportSize({ width, height: 820 });
      const overflowOk = await optionsPage.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      );
      expect(overflowOk, `Options page horizontal overflow at ${width}px`).toBe(true);

      if (width === 400 || width === 1200) {
        await optionsPage.screenshot({
          path: path.join(SCREENSHOT_DIR, `options-${width}px.png`),
          fullPage: true,
        });
      }
    }

    optionsMonitors.assertClean();
    await optionsPage.close();
    await page.close();
  });

  test('Test 7 — Cross-page multi-SidePanel isolation, read-only lock & interrupted replace recovery (R09, R10)', async ({
    context,
    extensionId,
  }) => {
    const sidepanelA = await context.newPage();
    await sidepanelA.setViewportSize({ width: 960, height: 800 });
    const monitorsA = attachSafetyMonitors(sidepanelA);

    await sidepanelA.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    // 1. Seed two notes in Side Panel A and save them cleanly
    await sidepanelA.getByTestId('new-note-btn').click();
    const editorA1 = await waitForEditorReady(sidepanelA);
    await sidepanelA.getByTestId('note-title-input').fill('多实例笔记一');
    await editorA1.click();
    await sidepanelA.keyboard.type('初始内容一');
    await waitForSaved(sidepanelA);
    const note1Id = await sidepanelA.getByTestId('markdown-editor').getAttribute('data-note-id');

    await sidepanelA.getByTestId('new-note-btn').click();
    const editorA2 = await waitForEditorReady(sidepanelA);
    await sidepanelA.getByTestId('note-title-input').fill('多实例笔记二');
    await editorA2.click();
    await sidepanelA.keyboard.type('初始内容二');
    await waitForSaved(sidepanelA);
    const note2Id = await sidepanelA.getByTestId('markdown-editor').getAttribute('data-note-id');
    expect(note1Id).toBeTruthy();
    expect(note2Id).toBeTruthy();

    // 2. Open a SECOND Side Panel instance (B) simultaneously
    const sidepanelB = await context.newPage();
    await sidepanelB.setViewportSize({ width: 960, height: 800 });
    const monitorsB = attachSafetyMonitors(sidepanelB);
    await sidepanelB.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await waitForEditorReady(sidepanelB);

    // Side Panel A edits Note 1 (unsaved draft), Side Panel B edits Note 2 (unsaved draft)
    await sidepanelA.getByTestId(`note-item-${note1Id}`).locator('button').first().click();
    await waitForEditorReady(sidepanelA);
    await sidepanelA.getByTestId('note-title-input').fill('多实例笔记一-来自A未落盘');

    await sidepanelB.getByTestId(`note-item-${note2Id}`).locator('button').first().click();
    await waitForEditorReady(sidepanelB);
    await sidepanelB.getByTestId('note-title-input').fill('多实例笔记二-来自B未落盘');

    // 3. Open Options page and execute merge import immediately (without waiting for debounce!)
    const options = await context.newPage();
    await options.setViewportSize({ width: 1100, height: 820 });
    const optionsMonitors = attachSafetyMonitors(options);
    await options.goto(`chrome-extension://${extensionId}/options.html`);

    const importedNoteId = '11111111-1111-4111-8111-111111111111';
    const backupPayload = {
      app: 'SideMemo',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      folders: [],
      notes: [
        {
          id: importedNoteId,
          folderId: null,
          title: '多实例导入新增笔记',
          content: '# 多实例同步成功',
          pinned: false,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          revision: 1,
          deletedAt: null,
        },
      ],
    };

    await options.getByTestId('backup-file-input').setInputFiles({
      name: 'multi-panel-merge.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(backupPayload), 'utf-8'),
    });
    await expect(options.getByTestId('backup-import-confirm-modal')).toBeVisible();
    await options.getByTestId('backup-confirm-import-btn').click();
    await expect(options.getByTestId('backup-success-alert')).toBeVisible();
    await expect(options.getByTestId('backup-stat-notes')).toHaveText('3');

    // BOTH Side Panels must have flushed their own drafts AND reloaded all 3 notes cleanly!
    await expect(sidepanelA.getByTestId('file-tree-list')).toContainText(
      '多实例笔记一-来自A未落盘',
    );
    await expect(sidepanelA.getByTestId('file-tree-list')).toContainText(
      '多实例笔记二-来自B未落盘',
    );
    await expect(sidepanelA.getByTestId('file-tree-list')).toContainText('多实例导入新增笔记');
    await expect(sidepanelB.getByTestId('file-tree-list')).toContainText(
      '多实例笔记一-来自A未落盘',
    );
    await expect(sidepanelB.getByTestId('file-tree-list')).toContainText(
      '多实例笔记二-来自B未落盘',
    );
    await expect(sidepanelB.getByTestId('file-tree-list')).toContainText('多实例导入新增笔记');

    // 4. Verify active exclusive lock enforces true read-only in Side Panel & concurrent lock banner in Options (R09)
    await options.evaluate(async () => {
      const chromeGlobal = globalThis as unknown as {
        chrome: { storage: { local: { set: (items: Record<string, unknown>) => Promise<void> } } };
      };
      const now = new Date().toISOString();
      await chromeGlobal.chrome.storage.local.set({
        'sidememo:v1:meta:import-lock': {
          importId: 'e2e-active-lock-test',
          ownerId: 'e2e-other-options-tab',
          mode: 'replace',
          phase: 'importing',
          startedAt: now,
          heartbeatAt: now,
          leaseDurationMs: 15_000,
        },
      });
    });

    await expect(options.getByTestId('backup-concurrent-lock-alert')).toBeVisible();
    await expect(options.getByTestId('backup-import-btn')).toBeDisabled();
    await expect(sidepanelA.getByTestId('import-lock-banner')).toBeVisible();
    await expect(sidepanelA.getByTestId('note-title-input')).toBeDisabled();
    await expect(sidepanelA.getByTestId('new-note-btn')).toBeDisabled();
    await expect(
      sidepanelA.locator('[data-testid="wysiwyg-editor-host"] .ProseMirror'),
    ).toHaveAttribute('contenteditable', 'false');

    // Release active lock and publish completion sync marker -> both unlock cleanly
    await options.evaluate(async () => {
      const chromeGlobal = globalThis as unknown as {
        chrome: {
          storage: {
            local: {
              set: (items: Record<string, unknown>) => Promise<void>;
              remove: (keys: string | string[]) => Promise<void>;
            };
          };
        };
      };
      await chromeGlobal.chrome.storage.local.set({
        'sidememo:v1:meta:import-sync': {
          importId: 'e2e-active-lock-test',
          mode: 'replace',
          completedAt: new Date().toISOString(),
        },
      });
      await chromeGlobal.chrome.storage.local.remove('sidememo:v1:meta:import-lock');
    });

    await expect(options.getByTestId('backup-concurrent-lock-alert')).toHaveCount(0);
    await expect(options.getByTestId('backup-import-btn')).toBeEnabled();
    await expect(sidepanelA.getByTestId('import-lock-banner')).toHaveCount(0);
    await expect(sidepanelA.getByTestId('note-title-input')).toBeEnabled();
    await expect(
      sidepanelA.locator('[data-testid="wysiwyg-editor-host"] .ProseMirror'),
    ).toHaveAttribute('contenteditable', 'true');

    // 5. Simulate interrupted replace import recovery snapshot -> verify Options recovery banner & one-click restore (R10)
    await options.evaluate(async () => {
      const chromeGlobal = globalThis as unknown as {
        chrome: {
          storage: {
            local: {
              get: (keys: null) => Promise<Record<string, unknown>>;
              set: (items: Record<string, unknown>) => Promise<void>;
            };
          };
        };
      };
      const all = await chromeGlobal.chrome.storage.local.get(null);
      const previousEntries: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(all)) {
        if (key.startsWith('sidememo:v1:folders:') || key.startsWith('sidememo:v1:notes:')) {
          previousEntries[key] = value;
        }
      }
      const now = new Date().toISOString();
      const crashedNoteId = '22222222-2222-4222-8222-222222222222';
      await chromeGlobal.chrome.storage.local.set({
        'sidememo:v1:meta:replace-recovery': {
          importId: 'e2e-interrupted-replace',
          schemaVersion: 1,
          phase: 'cleaning',
          createdAt: now,
          updatedAt: now,
          previousEntries,
          newlyAddedKeys: [`sidememo:v1:notes:${crashedNoteId}`],
          expectedTargetKeys: [`sidememo:v1:notes:${crashedNoteId}`],
          lastError: null,
        },
        [`sidememo:v1:notes:${crashedNoteId}`]: {
          id: crashedNoteId,
          folderId: null,
          title: '中断残留的半成品笔记',
          content: '应被恢复操作清除',
          pinned: false,
          createdAt: now,
          updatedAt: now,
          revision: 1,
          deletedAt: null,
        },
      });
    });

    await options.reload();
    await expect(options.getByTestId('backup-recovery-alert')).toBeVisible();
    await expect(options.getByTestId('backup-stat-notes')).toHaveText('4');

    await options.getByTestId('backup-recover-snapshot-btn').click();
    await expect(options.getByTestId('backup-recovery-alert')).toHaveCount(0);
    await expect(options.getByTestId('backup-success-alert')).toContainText(
      '已从恢复快照还原原数据',
    );
    await expect(options.getByTestId('backup-stat-notes')).toHaveText('3');
    await expect(sidepanelA.getByTestId('file-tree-list')).not.toContainText(
      '中断残留的半成品笔记',
    );

    monitorsA.assertClean();
    monitorsB.assertClean();
    optionsMonitors.assertClean();
    await options.close();
    await sidepanelB.close();
    await sidepanelA.close();
  });
});
