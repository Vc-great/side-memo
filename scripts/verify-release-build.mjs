import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const DEFAULT_OUTPUT_DIR = path.resolve(process.cwd(), '.output/chrome-mv3');
const DEFAULT_OUTPUT_ROOT = path.resolve(process.cwd(), '.output');
const PUBLIC_CONFIG_PATH = path.resolve(
  process.cwd(),
  'src/features/cloudBackup/publicAppConfig.ts',
);

const TEXT_FILE_PATTERN = /\.(js|mjs|json|html|css)$/i;
const JS_BUNDLE_PATTERN = /\.(js|mjs)$/i;

export const FORBIDDEN_BUNDLE_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /WXT_DROPBOX_APP_SECRET/,
  /DROPBOX_APP_SECRET/,
  /client_secret\s*[:=]\s*['"][^'"]+['"]/,
];

export function deriveChromeExtensionIdFromBase64PublicKey(base64PublicKey) {
  const der = Buffer.from(base64PublicKey, 'base64');
  // Throws if not a valid SPKI DER public key
  const keyObj = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
  if (keyObj.asymmetricKeyType !== 'rsa') {
    throw new Error(`Expected RSA SPKI public key, got ${String(keyObj.asymmetricKeyType)}`);
  }
  const hash = crypto.createHash('sha256').update(der).digest();
  return Array.from(hash.subarray(0, 16))
    .map((b) => String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 15)))
    .join('');
}

export function readDefaultDropboxAppKeyFromSource(configPath = PUBLIC_CONFIG_PATH) {
  const source = fs.readFileSync(configPath, 'utf-8');
  const match = source.match(/export const DEFAULT_DROPBOX_APP_KEY\s*=\s*'([^']*)';/);
  return match ? match[1].trim() : '';
}

export function readOfficialExtensionIdFromSource(configPath = PUBLIC_CONFIG_PATH) {
  const source = fs.readFileSync(configPath, 'utf-8');
  const match = source.match(/export const OFFICIAL_EXTENSION_ID\s*=\s*'([a-p]{32})';/);
  return match ? match[1] : '';
}

function collectTextEntriesFromDir(dir, rootDir = dir) {
  const entries = new Map();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      for (const [rel, content] of collectTextEntriesFromDir(fullPath, rootDir)) {
        entries.set(rel, content);
      }
    } else if (TEXT_FILE_PATTERN.test(entry.name)) {
      const relPath = path.relative(rootDir, fullPath).split(path.sep).join('/');
      entries.set(relPath, fs.readFileSync(fullPath, 'utf-8'));
    }
  }
  return entries;
}

/**
 * Pure Node ZIP reader (using built-in `zlib.inflateRawSync`, zero external dependencies)
 * that extracts all UTF-8 text entries (manifest.json, JS chunks, HTML, CSS) from a ZIP buffer.
 */
