import { describe, expect, it } from 'vitest';
import {
  buildDropboxAuthorizeUrl,
  deriveCodeChallengeS256,
  encodeDropboxApiArgHeader,
  generateCodeVerifier,
  generateOAuthState,
  parseOAuthCallbackUrl,
  redactSensitiveText,
} from '@/features/cloudBackup/pkce';
import {
  buildCloudBackupEnvelope,
  computePayloadFingerprint,
  parseAndValidateCloudBackup,
} from '@/features/cloudBackup/snapshotUtils';
import {
  CLOUD_BACKUP_FILE_PATH,
  CloudBackupError,
  createDefaultCloudBackupState,
  deriveSidePanelCloudStatus,
  DROPBOX_MINIMAL_SCOPES,
  type DropboxFileMetadata,
} from '@/schemas/cloudBackup';
import { SCHEMA_VERSION, type BackupPayload } from '@/schemas/notes';
import { mockBrowserI18nLocale } from './i18nTestUtils';

const SAMPLE_META: DropboxFileMetadata = {
  id: 'id:backup-1',
  name: 'sidememo-backup-v1.json',
  pathLower: CLOUD_BACKUP_FILE_PATH,
  pathDisplay: CLOUD_BACKUP_FILE_PATH,
  rev: '015a000000000000000000000000001',
  size: 512,
  serverModified: '2026-12-20T12:00:00Z',
  contentHash: null,
};

function createSamplePayload(): BackupPayload {
  return {
    app: 'SideMemo',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: '2026-12-20T12:00:00.000Z',
    folders: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: '工作笔记',
        sortOrder: 0,
        createdAt: '2026-12-20T10:00:00.000Z',
        updatedAt: '2026-12-20T10:00:00.000Z',
        deletedAt: null,
      },
    ],
    notes: [
      {
        id: '22222222-2222-4222-8222-222222222222',
        folderId: '11111111-1111-4111-8111-111111111111',
        title: '设计评审',
        content: '# Phase 2B\nDropbox 云端备份',
        pinned: true,
        createdAt: '2026-12-20T10:05:00.000Z',
        updatedAt: '2026-12-20T11:00:00.000Z',
        revision: 2,
        deletedAt: null,
      },
    ],
  };
}

describe('Dropbox PKCE, OAuth URL & Sanitization', () => {
  it('generates RFC 7636 PKCE verifier/challenge and builds minimal-scope authorize URL without client_secret', async () => {
    const verifier = generateCodeVerifier();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/);

    const challenge = await deriveCodeChallengeS256(verifier);
    expect(challenge).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(challenge).not.toBe(verifier);

    const state = generateOAuthState();
    const url = new URL(
      buildDropboxAuthorizeUrl({
        appKey: 'public-dropbox-key',
        redirectUri: 'https://abcdefghijklmnop.chromiumapp.org/',
        codeChallenge: challenge,
        state,
      }),
    );

    expect(url.searchParams.get('client_id')).toBe('public-dropbox-key');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('token_access_type')).toBe('offline');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toBe(DROPBOX_MINIMAL_SCOPES.join(' '));
    expect(url.searchParams.has('client_secret')).toBe(false);
  });

  it('validates OAuth callback state strictly and classifies access_denied / state mismatch', () => {
    expect(
      parseOAuthCallbackUrl(
        'https://ext.chromiumapp.org/?code=auth-code-123&state=expected-state',
        'expected-state',
      ),
    ).toEqual({ code: 'auth-code-123', state: 'expected-state' });

    expect(() =>
      parseOAuthCallbackUrl(
        'https://ext.chromiumapp.org/?code=auth-code-123&state=wrong-state',
        'expected-state',
      ),
    ).toThrow(CloudBackupError);

    try {
      parseOAuthCallbackUrl(
        'https://ext.chromiumapp.org/?error=access_denied&state=expected-state',
        'expected-state',
      );
      expect.fail('Expected AUTH_DENIED error');
    } catch (error) {
      expect(error).toBeInstanceOf(CloudBackupError);
      expect((error as CloudBackupError).category).toBe('AUTH_DENIED');
    }
  });

  it('escapes non-ASCII characters in Dropbox-API-Arg header and redacts sensitive secrets', () => {
    const encoded = encodeDropboxApiArgHeader({ path: '/中文/sidememo-backup-v1.json' });
    expect(encoded).toMatch(/^[\x20-\x7e]+$/);
    expect(JSON.parse(encoded)).toEqual({ path: '/中文/sidememo-backup-v1.json' });

    const redacted = redactSensitiveText(
      'Authorization: Bearer sl.B9secretTokenValue123456 refresh_token=my-secret-refresh',
      ['my-secret-refresh'],
    );
    expect(redacted).not.toContain('sl.B9secretTokenValue123456');
    expect(redacted).not.toContain('my-secret-refresh');
  });
});

