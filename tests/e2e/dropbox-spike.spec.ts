import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, type BrowserContext } from '@playwright/test';
import { expect, EXTENSION_PATH, test } from './fixtures';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'test-results/screenshots/phase-2b-dropbox');

interface BuiltManifest {
  manifest_version: number;
  permissions?: string[];
  optional_permissions?: string[];
  host_permissions?: string[];
  optional_host_permissions?: string[];
}

interface MockCloudState {
  folderCreated: boolean;
  fileContent: string | null;
  fileRev: string | null;
  revSeq: number;
  validAccessTokens: Set<string>;
  refreshCount: number;
  revokeCount: number;
  rateLimitNextCount: number;
  offline: boolean;
  sawClientSecret: boolean;
  sawOverwriteMode: boolean;
}

async function installMockDropboxRoutes(context: BrowserContext, state: MockCloudState) {
  const buildCorsHeaders = (origin?: string): Record<string, string> => ({
    'Access-Control-Allow-Origin': origin ?? '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, Dropbox-API-Arg',
    'Access-Control-Expose-Headers': 'Dropbox-API-Result, X-Dropbox-Request-Id',
  });

  await context.route('https://api.dropboxapi.com/**', async (route) => {
    if (state.offline) {
      await route.abort('internetdisconnected');
      return;
    }

    const request = route.request();
    const url = request.url();
    const corsHeaders = buildCorsHeaders(request.headers()['origin']);

    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 200, headers: corsHeaders, body: '' });
      return;
    }

    if (url === 'https://api.dropboxapi.com/oauth2/token') {
      const body = request.postData() ?? '';
      const params = new URLSearchParams(body);
      if (params.has('client_secret')) {
        state.sawClientSecret = true;
      }
      if (params.get('grant_type') === 'refresh_token') {
        state.refreshCount += 1;
        const nextAccessToken = `sl.e2e-refreshed-${state.refreshCount}-secret-token`;
        state.validAccessTokens.add(nextAccessToken);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: corsHeaders,
          body: JSON.stringify({
            access_token: nextAccessToken,
            token_type: 'bearer',
            expires_in: 14400,
          }),
        });
        return;
      }
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({ error: 'unsupported_grant_type' }),
      });
      return;
    }

    const headers = request.headers();
    const auth = headers['authorization'] ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : '';
    if (!state.validAccessTokens.has(token)) {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({
          error_summary: 'expired_access_token/.',
          error: { '.tag': 'expired_access_token' },
        }),
      });
      return;
    }

    if (state.rateLimitNextCount > 0) {
      state.rateLimitNextCount -= 1;
      await route.fulfill({
        status: 429,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({
          error_summary: 'too_many_requests/.',
          error: { '.tag': 'too_many_requests', retry_after: 0 },
        }),
      });
      return;
    }

    if (url.endsWith('/2/auth/token/revoke')) {
      state.revokeCount += 1;
      state.validAccessTokens.delete(token);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders,
        body: 'null',
      });
      return;
    }

    if (url.endsWith('/2/files/create_folder_v2')) {
      if (state.folderCreated) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          headers: corsHeaders,
          body: JSON.stringify({
            error_summary: 'path/conflict/folder/.',
            error: { '.tag': 'path', path: { '.tag': 'conflict', conflict: { '.tag': 'folder' } } },
          }),
        });
        return;
      }
      state.folderCreated = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({ metadata: { name: 'spike', id: 'id:e2e-spike-dir' } }),
      });
      return;
    }

    if (url.endsWith('/2/files/get_metadata')) {
      if (!state.fileContent || !state.fileRev) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          headers: corsHeaders,
          body: JSON.stringify({
            error_summary: 'path/not_found/.',
            error: { '.tag': 'path', path: { '.tag': 'not_found' } },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({
          id: 'id:e2e-probe',
          name: 'sidememo-probe.json',
          path_lower: '/spike/sidememo-probe.json',
          path_display: '/spike/sidememo-probe.json',
          rev: state.fileRev,
          size: Buffer.byteLength(state.fileContent, 'utf-8'),
          server_modified: '2026-12-20T12:30:00Z',
        }),
      });
      return;
    }

    if (url.endsWith('/2/files/delete_v2')) {
      const prevRev = state.fileRev;
      state.fileContent = null;
      state.fileRev = null;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({ metadata: { rev: prevRev } }),
      });
      return;
    }

    await route.fulfill({ status: 404, headers: corsHeaders, body: '{}' });
  });

  await context.route('https://content.dropboxapi.com/**', async (route) => {
    if (state.offline) {
      await route.abort('internetdisconnected');
      return;
    }

    const request = route.request();
    const url = request.url();
    const headers = request.headers();
    const corsHeaders = buildCorsHeaders(headers['origin']);

    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 200, headers: corsHeaders, body: '' });
      return;
    }

    const auth = headers['authorization'] ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : '';

    if (!state.validAccessTokens.has(token)) {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({
          error_summary: 'expired_access_token/.',
          error: { '.tag': 'expired_access_token' },
        }),
      });
      return;
    }

    if (url.endsWith('/2/files/upload')) {
      const argHeader = headers['dropbox-api-arg'] ?? '{}';
      const arg = JSON.parse(argHeader) as {
        path: string;
        mode: unknown;
        autorename: boolean;
        strict_conflict: boolean;
      };
      if (arg.mode === 'overwrite') {
        state.sawOverwriteMode = true;
      }

      if (arg.mode === 'add' && state.fileContent !== null) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          headers: corsHeaders,
          body: JSON.stringify({
            error_summary: 'path/conflict/file/',
            error: {
              '.tag': 'path',
              reason: { '.tag': 'conflict', conflict: { '.tag': 'file' } },
            },
          }),
        });
        return;
      }

      if (
        typeof arg.mode === 'object' &&
        arg.mode !== null &&
        (arg.mode as { '.tag'?: string })['.tag'] === 'update'
      ) {
        const expectedRev = (arg.mode as { update: string }).update;
        if (state.fileRev !== expectedRev) {
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            headers: corsHeaders,
            body: JSON.stringify({
              error_summary: 'path/conflict/file/',
              error: {
                '.tag': 'path',
                reason: { '.tag': 'conflict', conflict: { '.tag': 'file' } },
              },
            }),
          });
          return;
        }
      }

      state.revSeq += 1;
      state.fileRev = `015e2e000000000000000000000000${state.revSeq}`;
      state.fileContent = request.postData() ?? '';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: corsHeaders,
        body: JSON.stringify({
          id: 'id:e2e-probe',
          name: 'sidememo-probe.json',
          path_lower: '/spike/sidememo-probe.json',
          path_display: '/spike/sidememo-probe.json',
          rev: state.fileRev,
          size: Buffer.byteLength(state.fileContent, 'utf-8'),
          server_modified: '2026-12-20T12:30:00Z',
        }),
      });
      return;
    }

    if (url.endsWith('/2/files/download')) {
      if (!state.fileContent || !state.fileRev) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          headers: corsHeaders,
          body: JSON.stringify({
            error_summary: 'path/not_found/.',
            error: { '.tag': 'path', path: { '.tag': 'not_found' } },
          }),
        });
        return;
      }
      const meta = {
        id: 'id:e2e-probe',
        name: 'sidememo-probe.json',
        path_lower: '/spike/sidememo-probe.json',
        path_display: '/spike/sidememo-probe.json',
        rev: state.fileRev,
        size: Buffer.byteLength(state.fileContent, 'utf-8'),
        server_modified: '2026-12-20T12:30:00Z',
      };
      await route.fulfill({
        status: 200,
        contentType: 'application/octet-stream',
        headers: {
          ...corsHeaders,
          'Dropbox-API-Result': JSON.stringify(meta),
        },
        body: state.fileContent,
      });
      return;
    }

    await route.fulfill({ status: 404, headers: corsHeaders, body: '{}' });
  });
}

