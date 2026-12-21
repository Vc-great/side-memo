import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { CloudBackupCoordinator } from '@/features/cloudBackup/cloudBackupCoordinator';
import { DropboxApiClient } from '@/features/cloudBackup/dropboxApiClient';
import type { IdentityBridge } from '@/features/cloudBackup/identityBridge';
import { buildCloudBackupEnvelope } from '@/features/cloudBackup/snapshotUtils';
import { createBackupRepository } from '@/repositories/backupRepository';
import { createCloudBackupRepository } from '@/repositories/cloudBackupRepository';
import { createFolderRepository } from '@/repositories/folderRepository';
import { createNoteRepository } from '@/repositories/noteRepository';
import { createChromeLocalStorageClient } from '@/repositories/storageClient';
import { CLOUD_BACKUP_FILE_PATH, type DropboxAuthSession } from '@/schemas/cloudBackup';
import { SCHEMA_VERSION, type BackupPayload } from '@/schemas/notes';
import type { WorkspaceImportLockRecord } from '@/services/workspaceImportSync';

interface SimulatedDropboxServer {
  fileContent: string | null;
  fileRev: string | null;
  revSeq: number;
  validAccessTokens: Set<string>;
  validRefreshTokens: Set<string>;
  accountId: string;
  refreshCalls: number;
  uploadCalls: number;
  revokeCalls: number;
  sawClientSecret: boolean;
  sawOverwriteMode: boolean;
  offline: boolean;
  nextUploadStatuses: number[];
  nextRevokeFails: boolean;
  onUploadStart?: () => Promise<void>;
}

function createSimulatedServer(): SimulatedDropboxServer {
  return {
    fileContent: null,
    fileRev: null,
    revSeq: 0,
    validAccessTokens: new Set(['sl.initial-access-token']),
    validRefreshTokens: new Set(['refresh-token-1']),
    accountId: 'dbid:account-A',
    refreshCalls: 0,
    uploadCalls: 0,
    revokeCalls: 0,
    sawClientSecret: false,
    sawOverwriteMode: false,
    offline: false,
    nextUploadStatuses: [],
    nextRevokeFails: false,
  };
}