describe('CloudBackupEnvelope validation & canonical fingerprinting', () => {
  it('validates CloudBackupEnvelope, rejects unknown fields, and computes timestamp-invariant fingerprint', async () => {
    const payloadA = createSamplePayload();
    const payloadB: BackupPayload = {
      ...createSamplePayload(),
      exportedAt: '2026-12-20T18:00:00.000Z',
    };

    const fpA = await computePayloadFingerprint(payloadA);
    const fpB = await computePayloadFingerprint(payloadB);
    expect(fpA).toBe(fpB);

    const envelope = buildCloudBackupEnvelope({
      sourceDeviceId: '33333333-3333-4333-8333-333333333333',
      payload: payloadA,
      generatedAt: '2026-12-20T12:00:00.000Z',
    });

    const parsed = await parseAndValidateCloudBackup(JSON.stringify(envelope), SAMPLE_META);
    expect(parsed.summary.folderCount).toBe(1);
    expect(parsed.summary.activeNoteCount).toBe(1);
    expect(parsed.summary.trashedNoteCount).toBe(0);
    expect(parsed.fingerprint).toBe(fpA);

    // Rejects injected secret fields via strictObject
    const withExtraField = { ...envelope, accessToken: 'sl.leaked-token' };
    await expect(
      parseAndValidateCloudBackup(JSON.stringify(withExtraField), SAMPLE_META),
    ).rejects.toMatchObject({ category: 'VALIDATION_ERROR' });
  });

  it('classifies future formatVersion as UNSUPPORTED_VERSION so it is never overwritten', async () => {
    const futureEnvelope = {
      formatVersion: 99,
      app: 'SideMemo',
      sourceDeviceId: '33333333-3333-4333-8333-333333333333',
      generatedAt: '2026-12-20T12:00:00.000Z',
      payload: createSamplePayload(),
    };

    await expect(
      parseAndValidateCloudBackup(JSON.stringify(futureEnvelope), SAMPLE_META),
    ).rejects.toMatchObject({ category: 'UNSUPPORTED_VERSION' });
  });

  it('localizes Zod built-in envelope type validation errors in both zh-CN and en', async () => {
    const malformedEnvelope = {
      formatVersion: 1,
      app: 'SideMemo',
      sourceDeviceId: '33333333-3333-4333-8333-333333333333',
      generatedAt: '2026-12-20T12:00:00.000Z',
      payload: {
        app: 'SideMemo',
        schemaVersion: 1,
        exportedAt: '2026-12-20T12:00:00.000Z',
        folders: 'not-an-array',
        notes: [],
      },
    };

    mockBrowserI18nLocale('zh-CN');
    let zhErr: unknown;
    try {
      await parseAndValidateCloudBackup(JSON.stringify(malformedEnvelope), SAMPLE_META);
    } catch (error) {
      zhErr = error;
    }
    expect(zhErr).toBeInstanceOf(CloudBackupError);
    expect((zhErr as CloudBackupError).category).toBe('VALIDATION_ERROR');
    expect((zhErr as CloudBackupError).message).toContain('payload.folders: 字段类型无效');
    expect((zhErr as CloudBackupError).message).not.toMatch(/Invalid input|expected array/i);

    mockBrowserI18nLocale('en');
    let enErr: unknown;
    try {
      await parseAndValidateCloudBackup(JSON.stringify(malformedEnvelope), SAMPLE_META);
    } catch (error) {
      enErr = error;
    }
    expect(enErr).toBeInstanceOf(CloudBackupError);
    expect((enErr as CloudBackupError).category).toBe('VALIDATION_ERROR');
    expect((enErr as CloudBackupError).message).toContain('payload.folders: Invalid field type');
    expect((enErr as CloudBackupError).message).not.toMatch(/[\u4e00-\u9fff]/);
  });
});

describe('Multi-dimensional status derivation for Side Panel footer', () => {
  it('returns null when disconnected and maps all 7 concise labels cleanly', () => {
    const base = createDefaultCloudBackupState('2026-12-20T12:00:00.000Z');
    expect(deriveSidePanelCloudStatus(base)).toBeNull();

    expect(
      deriveSidePanelCloudStatus({
        ...base,
        connectionStatus: 'reauth_required',
      })?.label,
    ).toBe('待连接');

    expect(
      deriveSidePanelCloudStatus({
        ...base,
        connectionStatus: 'connected',
        autoBackupEnabled: true,
        executionStatus: 'backing_up',
      })?.label,
    ).toBe('备份中');

    expect(
      deriveSidePanelCloudStatus({
        ...base,
        connectionStatus: 'connected',
        autoBackupEnabled: true,
        pendingChanges: true,
      })?.label,
    ).toBe('待备份');

    expect(
      deriveSidePanelCloudStatus({
        ...base,
        connectionStatus: 'connected',
        autoBackupEnabled: true,
        pendingChanges: false,
      })?.label,
    ).toBe('已备份');

    expect(
      deriveSidePanelCloudStatus({
        ...base,
        connectionStatus: 'connected',
        autoBackupEnabled: false,
        autoBackupPauseReason: 'user',
      })?.label,
    ).toBe('已暂停');

    expect(
      deriveSidePanelCloudStatus({
        ...base,
        connectionStatus: 'connected',
        autoBackupEnabled: false,
        issue: {
          kind: 'conflict',
          message: 'conflict',
          occurredAt: '2026-12-20T12:00:00.000Z',
          retryCount: 0,
        },
      })?.label,
    ).toBe('备份冲突');

    expect(
      deriveSidePanelCloudStatus({
        ...base,
        connectionStatus: 'connected',
        autoBackupEnabled: true,
        issue: {
          kind: 'network_error',
          message: 'offline',
          occurredAt: '2026-12-20T12:00:00.000Z',
          retryCount: 1,
        },
      })?.label,
    ).toBe('备份失败');
  });
});