export function readZipTextEntries(zipPath) {
  const buf = fs.readFileSync(zipPath);
  // Locate End of Central Directory (EOCD) signature 0x06054b50 from end of file
  const minEocdOffset = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minEocdOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error(`Invalid ZIP archive (EOCD signature not found): ${zipPath}`);
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);
  const entries = new Map();

  let offset = centralDirOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error(`Invalid ZIP central directory header at offset ${offset} in ${zipPath}`);
    }
    const compressionMethod = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const fileNameLength = buf.readUInt16LE(offset + 28);
    const extraLength = buf.readUInt16LE(offset + 30);
    const commentLength = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);
    const fileName = buf.subarray(offset + 46, offset + 46 + fileNameLength).toString('utf-8');

    offset += 46 + fileNameLength + extraLength + commentLength;

    if (fileName.endsWith('/') || !TEXT_FILE_PATTERN.test(fileName)) {
      continue;
    }

    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local file header for "${fileName}" in ${zipPath}`);
    }
    const localNameLength = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLength = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
    const compressedData = buf.subarray(dataStart, dataStart + compressedSize);

    let rawData;
    if (compressionMethod === 0) {
      rawData = compressedData;
    } else if (compressionMethod === 8) {
      rawData = zlib.inflateRawSync(compressedData);
    } else {
      throw new Error(
        `Unsupported ZIP compression method (${compressionMethod}) for "${fileName}" in ${zipPath}`,
      );
    }
    entries.set(fileName, rawData.toString('utf-8'));
  }

  return entries;
}

export function verifyArtifactEntries({
  artifactLabel,
  entries,
  target,
  requireRelease,
  expectedAppKey,
  expectedPublicKeyOverride,
  officialExtensionId,
  expectedVersion = '',
}) {
  const manifestRaw = entries.get('manifest.json');
  if (!manifestRaw) {
    throw new Error(`[${artifactLabel}] manifest.json not found in artifact.`);
  }

  const manifest = JSON.parse(manifestRaw);

  // 1. Minimal permissions boundary
  if (manifest.manifest_version !== 3) {
    throw new Error(
      `[${artifactLabel}] Expected manifest_version 3, got ${String(manifest.manifest_version)}`,
    );
  }
  const manifestVersion = typeof manifest.version === 'string' ? manifest.version.trim() : '';
  if (expectedVersion && manifestVersion !== expectedVersion) {
    throw new Error(
      `[${artifactLabel}] manifest.version ("${manifestVersion}") does not match expected version ("${expectedVersion}").`,
    );
  }
  const permissions = [...(manifest.permissions ?? [])].sort();
  if (JSON.stringify(permissions) !== JSON.stringify(['sidePanel', 'storage'])) {
    throw new Error(
      `[${artifactLabel}] Unexpected manifest.permissions: ${JSON.stringify(permissions)}`,
    );
  }
  if (JSON.stringify(manifest.optional_permissions ?? []) !== JSON.stringify(['identity'])) {
    throw new Error(
      `[${artifactLabel}] Unexpected manifest.optional_permissions: ${JSON.stringify(manifest.optional_permissions)}`,
    );
  }
  if (manifest.host_permissions !== undefined || manifest.optional_host_permissions !== undefined) {
    throw new Error(
      `[${artifactLabel}] host_permissions and optional_host_permissions must remain undefined.`,
    );
  }

  // 2. Distribution-specific manifest.key & derived Extension ID checks
  let derivedExtensionId = null;

  if (target === 'cws') {
    if (manifest.key !== undefined) {
      throw new Error(
        `[${artifactLabel}] Chrome Web Store artifact MUST NOT contain manifest.key.`,
      );
    }
  } else {
    if (typeof manifest.key !== 'string' || manifest.key.trim().length === 0) {
      throw new Error(
        `[${artifactLabel}] Unpacked artifact MUST contain a valid manifest.key to pin Extension ID.`,
      );
    }
    const manifestKey = manifest.key.trim();
    derivedExtensionId = deriveChromeExtensionIdFromBase64PublicKey(manifestKey);

    if (expectedPublicKeyOverride) {
      if (manifestKey !== expectedPublicKeyOverride) {
        throw new Error(
          `[${artifactLabel}] manifest.key does not match WXT_EXTENSION_PUBLIC_KEY override.`,
        );
      }
      const expectedOverrideId =
        deriveChromeExtensionIdFromBase64PublicKey(expectedPublicKeyOverride);
      if (derivedExtensionId !== expectedOverrideId) {
        throw new Error(
          `[${artifactLabel}] Derived Extension ID (${derivedExtensionId}) does not match override key ID (${expectedOverrideId}).`,
        );
      }
    } else if (officialExtensionId && derivedExtensionId !== officialExtensionId) {
      throw new Error(
        `[${artifactLabel}] Derived Extension ID (${derivedExtensionId}) does not match OFFICIAL_EXTENSION_ID (${officialExtensionId}).`,
      );
    }
  }

  // 3. Direct verification of expected public Dropbox App Key inside compiled JS bundles
  if (requireRelease && !expectedAppKey) {
    throw new Error(
      `[${artifactLabel}] Release verification failed: Dropbox public App Key is missing (neither WXT_DROPBOX_APP_KEY nor DEFAULT_DROPBOX_APP_KEY is configured).`,
    );
  }

  const bundledAppKeyFiles = [];
  for (const [relPath, content] of entries) {
    // Secret / private key leak scan across all artifact text files
    for (const pattern of FORBIDDEN_BUNDLE_PATTERNS) {
      if (pattern.test(content)) {
        throw new Error(
          `[${artifactLabel}] Forbidden secret or private key pattern (${pattern}) found in ${relPath}.`,
        );
      }
    }

    if (expectedAppKey && JS_BUNDLE_PATTERN.test(relPath) && content.includes(expectedAppKey)) {
      bundledAppKeyFiles.push(relPath);
    }
  }

  if (expectedAppKey && bundledAppKeyFiles.length === 0) {
    throw new Error(
      `[${artifactLabel}] Expected public Dropbox App Key was NOT found in any compiled JS bundle.`,
    );
  }

  return {
    manifestVersion,
    manifestHasKey: manifest.key !== undefined,
    manifestKey: typeof manifest.key === 'string' ? manifest.key.trim() : null,
    derivedExtensionId,
    redirectUri: derivedExtensionId ? `https://${derivedExtensionId}.chromiumapp.org/` : null,
    bundledAppKeyVerified: Boolean(expectedAppKey && bundledAppKeyFiles.length > 0),
    bundledAppKeyFiles,
    scannedFiles: entries.size,
  };
}

export function findDefaultChromeZipPath(outputRoot = DEFAULT_OUTPUT_ROOT) {
  if (!fs.existsSync(outputRoot)) {
    return null;
  }
  const zips = fs
    .readdirSync(outputRoot)
    .filter((name) => name.endsWith('-chrome.zip'))
    .sort();
  if (zips.length === 0) {
    return null;
  }
  return path.join(outputRoot, zips[zips.length - 1]);
}

