import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page, Request } from '@playwright/test';
import { OFFICIAL_EXTENSION_ID } from '../../src/features/cloudBackup/publicAppConfig';
import { expect, EXTENSION_PATH, launchExtensionContext, test } from './fixtures';

const RAW_KEY_LEAK_RE =
  /\b(?:sidepanel|tree|options|backup|cloudBackup|editor|manifest|document)\.[a-z][A-Za-z0-9.]*\b|__MSG_[A-Za-z0-9_]+__/;
const HAN_CHAR_RE = /[\u4e00-\u9fff]/;

const RESPONSIVE_WIDTHS = [320, 480, 768, 1600] as const;
const CONTINUOUS_RESIZE_WIDTHS = [320, 480, 768, 1600, 480, 900] as const;

interface SafetyMonitors {
  assertClean: () => void;
}

function attachSafetyMonitors(page: Page): SafetyMonitors {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const externalRequests = new Set<string>();
  const context = page.context();

  const onRequest = (request: Request) => {
    const url = request.url();
    const allowed =
      url.startsWith('chrome-extension://') || url.startsWith('data:') || url.startsWith('blob:');
    if (!allowed) {
      externalRequests.add(`${request.method()} ${url}`);
    }
  };

  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  page.on('request', onRequest);
  context.on('request', onRequest);
  page.once('close', () => {
    context.off('request', onRequest);
  });

  return {
    assertClean() {
      const unexpectedRequests = [...externalRequests];
      expect(pageErrors, `Unexpected page errors: ${pageErrors.join(' | ')}`).toEqual([]);
      expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
      expect(
        unexpectedRequests,
        `Unexpected external network requests: ${unexpectedRequests.join(' | ')}`,
      ).toEqual([]);
    },
  };
}

async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `${label}: horizontal overflow detected (scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth})`,
  ).toBeLessThanOrEqual(metrics.clientWidth);
}

async function assertNoRawTranslationKeys(page: Page, label: string): Promise<void> {
  const bodyText = await page.evaluate(() => document.body.innerText);
  expect(bodyText, `${label}: raw translation key leaked into DOM`).not.toMatch(RAW_KEY_LEAK_RE);
}

async function seedLegacyV020Workspace(page: Page): Promise<{
  folderId: string;
  activeNoteId: string;
  trashedNoteId: string;
  folderName: string;
  noteTitle: string;
  noteContent: string;
  trashedTitle: string;
}> {
  const folderId = '11111111-1111-4111-8111-111111111101';
  const activeNoteId = '22222222-2222-4222-8222-222222222201';
  const trashedNoteId = '33333333-3333-4333-8333-333333333301';
  const folderName = '研发笔记';
  const noteTitle = '架构升级方案';
  const noteContent = [
    '# 架构升级方案',
    '',
    '保留原有中文正文与代码块：',
    '',
    '```ts',
    'export const version = "0.2.0";',
    '```',
    '',
    '| 模块 | 状态 |',
    '| --- | --- |',
    '| 存储 | 兼容 |',
    '',
    '[SideMemo Docs](https://example.com/sidememo)',
  ].join('\n');
  const trashedTitle = '待恢复草稿';
  const now = '2026-12-21T10:00:00.000Z';

  await page.evaluate(
    async ({
      fId,
      nId,
      tId,
      fName,
      nTitle,
      nContent,
      tTitle,
      ts,
    }: {
      fId: string;
      nId: string;
      tId: string;
      fName: string;
      nTitle: string;
      nContent: string;
      tTitle: string;
      ts: string;
    }) => {
      const chromeGlobal = globalThis as unknown as {
        chrome: {
          storage: {
            local: {
              set: (items: Record<string, unknown>) => Promise<void>;
            };
          };
        };
      };

      await chromeGlobal.chrome.storage.local.set({
        'sidememo:v1:meta:schema': {
          schemaVersion: 1,
          updatedAt: ts,
        },
        [`sidememo:v1:folders:${fId}`]: {
          id: fId,
          name: fName,
          sortOrder: 0,
          createdAt: ts,
          updatedAt: ts,
          deletedAt: null,
        },
        [`sidememo:v1:notes:${nId}`]: {
          id: nId,
          folderId: fId,
          title: nTitle,
          content: nContent,
          pinned: true,
          createdAt: ts,
          updatedAt: ts,
          deletedAt: null,
          revision: 2,
        },
        [`sidememo:v1:notes:${tId}`]: {
          id: tId,
          folderId: fId,
          title: tTitle,
          content: '回收站中的历史内容',
          pinned: false,
          createdAt: ts,
          updatedAt: ts,
          deletedAt: ts,
          revision: 1,
        },
        'sidememo:v1:prefs:workspace': {
          lastActiveNoteId: nId,
          expandedFolderIds: [fId],
          updatedAt: ts,
        },
      });
    },
    {
      fId: folderId,
      nId: activeNoteId,
      tId: trashedNoteId,
      fName: folderName,
      nTitle: noteTitle,
      nContent: noteContent,
      tTitle: trashedTitle,
      ts: now,
    },
  );

  return {
    folderId,
    activeNoteId,
    trashedNoteId,
    folderName,
    noteTitle,
    noteContent,
    trashedTitle,
  };
}

