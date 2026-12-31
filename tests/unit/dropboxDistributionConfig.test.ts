import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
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
import {
  verifyArtifactEntries,
  verifyBuildArtifacts,
} from '../../scripts/verify-release-build.mjs';
import { LOCALE_FILES, writeLocaleFiles } from './localeFixtures';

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

function createMinimalZipBuffer(files: Record<string, string | Buffer>, compress = true): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf-8');
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf-8');
    const dataBuf = compress ? zlib.deflateRawSync(rawBuf) : rawBuf;
    const method = compress ? 8 : 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

describe('Release artifact & ZIP direct verification (R15)', () => {
  const validManifestBase = {
    default_locale: 'en',
    manifest_version: 3,
    name: 'SideMemo',
    permissions: ['sidePanel', 'storage'],
    optional_permissions: ['identity'],
    icons: {
      16: 'icon/16.png',
      24: 'icon/24.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
    action: {
      default_title: '打开 SideMemo',
      default_icon: {
        16: 'icon/16.png',
        24: 'icon/24.png',
        32: 'icon/32.png',
      },
    },
  };

  function readCanonicalIconFiles(): Record<string, Buffer> {
    const iconFiles: Record<string, Buffer> = {};
    for (const size of ['16', '24', '32', '48', '128']) {
      iconFiles[`icon/${size}.png`] = fs.readFileSync(
        path.resolve(process.cwd(), `public/icon/${size}.png`),
      );
    }
    return iconFiles;
  }

  function writeCanonicalIconsToDir(targetDir: string) {
    const iconDir = path.join(targetDir, 'icon');
    fs.mkdirSync(iconDir, { recursive: true });
    for (const [relPath, buf] of Object.entries(readCanonicalIconFiles())) {
      fs.writeFileSync(path.join(targetDir, relPath), buf);
    }
    writeLocaleFiles(targetDir);
  }

  it('fails when compiled JS bundle does not contain the expected public Dropbox App Key', () => {
    const entries = new Map<string, string>([
      [
        'manifest.json',
        JSON.stringify({ ...validManifestBase, key: DEFAULT_EXTENSION_PUBLIC_KEY }),
      ],
      ['chunks/options.js', 'console.log("built without app key");'],
      ...Object.entries(LOCALE_FILES),
    ]);
    const binaryEntries = new Map<string, Buffer>(Object.entries(readCanonicalIconFiles()));

    expect(() =>
      verifyArtifactEntries({
        artifactLabel: 'chrome-mv3',
        entries,
        binaryEntries,
        target: 'unpacked',
        requireRelease: true,
        expectedAppKey: DEFAULT_DROPBOX_APP_KEY,
        expectedPublicKeyOverride: '',
        officialExtensionId: OFFICIAL_EXTENSION_ID,
      }),
    ).toThrow(/Expected public Dropbox App Key was NOT found in any compiled JS bundle/);
  });

  it('verifies both unpacked directory and ZIP artifact directly for App Key, Manifest, and Extension ID', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidememo-r15-'));
    try {
      const unpackedDir = path.join(tmpDir, 'chrome-mv3');
      fs.mkdirSync(path.join(unpackedDir, 'chunks'), { recursive: true });
      writeCanonicalIconsToDir(unpackedDir);
      const canonicalIcons = readCanonicalIconFiles();

      const manifestStr = JSON.stringify({
        ...validManifestBase,
        key: DEFAULT_EXTENSION_PUBLIC_KEY,
      });
      const bundleStr = `const APP_KEY = "${DEFAULT_DROPBOX_APP_KEY}";`;

      fs.writeFileSync(path.join(unpackedDir, 'manifest.json'), manifestStr);
      fs.writeFileSync(path.join(unpackedDir, 'chunks/options.js'), bundleStr);

      const goodZipPath = path.join(tmpDir, 'good-chrome.zip');
      fs.writeFileSync(
        goodZipPath,
        createMinimalZipBuffer({
          'manifest.json': manifestStr,
          'chunks/options.js': bundleStr,
          ...canonicalIcons,
          ...LOCALE_FILES,
        }),
      );

      const passReport = verifyBuildArtifacts({
        outputDir: unpackedDir,
        zipPath: goodZipPath,
        target: 'unpacked',
        requireRelease: true,
        env: {},
      });
      expect(passReport.status).toBe('PASS');
      expect(passReport.bundledAppKeyVerified).toBe(true);
      expect(passReport.iconsVerified).toBe(true);
      expect(passReport.zipVerified).toBe(true);
      expect(passReport.zipBundledAppKeyVerified).toBe(true);
      expect(passReport.zipIconsVerified).toBe(true);
      expect(passReport.derivedExtensionId).toBe(OFFICIAL_EXTENSION_ID);

      // Stale/tampered ZIP missing App Key in JS bundle must fail even though unpacked dir is valid
      const missingKeyZipPath = path.join(tmpDir, 'missing-key-chrome.zip');
      fs.writeFileSync(
        missingKeyZipPath,
        createMinimalZipBuffer({
          'manifest.json': manifestStr,
          'chunks/options.js': 'const APP_KEY = "";',
          ...canonicalIcons,
          ...LOCALE_FILES,
        }),
      );
      expect(() =>
        verifyBuildArtifacts({
          outputDir: unpackedDir,
          zipPath: missingKeyZipPath,
          target: 'unpacked',
          requireRelease: true,
          env: {},
        }),
      ).toThrow(/Expected public Dropbox App Key was NOT found in any compiled JS bundle/);

      // CWS ZIP containing manifest.key must fail directly
      const cwsDir = path.join(tmpDir, 'chrome-mv3-cws');
      fs.mkdirSync(path.join(cwsDir, 'chunks'), { recursive: true });
      writeCanonicalIconsToDir(cwsDir);
      fs.writeFileSync(path.join(cwsDir, 'manifest.json'), JSON.stringify(validManifestBase));
      fs.writeFileSync(path.join(cwsDir, 'chunks/options.js'), bundleStr);

      expect(() =>
        verifyBuildArtifacts({
          outputDir: cwsDir,
          zipPath: goodZipPath,
          target: 'cws',
          requireRelease: true,
          env: {},
        }),
      ).toThrow(/Chrome Web Store artifact MUST NOT contain manifest\.key/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
