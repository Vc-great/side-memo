import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, EXTENSION_PATH, test } from './fixtures';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'test-results/screenshots');
const RESPONSIVE_WIDTHS = [320, 400, 600, 900, 1200, 1600] as const;

interface BuiltManifest {
  manifest_version: number;
  name: string;
  permissions?: string[];
  host_permissions?: string[];
  content_scripts?: unknown[];
  action?: {
    default_title?: string;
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

function countGridTracks(gridTemplateColumns: string): number {
  return gridTemplateColumns
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0 && token !== 'none').length;
}

test.describe('SideMemo Phase 1 Chrome Extension Verification', () => {
  test('generates strict MV3 manifest with minimal permissions only', () => {
    const manifestRaw = readFileSync(path.join(EXTENSION_PATH, 'manifest.json'), 'utf-8');
    const manifest = JSON.parse(manifestRaw) as BuiltManifest;

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.name).toBe('SideMemo');
    expect([...(manifest.permissions ?? [])].sort()).toEqual(['sidePanel', 'storage']);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.action?.default_popup).toBeUndefined();
    expect(manifest.side_panel?.default_path).toBe('sidepanel.html');
    expect(manifest.options_ui?.page).toBe('options.html');
    expect(manifest.options_ui?.open_in_tab).toBe(true);
    expect(manifest.background?.service_worker).toBe('background.js');
  });

  test('registers background service worker and sets openPanelOnActionClick', async ({
    backgroundWorker,
  }) => {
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

  test('renders Chinese side panel with unified typography, sizing, and responsive layout across 320px–1600px', async ({
    context,
    extensionId,
  }) => {
    mkdirSync(SCREENSHOT_DIR, { recursive: true });

    const pageErrors: string[] = [];
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    // Chinese UI & HTML lang verification (R07)
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('zh-CN');
    await expect(page.getByRole('heading', { name: 'SideMemo' })).toBeVisible();
    await expect(page.getByTestId('open-options-btn')).toHaveText('设置');
    await expect(page.getByTestId('sw-status-badge')).toContainText('运行中');
    await expect(page.getByTestId('action-click-tag')).toContainText('打开侧边栏');
    await expect(page.getByText('工作区基础')).toBeVisible();
    await expect(page.getByText('本地存储验证')).toBeVisible();

    // Unified typography & component control heights (R06)
    const styleMetrics = await page.evaluate(() => {
      const heading = document.querySelector('h4');
      const cardTitles = Array.from(document.querySelectorAll('.ant-card-head-title'));
      const subtitle = document.querySelector('[data-testid="workspace-subtitle"]');
      const optionsBtn = document.querySelector('[data-testid="open-options-btn"]');
      const createBtn = document.querySelector('[data-testid="probe-create-btn"]');
      const input = document.querySelector('[data-testid="probe-input"]');
      const inputWrapper = input?.closest('.ant-input-affix-wrapper') ?? input;

      return {
        bodyFontSize: getComputedStyle(document.body).fontSize,
        pageTitleFontSize: heading ? getComputedStyle(heading).fontSize : null,
        cardTitleFontSizes: cardTitles.map((el) => getComputedStyle(el).fontSize),
        secondaryFontSize: subtitle ? getComputedStyle(subtitle).fontSize : null,
        optionsBtnHeight: optionsBtn ? Math.round(optionsBtn.getBoundingClientRect().height) : null,
        createBtnHeight: createBtn ? Math.round(createBtn.getBoundingClientRect().height) : null,
        inputHeight: inputWrapper ? Math.round(inputWrapper.getBoundingClientRect().height) : null,
      };
    });

    expect(styleMetrics.bodyFontSize).toBe('14px');
    expect(styleMetrics.pageTitleFontSize).toBe('18px');
    expect(styleMetrics.secondaryFontSize).toBe('13px');
    expect(styleMetrics.cardTitleFontSizes.length).toBeGreaterThanOrEqual(2);
    for (const fontSize of styleMetrics.cardTitleFontSizes) {
      expect(['15px', '16px']).toContain(fontSize);
    }
    expect(styleMetrics.optionsBtnHeight).toBe(32);
    expect(styleMetrics.createBtnHeight).toBe(32);
    expect(styleMetrics.inputHeight).toBe(32);

    // Responsive layout across 320, 400, 600, 900, 1200, 1600px (R08)
    const observedContentWidths: number[] = [];

    for (const width of RESPONSIVE_WIDTHS) {
      await page.setViewportSize({ width, height: 820 });

      const metrics = await page.evaluate(() => {
        const content = document.querySelector('[data-testid="sidepanel-content"]');
        const workspaceCard = document.querySelector('[data-testid="workspace-foundation-card"]');
        const storageCard = document.querySelector('[data-testid="storage-probe-card"]');
        const actions = document.querySelector('[data-testid="probe-actions"]');

        if (!content || !workspaceCard || !storageCard || !actions) {
          throw new Error('Expected responsive layout elements not found.');
        }

        const contentRect = content.getBoundingClientRect();
        const workspaceRect = workspaceCard.getBoundingClientRect();
        const storageRect = storageCard.getBoundingClientRect();

        return {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          contentWidth: Math.round(contentRect.width),
          contentGridCols: getComputedStyle(content).gridTemplateColumns,
          actionsGridCols: getComputedStyle(actions).gridTemplateColumns,
          workspaceRect: {
            left: Math.round(workspaceRect.left),
            top: Math.round(workspaceRect.top),
            width: Math.round(workspaceRect.width),
            bottom: Math.round(workspaceRect.bottom),
          },
          storageRect: {
            left: Math.round(storageRect.left),
            top: Math.round(storageRect.top),
            width: Math.round(storageRect.width),
            bottom: Math.round(storageRect.bottom),
          },
        };
      });

      // 1. Zero horizontal overflow
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);

      // 2. Content area utilizes full width without 720px cap
      expect(metrics.contentWidth).toBeGreaterThanOrEqual(width - 20);
      observedContentWidths.push(metrics.contentWidth);

      // 3. Breakpoint layout verification
      const contentColumnCount = countGridTracks(metrics.contentGridCols);
      const actionColumnCount = countGridTracks(metrics.actionsGridCols);

      if (width < 480) {
        // Narrow (320-479px): 1 card column, 2 button columns
        expect(contentColumnCount).toBe(1);
        expect(actionColumnCount).toBe(2);
        expect(metrics.storageRect.top).toBeGreaterThanOrEqual(metrics.workspaceRect.bottom - 1);
      } else if (width < 768) {
        // Regular (480-767px): 1 card column, 3 button columns
        expect(contentColumnCount).toBe(1);
        expect(actionColumnCount).toBe(3);
        expect(metrics.storageRect.top).toBeGreaterThanOrEqual(metrics.workspaceRect.bottom - 1);
      } else {
        // Wide (>= 768px): 2 card columns side-by-side, width > 720px
        expect(metrics.contentWidth).toBeGreaterThan(720);
        expect(contentColumnCount).toBe(2);
        expect(actionColumnCount).toBe(3);
        expect(Math.abs(metrics.storageRect.top - metrics.workspaceRect.top)).toBeLessThanOrEqual(
          2,
        );
        expect(metrics.storageRect.left).toBeGreaterThan(metrics.workspaceRect.left);
      }

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `sidepanel-${width}px.png`),
        fullPage: true,
      });
    }

