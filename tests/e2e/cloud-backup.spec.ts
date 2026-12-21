import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, type BrowserContext } from '@playwright/test';
import { expect, EXTENSION_PATH, test } from './fixtures';

import {
  DEFAULT_EXTENSION_PUBLIC_KEY,
  OFFICIAL_DROPBOX_REDIRECT_URI,
  OFFICIAL_EXTENSION_ID,
} from '../../src/features/cloudBackup/publicAppConfig';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'test-results/screenshots/phase-2b');
const RESPONSIVE_WIDTHS = [320, 400, 600, 900, 1200, 1600] as const;

interface BuiltManifest {
  manifest_version: number;
  key?: string;
  permissions?: string[];
  optional_permissions?: string[];
  host_permissions?: string[];
  optional_host_permissions?: string[];
}

interface MockDropboxCloudState {
  fileContent: string | null;
  fileRev: string | null;
  revSeq: number;
  validAccessTokens: Set<string>;
  refreshCount: number;
  uploadCount: number;
  revokeCount: number;
  rateLimitNextCount: number;
  offline: boolean;
  sawClientSecret: boolean;
  sawOverwriteMode: boolean;
}

async function installMockDropboxRoutes(context: BrowserContext, state: MockDropboxCloudState) {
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

    const auth = request.headers()['authorization'] ?? '';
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
          id: 'id:e2e-cloud-backup',
          name: 'sidememo-backup-v1.json',
          path_lower: '/sidememo-backup-v1.json',
          path_display: '/sidememo-backup-v1.json',
          rev: state.fileRev,
          size: Buffer.byteLength(state.fileContent, 'utf-8'),
          server_modified: '2026-12-20T14:00:00Z',
        }),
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

    if (state.rateLimitNextCount > 0) {
      state.rateLimitNextCount -= 1;
      await route.fulfill({
        status: 429,
        contentType: 'application/json',
        headers: { ...corsHeaders, 'Retry-After': '0' },
        body: JSON.stringify({
          error_summary: 'too_many_requests/.',
          error: { '.tag': 'too_many_requests', retry_after: 0 },
        }),
      });
      return;
    }

    if (url.endsWith('/2/files/upload')) {
      state.uploadCount += 1;
      const arg = JSON.parse(headers['dropbox-api-arg'] ?? '{}') as {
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
            error: { '.tag': 'path', reason: { '.tag': 'conflict' } },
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
              error: { '.tag': 'path', reason: { '.tag': 'conflict' } },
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
          id: 'id:e2e-cloud-backup',
          name: 'sidememo-backup-v1.json',
          path_lower: '/sidememo-backup-v1.json',
          path_display: '/sidememo-backup-v1.json',
          rev: state.fileRev,
          size: Buffer.byteLength(state.fileContent, 'utf-8'),
          server_modified: '2026-12-20T14:05:00Z',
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
        id: 'id:e2e-cloud-backup',
        name: 'sidememo-backup-v1.json',
        path_lower: '/sidememo-backup-v1.json',
        path_display: '/sidememo-backup-v1.json',
        rev: state.fileRev,
        size: Buffer.byteLength(state.fileContent, 'utf-8'),
        server_modified: '2026-12-20T14:05:00Z',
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

test.describe('Phase 2B V1 — Dropbox Cloud Backup Real MV3 Extension E2E (Protocol-Simulated)', () => {
  test('Test C1 — Minimal permissions, disconnected Cloud Backup UI (no dev params, zero external requests), Side Panel untouched, responsive 320–1600px (A01, A18, A20)', async ({
    context,
    extensionId,
  }) => {
    mkdirSync(SCREENSHOT_DIR, { recursive: true });

    const manifestRaw = readFileSync(path.join(EXTENSION_PATH, 'manifest.json'), 'utf-8');
    const manifest = JSON.parse(manifestRaw) as BuiltManifest;

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.key).toBe(DEFAULT_EXTENSION_PUBLIC_KEY);
    expect(extensionId).toBe(OFFICIAL_EXTENSION_ID);
    expect(`https://${extensionId}.chromiumapp.org/`).toBe(OFFICIAL_DROPBOX_REDIRECT_URI);
    expect([...(manifest.permissions ?? [])].sort()).toEqual(['sidePanel', 'storage']);
    expect(manifest.optional_permissions).toEqual(['identity']);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.optional_host_permissions).toBeUndefined();

    const optionsPage = await context.newPage();
    const externalRequests: string[] = [];
    const pageErrors: string[] = [];
    optionsPage.on('pageerror', (err) => pageErrors.push(err.message));
    optionsPage.on('request', (req) => {
      const url = req.url();
      if (
        !url.startsWith('chrome-extension://') &&
        !url.startsWith('data:') &&
        !url.startsWith('blob:')
      ) {
        externalRequests.push(url);
      }
    });

    await optionsPage.setViewportSize({ width: 1200, height: 900 });
    await optionsPage.goto(`chrome-extension://${extensionId}/options.html`);

    const cloudCard = optionsPage.getByTestId('options-cloud-backup-card');
    await expect(cloudCard).toBeVisible();
    await expect(optionsPage.getByTestId('cloud-disconnected-view')).toBeVisible();
    await expect(optionsPage.getByTestId('cloud-unconfigured-alert')).toHaveCount(0);
    await expect(optionsPage.getByTestId('cloud-connect-btn')).toContainText('连接 Dropbox');
    await expect(optionsPage.getByTestId('cloud-connect-btn')).toBeEnabled();
    // Formal UI must not expose Spike card, App Key, or OAuth developer inputs
    await expect(optionsPage.getByTestId('options-dropbox-spike-card')).toHaveCount(0);
    await expect(cloudCard).not.toContainText('chromiumapp.org');
    await expect(cloudCard).not.toContainText('8a0f1m64q7yoy7h');

    await cloudCard.screenshot({
      path: path.join(SCREENSHOT_DIR, 'options-cloud-disconnected-1200px.png'),
    });

    for (const width of RESPONSIVE_WIDTHS) {
      await optionsPage.setViewportSize({ width, height: 860 });
      const noOverflow = await optionsPage.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      );
      expect(noOverflow, `Options overflow at ${width}px`).toBe(true);
    }

    // Verify Side Panel hides cloud status completely when disconnected
    const sidepanelPage = await context.newPage();
    sidepanelPage.on('pageerror', (err) => pageErrors.push(err.message));
    sidepanelPage.on('request', (req) => {
      const url = req.url();
      if (
        !url.startsWith('chrome-extension://') &&
        !url.startsWith('data:') &&
        !url.startsWith('blob:')
      ) {
        externalRequests.push(url);
      }
    });
    await sidepanelPage.setViewportSize({ width: 900, height: 820 });
    await sidepanelPage.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await expect(sidepanelPage.getByTestId('workspace-footer')).toBeVisible();
    await expect(sidepanelPage.getByTestId('cloud-backup-status')).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expect(externalRequests).toEqual([]);
    await sidepanelPage.close();
    await optionsPage.close();
  });

  test('Test C2 — Auto-backup, pause/manual backupNow, rev conflict + takeover, cloud restore, reopen & Chrome restart catch-up, token refresh, disconnect & leak audit (A04, A07–A12, A14–A16, A18, A20)', async () => {
    mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const userDataDir = mkdtempSync(path.join(tmpdir(), 'sidememo-phase2b-e2e-'));
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

    const initialAccessToken = 'sl.e2e-cloud-secret-access-abcdef';
    const initialRefreshToken = 'e2e-cloud-secret-refresh-zyxwvu';
    const localDeviceId = '11111111-1111-4111-8111-111111111111';
    const sessionId = '22222222-2222-4222-8222-222222222222';

    const cloudState: MockDropboxCloudState = {
      fileContent: null,
      fileRev: null,
      revSeq: 0,
      validAccessTokens: new Set([initialAccessToken]),
      refreshCount: 0,
      uploadCount: 0,
      revokeCount: 0,
      rateLimitNextCount: 0,
      offline: false,
      sawClientSecret: false,
      sawOverwriteMode: false,
    };

    try {
      // Session 1: Persistent Chromium context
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

      // Seed authenticated Dropbox session & connected cloud state (OAuth popup itself is manual in Chrome)
      await options1.evaluate(
        async ({ accessToken, refreshToken, deviceId, sid }) => {
          const chromeGlobal = globalThis as unknown as {
            chrome: {
              storage: { local: { set: (items: Record<string, unknown>) => Promise<void> } };
            };
          };
          const now = new Date().toISOString();
          await chromeGlobal.chrome.storage.local.set({
            'sidememo:v1:cloud:device-id': deviceId,
            'sidememo:v1:cloud:dropbox:session': {
              sessionId: sid,
              clientId: 'e2e-public-dropbox-app-key',
              accessToken,
              refreshToken,
              expiresAt: Date.now() + 14_400_000,
              scope: 'files.metadata.read files.content.read files.content.write',
              accountId: 'dbid:e2e-account-1',
              tokenType: 'bearer',
              connectedAt: now,
              lastRefreshedAt: null,
            },
            'sidememo:v1:cloud:dropbox:state': {
              provider: 'dropbox',
              connectionStatus: 'connected',
              autoBackupEnabled: true,
              autoBackupPauseReason: null,
              executionStatus: 'idle',
              pendingChanges: false,
              localMutationSeq: 0,
              lastBackedUpMutationSeq: 0,
              lastBackedUpFingerprint: null,
              lastBackupAt: null,
              remoteRev: null,
              remoteServerModified: null,
              remoteFilePath: '/sidememo-backup-v1.json',
              remoteOwnerDeviceId: deviceId,
              accountId: 'dbid:e2e-account-1',
              knownRemoteExisted: false,
              issue: null,
              updatedAt: now,
            },
          });
        },
        {
          accessToken: initialAccessToken,
          refreshToken: initialRefreshToken,
          deviceId: localDeviceId,
          sid: sessionId,
        },
      );

      await options1.reload();
      await expect(options1.getByTestId('cloud-connected-view')).toBeVisible();
      await expect(options1.getByTestId('cloud-connection-tag')).toHaveText('已连接');

      // 1. Open Side Panel, create a note -> verify local save & 5s debounced auto-backup (A04)
      const sidepanel1 = await context1.newPage();
      await sidepanel1.setViewportSize({ width: 1200, height: 820 });
      await sidepanel1.goto(`chrome-extension://${extensionId}/sidepanel.html`);

      await sidepanel1.getByTestId('new-note-btn').click();
      const editor = sidepanel1.locator('[data-testid="wysiwyg-editor-host"] .ProseMirror');
      await expect(editor).toBeVisible();
      await sidepanel1.getByTestId('note-title-input').fill('Phase 2B 自动备份测试');
      await editor.click();
      await sidepanel1.keyboard.type('本地优先保存后自动同步到 Dropbox。');
      await expect(sidepanel1.getByTestId('save-status')).toContainText('本地已保存');

      // Wait for 5s debounced auto-backup to complete
      await expect(sidepanel1.getByTestId('cloud-backup-status')).toHaveText('已备份', {
        timeout: 12_000,
      });
      expect(cloudState.uploadCount).toBe(1);
      expect(cloudState.fileContent).toContain('Phase 2B 自动备份测试');
      expect(cloudState.sawOverwriteMode).toBe(false);

      // Capture Side Panel connected screenshots (1200px & 400px) and verify zero overflow 320-1600px
      await sidepanel1.screenshot({
        path: path.join(SCREENSHOT_DIR, 'sidepanel-cloud-backed-up-1200px.png'),
      });
      await sidepanel1.setViewportSize({ width: 400, height: 820 });
      await sidepanel1.screenshot({
        path: path.join(SCREENSHOT_DIR, 'sidepanel-cloud-backed-up-400px.png'),
      });
      for (const width of RESPONSIVE_WIDTHS) {
        await sidepanel1.setViewportSize({ width, height: 820 });
        const noOverflow = await sidepanel1.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        );
        expect(noOverflow, `Side Panel overflow at ${width}px`).toBe(true);
      }

      // Capture Options connected screenshots (1200px & 400px)
      await expect(options1.getByTestId('cloud-status-tag')).toHaveText('已备份');
      await options1.getByTestId('options-cloud-backup-card').screenshot({
        path: path.join(SCREENSHOT_DIR, 'options-cloud-connected-1200px.png'),
      });
      await options1.setViewportSize({ width: 400, height: 920 });
      await options1.getByTestId('options-cloud-backup-card').screenshot({
        path: path.join(SCREENSHOT_DIR, 'options-cloud-connected-400px.png'),
      });
      await options1.setViewportSize({ width: 1200, height: 920 });

      // 2. Pause auto-backup -> manual Backup Now runs once (with HTTP 429 retry) without re-enabling auto-backup (A09, A15)
      await options1.getByTestId('cloud-autobackup-switch').click();
      await expect(options1.getByTestId('cloud-status-tag')).toHaveText('已暂停');
      await expect(sidepanel1.getByTestId('cloud-backup-status')).toHaveText('已暂停');

      cloudState.rateLimitNextCount = 1;
      await options1.getByTestId('cloud-backup-now-btn').click();
      await expect(options1.getByTestId('cloud-feedback-alert')).toContainText('云端备份已完成');
      await expect(options1.getByTestId('cloud-status-tag')).toHaveText('已暂停');
      expect(cloudState.uploadCount).toBe(2);

      // Re-enable auto-backup
      await options1.getByTestId('cloud-autobackup-switch').click();
      await expect(options1.getByTestId('cloud-status-tag')).toHaveText('已备份');

      // 3. Simulate external cloud update (stale rev) -> HTTP 409 conflict stops auto-backup & shows conflict in Options & Side Panel (A07)
      const foreignCloudEnvelope = {
        formatVersion: 1,
        app: 'SideMemo',
        sourceDeviceId: '99999999-9999-4999-8999-999999999999',
        generatedAt: '2026-12-20T14:20:00.000Z',
        payload: {
          app: 'SideMemo',
          schemaVersion: 1,
          exportedAt: '2026-12-20T14:20:00.000Z',
          folders: [
            {
              id: 'aaaa1111-1111-4111-8111-111111111111',
              name: '远端目录',
              sortOrder: 0,
              createdAt: '2026-12-20T14:00:00.000Z',
              updatedAt: '2026-12-20T14:00:00.000Z',
              deletedAt: null,
            },
          ],
          notes: [
            {
              id: 'bbbb2222-2222-4222-8222-222222222222',
              folderId: 'aaaa1111-1111-4111-8111-111111111111',
              title: '来自云端的笔记',
              content: '另一台设备写入的云端内容',
              pinned: false,
              createdAt: '2026-12-20T14:05:00.000Z',
              updatedAt: '2026-12-20T14:20:00.000Z',
              revision: 2,
              deletedAt: null,
            },
          ],
        },
      };
      cloudState.fileContent = JSON.stringify(foreignCloudEnvelope);
      cloudState.fileRev = '015externalconflict00000000099';

      await options1.getByTestId('cloud-backup-now-btn').click();
      await expect(options1.getByTestId('cloud-conflict-alert')).toBeVisible();
      await expect(options1.getByTestId('cloud-status-tag')).toHaveText('备份冲突');
      await expect(sidepanel1.getByTestId('cloud-backup-status')).toHaveText('备份冲突');
      expect(cloudState.sawOverwriteMode).toBe(false);
      expect(cloudState.fileContent).toContain('来自云端的笔记');

      await options1.getByTestId('options-cloud-backup-card').screenshot({
        path: path.join(SCREENSHOT_DIR, 'options-cloud-conflict-1200px.png'),
      });
      await sidepanel1.setViewportSize({ width: 400, height: 820 });
      await sidepanel1.screenshot({
        path: path.join(SCREENSHOT_DIR, 'sidepanel-cloud-conflict-400px.png'),
      });

      // 4. Cloud Restore (merge mode): previews cloud data, restores into local & updates Side Panel, keeps auto-backup paused (A12, A14)
      await options1.getByTestId('cloud-conflict-restore-btn').click();
      await expect(options1.getByTestId('cloud-restore-modal')).toBeVisible();
      await expect(options1.getByTestId('cloud-confirm-restore-btn')).toBeVisible();
      await options1.waitForTimeout(300);
      await options1.screenshot({
        path: path.join(SCREENSHOT_DIR, 'options-cloud-restore-modal-1200px.png'),
      });
      const uploadsBeforeRestore = cloudState.uploadCount;
      await options1.getByTestId('cloud-confirm-restore-btn').click();
      await expect(options1.getByTestId('cloud-feedback-alert')).toContainText(
        '云端备份合并恢复已完成',
      );
      expect(cloudState.uploadCount).toBe(uploadsBeforeRestore);
      // Side Panel automatically reloaded and now shows both local + cloud folder & note
      await sidepanel1.setViewportSize({ width: 1000, height: 820 });
      await expect(sidepanel1.getByTestId('file-tree-list')).toContainText('远端目录');
      await sidepanel1.getByTestId('folder-toggle-aaaa1111-1111-4111-8111-111111111111').click();
      await expect(sidepanel1.getByTestId('file-tree-list')).toContainText('来自云端的笔记');
      await expect(sidepanel1.getByTestId('file-tree-list')).toContainText('Phase 2B 自动备份测试');
      await expect(sidepanel1.getByTestId('cloud-backup-status')).toHaveText('已暂停');

      // 5. Explicit device takeover after foreign-device restore (A07, A17)
      await options1.getByTestId('cloud-foreign-takeover-btn').click();
      await expect(options1.getByTestId('cloud-takeover-modal')).toBeVisible();
      await options1.getByTestId('cloud-confirm-takeover-btn').click();
      await expect(options1.getByTestId('cloud-status-tag')).toHaveText('已备份');
      expect(cloudState.fileContent).toContain('来自云端的笔记');
      expect(cloudState.fileContent).toContain('Phase 2B 自动备份测试');

      // 6. Simulate offline edit + Side Panel close + full Chrome quit & relaunch with expired access token (A08, A09, A10, A11)
      cloudState.offline = true;
      await sidepanel1.getByTestId('note-title-input').fill('重启后补做备份验证');
      await expect(sidepanel1.getByTestId('save-status')).toContainText('本地已保存');
      await sidepanel1.close();
      await options1.close();
      await context1.close();

      // Relaunch Chromium on SAME userDataDir with network back online and old access token expired!
      cloudState.offline = false;
      cloudState.validAccessTokens.clear();

      const context2 = await chromium.launchPersistentContext(userDataDir, {
        ...(executablePath ? { executablePath } : { channel: 'chromium' }),
        headless: true,
        args: [
          `--disable-extensions-except=${EXTENSION_PATH}`,
          `--load-extension=${EXTENSION_PATH}`,
        ],
      });
      await installMockDropboxRoutes(context2, cloudState);

      const sidepanel2 = await context2.newPage();
      await sidepanel2.setViewportSize({ width: 1000, height: 820 });
      await sidepanel2.goto(`chrome-extension://${extensionId}/sidepanel.html`);

      // Startup reconciliation auto-refreshes expired token via Refresh Token and catches up the pending edit!
      await expect(sidepanel2.getByTestId('cloud-backup-status')).toHaveText('已备份', {
        timeout: 12_000,
      });
      expect(cloudState.refreshCount).toBe(1);
      expect(cloudState.fileContent).toContain('重启后补做备份验证');
      expect(cloudState.sawClientSecret).toBe(false);
      expect(cloudState.sawOverwriteMode).toBe(false);

      // 7. Token & sensitive data leak audit (A18)
      const options2 = await context2.newPage();
      await options2.setViewportSize({ width: 1200, height: 920 });
      await options2.goto(`chrome-extension://${extensionId}/options.html`);
      await expect(options2.getByTestId('cloud-connected-view')).toBeVisible();

      const optionsText = (await options2.locator('body').textContent()) ?? '';
      const sidepanelText = (await sidepanel2.locator('body').textContent()) ?? '';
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
      ]) {
        expect(optionsText).not.toContain(secret);
        expect(sidepanelText).not.toContain(secret);
        expect(cloudState.fileContent).not.toContain(secret);
        expect(JSON.stringify(syncStorage)).not.toContain(secret);
      }
      expect(Object.keys(syncStorage)).toEqual([]);
      // Formal Cloud Backup card must not expose raw rev or HTTP status codes
      const cloudCardText =
        (await options2.getByTestId('options-cloud-backup-card').textContent()) ?? '';
      expect(cloudCardText).not.toContain(cloudState.fileRev ?? 'none');
      expect(cloudCardText).not.toContain('HTTP 200');

      // 8. Disconnect preserves ALL local notes and cloud backup file (A16)
      await options2.getByTestId('cloud-disconnect-btn').click();
      await expect(options2.getByTestId('cloud-disconnect-modal')).toBeVisible();
      await options2.getByRole('button', { name: /确\s*认\s*断\s*开/ }).click();
      await expect(options2.getByTestId('cloud-disconnected-view')).toBeVisible();
      expect(cloudState.revokeCount).toBe(1);
      expect(cloudState.fileContent).toContain('重启后补做备份验证');

      await sidepanel2.reload();
      await expect(sidepanel2.getByTestId('file-tree-list')).toContainText('重启后补做备份验证');
      await expect(sidepanel2.getByTestId('cloud-backup-status')).toHaveCount(0);

      await context2.close();
    } finally {
      rmSync(userDataDir, { recursive: true, force: true });
    }
  });
});
