import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { DropboxApiClient } from '@/features/dropboxSpike/dropboxApiClient';
import {
  DropboxSpikeService,
  type IdentityBridge,
} from '@/features/dropboxSpike/dropboxSpikeService';
import {
  buildDropboxAuthorizeUrl,
  deriveCodeChallengeS256,
  encodeDropboxApiArgHeader,
  generateCodeVerifier,
  generateOAuthState,
  parseOAuthCallbackUrl,
  redactSensitiveText,
} from '@/features/dropboxSpike/pkce';
import { createDropboxSpikeStorage } from '@/features/dropboxSpike/storage';
import {
  DROPBOX_API_BASE_URL,
  DROPBOX_CONTENT_BASE_URL,
  DROPBOX_MINIMAL_SCOPES,
  DROPBOX_OAUTH_TOKEN_URL,
  DROPBOX_SPIKE_FILE_PATH,
  DropboxSpikeError,
} from '@/features/dropboxSpike/types';
import { backupRepository } from '@/repositories/backupRepository';
import { noteRepository } from '@/repositories/noteRepository';

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
  });
}

function createFakeMetadata(rev: string, size: number) {
  return {
    '.tag': 'file',
    id: 'id:spike-probe-file',
    name: 'sidememo-probe.json',
    path_lower: DROPBOX_SPIKE_FILE_PATH,
    path_display: DROPBOX_SPIKE_FILE_PATH,
    rev,
    size,
    server_modified: '2026-12-20T12:00:00Z',
    content_hash: `hash-${rev}`,
  };
}

interface MockDropboxServerState {
  folderExists: boolean;
  fileContent: string | null;
  fileRev: string | null;
  revCounter: number;
  validAccessTokens: Set<string>;
  revokedRefreshTokens: Set<string>;
  tokenExchangeBodies: string[];
  refreshCalls: number;
  revokeCalls: number;
  uploadModes: unknown[];
}

