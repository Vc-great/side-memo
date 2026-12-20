import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, EXTENSION_PATH, test } from './fixtures';

const SPIKE_SCREENSHOT_DIR = path.resolve(process.cwd(), 'test-results/screenshots/phase-2b-t1');

interface BuiltManifest {
  manifest_version: number;
  permissions?: string[];
  optional_permissions?: string[];
  host_permissions?: string[];
}

function attachSafetyMonitors(page: Page) {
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

/**
 * Persists a real Chromium FileSystemDirectoryHandle (backed by OPFS subdirectory)
 * into the spike IndexedDB store so automated CI can verify genuine Chromium
 * structured-clone handle persistence, cross-context access, SW termination,
 * ownership checks, and close/reopen auto-write reconciliation without OS picker UI.
 */
async function seedRealChromiumDirectoryHandle(page: Page, dirName: string): Promise<void> {
  await page.evaluate(async (name) => {
    const root = await navigator.storage.getDirectory();
    const probeDir = await root.getDirectoryHandle(name, { create: true });

    await new Promise<void>((resolve, reject) => {
      const openReq = indexedDB.open('sidememo-file-access-spike-v1', 1);
      openReq.onupgradeneeded = () => {
        const db = openReq.result;
        if (!db.objectStoreNames.contains('handles')) {
          db.createObjectStore('handles');
        }
      };
      openReq.onerror = () => reject(openReq.error ?? new Error('IDB open failed'));
      openReq.onsuccess = () => {
        const db = openReq.result;
        const tx = db.transaction('handles', 'readwrite');
        tx.objectStore('handles').put(probeDir, 'probe-directory-handle');
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('IDB put failed'));
        };
      };
    });
  }, dirName);
}

