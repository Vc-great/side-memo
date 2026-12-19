import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, EXTENSION_PATH, test } from './fixtures';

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

  test('renders side panel with Ant Design components across narrow and wide viewports', async ({
    context,
    extensionId,
  }) => {
    const pageErrors: string[] = [];
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);

    await expect(page.getByRole('heading', { name: 'SideMemo' })).toBeVisible();
    await expect(page.getByTestId('sw-status-badge')).toContainText('Active');
    await expect(page.getByTestId('action-click-tag')).toContainText('Opens Side Panel');
    await expect(page.locator('.ant-card').first()).toBeVisible();

    for (const width of [320, 400, 600]) {
      await page.setViewportSize({ width, height: 720 });
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
    }

    expect(pageErrors).toEqual([]);
    await page.close();
  });

  test('renders standalone options page with runtime summary', async ({ context, extensionId }) => {
    const pageErrors: string[] = [];
    const page = await context.newPage();
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`chrome-extension://${extensionId}/options.html`);

    await expect(page.getByRole('heading', { name: 'SideMemo Options' })).toBeVisible();
    await expect(page.getByTestId('options-permissions')).toContainText('sidePanel');
    await expect(page.getByTestId('options-permissions')).toContainText('storage');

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
      'phase1-updated-value (rev 2)',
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
    await expect(reopenedSidepanel.getByTestId('probe-sw-status')).toContainText('rev 2');

    // 7. Delete & Clean up namespace
    await reopenedSidepanel.getByTestId('probe-delete-btn').click();
    await expect(reopenedSidepanel.getByTestId('probe-empty-state')).toBeVisible();
    await reopenedSidepanel.getByTestId('probe-clear-btn').click();
    await expect(reopenedSidepanel.getByTestId('probe-key-count')).toHaveText('Keys: 0');

    await reopenedSidepanel.close();
  });
});