function createStatefulMockDropboxFetch() {
  const state: MockDropboxServerState = {
    folderExists: false,
    fileContent: null,
    fileRev: null,
    revCounter: 0,
    validAccessTokens: new Set<string>(),
    revokedRefreshTokens: new Set<string>(),
    tokenExchangeBodies: [],
    refreshCalls: 0,
    revokeCalls: 0,
    uploadModes: [],
  };

  const fetchFn: typeof fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);

    if (url === DROPBOX_OAUTH_TOKEN_URL) {
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      state.tokenExchangeBodies.push(bodyStr);
      const params = new URLSearchParams(bodyStr);
      expect(params.has('client_secret')).toBe(false);

      const grantType = params.get('grant_type');
      if (grantType === 'authorization_code') {
        expect(params.get('code_verifier')).toBeTruthy();
        const accessToken = 'sl.access-initial-secret-token-12345';
        const refreshToken = 'refresh-secret-token-98765';
        state.validAccessTokens.add(accessToken);
        return jsonResponse({
          access_token: accessToken,
          refresh_token: refreshToken,
          token_type: 'bearer',
          expires_in: 14400,
          scope: DROPBOX_MINIMAL_SCOPES.join(' '),
          account_id: 'dbid:AAA_test_account',
        });
      }

      if (grantType === 'refresh_token') {
        state.refreshCalls += 1;
        const refreshToken = params.get('refresh_token') ?? '';
        if (state.revokedRefreshTokens.has(refreshToken)) {
          return jsonResponse(
            {
              error: 'invalid_grant',
              error_description: 'refresh token is invalid or revoked',
            },
            400,
          );
        }
        const nextAccess = `sl.access-refreshed-${state.refreshCalls}-secret`;
        state.validAccessTokens.add(nextAccess);
        // Simulate real Dropbox: refresh response omits refresh_token
        return jsonResponse({
          access_token: nextAccess,
          token_type: 'bearer',
          expires_in: 14400,
        });
      }

      return jsonResponse({ error: 'unsupported_grant_type' }, 400);
    }

    const authHeader = headers.get('Authorization') ?? '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length) : '';
    if (!state.validAccessTokens.has(bearerToken)) {
      return jsonResponse(
        {
          error_summary: 'expired_access_token/.',
          error: { '.tag': 'expired_access_token' },
        },
        401,
      );
    }

    if (url === `${DROPBOX_API_BASE_URL}/auth/token/revoke`) {
      state.revokeCalls += 1;
      state.validAccessTokens.delete(bearerToken);
      return new Response('null', { status: 200 });
    }

    if (url === `${DROPBOX_API_BASE_URL}/files/create_folder_v2`) {
      if (state.folderExists) {
        return jsonResponse(
          {
            error_summary: 'path/conflict/folder/.',
            error: {
              '.tag': 'path',
              path: { '.tag': 'conflict', conflict: { '.tag': 'folder' } },
            },
          },
          409,
        );
      }
      state.folderExists = true;
      return jsonResponse({
        metadata: {
          name: 'spike',
          path_lower: '/spike',
          path_display: '/spike',
          id: 'id:spike-folder',
        },
      });
    }

    if (url === `${DROPBOX_API_BASE_URL}/files/get_metadata`) {
      if (state.fileContent === null || state.fileRev === null) {
        return jsonResponse(
          {
            error_summary: 'path/not_found/.',
            error: {
              '.tag': 'path',
              path: { '.tag': 'not_found' },
            },
          },
          409,
        );
      }
      return jsonResponse(createFakeMetadata(state.fileRev, state.fileContent.length));
    }

    if (url === `${DROPBOX_CONTENT_BASE_URL}/files/upload`) {
      const apiArgRaw = headers.get('Dropbox-API-Arg');
      expect(apiArgRaw).toBeTruthy();
      const apiArg = JSON.parse(apiArgRaw!) as {
        path: string;
        mode: unknown;
        autorename: boolean;
        strict_conflict: boolean;
      };
      expect(apiArg.path).toBe(DROPBOX_SPIKE_FILE_PATH);
      expect(apiArg.autorename).toBe(false);
      expect(apiArg.strict_conflict).toBe(true);
      expect(apiArg.mode).not.toBe('overwrite');
      state.uploadModes.push(apiArg.mode);

      if (apiArg.mode === 'add') {
        if (state.fileContent !== null) {
          return jsonResponse(
            {
              error_summary: 'path/conflict/file/',
              error: {
                '.tag': 'path',
                reason: { '.tag': 'conflict', conflict: { '.tag': 'file' } },
              },
            },
            409,
          );
        }
      } else if (
        typeof apiArg.mode === 'object' &&
        apiArg.mode !== null &&
        (apiArg.mode as { '.tag'?: string })['.tag'] === 'update'
      ) {
        const expectedRev = (apiArg.mode as { update: string }).update;
        if (state.fileRev !== expectedRev) {
          return jsonResponse(
            {
              error_summary: 'path/conflict/file/',
              error: {
                '.tag': 'path',
                reason: { '.tag': 'conflict', conflict: { '.tag': 'file' } },
              },
            },
            409,
          );
        }
      }

      const content = typeof init?.body === 'string' ? init.body : '';
      state.revCounter += 1;
      state.fileContent = content;
      state.fileRev = `015f000000000000000000000000000${state.revCounter}`;
      return jsonResponse(createFakeMetadata(state.fileRev, content.length));
    }

    if (url === `${DROPBOX_CONTENT_BASE_URL}/files/download`) {
      if (state.fileContent === null || state.fileRev === null) {
        return jsonResponse(
          {
            error_summary: 'path/not_found/.',
            error: {
              '.tag': 'path',
              path: { '.tag': 'not_found' },
            },
          },
          409,
        );
      }
      const meta = createFakeMetadata(state.fileRev, state.fileContent.length);
      return new Response(state.fileContent, {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Dropbox-API-Result': JSON.stringify(meta),
        },
      });
    }

    if (url === `${DROPBOX_API_BASE_URL}/files/delete_v2`) {
      if (state.fileContent === null || state.fileRev === null) {
        return jsonResponse(
          {
            error_summary: 'path_lookup/not_found/.',
            error: {
              '.tag': 'path_lookup',
              path_lookup: { '.tag': 'not_found' },
            },
          },
          409,
        );
      }
      const deletedMeta = createFakeMetadata(state.fileRev, state.fileContent.length);
      state.fileContent = null;
      state.fileRev = null;
      return jsonResponse({ metadata: deletedMeta });
    }

    return jsonResponse({ error_summary: `unexpected_url:${url}` }, 404);
  });

  return { fetchFn, state };
}