test.describe('Phase 2C i18n Real Extension E2E Regression', () => {
  test('renders real English (en) UI across Side Panel, Editor, Trash and Options with zero Chinese leaks or raw keys', async () => {
    const launched = await launchExtensionContext({ locale: 'en' });
    try {
      expect(launched.extensionId).toBe(OFFICIAL_EXTENSION_ID);
      expect(launched.uiLanguage.toLowerCase()).toMatch(/^en\b/);

      const manifestInfo = await launched.backgroundWorker.evaluate(() => {
        const chromeGlobal = globalThis as unknown as {
          chrome: {
            runtime: {
              getManifest: () => {
                name: string;
                description?: string;
                action?: { default_title?: string };
              };
            };
            i18n: { getMessage: (key: string) => string };
          };
        };
        const m = chromeGlobal.chrome.runtime.getManifest();
        return {
          name: m.name,
          description: m.description,
          actionTitle: m.action?.default_title,
          msgDesc: chromeGlobal.chrome.i18n.getMessage('manifest_description'),
          msgOptionsTitle: chromeGlobal.chrome.i18n.getMessage('document_optionsTitle'),
        };
      });

      expect(manifestInfo.name).toBe('SideMemo');
      expect(manifestInfo.description).toBe(
        'A lightweight, local-first Chrome side panel notes extension.',
      );
      expect(manifestInfo.actionTitle).toBe('Open SideMemo');
      expect(manifestInfo.msgDesc).toBe(manifestInfo.description);
      expect(manifestInfo.msgOptionsTitle).toBe('SideMemo Settings');

      // Side Panel in English
      const sidepanel = await launched.context.newPage();
      const sidepanelSafety = attachSafetyMonitors(sidepanel);
      await sidepanel.setViewportSize({ width: 1000, height: 800 });
      await sidepanel.goto(`chrome-extension://${launched.extensionId}/sidepanel.html`);

      await expect.poll(() => sidepanel.evaluate(() => document.documentElement.lang)).toBe('en');
      await expect(sidepanel).toHaveTitle('SideMemo');
      await expect(sidepanel.getByPlaceholder('Search notes...')).toBeVisible();
      await expect(sidepanel.getByRole('button', { name: 'Settings' })).toBeVisible();
      await expect(sidepanel.getByRole('button', { name: 'New folder' })).toBeVisible();
      await expect(sidepanel.getByRole('button', { name: 'Trash' })).toBeVisible();

      // Create a note and edit in WYSIWYG editor
      await sidepanel.getByRole('button', { name: 'New note' }).first().click();
      const titleInput = sidepanel.getByTestId('note-title-input');
      await expect(titleInput).toBeVisible();
      await titleInput.fill('English Release Note');
      const editor = sidepanel.locator('[data-testid="wysiwyg-editor-host"] .ProseMirror');
      await expect(editor).toBeVisible();
      await editor.click();
      await sidepanel.keyboard.type('Verified real English build.');
      await expect(sidepanel.getByTestId('save-status')).toContainText('Saved');

      // Copy & search & trash
      await sidepanel.getByTestId('editor-copy-btn').click();
      await expect(sidepanel.getByText('Markdown content copied')).toBeVisible();

      await sidepanel.getByPlaceholder('Search notes...').fill('English Release');
      await expect(sidepanel.getByTestId('search-results-container')).toContainText(
        'English Release Note',
      );
      await sidepanel.getByPlaceholder('Search notes...').fill('');

      // Assert zero Chinese characters and zero raw translation keys in English Side Panel
      await assertNoRawTranslationKeys(sidepanel, 'Side Panel (en)');
      const spText = await sidepanel.evaluate(() => document.body.innerText);
      expect(spText, 'Side Panel (en) leaked Chinese UI text').not.toMatch(HAN_CHAR_RE);

      // Open Trash panel
      await sidepanel.getByRole('button', { name: 'Trash' }).click();
      await expect(sidepanel.getByText('Trash is empty')).toBeVisible();
      await assertNoRawTranslationKeys(sidepanel, 'Trash (en)');
      const trashText = await sidepanel.evaluate(() => document.body.innerText);
      expect(trashText, 'Trash (en) leaked Chinese UI text').not.toMatch(HAN_CHAR_RE);

      // Options page in English
      const options = await launched.context.newPage();
      const optionsSafety = attachSafetyMonitors(options);
      await options.setViewportSize({ width: 1200, height: 900 });
      await options.goto(`chrome-extension://${launched.extensionId}/options.html`);

      await expect.poll(() => options.evaluate(() => document.documentElement.lang)).toBe('en');
      await expect(options).toHaveTitle('SideMemo Settings');
      await expect(options.getByRole('heading', { name: 'SideMemo Settings' })).toBeVisible();
      await expect(options.getByTestId('options-backup-card')).toContainText('Export JSON backup');
      await expect(options.getByTestId('options-cloud-backup-card')).toContainText('Cloud backup');
      await expect(options.getByTestId('cloud-disconnected-view')).toBeVisible();
      await expect(options.getByTestId('options-privacy-policy-link')).toHaveAttribute(
        'href',
        'https://github.com/Vc-great/side-memo/blob/main/PRIVACY.en.md',
      );
      await assertNoRawTranslationKeys(options, 'Options (en)');
      const optionsText = await options.evaluate(() => document.body.innerText);
      expect(optionsText, 'Options (en) leaked Chinese UI text').not.toMatch(HAN_CHAR_RE);

      // Verify invalid UUID backup JSON reports localized English validation error with zero Chinese
      const invalidUuidBackup = JSON.stringify({
        app: 'SideMemo',
        schemaVersion: 1,
        exportedAt: '2026-12-21T10:00:00.000Z',
        folders: [
          {
            id: 'not-a-valid-uuid',
            name: 'Broken Folder',
            sortOrder: 0,
            createdAt: '2026-12-21T10:00:00.000Z',
            updatedAt: '2026-12-21T10:00:00.000Z',
            deletedAt: null,
          },
        ],
        notes: [],
      });
      await options.getByTestId('backup-file-input').setInputFiles({
        name: 'invalid-uuid.json',
        mimeType: 'application/json',
        buffer: Buffer.from(invalidUuidBackup, 'utf8'),
      });
      const invalidUuidAlert = options.getByTestId('backup-error-alert');
      await expect(invalidUuidAlert).toBeVisible();
      await expect(invalidUuidAlert).toContainText('Must be a valid UUID');
      const alertText = await invalidUuidAlert.innerText();
      expect(alertText, 'Options (en) schema validation error leaked Chinese').not.toMatch(
        HAN_CHAR_RE,
      );

      sidepanelSafety.assertClean();
      optionsSafety.assertClean();
      await sidepanel.close();
      await options.close();
    } finally {
      await launched.close();
    }
  });

  test('renders real Simplified Chinese (zh_CN) UI across Manifest, Side Panel and Options', async () => {
    const launched = await launchExtensionContext({ locale: 'zh-CN' });
    try {
      expect(launched.extensionId).toBe(OFFICIAL_EXTENSION_ID);
      expect(launched.uiLanguage.toLowerCase()).toMatch(/^zh[-_]cn$/);

      const manifestInfo = await launched.backgroundWorker.evaluate(() => {
        const chromeGlobal = globalThis as unknown as {
          chrome: {
            runtime: {
              getManifest: () => {
                name: string;
                description?: string;
                action?: { default_title?: string };
              };
            };
            i18n: { getMessage: (key: string) => string };
          };
        };
        const m = chromeGlobal.chrome.runtime.getManifest();
        return {
          name: m.name,
          description: m.description,
          actionTitle: m.action?.default_title,
          msgOptionsTitle: chromeGlobal.chrome.i18n.getMessage('document_optionsTitle'),
        };
      });

      expect(manifestInfo.name).toBe('SideMemo');
      expect(manifestInfo.description).toBe('轻量级、本地优先的 Chrome 侧边栏笔记扩展。');
      expect(manifestInfo.actionTitle).toBe('打开 SideMemo');
      expect(manifestInfo.msgOptionsTitle).toBe('SideMemo 设置');

      const sidepanel = await launched.context.newPage();
      const sidepanelSafety = attachSafetyMonitors(sidepanel);
      await sidepanel.setViewportSize({ width: 1000, height: 800 });
      await sidepanel.goto(`chrome-extension://${launched.extensionId}/sidepanel.html`);

      await expect
        .poll(() => sidepanel.evaluate(() => document.documentElement.lang))
        .toBe('zh-CN');
      await expect(sidepanel).toHaveTitle('SideMemo');
      await expect(sidepanel.getByPlaceholder('搜索笔记...')).toBeVisible();
      await expect(sidepanel.getByRole('button', { name: '设置' })).toBeVisible();
      await assertNoRawTranslationKeys(sidepanel, 'Side Panel (zh_CN)');

      const options = await launched.context.newPage();
      const optionsSafety = attachSafetyMonitors(options);
      await options.setViewportSize({ width: 1200, height: 900 });
      await options.goto(`chrome-extension://${launched.extensionId}/options.html`);

      await expect.poll(() => options.evaluate(() => document.documentElement.lang)).toBe('zh-CN');
      await expect(options).toHaveTitle('SideMemo 设置');
      await expect(options.getByRole('heading', { name: 'SideMemo 设置' })).toBeVisible();
      await expect(options.getByTestId('options-backup-card')).toContainText('本地数据备份与恢复');
      await expect(options.getByTestId('options-cloud-backup-card')).toContainText('云端备份');
      await expect(options.getByTestId('options-privacy-policy-link')).toHaveAttribute(
        'href',
        'https://github.com/Vc-great/side-memo/blob/main/PRIVACY.md',
      );
      await assertNoRawTranslationKeys(options, 'Options (zh_CN)');

      sidepanelSafety.assertClean();
      optionsSafety.assertClean();
      await sidepanel.close();
      await options.close();
    } finally {
      await launched.close();
    }
  });

  test('falls back to English for unsupported locales (fr and zh-TW) in real Chromium', async () => {
    for (const [locale, expectedUiPattern] of [
      ['fr', /^fr\b/i],
      ['zh-TW', /^zh[-_]tw$/i],
    ] as const) {
      const launched = await launchExtensionContext({ locale });
      try {
        expect(launched.extensionId).toBe(OFFICIAL_EXTENSION_ID);
        expect(launched.uiLanguage).toMatch(expectedUiPattern);

        const manifestDesc = await launched.backgroundWorker.evaluate(() => {
          const chromeGlobal = globalThis as unknown as {
            chrome: { runtime: { getManifest: () => { description?: string } } };
          };
          return chromeGlobal.chrome.runtime.getManifest().description;
        });
        expect(manifestDesc).toBe('A lightweight, local-first Chrome side panel notes extension.');

        const sidepanel = await launched.context.newPage();
        const spSafety = attachSafetyMonitors(sidepanel);
        await sidepanel.setViewportSize({ width: 960, height: 800 });
        await sidepanel.goto(`chrome-extension://${launched.extensionId}/sidepanel.html`);

        await expect.poll(() => sidepanel.evaluate(() => document.documentElement.lang)).toBe('en');
        await expect(sidepanel.getByPlaceholder('Search notes...')).toBeVisible();
        await assertNoRawTranslationKeys(sidepanel, `Side Panel fallback (${locale})`);
        const spText = await sidepanel.evaluate(() => document.body.innerText);
        expect(spText, `Side Panel fallback (${locale}) leaked Chinese`).not.toMatch(HAN_CHAR_RE);

        const options = await launched.context.newPage();
        const optSafety = attachSafetyMonitors(options);
        await options.setViewportSize({ width: 1200, height: 900 });
        await options.goto(`chrome-extension://${launched.extensionId}/options.html`);

        await expect.poll(() => options.evaluate(() => document.documentElement.lang)).toBe('en');
        await expect(options).toHaveTitle('SideMemo Settings');
        await expect(options.getByRole('heading', { name: 'SideMemo Settings' })).toBeVisible();
        await assertNoRawTranslationKeys(options, `Options fallback (${locale})`);
        const optText = await options.evaluate(() => document.body.innerText);
        expect(optText, `Options fallback (${locale}) leaked Chinese`).not.toMatch(HAN_CHAR_RE);

        spSafety.assertClean();
        optSafety.assertClean();
        await sidepanel.close();
        await options.close();
      } finally {
        await launched.close();
      }
    }
  });

  test('English UI passes 320/480/768/1600px responsive checks, modal bounds, and continuous cross-768px resize without editor remount or draft loss', async () => {
    const launched = await launchExtensionContext({ locale: 'en' });
    try {
      const sidepanel = await launched.context.newPage();
      const spSafety = attachSafetyMonitors(sidepanel);
      await sidepanel.setViewportSize({ width: 960, height: 800 });
      await sidepanel.goto(`chrome-extension://${launched.extensionId}/sidepanel.html`);

      // Create folder and note for realistic content
      await sidepanel.getByRole('button', { name: 'New note' }).first().click();
      await sidepanel.getByTestId('note-title-input').fill('Responsive English Layout Check');
      const editor = sidepanel.locator('[data-testid="wysiwyg-editor-host"] .ProseMirror');
      await expect(editor).toBeVisible();
      await editor.click();
      await sidepanel.keyboard.type('Draft survives continuous resize across 768px breakpoint.');
      await expect(sidepanel.getByTestId('save-status')).toContainText('Saved');

      // Tag the live ProseMirror DOM node to assert it is NEVER unmounted across 768px
      await sidepanel.evaluate(() => {
        const el = document.querySelector('[data-testid="wysiwyg-editor-host"] .ProseMirror');
        if (el) {
          (el as HTMLElement & { __sidememoStableToken?: string }).__sidememoStableToken =
            'stable-editor-instance';
        }
      });

      // Type an unsaved draft chunk right before dragging across breakpoints
      await sidepanel.keyboard.type(' Unsaved-tail-token.');

      for (const width of CONTINUOUS_RESIZE_WIDTHS) {
        await sidepanel.setViewportSize({ width, height: 800 });
        await assertNoHorizontalOverflow(sidepanel, `Side Panel (en) at ${width}px`);
        const stillSameInstance = await sidepanel.evaluate(() => {
          const el = document.querySelector('[data-testid="wysiwyg-editor-host"] .ProseMirror') as
            (HTMLElement & { __sidememoStableToken?: string }) | null;
          return el?.__sidememoStableToken === 'stable-editor-instance';
        });
        expect(
          stillSameInstance,
          `Editor ProseMirror instance remounted when resizing to ${width}px`,
        ).toBe(true);
      }

      await expect(editor).toContainText('Unsaved-tail-token.');
      await expect(sidepanel.getByTestId('save-status')).toContainText('Saved');

      // Verify delete action fits cleanly at narrow 320px width
      await sidepanel.setViewportSize({ width: 320, height: 760 });
      await sidepanel.getByTestId('note-more-menu-btn').click();
      const menu = sidepanel
        .locator(
          '.ant-dropdown:not(.ant-dropdown-hidden):not([class*="-leave"]) .ant-dropdown-menu',
        )
        .first();
      await expect(menu).toBeVisible();
      await menu.locator('.ant-dropdown-menu-item', { hasText: 'Delete note' }).first().click();
      await expect(sidepanel.getByText('Moved to trash')).toBeVisible();
      await assertNoHorizontalOverflow(sidepanel, 'Side Panel (en) after trash at 320px');

      // Verify Options page responsive widths 320/480/768/1600px
      const options = await launched.context.newPage();
      const optSafety = attachSafetyMonitors(options);
      await options.goto(`chrome-extension://${launched.extensionId}/options.html`);
      await expect(options.getByRole('heading', { name: 'SideMemo Settings' })).toBeVisible();

      for (const width of RESPONSIVE_WIDTHS) {
        await options.setViewportSize({ width, height: 860 });
        await assertNoHorizontalOverflow(options, `Options (en) at ${width}px`);
      }

      // Verify English import confirmation modal fits cleanly at 320px narrow width
      await options.setViewportSize({ width: 320, height: 860 });
      const sampleBackup = JSON.stringify({
        app: 'SideMemo',
        schemaVersion: 1,
        exportedAt: '2026-12-21T10:00:00.000Z',
        folders: [],
        notes: [
          {
            id: '44444444-4444-4444-8444-444444444401',
            folderId: null,
            title: 'Modal Bounds Check',
            content: 'Sample content',
            pinned: false,
            createdAt: '2026-12-21T10:00:00.000Z',
            updatedAt: '2026-12-21T10:00:00.000Z',
            revision: 1,
            deletedAt: null,
          },
        ],
      });
      await options.getByTestId('backup-file-input').setInputFiles({
        name: 'sample-backup.json',
        mimeType: 'application/json',
        buffer: Buffer.from(sampleBackup, 'utf8'),
      });
      await expect(options.getByTestId('backup-import-confirm-modal')).toBeVisible();
      await expect(options.getByTestId('backup-confirm-import-btn')).toBeVisible();
      await assertNoHorizontalOverflow(options, 'Options (en) import confirm modal at 320px');
      await options.getByTestId('backup-cancel-import-btn').click();
      await expect(options.getByTestId('backup-import-confirm-modal')).toBeHidden();

      spSafety.assertClean();
      optSafety.assertClean();
      await sidepanel.close();
      await options.close();
    } finally {
      await launched.close();
    }
  });

  test('preserves v0.2.0 legacy user data, minimal permissions, backup/trash flows, and zero external requests under both en and zh_CN', async () => {
    const builtManifest = JSON.parse(
      readFileSync(path.join(EXTENSION_PATH, 'manifest.json'), 'utf8'),
    ) as {
      default_locale?: string;
      permissions?: string[];
      optional_permissions?: string[];
      host_permissions?: string[];
      optional_host_permissions?: string[];
    };

    expect(builtManifest.default_locale).toBe('en');
    expect(builtManifest.permissions).toEqual(['sidePanel', 'storage']);
    expect(builtManifest.optional_permissions).toEqual(['identity']);
    expect(builtManifest.host_permissions).toBeUndefined();
    expect(builtManifest.optional_host_permissions).toBeUndefined();

    for (const locale of ['en', 'zh-CN'] as const) {
      const launched = await launchExtensionContext({ locale });
      try {
        expect(launched.extensionId).toBe(OFFICIAL_EXTENSION_ID);

        const sidepanel = await launched.context.newPage();
        const spSafety = attachSafetyMonitors(sidepanel);
        await sidepanel.setViewportSize({ width: 1000, height: 800 });
        await sidepanel.goto(`chrome-extension://${launched.extensionId}/sidepanel.html`);

        // Seed v0.2.0 legacy Chinese workspace data directly into chrome.storage.local
        const seeded = await seedLegacyV020Workspace(sidepanel);
        await sidepanel.reload();

        // Verify user folder name, note title, and Markdown body remain untouched (never translated)
        await expect(sidepanel.getByTestId('file-tree-list')).toContainText(seeded.folderName);
        await expect(sidepanel.getByTestId('file-tree-list')).toContainText(seeded.noteTitle);
        await expect(sidepanel.getByTestId('note-title-input')).toHaveValue(seeded.noteTitle);
        const editor = sidepanel.locator('[data-testid="wysiwyg-editor-host"] .ProseMirror');
        await expect(editor).toContainText('保留原有中文正文与代码块');

        // Verify storage schema & key namespace remained v1 without migration
        const storageAudit = await sidepanel.evaluate(async (noteId: string) => {
          const chromeGlobal = globalThis as unknown as {
            chrome: {
              storage: {
                local: {
                  get: (keys: null) => Promise<Record<string, unknown>>;
                };
              };
            };
          };
          const all = await chromeGlobal.chrome.storage.local.get(null);
          return {
            keys: Object.keys(all).sort(),
            schema: all['sidememo:v1:meta:schema'] as { schemaVersion?: number } | undefined,
            note: all[`sidememo:v1:notes:${noteId}`] as
              { title?: string; content?: string } | undefined,
          };
        }, seeded.activeNoteId);

        expect(storageAudit.schema?.schemaVersion).toBe(1);
        expect(storageAudit.note?.title).toBe(seeded.noteTitle);
        expect(storageAudit.note?.content).toBe(seeded.noteContent);
        expect(storageAudit.keys.every((k) => k.startsWith('sidememo:v1:'))).toBe(true);

        // Verify trash restore works in both locales
        const trashBtnName = locale === 'en' ? 'Trash' : '回收站';
        await sidepanel.getByRole('button', { name: trashBtnName }).click();
        await expect(sidepanel.getByText(seeded.trashedTitle)).toBeVisible();
        await sidepanel.getByTestId('trash-restore-btn').first().click();
        await sidepanel.getByTestId('trash-back-btn').click();
        await expect(sidepanel.getByTestId('file-tree-list')).toContainText(seeded.trashedTitle);

        // Verify Options backup export & storage diagnostics show v1 data cleanly
        const options = await launched.context.newPage();
        const optSafety = attachSafetyMonitors(options);
        await options.setViewportSize({ width: 1200, height: 900 });
        await options.goto(`chrome-extension://${launched.extensionId}/options.html`);

        const downloadPromise = options.waitForEvent('download');
        await options.getByTestId('backup-export-btn').click();
        const download = await downloadPromise;
        const downloadPath = await download.path();
        expect(downloadPath).toBeTruthy();
        const exportedJson = JSON.parse(readFileSync(downloadPath!, 'utf8')) as {
          app: string;
          schemaVersion: number;
          folders: Array<{ name: string }>;
          notes: Array<{ title: string; content: string }>;
        };
        expect(exportedJson.app).toBe('SideMemo');
        expect(exportedJson.schemaVersion).toBe(1);
        expect(exportedJson.folders.some((f) => f.name === seeded.folderName)).toBe(true);
        expect(
          exportedJson.notes.some(
            (n) => n.title === seeded.noteTitle && n.content === seeded.noteContent,
          ),
        ).toBe(true);

        spSafety.assertClean();
        optSafety.assertClean();
        await sidepanel.close();
        await options.close();
      } finally {
        await launched.close();
      }
    }
  });

  test('renders delete-folder confirmation safely when folder name contains " | " in both en and zh_CN', async () => {
    for (const locale of ['en', 'zh-CN'] as const) {
      const launched = await launchExtensionContext({ locale });
      try {
        const sidepanel = await launched.context.newPage();
        const spSafety = attachSafetyMonitors(sidepanel);
        await sidepanel.setViewportSize({ width: 1000, height: 800 });
        await sidepanel.goto(`chrome-extension://${launched.extensionId}/sidepanel.html`);

        // Create folder named "A | B"
        await sidepanel.getByTestId('new-folder-btn').click();
        await sidepanel.getByTestId('folder-name-input').fill('A | B');
        await sidepanel.locator('.ant-modal-footer .ant-btn-primary').click();

        // Find the created folder row and create a note inside it
        const folderRow = sidepanel
          .locator('[data-testid^="folder-row-"]')
          .filter({ hasText: 'A | B' })
          .first();
        await expect(folderRow).toBeVisible();
        const folderTestId = await folderRow.getAttribute('data-testid');
        const folderId = folderTestId?.replace('folder-row-', '') ?? '';
        expect(folderId.length).toBeGreaterThan(0);

        await sidepanel.getByTestId(`folder-new-note-${folderId}`).click();
        await expect(sidepanel.getByTestId('note-title-input')).toBeVisible();

        // Open folder actions menu -> Delete folder
        await sidepanel.getByTestId(`folder-menu-${folderId}`).click();
        const menu = sidepanel
          .locator(
            '.ant-dropdown:not(.ant-dropdown-hidden):not([class*="-leave"]) .ant-dropdown-menu',
          )
          .first();
        await expect(menu).toBeVisible();
        const deleteFolderText = locale === 'en' ? 'Delete folder' : '删除目录';
        await menu
          .locator('.ant-dropdown-menu-item', { hasText: deleteFolderText })
          .first()
          .click();

        // Verify delete-folder modal renders without throwing and displays "A | B" + confirm button
        const modalBody = sidepanel.getByTestId('delete-folder-modal-body');
        await expect(modalBody).toBeVisible();
        await expect(modalBody).toContainText('A | B');
        if (locale === 'en') {
          await expect(modalBody).toContainText('Folder "A | B" contains 1 note.');
        } else {
          await expect(modalBody).toContainText('目录「A | B」内包含 1 篇笔记');
        }
        await expect(
          sidepanel.locator('.ant-modal-footer button', { hasText: deleteFolderText }),
        ).toBeVisible();

        await assertNoRawTranslationKeys(sidepanel, `Delete folder "A | B" (${locale})`);
        spSafety.assertClean();
        await sidepanel.close();
      } finally {
        await launched.close();
      }
    }
  });
});
