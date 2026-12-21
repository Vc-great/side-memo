import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DROPBOX_APP_KEY,
  DEFAULT_EXTENSION_PUBLIC_KEY,
  DROPBOX_REQUIRED_SCOPES,
  OFFICIAL_DROPBOX_REDIRECT_URI,
  OFFICIAL_EXTENSION_ID,
  assertReleaseBuildConfig,
  normalizeDistributionTarget,
  resolveDropboxAppKey,
  resolveManifestPublicKey,
} from '@/features/cloudBackup/publicAppConfig';

function deriveExtensionIdFromSpkiBase64(base64PublicKey: string): string {
  const der = Buffer.from(base64PublicKey, 'base64');
  const keyObj = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
  expect(keyObj.asymmetricKeyType).toBe('rsa');
  const hash = crypto.createHash('sha256').update(der).digest();
  return Array.from(hash.subarray(0, 16))
    .map((b) => String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 15)))
    .join('');
}

describe('Dropbox public distribution & Extension ID configuration (R01, R03, R04, R05, R11)', () => {
  it('prioritizes explicit WXT_DROPBOX_APP_KEY env override over built-in default (R03)', () => {
    const resolved = resolveDropboxAppKey('  dev-override-app-key  ', 'official-default-key');
    expect(resolved).toEqual({
      appKey: 'dev-override-app-key',
      configured: true,
      source: 'env',
    });
  });

  it('falls back to built-in official default public App Key when env override is absent (R01)', () => {
    expect(DEFAULT_DROPBOX_APP_KEY).toBe('8a0f1m64q7yoy7h');
    const resolved = resolveDropboxAppKey(undefined);
    expect(resolved).toEqual({
      appKey: '8a0f1m64q7yoy7h',
      configured: true,
      source: 'default',
    });
  });

  it('blocks formal release builds when App Key or unpacked public key is missing (R10)', () => {
    expect(() =>
      assertReleaseBuildConfig({
        target: 'unpacked',
        resolvedDropboxKey: resolveDropboxAppKey('', ''),
        manifestPublicKey: DEFAULT_EXTENSION_PUBLIC_KEY,
      }),
    ).toThrow(/Dropbox public App Key is missing/);

    expect(() =>
      assertReleaseBuildConfig({
        target: 'unpacked',
        resolvedDropboxKey: resolveDropboxAppKey(undefined),
        manifestPublicKey: undefined,
      }),
    ).toThrow(/pinned Chrome extension public key/);

    expect(() =>
      assertReleaseBuildConfig({
        target: 'cws',
        resolvedDropboxKey: resolveDropboxAppKey(undefined),
        manifestPublicKey: undefined,
      }),
    ).not.toThrow();

    expect(() =>
      assertReleaseBuildConfig({
        target: 'unpacked',
        resolvedDropboxKey: resolveDropboxAppKey(undefined),
        manifestPublicKey: DEFAULT_EXTENSION_PUBLIC_KEY,
      }),
    ).not.toThrow();
  });

  it('reports unconfigured without fabricating a fake App Key when both env and default are empty', () => {
    const resolved = resolveDropboxAppKey('   ', '');
    expect(resolved).toEqual({
      appKey: '',
      configured: false,
      source: 'unconfigured',
    });
  });

  it('pins unpacked Extension ID deterministically to the official Chrome Web Store Draft ID (R04, R05)', () => {
    expect(DEFAULT_EXTENSION_PUBLIC_KEY.length).toBeGreaterThan(200);
    const derivedId = deriveExtensionIdFromSpkiBase64(DEFAULT_EXTENSION_PUBLIC_KEY);
    expect(derivedId).toBe(OFFICIAL_EXTENSION_ID);
    expect(OFFICIAL_EXTENSION_ID).toBe('focchnhijoccdbhdfhdngbkaheafbkjh');
    expect(OFFICIAL_DROPBOX_REDIRECT_URI).toBe(
      'https://focchnhijoccdbhdfhdngbkaheafbkjh.chromiumapp.org/',
    );
    expect(OFFICIAL_DROPBOX_REDIRECT_URI.endsWith('/')).toBe(true);
  });

  it('includes manifest.key for unpacked builds and strips it for Chrome Web Store builds', () => {
    expect(resolveManifestPublicKey({ target: 'unpacked' })).toBe(DEFAULT_EXTENSION_PUBLIC_KEY);
    expect(
      resolveManifestPublicKey({
        target: 'unpacked',
        envPublicKey: '  custom-dev-public-key  ',
      }),
    ).toBe('custom-dev-public-key');
    expect(
      resolveManifestPublicKey({
        target: 'cws',
        envPublicKey: 'custom-dev-public-key',
      }),
    ).toBeUndefined();
  });

  it('normalizes distribution targets strictly and rejects invalid values', () => {
    expect(normalizeDistributionTarget(undefined)).toBe('unpacked');
    expect(normalizeDistributionTarget('')).toBe('unpacked');
    expect(normalizeDistributionTarget('unpacked')).toBe('unpacked');
    expect(normalizeDistributionTarget('CWS')).toBe('cws');
    expect(() => normalizeDistributionTarget('invalid-target')).toThrow(
      /Invalid WXT_DISTRIBUTION_TARGET/,
    );
  });

  it('keeps minimal App Folder scopes and zero secrets/private keys in publicAppConfig.ts (R11)', () => {
    expect(DROPBOX_REQUIRED_SCOPES).toEqual([
      'files.metadata.read',
      'files.content.read',
      'files.content.write',
    ]);

    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/features/cloudBackup/publicAppConfig.ts'),
      'utf-8',
    );
    expect(source).not.toMatch(/BEGIN [A-Z ]*PRIVATE KEY/);
    expect(source).not.toMatch(/client_secret/i);
    expect(source).not.toMatch(/sl\.[A-Za-z0-9_-]{10,}/);
  });
});