function createMockIdentityBridge(overrides: Partial<IdentityBridge> = {}): IdentityBridge {
  const redirectUri = 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/';
  return {
    getExtensionId: () => 'abcdefghijklmnopabcdefghijklmnop',
    hasIdentityPermission: vi.fn(async () => true),
    requestIdentityPermission: vi.fn(async () => true),
    getRedirectUrl: () => redirectUri,
    launchWebAuthFlow: vi.fn(async (authorizeUrl: string) => {
      const parsed = new URL(authorizeUrl);
      const state = parsed.searchParams.get('state') ?? '';
      return `${redirectUri}?code=auth-code-secret-xyz&state=${encodeURIComponent(state)}`;
    }),
    ...overrides,
  };
}

describe('Dropbox Spike PKCE, URL, Encoding & Redaction helpers', () => {
  it('computes RFC 7636 S256 PKCE code challenge accurately and builds minimal-scope offline OAuth URL', async () => {
    const verifier = generateCodeVerifier();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier.length).toBeLessThanOrEqual(128);
    expect(verifier).toMatch(/^[A-Za-z0-9\-._~]+$/);

    // Official RFC 7636 Appendix B test vector
    const rfcChallenge = await deriveCodeChallengeS256(
      'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
    );
    expect(rfcChallenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');

    const state = generateOAuthState();
    const authUrl = buildDropboxAuthorizeUrl({
      appKey: 'dropbox-test-app-key',
      redirectUri: 'https://testext.chromiumapp.org/',
      codeChallenge: rfcChallenge,
      state,
    });
    const parsed = new URL(authUrl);
    expect(parsed.origin).toBe('https://www.dropbox.com');
    expect(parsed.pathname).toBe('/oauth2/authorize');
    expect(parsed.searchParams.get('client_id')).toBe('dropbox-test-app-key');
    expect(parsed.searchParams.get('response_type')).toBe('code');
    expect(parsed.searchParams.get('token_access_type')).toBe('offline');
    expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
    expect(parsed.searchParams.get('code_challenge')).toBe(rfcChallenge);
    expect(parsed.searchParams.get('state')).toBe(state);
    expect(parsed.searchParams.get('scope')).toBe(
      'files.metadata.read files.content.read files.content.write',
    );
    expect(parsed.searchParams.has('client_secret')).toBe(false);
    expect(parsed.searchParams.get('scope')).not.toContain('files.metadata.write');
    expect(parsed.searchParams.get('scope')).not.toContain('account_info.read');
  });

  it('validates OAuth callback state and rejects CSRF state mismatch or user denial', () => {
    const valid = parseOAuthCallbackUrl(
      'https://ext.chromiumapp.org/?code=abc123&state=expected-state',
      'expected-state',
    );
    expect(valid).toEqual({ code: 'abc123', state: 'expected-state' });

    expect(() =>
      parseOAuthCallbackUrl(
        'https://ext.chromiumapp.org/?code=abc123&state=tampered-state',
        'expected-state',
      ),
    ).toThrowError(DropboxSpikeError);

    try {
      parseOAuthCallbackUrl(
        'https://ext.chromiumapp.org/?error=access_denied&state=expected-state',
        'expected-state',
      );
    } catch (error) {
      expect(error).toBeInstanceOf(DropboxSpikeError);
      expect((error as DropboxSpikeError).category).toBe('AUTH_DENIED');
    }
  });

  it('encodes non-ASCII Dropbox-API-Arg paths as HTTP-header-safe ASCII JSON and redacts secrets', () => {
    const encoded = encodeDropboxApiArgHeader({ path: '/spike/测试笔记.json' });
    expect(/^[\x20-\x7e]+$/.test(encoded)).toBe(true);
    expect(JSON.parse(encoded)).toEqual({ path: '/spike/测试笔记.json' });

    const redacted = redactSensitiveText(
      'Authorization: Bearer sl.abc1234567890 refresh_token=my-refresh-secret code_verifier=verif123',
      ['my-refresh-secret'],
    );
    expect(redacted).not.toContain('sl.abc1234567890');
    expect(redacted).not.toContain('my-refresh-secret');
    expect(redacted).not.toContain('verif123');
    expect(redacted).toContain('[REDACTED]');
  });
});