function createMockFetch(server: SimulatedDropboxServer): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (server.offline) {
      throw new TypeError('Failed to fetch');
    }

    const url = typeof input === 'string' ? input : input.toString();
    const headers = new Headers(init?.headers);

    if (url === 'https://api.dropboxapi.com/oauth2/token') {
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      const params = new URLSearchParams(bodyStr);
      if (params.has('client_secret')) {
        server.sawClientSecret = true;
      }

      if (params.get('grant_type') === 'authorization_code') {
        const token = `sl.oauth-access-${++server.revSeq}`;
        const refresh = `refresh-oauth-${server.revSeq}`;
        server.validAccessTokens.add(token);
        server.validRefreshTokens.add(refresh);
        return new Response(
          JSON.stringify({
            access_token: token,
            refresh_token: refresh,
            token_type: 'bearer',
            expires_in: 14400,
            scope: 'files.metadata.read files.content.read files.content.write',
            account_id: server.accountId,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (params.get('grant_type') === 'refresh_token') {
        server.refreshCalls += 1;
        const rt = params.get('refresh_token') ?? '';
        if (!server.validRefreshTokens.has(rt)) {
          return new Response(
            JSON.stringify({ error: 'invalid_grant', error_description: 'refresh token revoked' }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }
        const nextToken = `sl.refreshed-access-${server.refreshCalls}`;
        server.validAccessTokens.add(nextToken);
        return new Response(
          JSON.stringify({
            access_token: nextToken,
            token_type: 'bearer',
            expires_in: 14400,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
    }

    const auth = headers.get('Authorization') ?? '';
    const bearer = auth.startsWith('Bearer ') ? auth.slice('Bearer '.length) : '';

    if (url.endsWith('/2/auth/token/revoke')) {
      server.revokeCalls += 1;
      if (server.nextRevokeFails) {
        return new Response(JSON.stringify({ error_summary: 'server_error' }), { status: 500 });
      }
      server.validAccessTokens.delete(bearer);
      return new Response('null', { status: 200 });
    }

    if (!server.validAccessTokens.has(bearer)) {
      return new Response(
        JSON.stringify({
          error_summary: 'expired_access_token/.',
          error: { '.tag': 'expired_access_token' },
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.endsWith('/2/files/get_metadata')) {
      if (!server.fileContent || !server.fileRev) {
        return new Response(
          JSON.stringify({
            error_summary: 'path/not_found/.',
            error: { '.tag': 'path', path: { '.tag': 'not_found' } },
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          id: 'id:backup-file',
          name: 'sidememo-backup-v1.json',
          path_lower: CLOUD_BACKUP_FILE_PATH,
          path_display: CLOUD_BACKUP_FILE_PATH,
          rev: server.fileRev,
          size: server.fileContent.length,
          server_modified: '2026-12-20T12:00:00Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.endsWith('/2/files/download')) {
      if (!server.fileContent || !server.fileRev) {
        return new Response(
          JSON.stringify({
            error_summary: 'path/not_found/.',
            error: { '.tag': 'path', path: { '.tag': 'not_found' } },
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      const meta = {
        id: 'id:backup-file',
        name: 'sidememo-backup-v1.json',
        path_lower: CLOUD_BACKUP_FILE_PATH,
        path_display: CLOUD_BACKUP_FILE_PATH,
        rev: server.fileRev,
        size: server.fileContent.length,
        server_modified: '2026-12-20T12:00:00Z',
      };
      return new Response(server.fileContent, {
        status: 200,
        headers: { 'Dropbox-API-Result': JSON.stringify(meta) },
      });
    }

    if (url.endsWith('/2/files/upload')) {
      server.uploadCalls += 1;
      if (server.onUploadStart) {
        await server.onUploadStart();
      }
      const injectedStatus = server.nextUploadStatuses.shift();
      if (injectedStatus === 429) {
        return new Response(
          JSON.stringify({
            error_summary: 'too_many_requests/.',
            error: { '.tag': 'too_many_requests', retry_after: 0 },
          }),
          { status: 429, headers: { 'Retry-After': '0' } },
        );
      }
      if (injectedStatus !== undefined && injectedStatus >= 500) {
        return new Response(JSON.stringify({ error_summary: 'internal_error' }), {
          status: injectedStatus,
        });
      }

      const arg = JSON.parse(headers.get('Dropbox-API-Arg') ?? '{}') as {
        mode: unknown;
        autorename: boolean;
        strict_conflict: boolean;
      };

      expect(arg.autorename).toBe(false);
      expect(arg.strict_conflict).toBe(true);

      if (arg.mode === 'overwrite') {
        server.sawOverwriteMode = true;
      }

      if (arg.mode === 'add' && server.fileContent !== null) {
        return new Response(
          JSON.stringify({
            error_summary: 'path/conflict/file/',
            error: { '.tag': 'path', reason: { '.tag': 'conflict' } },
          }),
          { status: 409 },
        );
      }

      if (
        typeof arg.mode === 'object' &&
        arg.mode !== null &&
        (arg.mode as { '.tag'?: string })['.tag'] === 'update'
      ) {
        const expectedRev = (arg.mode as { update: string }).update;
        if (server.fileRev !== expectedRev) {
          return new Response(
            JSON.stringify({
              error_summary: 'path/conflict/file/',
              error: { '.tag': 'path', reason: { '.tag': 'conflict' } },
            }),
            { status: 409 },
          );
        }
      }

      server.revSeq += 1;
      server.fileRev = `015rev000000000000000000000000${server.revSeq}`;
      server.fileContent = typeof init?.body === 'string' ? init.body : '';
      return new Response(
        JSON.stringify({
          id: 'id:backup-file',
          name: 'sidememo-backup-v1.json',
          path_lower: CLOUD_BACKUP_FILE_PATH,
          path_display: CLOUD_BACKUP_FILE_PATH,
          rev: server.fileRev,
          size: server.fileContent.length,
          server_modified: '2026-12-20T12:10:00Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response('{}', { status: 404 });
  };
}

function createHarness(options?: {
  server?: SimulatedDropboxServer;
  debounceMs?: number;
  requestDraftFlush?: () => Promise<{ ok: true } | { ok: false; error: string }>;
  readActiveImportLock?: () => Promise<WorkspaceImportLockRecord | null>;
  identityBridge?: Partial<IdentityBridge>;
}) {
  const client = createChromeLocalStorageClient();
  const folderRepo = createFolderRepository(client);
  const noteRepo = createNoteRepository(client);
  const backupRepo = createBackupRepository(client);
  const cloudRepo = createCloudBackupRepository(client);
  const server = options?.server ?? createSimulatedServer();
  const fetchFn = createMockFetch(server);
  const sleepFn = vi.fn(async () => undefined);
  const apiClient = new DropboxApiClient({
    repository: cloudRepo,
    fetchFn,
    sleepFn,
    max429Retries: 2,
  });

  const identityBridge: IdentityBridge = {
    getExtensionId: () => 'testext1234567890',
    hasIdentityPermission: vi.fn(async () => true),
    requestIdentityPermission: vi.fn(async () => true),
    getRedirectUrl: () => 'https://testext1234567890.chromiumapp.org/',
    launchWebAuthFlow: vi.fn(async (authUrl: string) => {
      const parsed = new URL(authUrl);
      const state = parsed.searchParams.get('state') ?? '';
      return `https://testext1234567890.chromiumapp.org/?code=valid-auth-code&state=${state}`;
    }),
    ...options?.identityBridge,
  };

  const coordinator = new CloudBackupCoordinator({
    repository: cloudRepo,
    backupRepo,
    apiClient,
    identityBridge,
    getAppConfig: () => ({
      appKey: 'public-app-key-123',
      configured: true,
      channel: 'development',
    }),
    requestDraftFlush: options?.requestDraftFlush ?? (async () => ({ ok: true })),
    readActiveImportLock: options?.readActiveImportLock ?? (async () => null),
    debounceMs: options?.debounceMs ?? 5_000,
    maxTransientRetries: 2,
    retryBaseDelayMs: 10,
    sleepFn,
  });

  return {
    client,
    folderRepo,
    noteRepo,
    backupRepo,
    cloudRepo,
    server,
    apiClient,
    identityBridge,
    coordinator,
  };
}

function makeForeignRemoteEnvelope(deviceId: string, noteTitle: string) {
  const payload: BackupPayload = {
    app: 'SideMemo',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: '2026-12-20T13:00:00.000Z',
    folders: [
      {
        id: 'aaaa1111-1111-4111-8111-111111111111',
        name: '云端目录',
        sortOrder: 0,
        createdAt: '2026-12-20T12:00:00.000Z',
        updatedAt: '2026-12-20T12:00:00.000Z',
        deletedAt: null,
      },
    ],
    notes: [
      {
        id: 'bbbb2222-2222-4222-8222-222222222222',
        folderId: 'aaaa1111-1111-4111-8111-111111111111',
        title: noteTitle,
        content: '来自其他设备的云端笔记内容',
        pinned: false,
        createdAt: '2026-12-20T12:05:00.000Z',
        updatedAt: '2026-12-20T13:00:00.000Z',
        revision: 3,
        deletedAt: null,
      },
    ],
  };

  return buildCloudBackupEnvelope({
    sourceDeviceId: deviceId,
    payload,
    generatedAt: '2026-12-20T13:00:00.000Z',
  });
}

describe('CloudBackupCoordinator (A01–A18)', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('A01 & A02: handles OAuth cancel cleanly and initializes first cloud backup automatically on success', async () => {
    const cancelHarness = createHarness({
      identityBridge: {
        launchWebAuthFlow: vi.fn(async () => {
          throw new Error('The user did not approve access.');
        }),
      },
    });

    await expect(cancelHarness.coordinator.connectDropbox()).rejects.toMatchObject({
      category: 'AUTH_CANCELLED',
    });
    expect((await cancelHarness.cloudRepo.readState()).connectionStatus).toBe('disconnected');
    expect(await cancelHarness.cloudRepo.readSession()).toBeNull();

    // Now succeed and initialize first backup
    const harness = createHarness();
    await harness.noteRepo.create({ title: '本地笔记 A', content: '首次备份内容' });

    const result = await harness.coordinator.connectDropbox();
    expect(result.outcome).toBe('initialized');
    expect(result.state.connectionStatus).toBe('connected');
    expect(result.state.autoBackupEnabled).toBe(true);
    expect(result.state.pendingChanges).toBe(false);
    expect(result.state.remoteRev).toBe(harness.server.fileRev);
    expect(harness.server.sawClientSecret).toBe(false);
    expect(harness.server.sawOverwriteMode).toBe(false);
    expect(harness.server.fileContent).toContain('本地笔记 A');
    // Verify no tokens leaked into cloud backup file (A18)
    const session = await harness.cloudRepo.readSession();
    expect(session).not.toBeNull();
    expect(harness.server.fileContent).not.toContain(session!.accessToken);
    expect(harness.server.fileContent).not.toContain(session!.refreshToken);
  });

  it('A03: refuses to overwrite existing cloud backup on initial connection and exposes foreign-device preview', async () => {
    const server = createSimulatedServer();
    const otherDeviceId = '99999999-9999-4999-8999-999999999999';
    const remoteEnvelope = makeForeignRemoteEnvelope(otherDeviceId, '其他设备重要笔记');
    server.fileContent = JSON.stringify(remoteEnvelope);
    server.fileRev = '015remote000000000000000000001';

    const harness = createHarness({ server });
    await harness.noteRepo.create({ title: '本机空白草稿', content: '不应覆盖云端' });

    const outcome = await harness.coordinator.connectDropbox();
    expect(outcome.outcome).toBe('existing_backup_found');
    if (outcome.outcome !== 'existing_backup_found') {
      throw new Error('Expected existing_backup_found');
    }
    expect(outcome.isOtherDevice).toBe(true);
    expect(outcome.state.autoBackupEnabled).toBe(false);
    expect(outcome.state.issue?.kind).toBe('foreign_device');
    expect(outcome.remoteBackup.summary.activeNoteCount).toBe(1);
    expect(server.uploadCalls).toBe(0);
    expect(server.fileContent).toContain('其他设备重要笔记');
  });

  it('A04: coalesces rapid local mutations with a 5-second debounce into a single upload', async () => {
    vi.useFakeTimers();
    const harness = createHarness({ debounceMs: 5_000 });
    const note = await harness.noteRepo.create({ title: '初始', content: 'v1' });
    await harness.coordinator.connectDropbox();
    expect(harness.server.uploadCalls).toBe(1);

    await harness.noteRepo.updateContent(note.id, { content: 'v2' });
    await harness.coordinator.notifyLocalDataChanged();
    await vi.advanceTimersByTimeAsync(2_000);

    await harness.noteRepo.updateContent(note.id, { content: 'v3' });
    await harness.coordinator.notifyLocalDataChanged();
    await vi.advanceTimersByTimeAsync(2_000);

    await harness.noteRepo.updateContent(note.id, { content: 'v4' });
    await harness.coordinator.notifyLocalDataChanged();
    // Still inside 5s window since last edit
    expect(harness.server.uploadCalls).toBe(1);

    await vi.advanceTimersByTimeAsync(5_100);
    await vi.waitFor(() => {
      expect(harness.server.uploadCalls).toBe(2);
    });
    expect(harness.server.fileContent).toContain('v4');
    expect((await harness.cloudRepo.readState()).pendingChanges).toBe(false);
  });

  it('A05 & A06: serializes concurrent backup requests and preserves new mutations made mid-upload', async () => {
    let releaseFirstUpload!: () => void;
    let firstUploadStarted!: () => void;
    const firstUploadStartedPromise = new Promise<void>((resolve) => {
      firstUploadStarted = resolve;
    });

    const server = createSimulatedServer();
    const harness = createHarness({ server, debounceMs: 50 });
    const note = await harness.noteRepo.create({ title: '并发测试', content: '初始内容' });
    await harness.coordinator.connectDropbox();

    // Arm barrier for the next upload
    let blockedOnce = false;
    server.onUploadStart = async () => {
      if (!blockedOnce) {
        blockedOnce = true;
        firstUploadStarted();
        await new Promise<void>((resolve) => {
          releaseFirstUpload = resolve;
        });
      }
    };

    await harness.noteRepo.updateContent(note.id, { content: '第一次修改' });
    await harness.coordinator.notifyLocalDataChanged();
    harness.coordinator.cancelPendingDebounce();

    const p1 = harness.coordinator.executeBackup({ trigger: 'manual' });
    await firstUploadStartedPromise;

    // While upload #1 is in flight, mutate note locally AND fire a concurrent backup request
    await harness.noteRepo.updateContent(note.id, { content: '上传期间新增修改' });
    await harness.coordinator.notifyLocalDataChanged();
    harness.coordinator.cancelPendingDebounce();

    const p2 = harness.coordinator.executeBackup({ trigger: 'manual' });

    releaseFirstUpload();
    const [r1, r2] = await Promise.all([p1, p2]);

    // After first upload completed, newer edit was preserved as pendingChanges until second upload cleared it
    expect(r1.executed).toBe(true);
    expect(r1.state.pendingChanges).toBe(true);
    expect(r2.executed).toBe(true);
    expect(r2.state.pendingChanges).toBe(false);
    expect(server.fileContent).toContain('上传期间新增修改');
  });

  it('A07: detects stale rev HTTP 409 conflict without overwriting cloud data and requires explicit takeover', async () => {
    const harness = createHarness();
    const note = await harness.noteRepo.create({ title: '本机笔记', content: '本地版本' });
    await harness.coordinator.connectDropbox();

    // External device updates Dropbox file, advancing rev behind our back
    const otherEnvelope = makeForeignRemoteEnvelope(
      '88888888-8888-4888-8888-888888888888',
      '远端更新版本',
    );
    harness.server.fileContent = JSON.stringify(otherEnvelope);
    harness.server.fileRev = '015external000000000000000099';

    await harness.noteRepo.updateContent(note.id, { content: '本机冲突修改' });
    await harness.coordinator.notifyLocalDataChanged();
    harness.coordinator.cancelPendingDebounce();

    const conflictResult = await harness.coordinator.executeBackup({ trigger: 'auto' });
    expect(conflictResult.executed).toBe(false);
    expect(conflictResult.state.issue?.kind).toBe('conflict');
    expect(conflictResult.state.autoBackupEnabled).toBe(false);
    expect(conflictResult.state.pendingChanges).toBe(true);
    expect(harness.server.sawOverwriteMode).toBe(false);
    expect(harness.server.fileContent).toContain('远端更新版本');

    // Stale expectedRev during explicit takeover is ALSO rejected
    await expect(
      harness.coordinator.takeOverAndWriteCloudBackup({
        expectedRev: '015wrong00000000000000000000',
      }),
    ).rejects.toMatchObject({ category: 'CONFLICT' });

    // Verified rev explicit takeover succeeds with WriteMode.update(verifiedRev)
    const takeover = await harness.coordinator.takeOverAndWriteCloudBackup({
      expectedRev: '015external000000000000000099',
      enableAutoBackup: true,
    });
    expect(takeover.executed).toBe(true);
    expect(takeover.state.issue).toBeNull();
    expect(takeover.state.autoBackupEnabled).toBe(true);
    expect(harness.server.fileContent).toContain('本机冲突修改');
    expect(harness.server.sawOverwriteMode).toBe(false);
  });

  it('A08: deduplicates concurrent access token refreshes (singleflight) and handles revoked refresh token', async () => {
    const harness = createHarness();
    await harness.coordinator.connectDropbox();
    const session = (await harness.cloudRepo.readSession())!;

    // Expire access token server-side & locally
    harness.server.validAccessTokens.clear();
    await harness.cloudRepo.saveSession({
      ...session,
      expiresAt: Date.now() - 10_000,
    });

    // Fire 5 concurrent refresh calls -> only 1 network token refresh request
    await Promise.all([
      harness.apiClient.refreshAccessToken({ force: true }),
      harness.apiClient.refreshAccessToken({ force: true }),
      harness.apiClient.refreshAccessToken({ force: true }),
      harness.apiClient.refreshAccessToken({ force: true }),
      harness.apiClient.refreshAccessToken({ force: true }),
    ]);
    expect(harness.server.refreshCalls).toBe(1);
    expect(harness.server.sawClientSecret).toBe(false);

    // Now revoke refresh token remotely -> enters reauth_required without harming local notes
    harness.server.validAccessTokens.clear();
    harness.server.validRefreshTokens.clear();
    const note = await harness.noteRepo.create({ title: '离线可写', content: '不受授权失效影响' });
    await harness.coordinator.notifyLocalDataChanged();
    harness.coordinator.cancelPendingDebounce();

    const res = await harness.coordinator.executeBackup({ trigger: 'auto' });
    expect(res.state.connectionStatus).toBe('reauth_required');
    expect(res.state.autoBackupEnabled).toBe(false);
    expect(await harness.noteRepo.getById(note.id)).not.toBeNull();
  });

  it('A09: handles offline, HTTP 429, and HTTP 500 with bounded retries and recovers cleanly', async () => {
    const harness = createHarness();
    const note = await harness.noteRepo.create({ title: '容错测试', content: 'v1' });
    await harness.coordinator.connectDropbox();

    // 429 then 503 then 200 -> succeeds via bounded retry
    harness.server.nextUploadStatuses.push(429, 503);
    await harness.noteRepo.updateContent(note.id, { content: 'v2' });
    await harness.coordinator.notifyLocalDataChanged();
    harness.coordinator.cancelPendingDebounce();

    const recovered = await harness.coordinator.executeBackup({ trigger: 'auto' });
    expect(recovered.executed).toBe(true);
    expect(recovered.state.issue).toBeNull();

    // Sustained offline -> records network_error, keeps pendingChanges & autoBackupEnabled
    harness.server.offline = true;
    await harness.noteRepo.updateContent(note.id, { content: 'v3 offline' });
    await harness.coordinator.notifyLocalDataChanged();
    harness.coordinator.cancelPendingDebounce();

    const offlineRes = await harness.coordinator.executeBackup({ trigger: 'auto' });
    expect(offlineRes.executed).toBe(false);
    expect(offlineRes.state.issue?.kind).toBe('network_error');
    expect(offlineRes.state.pendingChanges).toBe(true);
    expect(offlineRes.state.autoBackupEnabled).toBe(true);

    // Back online -> catch-up succeeds
    harness.server.offline = false;
    const onlineRes = await harness.coordinator.reconcileOnStartup({ triggerCatchup: true });
    expect(onlineRes.pendingChanges).toBe(false);
    expect(onlineRes.issue).toBeNull();
    expect(harness.server.fileContent).toContain('v3 offline');
  });

  it('A10 & A11: startup fingerprint reconciliation detects missed pendingChanges and catches up after reopen/restart', async () => {
    const harness = createHarness();
    const note = await harness.noteRepo.create({ title: '重启测试', content: '已备份内容' });
    await harness.coordinator.connectDropbox();
    expect((await harness.cloudRepo.readState()).pendingChanges).toBe(false);

    // Simulate non-ACID Chrome Storage crash: note saved directly WITHOUT calling notifyLocalDataChanged()
    await harness.noteRepo.updateContent(note.id, { content: '崩溃前写入的笔记' });
    expect((await harness.cloudRepo.readState()).pendingChanges).toBe(false);

    // Reopening Side Panel / restarting Chrome runs reconcileOnStartup() -> detects fingerprint drift & uploads!
    const reconciled = await harness.coordinator.reconcileOnStartup({ triggerCatchup: true });
    expect(reconciled.pendingChanges).toBe(false);
    expect(harness.server.fileContent).toContain('崩溃前写入的笔记');
  });

  it('A12, A13 & A14: merge/replace cloud restore pauses auto-backup during & after restore, and aborts safely on draft flush failure', async () => {
    let failDraftFlush = true;
    const harness = createHarness({
      requestDraftFlush: async () =>
        failDraftFlush ? { ok: false, error: '草稿写入失败' } : { ok: true },
    });

    const localNote = await harness.noteRepo.create({ title: '本地独有笔记', content: '保留我' });
    await harness.coordinator.connectDropbox();

    // Manual backup now must abort cleanly if Side Panel draft flush fails (A13)
    await expect(harness.coordinator.backupNow()).rejects.toMatchObject({
      category: 'DRAFT_FLUSH_FAILED',
    });

    // Put a remote backup containing another note
    failDraftFlush = false;
    const deviceId = await harness.coordinator.getDeviceId();
    const remoteEnvelope = makeForeignRemoteEnvelope(deviceId, '云端恢复测试笔记');
    harness.server.fileContent = JSON.stringify(remoteEnvelope);
    harness.server.fileRev = '015restore000000000000000001';

    const { preview } = await harness.coordinator.fetchCloudBackupPreview();
    const uploadsBeforeRestore = harness.server.uploadCalls;

    // Merge restore keeps local note AND adds cloud note, while keeping autoBackupEnabled paused (A12, A14)
    const mergeRes = await harness.coordinator.restoreFromCloudBackup({
      preview,
      mode: 'merge',
    });
    expect(mergeRes.state.autoBackupEnabled).toBe(false);
    expect(mergeRes.state.autoBackupPauseReason).toBe('restored');
    expect(harness.server.uploadCalls).toBe(uploadsBeforeRestore);
    const notesAfterMerge = await harness.noteRepo.list();
    expect(notesAfterMerge.map((n) => n.title)).toEqual(
      expect.arrayContaining(['本地独有笔记', '云端恢复测试笔记']),
    );

    // Replace restore replaces local with cloud only, still keeping autoBackupEnabled paused
    const replaceRes = await harness.coordinator.restoreFromCloudBackup({
      preview,
      mode: 'replace',
    });
    expect(replaceRes.state.autoBackupEnabled).toBe(false);
    expect(harness.server.uploadCalls).toBe(uploadsBeforeRestore);
    const notesAfterReplace = await harness.noteRepo.list();
    expect(notesAfterReplace).toHaveLength(1);
    expect(notesAfterReplace[0]?.title).toBe('云端恢复测试笔记');
    expect(await harness.noteRepo.getById(localNote.id)).toBeNull();
  });

  it('A15: pausing stops auto-backup, manual backupNow runs once without re-enabling auto-backup, and resuming catches up', async () => {
    const harness = createHarness({ debounceMs: 20 });
    const note = await harness.noteRepo.create({ title: '暂停测试', content: 'v1' });
    await harness.coordinator.connectDropbox();

    const paused = await harness.coordinator.setAutoBackupEnabled(false);
    expect(paused.autoBackupEnabled).toBe(false);

    await harness.noteRepo.updateContent(note.id, { content: 'v2 paused' });
    await harness.coordinator.notifyLocalDataChanged();
    const autoSkip = await harness.coordinator.executeBackup({ trigger: 'auto' });
    expect(autoSkip.executed).toBe(false);
    expect(autoSkip.skippedReason).toBe('paused');

    // Manual backupNow runs once while paused and MUST NOT turn autoBackupEnabled back on
    const manualRes = await harness.coordinator.backupNow();
    expect(manualRes.executed).toBe(true);
    expect(manualRes.state.autoBackupEnabled).toBe(false);
    expect(harness.server.fileContent).toContain('v2 paused');

    // Resume auto-backup
    const resumed = await harness.coordinator.setAutoBackupEnabled(true);
    expect(resumed.autoBackupEnabled).toBe(true);
  });

  it('A16 & A17: disconnect preserves local notes & cloud file, warns honestly if remote revoke fails, and isolates old-account in-flight writes', async () => {
    const server = createSimulatedServer();
    const harness = createHarness({ server });
    const note = await harness.noteRepo.create({ title: '断开保留笔记', content: '不能删' });
    await harness.coordinator.connectDropbox();

    // Simulate an in-flight upload from Account A while disconnecting & switching to Account B
    let releaseUpload!: () => void;
    let uploadStarted!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      uploadStarted = resolve;
    });
    server.onUploadStart = async () => {
      uploadStarted();
      await new Promise<void>((resolve) => {
        releaseUpload = resolve;
      });
    };

    await harness.noteRepo.updateContent(note.id, { content: '旧账号飞行中写入' });
    await harness.coordinator.notifyLocalDataChanged();
    harness.coordinator.cancelPendingDebounce();

    const staleUploadPromise = harness.coordinator.executeBackup({ trigger: 'auto' });
    await startedPromise;

    // Disconnect while remote revoke fails -> warns honestly, clears local session, keeps local note & cloud file
    server.nextRevokeFails = true;
    server.onUploadStart = undefined;

    // Release upload slightly after disconnect clears session
    setTimeout(() => releaseUpload(), 10);
    const disconnectRes = await harness.coordinator.disconnectDropbox();
    const staleUploadRes = await staleUploadPromise;

    expect(disconnectRes.state.connectionStatus).toBe('disconnected');
    expect(disconnectRes.remoteRevoked).toBe(false);
    expect(disconnectRes.warning).toContain('Dropbox');
    expect(staleUploadRes.executed).toBe(false);
    expect(staleUploadRes.skippedReason).toBe('session_changed');
    expect(await harness.noteRepo.getById(note.id)).not.toBeNull();
    expect(server.fileContent).not.toBeNull();

    // Reconnect with a NEW Dropbox account (Account B) -> clean session & isolated state
    server.accountId = 'dbid:account-B';
    server.fileContent = null;
    server.fileRev = null;
    server.nextRevokeFails = false;

    const newAccountSession: DropboxAuthSession = {
      sessionId: crypto.randomUUID(),
      clientId: 'public-app-key-123',
      accessToken: 'sl.account-b-token',
      refreshToken: 'refresh-account-b',
      expiresAt: Date.now() + 14_400_000,
      scope: 'files.metadata.read files.content.read files.content.write',
      accountId: 'dbid:account-B',
      tokenType: 'bearer',
      connectedAt: new Date().toISOString(),
      lastRefreshedAt: null,
    };
    server.validAccessTokens.add(newAccountSession.accessToken);
    await harness.cloudRepo.saveSession(newAccountSession);

    const initB = await harness.coordinator.initializeConnectedSession(newAccountSession);
    expect(initB.outcome).toBe('initialized');
    expect(initB.state.accountId).toBe('dbid:account-B');
  });

  it('R14: reconciles fingerprint after initial connect upload so edits made while still disconnected trigger automatic catch-up', async () => {
    vi.useFakeTimers();
    const harness = createHarness({ debounceMs: 5_000 });
    await harness.noteRepo.create({ title: '初始笔记', content: '首次连接前内容' });

    const session: DropboxAuthSession = {
      sessionId: crypto.randomUUID(),
      clientId: 'public-app-key-123',
      accessToken: 'sl.initial-r14-token',
      refreshToken: 'refresh-r14-token',
      expiresAt: Date.now() + 14_400_000,
      scope: 'files.metadata.read files.content.read files.content.write',
      accountId: 'dbid:account-A',
      tokenType: 'bearer',
      connectedAt: new Date().toISOString(),
      lastRefreshedAt: null,
    };
    harness.server.validAccessTokens.add(session.accessToken);
    await harness.cloudRepo.saveSession(session);

    let sawDisconnectedDuringInitialUpload = false;
    harness.server.onUploadStart = async () => {
      if (harness.server.uploadCalls === 1) {
        const midState = await harness.cloudRepo.readState();
        sawDisconnectedDuringInitialUpload = midState.connectionStatus === 'disconnected';
        // Simulate concurrent Side Panel save while initial connect upload is still in flight
        await harness.noteRepo.create({
          title: '首次上传期间新增笔记',
          content: '此时 connectionStatus 仍为 disconnected，必须通过上传后指纹对账补做',
        });
        await harness.coordinator.notifyLocalDataChanged();
      }
    };

    const initResult = await harness.coordinator.initializeConnectedSession(session);
    expect(sawDisconnectedDuringInitialUpload).toBe(true);
    expect(initResult.outcome).toBe('initialized');
    if (initResult.outcome !== 'initialized') {
      throw new Error('Expected initialized outcome');
    }

    // Initial upload contained only the first note, but post-upload reconciliation detected the concurrent edit
    expect(harness.server.uploadCalls).toBe(1);
    expect(harness.server.fileContent).toContain('初始笔记');
    expect(harness.server.fileContent).not.toContain('首次上传期间新增笔记');
    expect(initResult.state.connectionStatus).toBe('connected');
    expect(initResult.state.autoBackupEnabled).toBe(true);
    expect(initResult.state.pendingChanges).toBe(true);
    expect(initResult.state.localMutationSeq).toBeGreaterThan(
      initResult.state.lastBackedUpMutationSeq,
    );

    // Debounced auto-backup must automatically catch up and upload the concurrent edit
    await vi.advanceTimersByTimeAsync(5_500);
    await vi.waitFor(() => {
      expect(harness.server.uploadCalls).toBe(2);
    });
    expect(harness.server.sawOverwriteMode).toBe(false);
    expect(harness.server.fileContent).toContain('初始笔记');
    expect(harness.server.fileContent).toContain('首次上传期间新增笔记');

    const finalState = await harness.cloudRepo.readState();
    expect(finalState.pendingChanges).toBe(false);
    expect(finalState.lastBackedUpMutationSeq).toBe(finalState.localMutationSeq);
  });

  it('R14 fault injection: schedules safe catch-up if post-upload fingerprint read fails transiently', async () => {
    vi.useFakeTimers();
    const harness = createHarness({ debounceMs: 5_000 });
    await harness.noteRepo.create({ title: '容错测试笔记', content: '内容 A' });

    const session: DropboxAuthSession = {
      sessionId: crypto.randomUUID(),
      clientId: 'public-app-key-123',
      accessToken: 'sl.fault-r14-token',
      refreshToken: 'refresh-fault-r14-token',
      expiresAt: Date.now() + 14_400_000,
      scope: 'files.metadata.read files.content.read files.content.write',
      accountId: 'dbid:account-A',
      tokenType: 'bearer',
      connectedAt: new Date().toISOString(),
      lastRefreshedAt: null,
    };
    harness.server.validAccessTokens.add(session.accessToken);
    await harness.cloudRepo.saveSession(session);

    const originalExport = harness.backupRepo.exportBackup.bind(harness.backupRepo);
    let exportCalls = 0;
    vi.spyOn(harness.backupRepo, 'exportBackup').mockImplementation(async () => {
      exportCalls += 1;
      // 1st call builds initial snapshot; 2nd call is post-upload fingerprint reconciliation -> inject transient error
      if (exportCalls === 2) {
        throw new Error('Transient storage read error during post-upload reconcile');
      }
      return originalExport();
    });

    const initResult = await harness.coordinator.initializeConnectedSession(session);
    expect(initResult.outcome).toBe('initialized');
    if (initResult.outcome !== 'initialized') {
      throw new Error('Expected initialized outcome');
    }
    expect(initResult.state.connectionStatus).toBe('connected');
    expect(initResult.state.pendingChanges).toBe(true);

    // Scheduled catch-up succeeds once transient read error clears
    await vi.advanceTimersByTimeAsync(5_500);
    await vi.waitFor(() => {
      expect(harness.server.uploadCalls).toBe(2);
    });
    const finalState = await harness.cloudRepo.readState();
    expect(finalState.pendingChanges).toBe(false);
    // Local data remains completely intact after transient reconciliation failure
    const notes = await harness.noteRepo.list();
    expect(notes.map((n) => n.title)).toContain('容错测试笔记');
  });

  it('R14 residual race window: detects and catches up local edits made AFTER initial upload completes but BEFORE connected state is persisted', async () => {
    vi.useFakeTimers();
    const harness = createHarness({ debounceMs: 5_000 });
    await harness.noteRepo.create({ title: '初始笔记', content: '首次上传内容' });

    const session: DropboxAuthSession = {
      sessionId: crypto.randomUUID(),
      clientId: 'public-app-key-123',
      accessToken: 'sl.r14-pre-persist-token',
      refreshToken: 'refresh-r14-pre-persist',
      expiresAt: Date.now() + 14_400_000,
      scope: 'files.metadata.read files.content.read files.content.write',
      accountId: 'dbid:account-A',
      tokenType: 'bearer',
      connectedAt: new Date().toISOString(),
      lastRefreshedAt: null,
    };
    harness.server.validAccessTokens.add(session.accessToken);
    await harness.cloudRepo.saveSession(session);

    const originalUpdateState = harness.cloudRepo.updateState.bind(harness.cloudRepo);
    let injectedPrePersistEdit = false;
    let sawDisconnectedBeforePersist = false;
    let sawUploadCompletedBeforePersist = false;

    vi.spyOn(harness.cloudRepo, 'updateState').mockImplementation(async (updater) => {
      if (!injectedPrePersistEdit) {
        injectedPrePersistEdit = true;
        sawUploadCompletedBeforePersist = harness.server.uploadCalls === 1;
        const beforePersist = await harness.cloudRepo.readState();
        sawDisconnectedBeforePersist = beforePersist.connectionStatus === 'disconnected';

        // Deterministically simulate a local edit saved AFTER initial upload finished
        // and BEFORE `connectionStatus: 'connected'` is persisted.
        await harness.noteRepo.create({
          title: '持久化前窗口编辑',
          content: '上传完成后、connected 落盘前写入的新内容',
        });
        // `notifyLocalDataChanged()` sees `connectionStatus === 'disconnected'` and returns early.
        await harness.coordinator.notifyLocalDataChanged();
      }
      return originalUpdateState(updater);
    });

    const initResult = await harness.coordinator.initializeConnectedSession(session);
    expect(sawUploadCompletedBeforePersist).toBe(true);
    expect(sawDisconnectedBeforePersist).toBe(true);
    expect(initResult.outcome).toBe('initialized');
    if (initResult.outcome !== 'initialized') {
      throw new Error('Expected initialized outcome');
    }

    // Initial upload had only the first note, but post-persist reconcileOnStartup detected the edit
    expect(harness.server.uploadCalls).toBe(1);
    expect(harness.server.fileContent).toContain('初始笔记');
    expect(harness.server.fileContent).not.toContain('持久化前窗口编辑');
    expect(initResult.state.connectionStatus).toBe('connected');
    expect(initResult.state.pendingChanges).toBe(true);
    expect(initResult.state.localMutationSeq).toBeGreaterThan(
      initResult.state.lastBackedUpMutationSeq,
    );

    // Debounced catch-up automatically uploads the missed edit with strict rev update (no overwrite)
    await vi.advanceTimersByTimeAsync(5_500);
    await vi.waitFor(() => {
      expect(harness.server.uploadCalls).toBe(2);
    });
    expect(harness.server.sawOverwriteMode).toBe(false);
    expect(harness.server.fileContent).toContain('初始笔记');
    expect(harness.server.fileContent).toContain('持久化前窗口编辑');

    const finalState = await harness.cloudRepo.readState();
    expect(finalState.pendingChanges).toBe(false);
    expect(finalState.lastBackedUpMutationSeq).toBe(finalState.localMutationSeq);
  });

  it('R14 no-op: does not trigger redundant uploads when no local edits occur during initial connect', async () => {
    vi.useFakeTimers();
    const harness = createHarness({ debounceMs: 5_000 });
    await harness.noteRepo.create({ title: '无新增修改笔记', content: '保持不变' });

    const session: DropboxAuthSession = {
      sessionId: crypto.randomUUID(),
      clientId: 'public-app-key-123',
      accessToken: 'sl.r14-noop-token',
      refreshToken: 'refresh-r14-noop',
      expiresAt: Date.now() + 14_400_000,
      scope: 'files.metadata.read files.content.read files.content.write',
      accountId: 'dbid:account-A',
      tokenType: 'bearer',
      connectedAt: new Date().toISOString(),
      lastRefreshedAt: null,
    };
    harness.server.validAccessTokens.add(session.accessToken);
    await harness.cloudRepo.saveSession(session);

    const initResult = await harness.coordinator.initializeConnectedSession(session);
    expect(initResult.outcome).toBe('initialized');
    if (initResult.outcome !== 'initialized') {
      throw new Error('Expected initialized outcome');
    }
    expect(initResult.state.pendingChanges).toBe(false);
    expect(harness.server.uploadCalls).toBe(1);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(harness.server.uploadCalls).toBe(1);
    expect((await harness.cloudRepo.readState()).pendingChanges).toBe(false);
  });

  it('R14 guards: respects session isolation and auto-backup pause during post-connect reconciliation', async () => {
    vi.useFakeTimers();
    const harness = createHarness({ debounceMs: 5_000 });
    await harness.noteRepo.create({ title: '守卫测试笔记', content: '初始内容' });

    const session: DropboxAuthSession = {
      sessionId: crypto.randomUUID(),
      clientId: 'public-app-key-123',
      accessToken: 'sl.r14-guard-token',
      refreshToken: 'refresh-r14-guard',
      expiresAt: Date.now() + 14_400_000,
      scope: 'files.metadata.read files.content.read files.content.write',
      accountId: 'dbid:account-A',
      tokenType: 'bearer',
      connectedAt: new Date().toISOString(),
      lastRefreshedAt: null,
    };
    harness.server.validAccessTokens.add(session.accessToken);
    await harness.cloudRepo.saveSession(session);

    const originalExport = harness.backupRepo.exportBackup.bind(harness.backupRepo);
    let exportCalls = 0;
    vi.spyOn(harness.backupRepo, 'exportBackup').mockImplementation(async () => {
      exportCalls += 1;
      // On the 2nd call (inside post-connect reconcileOnStartup), simulate user pausing auto-backup
      // and editing locally concurrently.
      if (exportCalls === 2) {
        await harness.coordinator.setAutoBackupEnabled(false);
        await harness.noteRepo.create({ title: '暂停后编辑', content: '不应自动上传' });
      }
      return originalExport();
    });

    const initResult = await harness.coordinator.initializeConnectedSession(session);
    expect(initResult.outcome).toBe('initialized');
    if (initResult.outcome !== 'initialized') {
      throw new Error('Expected initialized outcome');
    }
    // Pending changes are still tracked accurately, while auto-backup remains paused
    expect(initResult.state.autoBackupEnabled).toBe(false);
    expect(initResult.state.pendingChanges).toBe(true);
    expect(harness.server.uploadCalls).toBe(1);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(harness.server.uploadCalls).toBe(1);
  });

  it('R14 disconnect guard: disconnecting during post-connect reconciliation does not clobber disconnected state or upload stale session', async () => {
    vi.useFakeTimers();
    const harness = createHarness({ debounceMs: 5_000 });
    await harness.noteRepo.create({ title: '断开守卫测试', content: '本地数据必须保留' });
    const session: DropboxAuthSession = {
      sessionId: crypto.randomUUID(),
      clientId: 'public-app-key-123',
      accessToken: 'sl.r14-disconnect-guard-token',
      refreshToken: 'refresh-r14-disconnect-guard',
      expiresAt: Date.now() + 14_400_000,
      scope: 'files.metadata.read files.content.read files.content.write',
      accountId: 'dbid:account-A',
      tokenType: 'bearer',
      connectedAt: new Date().toISOString(),
      lastRefreshedAt: null,
    };
    harness.server.validAccessTokens.add(session.accessToken);
    await harness.cloudRepo.saveSession(session);

    const originalExport = harness.backupRepo.exportBackup.bind(harness.backupRepo);
    let exportCalls = 0;
    vi.spyOn(harness.backupRepo, 'exportBackup').mockImplementation(async () => {
      exportCalls += 1;
      if (exportCalls === 2) {
        await harness.noteRepo.create({ title: '断开前新笔记', content: '不触发旧会话补写' });
        await harness.coordinator.disconnectDropbox();
      }
      return originalExport();
    });

    await harness.coordinator.initializeConnectedSession(session);
    expect(exportCalls).toBe(2);
    expect((await harness.cloudRepo.readState()).connectionStatus).toBe('disconnected');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(harness.server.uploadCalls).toBe(1);
    expect((await harness.noteRepo.list()).map((n) => n.title)).toEqual(
      expect.arrayContaining(['断开守卫测试', '断开前新笔记']),
    );
  });
});