test.describe('Phase 2B T1 — Dropbox Spike MV3 Extension E2E (Protocol-Simulated)', () => {
  test('Test D1 — Minimal optional_permissions manifest & Options disconnected responsive UI (zero external requests)', async ({
    context,
    extensionId,
  }) => {
    mkdirSync(SCREENSHOT_DIR, { recursive: true });

    const manifestRaw = readFileSync(path.join(EXTENSION_PATH, 'manifest.json'), 'utf-8');
    const manifest = JSON.parse(manifestRaw) as BuiltManifest;

    expect(manifest.manifest_version).toBe(3);
    expect([...(manifest.permissions ?? [])].sort()).toEqual(['sidePanel', 'storage']);
    expect(manifest.optional_permissions).toEqual(['identity']);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.optional_host_permissions).toBeUndefined();

    const page = await context.newPage();
    const externalRequests: string[] = [];
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('request', (req) => {
      const url = req.url();
      if (
        !url.startsWith('chrome-extension://') &&
        !url.startsWith('data:') &&
        !url.startsWith('blob:')
      ) {
        externalRequests.push(url);
      }
    });

    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto(`chrome-extension://${extensionId}/options.html`);

    const card = page.getByTestId('options-dropbox-spike-card');
    await expect(card).toBeVisible();
    await expect(page.getByTestId('dropbox-spike-disconnected-view')).toBeVisible();
    await expect(page.getByTestId('dropbox-spike-status-tag')).toHaveText('未连接');
    await expect(page.getByTestId('dropbox-spike-redirect-uri')).toHaveText(
      `https://${extensionId}.chromiumapp.org/`,
    );

    await card.screenshot({
      path: path.join(SCREENSHOT_DIR, 'dropbox-spike-disconnected-1200px.png'),
    });

    for (const width of [320, 400, 1200] as const) {
      await page.setViewportSize({ width, height: 860 });
      const noOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      );
      expect(noOverflow, `Options Dropbox card overflow at ${width}px`).toBe(true);
    }

    expect(pageErrors).toEqual([]);
    expect(externalRequests).toEqual([]);
    await page.close();
  });

  test('Test D2 — Connected CRUD, rev conflict detection, 429 retry, offline recovery, SW restart, browser relaunch & token leak audit', async () => {
    mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const userDataDir = mkdtempSync(path.join(tmpdir(), 'sidememo-dropbox-e2e-'));
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

    const initialAccessToken = 'sl.e2e-initial-secret-token-abcdef';
    const initialRefreshToken = 'e2e-refresh-secret-token-zyxwvu';
    const cloudState: MockCloudState = {
      folderCreated: false,
      fileContent: null,
      fileRev: null,
      revSeq: 0,
      validAccessTokens: new Set([initialAccessToken]),
      refreshCount: 0,
      revokeCount: 0,
      rateLimitNextCount: 0,
      offline: false,
      sawClientSecret: false,
      sawOverwriteMode: false,
    };

    try {
      // Launch Context 1 (simulate initial Chrome session)
      const context1 = await chromium.launchPersistentContext(userDataDir, {
        ...(executablePath ? { executablePath } : { channel: 'chromium' }),
        headless: true,
        args: [
          `--disable-extensions-except=${EXTENSION_PATH}`,
          `--load-extension=${EXTENSION_PATH}`,
        ],
      });

      let [sw1] = context1.serviceWorkers();
      if (!sw1) {
        sw1 = await context1.waitForEvent('serviceworker');
      }
      const extensionId = new URL(sw1.url()).host;
      await installMockDropboxRoutes(context1, cloudState);

      const options1 = await context1.newPage();
      await options1.setViewportSize({ width: 1200, height: 920 });
      await options1.goto(`chrome-extension://${extensionId}/options.html`);

      // Seed persisted OAuth session & App Key in chrome.storage.local (isolated spike namespace)
      await options1.evaluate(
        async ({ accessToken, refreshToken }) => {
          const chromeGlobal = globalThis as unknown as {
            chrome: {
              storage: { local: { set: (items: Record<string, unknown>) => Promise<void> } };
            };
          };
          await chromeGlobal.chrome.storage.local.set({
            'sidememo:spike:dropbox:config': { appKey: 'e2e-public-app-key' },
            'sidememo:spike:dropbox:session': {
              accessToken,
              refreshToken,
              expiresAt: Date.now() + 14_400_000,
              scope: 'files.metadata.read files.content.read files.content.write',
              accountId: 'dbid:e2e-account',
              tokenType: 'bearer',
              connectedAt: new Date().toISOString(),
              lastRefreshedAt: null,
            },
          });
        },
        { accessToken: initialAccessToken, refreshToken: initialRefreshToken },
      );

      await options1.reload();
      await expect(options1.getByTestId('dropbox-spike-connected-view')).toBeVisible();
      await expect(options1.getByTestId('dropbox-spike-status-tag')).toHaveText('已连接');

      // 1. Create -> Read -> Update -> Verify Conflict
      await options1.getByTestId('dropbox-spike-create-btn').click();
      await expect(options1.getByTestId('dropbox-spike-rev')).toHaveText(
        '015e2e0000000000000000000000001',
      );

      // Trigger one HTTP 429 on next read -> verify bounded retry recovers cleanly (V15)
      cloudState.rateLimitNextCount = 1;
      await options1.getByTestId('dropbox-spike-read-btn').click();
      await expect(options1.getByTestId('dropbox-spike-feedback-alert')).toContainText(
        '测试文件读取成功',
      );

      await options1.getByTestId('dropbox-spike-update-btn').click();
      await expect(options1.getByTestId('dropbox-spike-rev')).toHaveText(
        '015e2e0000000000000000000000002',
      );

      await options1.getByTestId('dropbox-spike-conflict-btn').click();
      await expect(options1.getByTestId('dropbox-spike-conflict-summary')).toBeVisible();
      await expect(options1.getByTestId('dropbox-spike-conflict-summary')).toContainText(
        'HTTP 409',
      );
      await expect(options1.getByTestId('dropbox-spike-rev')).toHaveText(
        '015e2e0000000000000000000000003',
      );

      await options1.getByTestId('options-dropbox-spike-card').screenshot({
        path: path.join(SCREENSHOT_DIR, 'dropbox-spike-connected-conflict-1200px.png'),
      });
      await options1.setViewportSize({ width: 400, height: 920 });
      await options1.getByTestId('options-dropbox-spike-card').screenshot({
        path: path.join(SCREENSHOT_DIR, 'dropbox-spike-connected-400px.png'),
      });
      await options1.setViewportSize({ width: 1200, height: 920 });

      // 2. Network offline & recovery check (V12)
      cloudState.offline = true;
      await options1.getByTestId('dropbox-spike-read-btn').click();
      await expect(options1.getByTestId('dropbox-spike-feedback-alert')).toContainText(
        'NETWORK_ERROR',
      );
      cloudState.offline = false;
      await options1.getByTestId('dropbox-spike-read-btn').click();
      await expect(options1.getByTestId('dropbox-spike-feedback-alert')).toContainText(
        '测试文件读取成功',
      );

      // 3. Service Worker termination & restart recovery (V11)
      const cdp = await context1.newCDPSession(options1);
      await cdp.send('ServiceWorker.enable');
      await cdp.send('ServiceWorker.stopAllWorkers');
      await cdp.detach();

      const swStatus = await options1.evaluate(async () => {
        const chromeGlobal = globalThis as unknown as {
          chrome: {
            runtime: {
              sendMessage: (payload: unknown) => Promise<{
                ok: boolean;
                swActive?: boolean;
                connected?: boolean;
                hasRefreshToken?: boolean;
                lastRev?: string | null;
              }>;
            };
          };
        };
        return chromeGlobal.chrome.runtime.sendMessage({ type: 'READ_DROPBOX_SPIKE_SW_STATUS' });
      });
      expect(swStatus.ok).toBe(true);
      expect(swStatus.swActive).toBe(true);
      expect(swStatus.connected).toBe(true);
      expect(swStatus.hasRefreshToken).toBe(true);
      expect(swStatus.lastRev).toBe('015e2e0000000000000000000000003');
      expect(JSON.stringify(swStatus)).not.toContain(initialAccessToken);
      expect(JSON.stringify(swStatus)).not.toContain(initialRefreshToken);

      // Close Context 1 completely to simulate Chrome full exit!
      await context1.close();

      // 4. Relaunch Context 2 on SAME userDataDir (Chrome restart recovery V10 + Refresh Token V08)
      const context2 = await chromium.launchPersistentContext(userDataDir, {
        ...(executablePath ? { executablePath } : { channel: 'chromium' }),
        headless: true,
        args: [
          `--disable-extensions-except=${EXTENSION_PATH}`,
          `--load-extension=${EXTENSION_PATH}`,
        ],
      });
      await installMockDropboxRoutes(context2, cloudState);

      // Invalidate old access token server-side to prove post-restart refresh works via Refresh Token!
      cloudState.validAccessTokens.clear();

      const options2 = await context2.newPage();
      await options2.setViewportSize({ width: 1200, height: 920 });
      await options2.goto(`chrome-extension://${extensionId}/options.html`);

      await expect(options2.getByTestId('dropbox-spike-connected-view')).toBeVisible();
      await expect(options2.getByTestId('dropbox-spike-rev')).toHaveText(
        '015e2e0000000000000000000000003',
      );

      // Clicking Read with expired/invalidated access token auto-refreshes via Refresh Token and succeeds!
      await options2.getByTestId('dropbox-spike-read-btn').click();
      await expect(options2.getByTestId('dropbox-spike-feedback-alert')).toContainText(
        '测试文件读取成功',
      );
      expect(cloudState.refreshCount).toBe(1);

      // Explicit manual token refresh button
      await options2.getByTestId('dropbox-spike-refresh-btn').click();
      await expect(options2.getByTestId('dropbox-spike-feedback-alert')).toContainText(
        'Access Token 刷新成功',
      );
      expect(cloudState.refreshCount).toBe(2);

      // Audit DOM & chrome.storage.sync for zero token leakage (V16)
      const bodyText = (await options2.locator('body').textContent()) ?? '';
      const syncStorage = await options2.evaluate(async () => {
        const chromeGlobal = globalThis as unknown as {
          chrome: { storage: { sync: { get: (keys: null) => Promise<Record<string, unknown>> } } };
        };
        return chromeGlobal.chrome.storage.sync.get(null);
      });
      for (const secret of [
        initialAccessToken,
        initialRefreshToken,
        'sl.e2e-refreshed-1-secret-token',
        'sl.e2e-refreshed-2-secret-token',
      ]) {
        expect(bodyText).not.toContain(secret);
        expect(JSON.stringify(syncStorage)).not.toContain(secret);
      }
      expect(Object.keys(syncStorage)).toEqual([]);

      // Explicit delete probe file & disconnect
      await options2.getByTestId('dropbox-spike-delete-btn').click();
      await expect(options2.getByTestId('dropbox-spike-rev')).toContainText('暂无');

      await options2.getByTestId('dropbox-spike-disconnect-btn').click();
      await expect(options2.getByTestId('dropbox-spike-disconnected-view')).toBeVisible();
      expect(cloudState.revokeCount).toBe(1);
      expect(cloudState.sawClientSecret).toBe(false);
      expect(cloudState.sawOverwriteMode).toBe(false);

      await context2.close();
    } finally {
      rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