describe('DropboxSpikeService & DropboxApiClient end-to-end verification (V01–V16)', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('connects via PKCE without client_secret, performs CRUD + rev conflict detection + delete, and leaks zero tokens (V01-V07, V16)', async () => {
    const storage = createDropboxSpikeStorage();
    const { fetchFn, state } = createStatefulMockDropboxFetch();
    let currentTime = Date.parse('2026-12-20T12:00:00.000Z');
    const apiClient = new DropboxApiClient({
      storage,
      fetchFn,
      sleepFn: async () => undefined,
      nowFn: () => currentTime,
    });
    const identityBridge = createMockIdentityBridge({
      hasIdentityPermission: vi.fn(async () => false),
      requestIdentityPermission: vi.fn(async () => true),
    });
    const service = new DropboxSpikeService({
      storage,
      apiClient,
      identityBridge,
      nowFn: () => {
        currentTime += 5;
        return currentTime;
      },
    });

    // Seed a real local note to ensure spike never uploads it & backup export never leaks tokens
    await noteRepository.create({ title: '真实私密笔记', content: '不应被上传到 Dropbox Spike' });

    // 1. Connect (V01, V02, V03)
    const connectRes = await service.connect('test-app-key-123');
    expect(connectRes.status.connected).toBe(true);
    expect(connectRes.status.hasRefreshToken).toBe(true);
    expect(identityBridge.requestIdentityPermission).toHaveBeenCalledTimes(1);
    expect(state.tokenExchangeBodies[0]).toContain('grant_type=authorization_code');
    expect(state.tokenExchangeBodies[0]).toContain('code_verifier=');
    expect(state.tokenExchangeBodies[0]).not.toContain('client_secret');

    // 2. Create synthetic probe file & verify read-back (V04, V05)
    const createRes = await service.createProbeFile();
    expect(createRes.httpStatus).toBe(200);
    expect(createRes.rev).toBeTruthy();
    expect(createRes.data?.document.synthetic).toBe(true);
    expect(createRes.data?.document.revision).toBe(1);
    expect(state.fileContent).not.toContain('真实私密笔记');

    // 3. Read probe file (V05)
    const readRes = await service.readProbeFile();
    expect(readRes.rev).toBe(createRes.rev);
    expect(readRes.data?.document.revision).toBe(1);

    // 4. Update probe file using WriteMode.update(rev) (V06)
    const updateRes = await service.updateProbeFile();
    expect(updateRes.rev).not.toBe(createRes.rev);
    expect(updateRes.data?.document.revision).toBe(2);

    // 5. Verify conditional write conflict: A succeeds (rev1 -> rev2), B stale rev1 returns HTTP 409 CONFLICT, A preserved (V07)
    const conflictRes = await service.verifyConflict();
    expect(conflictRes.data?.initialRev).toBe(updateRes.rev);
    expect(conflictRes.data?.writerARev).not.toBe(updateRes.rev);
    expect(conflictRes.data?.writerBStatus).toBe(409);
    expect(conflictRes.data?.writerBErrorCategory).toBe('CONFLICT');
    expect(conflictRes.data?.readbackRev).toBe(conflictRes.data?.writerARev);
    expect(conflictRes.data?.readbackWriter).toBe('conflict-writer-A');
    expect(conflictRes.data?.contentPreserved).toBe(true);
    expect(state.uploadModes).not.toContain('overwrite');

    // 6. Explicit delete probe file (V05)
    const deleteRes = await service.deleteProbeFile();
    expect(deleteRes.httpStatus).toBe(200);
    expect(deleteRes.status.lastRev).toBeNull();
    expect(state.fileContent).toBeNull();

    // 7. Token leakage audit (V16)
    const publicStatusStr = JSON.stringify(await service.getStatus());
    const logsStr = JSON.stringify(await service.getLogs());
    const backupJson = JSON.stringify(await backupRepository.exportBackup());
    const syncStorage = await fakeBrowser.storage.sync.get(null);

    for (const secret of [
      'sl.access-initial-secret-token-12345',
      'refresh-secret-token-98765',
      'auth-code-secret-xyz',
    ]) {
      expect(publicStatusStr).not.toContain(secret);
      expect(logsStr).not.toContain(secret);
      expect(backupJson).not.toContain(secret);
      expect(JSON.stringify(syncStorage)).not.toContain(secret);
    }
    expect(Object.keys(syncStorage)).toEqual([]);
  });

  it('enforces singleflight concurrency on simultaneous expired/401 token refreshes (V08, V09)', async () => {
    const storage = createDropboxSpikeStorage();
    const { fetchFn, state } = createStatefulMockDropboxFetch();
    const baseTime = Date.parse('2026-12-20T12:00:00.000Z');
    let nowMs = baseTime;

    await storage.saveConfig({ appKey: 'test-app-key-singleflight' });
    await storage.saveSession({
      accessToken: 'sl.expired-token-00001',
      refreshToken: 'refresh-secret-singleflight',
      // Already expired
      expiresAt: baseTime - 5_000,
      scope: DROPBOX_MINIMAL_SCOPES.join(' '),
      accountId: 'dbid:singleflight',
      tokenType: 'bearer',
      connectedAt: new Date(baseTime - 20_000_000).toISOString(),
      lastRefreshedAt: null,
    });

    const apiClient = new DropboxApiClient({
      storage,
      fetchFn,
      sleepFn: async () => undefined,
      nowFn: () => nowMs,
    });

    // Fire 5 concurrent metadata requests while access token is expired
    const results = await Promise.all([
      apiClient.getMetadata(DROPBOX_SPIKE_FILE_PATH),
      apiClient.getMetadata(DROPBOX_SPIKE_FILE_PATH),
      apiClient.getMetadata(DROPBOX_SPIKE_FILE_PATH),
      apiClient.getMetadata(DROPBOX_SPIKE_FILE_PATH),
      apiClient.getMetadata(DROPBOX_SPIKE_FILE_PATH),
    ]);

    expect(results).toHaveLength(5);
    expect(results.every((r) => r.exists === false)).toBe(true);
    // CRITICAL (V09): Singleflight ensures ONLY ONE refresh request was ever issued!
    expect(state.refreshCalls).toBe(1);

    const updatedSession = await storage.readSession();
    expect(updatedSession?.accessToken).toBe('sl.access-refreshed-1-secret');
    expect(updatedSession?.refreshToken).toBe('refresh-secret-singleflight');
    expect(updatedSession?.expiresAt).toBeGreaterThan(nowMs);

    // Also test reactive 401 refresh: invalidate current access token server-side
    state.validAccessTokens.clear();
    nowMs += 1_000;
    const reactiveResults = await Promise.all([
      apiClient.getMetadata(DROPBOX_SPIKE_FILE_PATH),
      apiClient.getMetadata(DROPBOX_SPIKE_FILE_PATH),
      apiClient.getMetadata(DROPBOX_SPIKE_FILE_PATH),
    ]);
    expect(reactiveResults).toHaveLength(3);
    expect(state.refreshCalls).toBe(2);
  });

  it('handles user cancellation, revoked refresh token, offline recovery, and 429 bounded retries (V12, V13, V14, V15)', async () => {
    const storage = createDropboxSpikeStorage();
    const { fetchFn, state } = createStatefulMockDropboxFetch();
    const sleepCalls: number[] = [];

    // 1. User cancels OAuth popup (V13)
    const cancelledBridge = createMockIdentityBridge({
      launchWebAuthFlow: vi.fn(async () => {
        throw new Error('The user did not approve access.');
      }),
    });
    const cancelService = new DropboxSpikeService({
      storage,
      apiClient: new DropboxApiClient({ storage, fetchFn }),
      identityBridge: cancelledBridge,
    });
    await expect(cancelService.connect('app-key-cancel')).rejects.toMatchObject({
      category: 'AUTH_CANCELLED',
    });
    expect(await storage.readSession()).toBeNull();

    // 2. Network offline preserves local credentials & recovers when online (V12)
    await storage.saveConfig({ appKey: 'app-key-net' });
    const liveToken = 'sl.live-network-token';
    state.validAccessTokens.add(liveToken);
    await storage.saveSession({
      accessToken: liveToken,
      refreshToken: 'refresh-network-token',
      expiresAt: Date.now() + 3_600_000,
      scope: DROPBOX_MINIMAL_SCOPES.join(' '),
      accountId: 'dbid:net',
      tokenType: 'bearer',
      connectedAt: new Date().toISOString(),
      lastRefreshedAt: null,
    });

    let offline = true;
    let rateLimitHits = 0;
    const flakyFetch: typeof fetch = vi.fn(async (input, init) => {
      if (offline) {
        throw new TypeError('Failed to fetch');
      }
      if (rateLimitHits < 2) {
        rateLimitHits += 1;
        return jsonResponse(
          {
            error_summary: 'too_many_requests/.',
            error: { '.tag': 'too_many_requests', retry_after: 1 },
          },
          429,
          { 'Retry-After': '1' },
        );
      }
      return fetchFn(input, init);
    });

    const resilientClient = new DropboxApiClient({
      storage,
      fetchFn: flakyFetch,
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
      },
      max429Retries: 2,
    });
    const resilientService = new DropboxSpikeService({
      storage,
      apiClient: resilientClient,
      identityBridge: createMockIdentityBridge(),
    });

    // While offline -> NETWORK_ERROR and session stays intact
    await expect(resilientService.readProbeFile()).rejects.toMatchObject({
      category: 'NETWORK_ERROR',
    });
    expect(await storage.readSession()).not.toBeNull();

    // Back online -> hits 2x HTTP 429, retries with Retry-After, then succeeds on attempt 3 (V15)
    offline = false;
    const metaAfterRecovery = await resilientClient.getMetadata(DROPBOX_SPIKE_FILE_PATH);
    expect(metaAfterRecovery.exists).toBe(false);
    expect(metaAfterRecovery.retries).toBe(2);
    expect(sleepCalls).toEqual([1000, 1000]);

    // Exhausting retries on persistent 429 fails fast with RATE_LIMITED
    const always429Client = new DropboxApiClient({
      storage,
      fetchFn: vi.fn(async () =>
        jsonResponse(
          {
            error_summary: 'too_many_write_operations/.',
            error: { '.tag': 'too_many_write_operations', retry_after: 2 },
          },
          429,
        ),
      ),
      sleepFn: async () => undefined,
      max429Retries: 2,
    });
    await expect(always429Client.getMetadata(DROPBOX_SPIKE_FILE_PATH)).rejects.toMatchObject({
      category: 'RATE_LIMITED',
      httpStatus: 429,
    });

    // 3. Revoked refresh token clears local session & classifies TOKEN_REVOKED (V14)
    state.revokedRefreshTokens.add('refresh-network-token');
    await expect(resilientService.forceRefreshToken()).rejects.toMatchObject({
      category: 'TOKEN_REVOKED',
    });
    expect(await storage.readSession()).toBeNull();

    // 4. Explicit user disconnect revokes remote token & clears local storage (V14)
    const tokenForDisconnect = 'sl.disconnect-token-abc';
    state.validAccessTokens.add(tokenForDisconnect);
    await storage.saveSession({
      accessToken: tokenForDisconnect,
      refreshToken: 'refresh-disconnect-abc',
      expiresAt: Date.now() + 3_600_000,
      scope: DROPBOX_MINIMAL_SCOPES.join(' '),
      accountId: 'dbid:disc',
      tokenType: 'bearer',
      connectedAt: new Date().toISOString(),
      lastRefreshedAt: null,
    });
    const disconnectService = new DropboxSpikeService({
      storage,
      apiClient: new DropboxApiClient({ storage, fetchFn }),
      identityBridge: createMockIdentityBridge(),
    });
    const discRes = await disconnectService.disconnect();
    expect(discRes.status.connected).toBe(false);
    expect(discRes.data?.remoteRevoked).toBe(true);
    expect(state.revokeCalls).toBe(1);
    expect(await storage.readSession()).toBeNull();
  });
});
