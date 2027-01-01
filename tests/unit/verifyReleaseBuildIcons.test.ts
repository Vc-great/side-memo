import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DROPBOX_APP_KEY,
  DEFAULT_EXTENSION_PUBLIC_KEY,
  OFFICIAL_EXTENSION_ID,
} from '@/features/cloudBackup/publicAppConfig';
import {
  parseAndValidatePng,
  verifyArtifactEntries,
  verifyBuildArtifacts,
} from '../../scripts/verify-release-build.mjs';
import { LOCALE_FILES, writeLocaleFiles } from './localeFixtures';

function createZipBuffer(files: Record<string, string | Buffer>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf-8');
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf-8');
    const dataBuf = zlib.deflateRawSync(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(8, 10);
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

function loadCanonicalIcons(): Record<string, Buffer> {
  const out: Record<string, Buffer> = {};
  for (const size of ['16', '24', '32', '48', '128']) {
    out[`icon/${size}.png`] = fs.readFileSync(
      path.resolve(process.cwd(), `public/icon/${size}.png`),
    );
  }
  return out;
}

function buildValidFixture() {
  const manifestObj = {
    manifest_version: 3,
    name: 'SideMemo',
    default_locale: 'en',
    version: '0.1.0',
    minimum_chrome_version: '116',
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
    key: DEFAULT_EXTENSION_PUBLIC_KEY,
  };

  const faviconSvg = fs.readFileSync(path.resolve(process.cwd(), 'public/favicon.svg'));
  const htmlWithFavicon =
    '<!doctype html><html><head><link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="icon" type="image/png" href="/icon/32.png"></head><body></body></html>';

  const entries = new Map<string, string>([
    ['manifest.json', JSON.stringify(manifestObj)],
    ['chunks/options.js', `const APP_KEY = "${DEFAULT_DROPBOX_APP_KEY}";`],
    ['options.html', htmlWithFavicon],
    ['sidepanel.html', htmlWithFavicon],
    ['favicon.svg', faviconSvg.toString('utf-8')],
    ...Object.entries(LOCALE_FILES),
  ]);

  const binaryEntries = new Map<string, Buffer>([
    ...Object.entries(loadCanonicalIcons()),
    ['favicon.svg', faviconSvg],
  ]);

  return { manifestObj, entries, binaryEntries };
}

describe('Release build icon quality gates (A06, A07)', () => {
  it('decodes and validates all canonical generated PNG icons with exact dimensions', () => {
    for (const size of [16, 24, 32, 48, 128]) {
      const buf = fs.readFileSync(path.resolve(process.cwd(), `public/icon/${size}.png`));
      const decoded = parseAndValidatePng(buf, `public/icon/${size}.png`);
      expect(decoded.width).toBe(size);
      expect(decoded.height).toBe(size);
      expect(decoded.bitDepth).toBe(8);
      expect(decoded.colorType).toBe(6);
    }
  });

  it('passes when all manifest icons, action.default_icon, and HTML favicons are valid and canonical', () => {
    const { entries, binaryEntries } = buildValidFixture();
    const result = verifyArtifactEntries({
      artifactLabel: 'chrome-mv3',
      entries,
      binaryEntries,
      target: 'unpacked',
      requireRelease: true,
      expectedAppKey: DEFAULT_DROPBOX_APP_KEY,
      expectedPublicKeyOverride: '',
      officialExtensionId: OFFICIAL_EXTENSION_ID,
      canonicalIconDir: path.resolve(process.cwd(), 'public/icon'),
    });

    expect(result.iconsVerified).toBe(true);
    expect(Object.keys(result.verifiedIcons).sort()).toEqual(['128', '16', '24', '32', '48']);
    expect(result.verifiedIcons['48']?.width).toBe(48);
    expect(result.verifiedIcons['128']?.height).toBe(128);
  });

  it('blocks build when an icon file declared in manifest is missing', () => {
    const { entries, binaryEntries } = buildValidFixture();
    binaryEntries.delete('icon/48.png');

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
    ).toThrow(/Icon file "icon\/48\.png" declared by manifest\.icons\[48\] does not exist/);
  });

  it('blocks build when a PNG icon is corrupted (invalid signature or bad CRC)', () => {
    const { entries, binaryEntries } = buildValidFixture();
    binaryEntries.set('icon/48.png', Buffer.from('not-a-valid-png-file-at-all-1234567890'));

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
    ).toThrow(/Invalid PNG: signature header does not match/);

    // Flip a byte inside IDAT of a real PNG to trigger CRC mismatch
    const corruptedBuf = Buffer.from(loadCanonicalIcons()['icon/48.png']!);
    const flipOffset = corruptedBuf.length - 20;
    corruptedBuf.writeUInt8((corruptedBuf.at(flipOffset) ?? 0) ^ 0xff, flipOffset);
    binaryEntries.set('icon/48.png', corruptedBuf);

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
    ).toThrow(/Corrupted PNG: CRC mismatch/);
  });

  it('blocks build when PNG actual dimensions do not match declared manifest size', () => {
    const { entries, binaryEntries } = buildValidFixture();
    // Put 32x32 PNG at icon/48.png
    binaryEntries.set('icon/48.png', loadCanonicalIcons()['icon/32.png']!);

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
    ).toThrow(/declared for size 48x48 actually has dimensions 32x32/);
  });

  it('blocks build when action.default_icon is missing or references a mismatched path', () => {
    const { manifestObj, entries, binaryEntries } = buildValidFixture();

    const noActionIcon = {
      ...manifestObj,
      action: { default_title: '打开 SideMemo' },
    };
    entries.set('manifest.json', JSON.stringify(noActionIcon));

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
    ).toThrow(/manifest\.action\.default_icon must be explicitly configured/);

    const mismatchedActionIcon = {
      ...manifestObj,
      action: {
        default_title: '打开 SideMemo',
        default_icon: {
          16: 'icon/32.png',
          24: 'icon/24.png',
          32: 'icon/32.png',
        },
      },
    };
    entries.set('manifest.json', JSON.stringify(mismatchedActionIcon));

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
    ).toThrow(/does not match manifest\.icons\[16\]/);
  });

  it('blocks build when options.html or sidepanel.html is missing a favicon link', () => {
    const { entries, binaryEntries } = buildValidFixture();
    entries.set('options.html', '<!doctype html><html><head><title>No Icon</title></head></html>');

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
    ).toThrow(/options\.html is missing a <link rel="icon"> favicon/);
  });

  it('blocks build when ZIP icon is missing or differs from unpacked directory / canonical assets', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidememo-icon-gate-'));
    try {
      const unpackedDir = path.join(tmpDir, 'chrome-mv3');
      fs.mkdirSync(path.join(unpackedDir, 'chunks'), { recursive: true });
      fs.mkdirSync(path.join(unpackedDir, 'icon'), { recursive: true });

      const { manifestObj } = buildValidFixture();
      const canonicalIcons = loadCanonicalIcons();
      for (const [relPath, buf] of Object.entries(canonicalIcons)) {
        fs.writeFileSync(path.join(unpackedDir, relPath), buf);
      }
      const manifestStr = JSON.stringify(manifestObj);
      const bundleStr = `const APP_KEY = "${DEFAULT_DROPBOX_APP_KEY}";`;
      writeLocaleFiles(unpackedDir);
      fs.writeFileSync(path.join(unpackedDir, 'manifest.json'), manifestStr);
      fs.writeFileSync(path.join(unpackedDir, 'chunks/options.js'), bundleStr);

      // ZIP missing icon/128.png must fail
      const { 'icon/128.png': _omitted, ...iconsWithout128 } = canonicalIcons;
      const brokenZipPath = path.join(tmpDir, 'broken-chrome.zip');
      fs.writeFileSync(
        brokenZipPath,
        createZipBuffer({
          'manifest.json': manifestStr,
          'chunks/options.js': bundleStr,
          ...iconsWithout128,
          ...LOCALE_FILES,
        }),
      );

      expect(() =>
        verifyBuildArtifacts({
          outputDir: unpackedDir,
          zipPath: brokenZipPath,
          target: 'unpacked',
          requireRelease: true,
          env: {},
        }),
      ).toThrow(/Icon file "icon\/128\.png" declared by manifest\.icons\[128\] does not exist/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Release build locale gate (Phase 2C)', () => {
  const run = (mutate: (e: Map<string, string>, m: Record<string, unknown>) => void) => {
    const { entries, binaryEntries, manifestObj } = buildValidFixture();
    const manifest = { ...manifestObj } as Record<string, unknown>;
    mutate(entries, manifest);
    entries.set('manifest.json', JSON.stringify(manifest));
    return () =>
      verifyArtifactEntries({
        artifactLabel: 'chrome-mv3',
        entries,
        binaryEntries,
        target: 'unpacked',
        requireRelease: true,
        expectedAppKey: DEFAULT_DROPBOX_APP_KEY,
        expectedPublicKeyOverride: '',
        officialExtensionId: OFFICIAL_EXTENSION_ID,
        canonicalIconDir: path.resolve(process.cwd(), 'public/icon'),
      });
  };

  it('passes with default_locale en and both catalogs', () => {
    expect(run(() => undefined)).not.toThrow();
  });

  it('fails when default_locale is missing or not en', () => {
    expect(run((_e, m) => delete m.default_locale)).toThrow(/default_locale must be "en"/);
    expect(run((_e, m) => (m.default_locale = 'zh_CN'))).toThrow(/default_locale must be "en"/);
  });

  it('fails when a required locale catalog is missing', () => {
    expect(run((e) => e.delete('_locales/zh_CN/messages.json'))).toThrow(
      /_locales\/zh_CN\/messages\.json not found/,
    );
  });

  it('fails when a manifest __MSG_ reference is undefined in a catalog', () => {
    expect(run((_e, m) => (m.description = '__MSG_missing_key__'))).toThrow(/__MSG_missing_key__/);
  });
});