export function verifyBuildArtifacts({
  outputDir = DEFAULT_OUTPUT_DIR,
  zipPath = null,
  target = 'unpacked',
  requireRelease = false,
  expectedVersion = '',
  env = process.env,
  configPath = PUBLIC_CONFIG_PATH,
}) {
  if (!fs.existsSync(path.join(outputDir, 'manifest.json'))) {
    throw new Error(`Built manifest not found at ${path.join(outputDir, 'manifest.json')}.`);
  }

  const envDropboxAppKey = env.WXT_DROPBOX_APP_KEY?.trim() ?? '';
  const defaultDropboxAppKey = readDefaultDropboxAppKeyFromSource(configPath);
  const expectedAppKey = envDropboxAppKey || defaultDropboxAppKey;
  const expectedPublicKeyOverride = env.WXT_EXTENSION_PUBLIC_KEY?.trim() ?? '';
  const officialExtensionId = readOfficialExtensionIdFromSource(configPath);

  const unpackedEntries = collectTextEntriesFromDir(outputDir);
  const unpackedResult = verifyArtifactEntries({
    artifactLabel: path.basename(outputDir),
    entries: unpackedEntries,
    target,
    requireRelease,
    expectedAppKey,
    expectedPublicKeyOverride,
    officialExtensionId,
    expectedVersion,
  });

  let zipResult = null;
  if (zipPath) {
    if (!fs.existsSync(zipPath)) {
      throw new Error(`Expected Chrome extension ZIP not found at ${zipPath}.`);
    }
    const zipEntries = readZipTextEntries(zipPath);
    zipResult = verifyArtifactEntries({
      artifactLabel: path.basename(zipPath),
      entries: zipEntries,
      target,
      requireRelease,
      expectedAppKey,
      expectedPublicKeyOverride,
      officialExtensionId,
      expectedVersion,
    });

    if (
      zipResult.manifestVersion !== unpackedResult.manifestVersion ||
      zipResult.manifestHasKey !== unpackedResult.manifestHasKey ||
      zipResult.manifestKey !== unpackedResult.manifestKey ||
      zipResult.derivedExtensionId !== unpackedResult.derivedExtensionId
    ) {
      throw new Error(
        `ZIP artifact (${path.basename(zipPath)}) manifest version / key / Extension ID does not match unpacked build (${path.basename(outputDir)}).`,
      );
    }
  }

  return {
    status: 'PASS',
    target,
    requireRelease,
    manifestVersion: unpackedResult.manifestVersion,
    manifestHasKey: unpackedResult.manifestHasKey,
    derivedExtensionId: unpackedResult.derivedExtensionId,
    redirectUri: unpackedResult.redirectUri,
    dropboxAppKeyConfigured: Boolean(expectedAppKey),
    dropboxAppKeySource: envDropboxAppKey
      ? 'env'
      : defaultDropboxAppKey
        ? 'default'
        : 'unconfigured',
    bundledAppKeyVerified: unpackedResult.bundledAppKeyVerified,
    bundledAppKeyFiles: unpackedResult.bundledAppKeyFiles,
    scannedFiles: unpackedResult.scannedFiles,
    zipVerified: Boolean(zipResult),
    ...(zipResult
      ? {
          zipFile: path.basename(zipPath),
          zipBundledAppKeyVerified: zipResult.bundledAppKeyVerified,
          zipBundledAppKeyFiles: zipResult.bundledAppKeyFiles,
          zipScannedFiles: zipResult.scannedFiles,
        }
      : {}),
  };
}

function parseArgs(argv) {
  let target = 'unpacked';
  let requireRelease = false;
  let verifyZip = false;
  let explicitZipPath = null;
  let expectedVersion = '';
  let outputDir = DEFAULT_OUTPUT_DIR;

  for (const arg of argv) {
    if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length).trim().toLowerCase();
    } else if (arg === '--require-release') {
      requireRelease = true;
    } else if (arg === '--zip') {
      verifyZip = true;
    } else if (arg.startsWith('--zip=')) {
      verifyZip = true;
      explicitZipPath = path.resolve(process.cwd(), arg.slice('--zip='.length).trim());
    } else if (arg.startsWith('--expected-version=')) {
      expectedVersion = arg.slice('--expected-version='.length).trim();
    } else if (arg.startsWith('--output-dir=')) {
      outputDir = path.resolve(process.cwd(), arg.slice('--output-dir='.length).trim());
    }
  }
  if (target !== 'unpacked' && target !== 'cws') {
    throw new Error(`Invalid --target="${target}". Expected "unpacked" or "cws".`);
  }
  return { target, requireRelease, verifyZip, explicitZipPath, expectedVersion, outputDir };
}

function main() {
  const { target, requireRelease, verifyZip, explicitZipPath, expectedVersion, outputDir } =
    parseArgs(process.argv.slice(2));

  let zipPath = null;
  if (verifyZip) {
    zipPath = explicitZipPath ?? findDefaultChromeZipPath();
    if (!zipPath) {
      throw new Error(`No Chrome extension ZIP (*-chrome.zip) found in ${DEFAULT_OUTPUT_ROOT}.`);
    }
  }

  const report = verifyBuildArtifacts({
    outputDir,
    zipPath,
    target,
    requireRelease,
    expectedVersion,
  });

  console.log(JSON.stringify(report, null, 2));
}

const isDirectExecution =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  main();
}