    // Verify content area width strictly grows with viewport width
    for (let i = 1; i < observedContentWidths.length; i += 1) {
      expect(observedContentWidths[i]).toBeGreaterThan(observedContentWidths[i - 1]!);
    }

    expect(pageErrors).toEqual([]);
    await page.close();
  });

  test('renders Chinese standalone options page with unified styling and responsive width', async ({
    context,
    extensionId,
  }) => {
    mkdirSync(SCREENSHOT_DIR, { recursive: true });

    const pageErrors: string[] = [];
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`chrome-extension://${extensionId}/options.html`);

    expect(await page.evaluate(() => document.documentElement.lang)).toBe('zh-CN');
    await expect(page.getByRole('heading', { name: 'SideMemo 设置' })).toBeVisible();
    await expect(page.getByText('扩展运行摘要')).toBeVisible();
    await expect(page.getByText('共享存储探针状态')).toBeVisible();
    await expect(page.getByTestId('options-permissions')).toContainText('sidePanel');
    await expect(page.getByTestId('options-permissions')).toContainText('storage');

    // Unified typography & 32px control height (R06)
    const styleMetrics = await page.evaluate(() => {
      const heading = document.querySelector('h4');
      const cardTitles = Array.from(document.querySelectorAll('.ant-card-head-title'));
      const subtitle = document.querySelector('[data-testid="options-subtitle"]');
      const refreshBtn = document.querySelector('[data-testid="options-refresh-probe-btn"]');

      return {
        bodyFontSize: getComputedStyle(document.body).fontSize,
        pageTitleFontSize: heading ? getComputedStyle(heading).fontSize : null,
        cardTitleFontSizes: cardTitles.map((el) => getComputedStyle(el).fontSize),
        secondaryFontSize: subtitle ? getComputedStyle(subtitle).fontSize : null,
        refreshBtnHeight: refreshBtn ? Math.round(refreshBtn.getBoundingClientRect().height) : null,
      };
    });

    expect(styleMetrics.bodyFontSize).toBe('14px');
    expect(styleMetrics.pageTitleFontSize).toBe('18px');
    expect(styleMetrics.secondaryFontSize).toBe('13px');
    for (const fontSize of styleMetrics.cardTitleFontSizes) {
      expect(['15px', '16px']).toContain(fontSize);
    }
    expect(styleMetrics.refreshBtnHeight).toBe(32);

    // Responsive check across widths (reasonable max-width retained on standalone Options page)
    for (const width of RESPONSIVE_WIDTHS) {
      await page.setViewportSize({ width, height: 820 });
      const metrics = await page.evaluate(() => {
        const container = document.querySelector('[data-testid="options-container"]');
        return {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          containerWidth: container ? Math.round(container.getBoundingClientRect().width) : 0,
        };
      });

      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
      expect(metrics.containerWidth).toBeLessThanOrEqual(840);
      if (width >= 900) {
        expect(metrics.containerWidth).toBe(840);
      }

      if (width === 400 || width === 1200) {
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `options-${width}px.png`),
          fullPage: true,
        });
      }
    }

    expect(pageErrors).toEqual([]);
    await page.close();
  });

  test('persists storage probe across CRUD, page reopen, options view, and service worker restart', async ({
    context,
    extensionId,
  }) => {
    const sidepanel = await context.newPage();
    await sidepanel.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    // 1. Clean slate
    await sidepanel.getByTestId('probe-clear-btn').click();
    await expect(sidepanel.getByTestId('probe-empty-state')).toBeVisible();

    // 2. Create
    const input = sidepanel.getByTestId('probe-input');
    await input.fill('phase1-initial-value');
    await sidepanel.getByTestId('probe-create-btn').click();
    await expect(sidepanel.getByTestId('probe-record-value')).toHaveText('phase1-initial-value');
    await expect(sidepanel.getByTestId('probe-record-revision')).toHaveText('1');

    // 3. Update
    await input.fill('phase1-updated-value');
    await sidepanel.getByTestId('probe-update-btn').click();
    await expect(sidepanel.getByTestId('probe-record-value')).toHaveText('phase1-updated-value');
    await expect(sidepanel.getByTestId('probe-record-revision')).toHaveText('2');

    // 4. Close and reopen sidepanel page -> verify persistence
    await sidepanel.close();
    const reopenedSidepanel = await context.newPage();
    await reopenedSidepanel.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await expect(reopenedSidepanel.getByTestId('probe-record-value')).toHaveText(
      'phase1-updated-value',
    );
    await expect(reopenedSidepanel.getByTestId('probe-record-revision')).toHaveText('2');

    // 5. Verify shared storage from Options entrypoint
    const optionsPage = await context.newPage();
    await optionsPage.goto(`chrome-extension://${extensionId}/options.html`);
    await expect(optionsPage.getByTestId('options-probe-value')).toContainText(
      'phase1-updated-value（修订 v2）',
    );
    await optionsPage.close();

    // 6. Stop Background Service Worker via CDP and verify persistence after SW restart
    const cdp = await context.newCDPSession(reopenedSidepanel);
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopAllWorkers');
    await cdp.detach();

    await reopenedSidepanel.getByTestId('probe-sw-verify-btn').click();
    await expect(reopenedSidepanel.getByTestId('probe-sw-status')).toContainText(
      'phase1-updated-value',
    );
    await expect(reopenedSidepanel.getByTestId('probe-sw-status')).toContainText('修订 v2');

    // 7. Delete & Clean up namespace
    await reopenedSidepanel.getByTestId('probe-delete-btn').click();
    await expect(reopenedSidepanel.getByTestId('probe-empty-state')).toBeVisible();
    await reopenedSidepanel.getByTestId('probe-clear-btn').click();
    await expect(reopenedSidepanel.getByTestId('probe-key-count')).toHaveText('键数：0');

    await reopenedSidepanel.close();
  });
});