test.describe('Phase 2B T1 — File Access Spike Verification', () => {
  test('Test 1: keeps minimal Manifest permissions, isolates PoC UI to Options, and keeps Side Panel notes unaffected', async ({
    context,
    extensionId,
  }) => {
    const manifestPath = path.join(EXTENSION_PATH, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as BuiltManifest;
    expect(manifest.manifest_version).toBe(3);
    expect([...(manifest.permissions ?? [])].sort()).toEqual(['sidePanel', 'storage']);
    expect(manifest.optional_permissions ?? []).toEqual([]);
    expect(manifest.host_permissions ?? []).toEqual([]);

    mkdirSync(SPIKE_SCREENSHOT_DIR, { recursive: true });

    // Verify Options renders the temporary PoC card cleanly with zero overflow
    const optionsPage = await context.newPage();
    const optionsSafety = attachSafetyMonitors(optionsPage);
    await optionsPage.setViewportSize({ width: 1200, height: 900 });
    await optionsPage.goto(`chrome-extension://${extensionId}/options.html`, {
      waitUntil: 'domcontentloaded',
    });

    const spikeCard = optionsPage.getByTestId('options-file-access-spike-card');
    await expect(spikeCard).toBeVisible();
    await expect(optionsPage.getByTestId('spike-current-dir')).toHaveText('未绑定');
    await expect(optionsPage.getByTestId('spike-rw-permission-tag')).toContainText('未绑定目录');
    await expect(optionsPage.getByTestId('spike-pick-dir-btn')).toBeVisible();
    await expect(optionsPage.getByTestId('spike-check-permission-btn')).toBeVisible();
    await expect(optionsPage.getByTestId('spike-write-file-btn')).toBeDisabled();
    await expect(optionsPage.getByTestId('spike-read-file-btn')).toBeDisabled();
    await expect(optionsPage.getByTestId('spike-auto-write-btn')).toBeDisabled();
    await expect(optionsPage.getByTestId('spike-delete-file-btn')).toBeDisabled();

    // Check zero horizontal overflow at 400px and 1200px
    for (const width of [400, 1200]) {
      await optionsPage.setViewportSize({ width, height: 900 });
      const overflow = await optionsPage.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `Options page horizontal overflow at ${width}px`).toBeLessThanOrEqual(1);
    }

    // Verify Side Panel contains ZERO PoC UI elements and formal notes still work normally
    const sidePanelPage = await context.newPage();
    const spSafety = attachSafetyMonitors(sidePanelPage);
    await sidePanelPage.setViewportSize({ width: 900, height: 700 });
    await sidePanelPage.goto(`chrome-extension://${extensionId}/sidepanel.html`, {
      waitUntil: 'domcontentloaded',
    });

    await expect(sidePanelPage.getByTestId('new-note-btn')).toBeVisible();
    await expect(sidePanelPage.getByTestId('file-access-spike-panel')).toHaveCount(0);
    await sidePanelPage.getByTestId('new-note-btn').click();
    await expect(sidePanelPage.getByTestId('note-title-input')).toBeVisible();
    await sidePanelPage.getByTestId('note-title-input').fill('T1 回归验证笔记');
    await expect(sidePanelPage.getByTestId('save-status')).toContainText('已保存');

    optionsSafety.assertClean();
    spSafety.assertClean();
    await sidePanelPage.close();
    await optionsPage.close();
  });

  test('Test 2: verifies IndexedDB handle persistence, probe CRUD, ownership guard, cross-context access (Options/SidePanel/SW + SW restart), and close/reopen auto-write reconciliation', async ({
    context,
    extensionId,
  }) => {
    mkdirSync(SPIKE_SCREENSHOT_DIR, { recursive: true });

    const optionsPage = await context.newPage();
    const optionsSafety = attachSafetyMonitors(optionsPage);
    await optionsPage.setViewportSize({ width: 1200, height: 960 });
    await optionsPage.goto(`chrome-extension://${extensionId}/options.html`, {
      waitUntil: 'domcontentloaded',
    });

    // Confirm real Chromium runtime exposes showDirectoryPicker & indexedDB in Options
    const optionsCaps = await optionsPage.evaluate(() => ({
      hasIndexedDB: typeof indexedDB !== 'undefined',
      hasShowDirectoryPicker:
        typeof (window as unknown as Record<string, unknown>).showDirectoryPicker === 'function',
      hasFileSystemDirectoryHandle: typeof FileSystemDirectoryHandle === 'function',
    }));
    expect(optionsCaps).toEqual({
      hasIndexedDB: true,
      hasShowDirectoryPicker: true,
      hasFileSystemDirectoryHandle: true,
    });

    // Seed a real Chromium FileSystemDirectoryHandle in IndexedDB
    await seedRealChromiumDirectoryHandle(optionsPage, 'SideMemo-E2E-ProbeDir');

    // T1.2: Reload Options page and verify handle is restored from IndexedDB
    await optionsPage.reload({ waitUntil: 'domcontentloaded' });
    await expect(optionsPage.getByTestId('spike-current-dir')).toContainText(
      'SideMemo-E2E-ProbeDir',
    );
    await expect(optionsPage.getByTestId('spike-handle-present-tag')).toBeVisible();
    await expect(optionsPage.getByTestId('spike-rw-permission-tag')).toContainText('granted');

    // T1.3: Create (v1), Read, Update (v2) via Options UI
    await optionsPage.getByTestId('spike-write-file-btn').click();
    await expect(optionsPage.getByTestId('spike-last-result-alert')).toContainText('已创建并校验');
    await expect(optionsPage.getByTestId('spike-payload-preview')).toContainText('"version": 1');

    await optionsPage.getByTestId('spike-read-file-btn').click();
    await expect(optionsPage.getByTestId('spike-last-result-alert')).toContainText('读取并校验');

    await optionsPage.getByTestId('spike-write-file-btn').click();
    await expect(optionsPage.getByTestId('spike-last-result-alert')).toContainText('已更新并校验');
    await expect(optionsPage.getByTestId('spike-payload-preview')).toContainText('"version": 2');

    // T1.4: Verify Side Panel context reuses persisted handle across open/close/reopen
    const sidePanelPage = await context.newPage();
    const spSafety = attachSafetyMonitors(sidePanelPage);
    await sidePanelPage.goto(`chrome-extension://${extensionId}/sidepanel.html`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(sidePanelPage.getByTestId('new-note-btn')).toBeVisible();

    await optionsPage.getByTestId('spike-sp-inspect-btn').click();
    await expect(optionsPage.getByTestId('spike-context-sidepanel')).toContainText('可访问');
    await expect(optionsPage.getByTestId('spike-context-sidepanel')).toContainText('Picker: 有');

    await optionsPage.getByTestId('spike-sp-write-btn').click();
    await expect(optionsPage.getByTestId('spike-last-result-alert')).toContainText(
      'Side Panel 上下文 write 验证通过',
    );
    await expect(optionsPage.getByTestId('spike-payload-preview')).toContainText('"version": 3');
    await expect(optionsPage.getByTestId('spike-payload-preview')).toContainText(
      '"updatedByContext": "sidepanel"',
    );

    // Close and reopen Side Panel to verify handle reuse after close/reopen
    await sidePanelPage.close();
    const reopenedSidePanel = await context.newPage();
    const reopenedSpSafety = attachSafetyMonitors(reopenedSidePanel);
    await reopenedSidePanel.goto(`chrome-extension://${extensionId}/sidepanel.html`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(reopenedSidePanel.getByTestId('new-note-btn')).toBeVisible();

    await optionsPage.getByTestId('spike-sp-inspect-btn').click();
    await expect(optionsPage.getByTestId('spike-context-sidepanel')).toContainText('可访问');
    await reopenedSidePanel.close();

    // T1.4: Verify Background Service Worker reads IndexedDB handle & writes WITHOUT user gesture
    await optionsPage.getByTestId('spike-bg-inspect-btn').click();
    await expect(optionsPage.getByTestId('spike-context-background')).toContainText('可访问');
    await expect(optionsPage.getByTestId('spike-context-background')).toContainText('Picker: 无');

    await optionsPage.getByTestId('spike-bg-write-btn').click();
    await expect(optionsPage.getByTestId('spike-last-result-alert')).toContainText(
      'Background Service Worker 上下文 write 验证通过',
    );
    await expect(optionsPage.getByTestId('spike-payload-preview')).toContainText('"version": 4');
    await expect(optionsPage.getByTestId('spike-payload-preview')).toContainText(
      '"updatedByContext": "background"',
    );

    // Capture real screenshots of the active verified Options T1 PoC panel (1200px & 400px)
    const spikeCard = optionsPage.getByTestId('options-file-access-spike-card');
    await spikeCard.scrollIntoViewIfNeeded();
    await spikeCard.screenshot({
      path: path.join(SPIKE_SCREENSHOT_DIR, 'options-spike-card-1200px.png'),
    });
    await optionsPage.screenshot({
      path: path.join(SPIKE_SCREENSHOT_DIR, 'options-full-1200px.png'),
      fullPage: true,
    });
    await optionsPage.setViewportSize({ width: 400, height: 900 });
    await spikeCard.scrollIntoViewIfNeeded();
    await spikeCard.screenshot({
      path: path.join(SPIKE_SCREENSHOT_DIR, 'options-spike-card-400px.png'),
    });
    await optionsPage.setViewportSize({ width: 1200, height: 960 });

    // T1.4 + T1.5: Terminate Background Service Worker and verify recovery from IndexedDB
    const cdp = await context.newCDPSession(optionsPage);
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.stopAllWorkers');
    await cdp.detach();

    await optionsPage.getByTestId('spike-bg-write-btn').click();
    await expect(optionsPage.getByTestId('spike-last-result-alert')).toContainText(
      'Background Service Worker 上下文 write 验证通过',
    );
    await expect(optionsPage.getByTestId('spike-payload-preview')).toContainText('"version": 5');

    // T1.5: Simulate rapid auto-write triggers (5s debounce), close Options BEFORE 5s, reopen & verify auto-reconcile
    await optionsPage.getByTestId('spike-auto-write-btn').click();
    await optionsPage.getByTestId('spike-auto-write-btn').click();
    await expect(optionsPage.getByTestId('spike-autowrite-status')).toContainText(
      '已合并 2 次触发',
    );

    optionsSafety.assertClean();
    await optionsPage.close();

    const reopenedOptions = await context.newPage();
    const reopenedOptionsSafety = attachSafetyMonitors(reopenedOptions);
    await reopenedOptions.setViewportSize({ width: 1200, height: 960 });
    await reopenedOptions.goto(`chrome-extension://${extensionId}/options.html`, {
      waitUntil: 'domcontentloaded',
    });

    await expect(reopenedOptions.getByTestId('spike-last-result-alert')).toContainText(
      '已自动补做待执行的模拟写入任务',
    );
    await expect(reopenedOptions.getByTestId('spike-payload-preview')).toContainText(
      '"version": 6',
    );

    // T1.3 / T1.6: Unowned file conflict guard stops write & delete without overwriting user file
    await reopenedOptions.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const probeDir = await root.getDirectoryHandle('SideMemo-E2E-ProbeDir');
      const fh = await probeDir.getFileHandle('sidememo-probe.json', { create: true });
      const writable = await fh.createWritable();
      await writable.write(JSON.stringify({ externalOwner: 'do-not-overwrite' }));
      await writable.close();
    });

    await reopenedOptions.getByTestId('spike-write-file-btn').click();
    await expect(reopenedOptions.getByTestId('spike-last-result-alert')).toContainText(
      '无法确认归属',
    );

    await reopenedOptions.getByTestId('spike-delete-file-btn').click();
    await expect(reopenedOptions.getByTestId('spike-last-result-alert')).toContainText(
      '无法确认归属',
    );

    // Confirm foreign file content remained intact, then remove it directly and test normal owned delete + unbind
    const foreignStillIntact = await reopenedOptions.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const probeDir = await root.getDirectoryHandle('SideMemo-E2E-ProbeDir');
      const fh = await probeDir.getFileHandle('sidememo-probe.json');
      const text = await (await fh.getFile()).text();
      await probeDir.removeEntry('sidememo-probe.json');
      return text;
    });
    expect(foreignStillIntact).toContain('do-not-overwrite');

    // Write owned probe file, then delete via UI and unbind directory
    await reopenedOptions.getByTestId('spike-write-file-btn').click();
    await expect(reopenedOptions.getByTestId('spike-last-result-alert')).toContainText(
      '已创建并校验',
    );
    await reopenedOptions.getByTestId('spike-delete-file-btn').click();
    await expect(reopenedOptions.getByTestId('spike-last-result-alert')).toContainText(
      '已清理测试文件',
    );
    await reopenedOptions.getByTestId('spike-unbind-btn').click();
    await expect(reopenedOptions.getByTestId('spike-current-dir')).toHaveText('未绑定');

    spSafety.assertClean();
    reopenedSpSafety.assertClean();
    reopenedOptionsSafety.assertClean();
    await reopenedOptions.close();
  });
});
