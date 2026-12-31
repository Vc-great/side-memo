import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const DEFAULT_OUTPUT_DIR = path.resolve(process.cwd(), '.output/chrome-mv3');
const DEFAULT_OUTPUT_ROOT = path.resolve(process.cwd(), '.output');
const DEFAULT_CANONICAL_ICON_DIR = path.resolve(process.cwd(), 'public/icon');
const PUBLIC_CONFIG_PATH = path.resolve(
  process.cwd(),
  'src/features/cloudBackup/publicAppConfig.ts',
);

const TEXT_FILE_PATTERN = /\.(js|mjs|json|html|css|svg)$/i;
const JS_BUNDLE_PATTERN = /\.(js|mjs)$/i;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export const REQUIRED_MANIFEST_ICON_SIZES = ['16', '24', '32', '48', '128'];
export const REQUIRED_ACTION_ICON_SIZES = ['16', '24', '32'];

export const FORBIDDEN_BUNDLE_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /WXT_DROPBOX_APP_SECRET/,
  /DROPBOX_APP_SECRET/,
  /client_secret\s*[:=]\s*['"][^'"]+['"]/,
];

function getPngChannelCount(colorType) {
  switch (colorType) {
    case 0:
      return 1; // Grayscale
    case 2:
      return 3; // Truecolor (RGB)
    case 3:
      return 1; // Indexed-color
    case 4:
      return 2; // Grayscale + alpha
    case 6:
      return 4; // Truecolor + alpha (RGBA)
    default:
      return null;
  }
}

/**
 * Pure Node PNG decoder & integrity validator (zero external dependencies).
 * Verifies PNG signature, all chunk CRC-32 checksums, IHDR metadata, IEND terminator,
 * and actually inflates concatenated IDAT streams to confirm the image is decodable.
 */
export function parseAndValidatePng(buffer, label = 'image.png') {
  if (!Buffer.isBuffer(buffer) || buffer.length < 33) {
    throw new Error(`[${label}] Invalid PNG: buffer is empty or truncated.`);
  }
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`[${label}] Invalid PNG: signature header does not match PNG specification.`);
  }

  let pos = 8;
  let ihdr = null;
  let sawIend = false;
  const idatChunks = [];

  while (pos < buffer.length) {
    if (pos + 12 > buffer.length) {
      throw new Error(`[${label}] Invalid PNG: truncated chunk header at byte offset ${pos}.`);
    }
    const chunkLen = buffer.readUInt32BE(pos);
    const chunkType = buffer.subarray(pos + 4, pos + 8).toString('ascii');
    const dataStart = pos + 8;
    const dataEnd = dataStart + chunkLen;
    const crcOffset = dataEnd;

    if (crcOffset + 4 > buffer.length) {
      throw new Error(
        `[${label}] Invalid PNG: truncated chunk "${chunkType}" at byte offset ${pos}.`,
      );
    }

    const expectedCrc = buffer.readUInt32BE(crcOffset);
    const actualCrc = zlib.crc32(buffer.subarray(pos + 4, dataEnd)) >>> 0;
    if (actualCrc !== expectedCrc) {
      throw new Error(
        `[${label}] Corrupted PNG: CRC mismatch in "${chunkType}" chunk (expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)}).`,
      );
    }

    const chunkData = buffer.subarray(dataStart, dataEnd);

    if (ihdr === null) {
      if (chunkType !== 'IHDR' || chunkLen !== 13) {
        throw new Error(
          `[${label}] Invalid PNG: first chunk must be 13-byte IHDR, got "${chunkType}" (${chunkLen} bytes).`,
        );
      }
      const width = chunkData.readUInt32BE(0);
      const height = chunkData.readUInt32BE(4);
      const bitDepth = chunkData[8];
      const colorType = chunkData[9];
      const compressionMethod = chunkData[10];
      const filterMethod = chunkData[11];
      const interlaceMethod = chunkData[12];

      if (width === 0 || height === 0) {
        throw new Error(`[${label}] Invalid PNG: dimensions must be > 0 (got ${width}x${height}).`);
      }
      if (compressionMethod !== 0 || filterMethod !== 0) {
        throw new Error(
          `[${label}] Invalid PNG: unsupported compression (${compressionMethod}) or filter (${filterMethod}) method.`,
        );
      }
      const channels = getPngChannelCount(colorType);
      if (channels === null) {
        throw new Error(`[${label}] Invalid PNG: unsupported colorType (${colorType}).`);
      }
      if (![1, 2, 4, 8, 16].includes(bitDepth)) {
        throw new Error(`[${label}] Invalid PNG: unsupported bitDepth (${bitDepth}).`);
      }

      ihdr = { width, height, bitDepth, colorType, channels, interlaceMethod };
    } else if (chunkType === 'IDAT') {
      idatChunks.push(chunkData);
    } else if (chunkType === 'IEND') {
      if (chunkLen !== 0) {
        throw new Error(`[${label}] Invalid PNG: IEND chunk must have length 0.`);
      }
      sawIend = true;
      break;
    }

    pos = crcOffset + 4;
  }

  if (!ihdr) {
    throw new Error(`[${label}] Invalid PNG: missing IHDR chunk.`);
  }
  if (!sawIend) {
    throw new Error(`[${label}] Invalid PNG: missing IEND terminator chunk.`);
  }
  if (idatChunks.length === 0) {
    throw new Error(`[${label}] Invalid PNG: missing IDAT image data chunks.`);
  }

  let inflated;
  try {
    inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  } catch (error) {
    throw new Error(
      `[${label}] Corrupted PNG: failed to decompress IDAT stream (${error instanceof Error ? error.message : String(error)}).`,
      { cause: error },
    );
  }

  if (ihdr.interlaceMethod === 0) {
    const scanlineBytes = 1 + Math.ceil((ihdr.width * ihdr.channels * ihdr.bitDepth) / 8);
    const expectedDecodedBytes = ihdr.height * scanlineBytes;
    if (inflated.length !== expectedDecodedBytes) {
      throw new Error(
        `[${label}] Corrupted PNG: decoded pixel stream length (${inflated.length}) does not match expected ${expectedDecodedBytes} bytes for ${ihdr.width}x${ihdr.height}.`,
      );
    }
  } else if (inflated.length === 0) {
    throw new Error(`[${label}] Corrupted PNG: empty interlaced IDAT stream.`);
  }

  return {
    width: ihdr.width,
    height: ihdr.height,
    bitDepth: ihdr.bitDepth,
    colorType: ihdr.colorType,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
  };
}

function normalizeArtifactRelativePath(rawPath, label) {
  if (typeof rawPath !== 'string' || rawPath.trim().length === 0) {
    throw new Error(`[${label}] Icon path must be a non-empty string.`);
  }
  const normalized = rawPath.trim().replace(/^\/+/, '').replace(/^\.\//, '');
  if (
    normalized.length === 0 ||
    normalized.includes('..') ||
    normalized.includes('\\') ||
    path.isAbsolute(normalized)
  ) {
    throw new Error(`[${label}] Unsafe or invalid relative icon path: "${rawPath}".`);
  }
  return normalized;
}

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

function collectArtifactEntriesFromDir(dir, rootDir = dir) {
  const textEntries = new Map();
  const binaryEntries = new Map();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const child = collectArtifactEntriesFromDir(fullPath, rootDir);
      for (const [rel, content] of child.textEntries) {
        textEntries.set(rel, content);
      }
      for (const [rel, buf] of child.binaryEntries) {
        binaryEntries.set(rel, buf);
      }
    } else {
      const relPath = path.relative(rootDir, fullPath).split(path.sep).join('/');
      const buf = fs.readFileSync(fullPath);
      binaryEntries.set(relPath, buf);
      if (TEXT_FILE_PATTERN.test(entry.name)) {
        textEntries.set(relPath, buf.toString('utf-8'));
      }
    }
  }
  return { textEntries, binaryEntries };
}

/**
 * Pure Node ZIP reader (using built-in `zlib.inflateRawSync`, zero external dependencies)
 * that extracts all files (both UTF-8 text and binary assets such as PNG icons) from a ZIP archive.
 */
export function readZipAllEntries(zipPath) {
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
  const textEntries = new Map();
  const binaryEntries = new Map();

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

    if (fileName.endsWith('/')) {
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
      rawData = Buffer.from(compressedData);
    } else if (compressionMethod === 8) {
      rawData = zlib.inflateRawSync(compressedData);
    } else {
      throw new Error(
        `Unsupported ZIP compression method (${compressionMethod}) for "${fileName}" in ${zipPath}`,
      );
    }
    binaryEntries.set(fileName, rawData);
    if (TEXT_FILE_PATTERN.test(fileName)) {
      textEntries.set(fileName, rawData.toString('utf-8'));
    }
  }

  return { textEntries, binaryEntries };
}

export function readZipTextEntries(zipPath) {
  return readZipAllEntries(zipPath).textEntries;
}

function verifyManifestIcons({ artifactLabel, manifest, binaryEntries, textEntries }) {
  const iconsMap = manifest.icons;
  if (!iconsMap || typeof iconsMap !== 'object' || Array.isArray(iconsMap)) {
    throw new Error(`[${artifactLabel}] manifest.icons must be explicitly configured.`);
  }

  for (const requiredSize of REQUIRED_MANIFEST_ICON_SIZES) {
    if (!(requiredSize in iconsMap)) {
      throw new Error(
        `[${artifactLabel}] manifest.icons is missing required size "${requiredSize}".`,
      );
    }
  }

  const actionIconMap = manifest.action?.default_icon;
  if (!actionIconMap || typeof actionIconMap !== 'object' || Array.isArray(actionIconMap)) {
    throw new Error(
      `[${artifactLabel}] manifest.action.default_icon must be explicitly configured as a size map.`,
    );
  }

  for (const requiredSize of REQUIRED_ACTION_ICON_SIZES) {
    if (!(requiredSize in actionIconMap)) {
      throw new Error(
        `[${artifactLabel}] manifest.action.default_icon is missing required size "${requiredSize}".`,
      );
    }
  }

  const verifiedIcons = {};

  const validateIconMap = (mapObj, fieldName) => {
    for (const [sizeKey, rawIconPath] of Object.entries(mapObj)) {
      if (!/^\d+$/.test(sizeKey)) {
        throw new Error(
          `[${artifactLabel}] ${fieldName} has non-numeric icon size key "${sizeKey}".`,
        );
      }
      const expectedSize = Number(sizeKey);
      const relPath = normalizeArtifactRelativePath(
        rawIconPath,
        `${artifactLabel}:${fieldName}[${sizeKey}]`,
      );
      if (!relPath.toLowerCase().endsWith('.png')) {
        throw new Error(
          `[${artifactLabel}] ${fieldName}[${sizeKey}] must reference a .png icon file (got "${relPath}").`,
        );
      }

      if (verifiedIcons[sizeKey] && verifiedIcons[sizeKey].path !== relPath) {
        throw new Error(
          `[${artifactLabel}] ${fieldName}[${sizeKey}] ("${relPath}") does not match manifest.icons[${sizeKey}] ("${verifiedIcons[sizeKey].path}").`,
        );
      }

      const fileBuf = binaryEntries.get(relPath);
      if (!fileBuf) {
        throw new Error(
          `[${artifactLabel}] Icon file "${relPath}" declared by ${fieldName}[${sizeKey}] does not exist in artifact.`,
        );
      }

      const decoded = parseAndValidatePng(fileBuf, `${artifactLabel}:${relPath}`);
      if (decoded.width !== expectedSize || decoded.height !== expectedSize) {
        throw new Error(
          `[${artifactLabel}] Icon "${relPath}" declared for size ${expectedSize}x${expectedSize} actually has dimensions ${decoded.width}x${decoded.height}.`,
        );
      }

      verifiedIcons[sizeKey] = {
        path: relPath,
        width: decoded.width,
        height: decoded.height,
        sha256: decoded.sha256,
      };
    }
  };

  validateIconMap(iconsMap, 'manifest.icons');
  validateIconMap(actionIconMap, 'manifest.action.default_icon');

  // Verify HTML entrypoints declare valid favicons pointing to files that exist in the artifact
  for (const htmlFile of ['options.html', 'sidepanel.html']) {
    const htmlContent = textEntries.get(htmlFile);
    if (!htmlContent) {
      continue;
    }
    const iconLinkMatches = [...htmlContent.matchAll(/<link\b[^>]*rel=["']icon["'][^>]*>/gi)];
    if (iconLinkMatches.length === 0) {
      throw new Error(`[${artifactLabel}] ${htmlFile} is missing a <link rel="icon"> favicon.`);
    }
    for (const match of iconLinkMatches) {
      const hrefMatch = match[0].match(/href=["']([^"']+)["']/i);
      if (!hrefMatch) {
        throw new Error(`[${artifactLabel}] ${htmlFile} has a <link rel="icon"> without href.`);
      }
      const relHref = normalizeArtifactRelativePath(hrefMatch[1], `${artifactLabel}:${htmlFile}`);
      if (!binaryEntries.has(relHref)) {
        throw new Error(
          `[${artifactLabel}] Favicon "${relHref}" referenced by ${htmlFile} does not exist in artifact.`,
        );
      }
    }
  }

  return verifiedIcons;
}

function verifyCanonicalBrandIcons(artifactLabel, verifiedIcons, canonicalIconDir) {
  if (!canonicalIconDir || !fs.existsSync(canonicalIconDir)) {
    return;
  }
  for (const sizeKey of REQUIRED_MANIFEST_ICON_SIZES) {
    const builtIcon = verifiedIcons[sizeKey];
    const canonicalPath = path.join(canonicalIconDir, `${sizeKey}.png`);
    if (!fs.existsSync(canonicalPath)) {
      throw new Error(
        `[${artifactLabel}] Canonical brand icon missing at ${canonicalPath}; run "pnpm icons:generate".`,
      );
    }
    const canonicalBuf = fs.readFileSync(canonicalPath);
    const canonicalSha = crypto.createHash('sha256').update(canonicalBuf).digest('hex');
    if (!builtIcon || builtIcon.sha256 !== canonicalSha) {
      throw new Error(
        `[${artifactLabel}] Built icon "${builtIcon?.path ?? `icon/${sizeKey}.png`}" does not match canonical brand asset ${path.relative(process.cwd(), canonicalPath)}.`,
      );
    }
  }
}

const REQUIRED_LOCALES = ['en', 'zh_CN'];

function verifyManifestLocales({ artifactLabel, manifest, entries }) {
  if (manifest.default_locale !== 'en') {
    throw new Error(
      `[${artifactLabel}] manifest.default_locale must be "en", got ${JSON.stringify(manifest.default_locale)}.`,
    );
  }
  const catalogs = {};
  for (const locale of REQUIRED_LOCALES) {
    const raw = entries.get(`_locales/${locale}/messages.json`);
    if (!raw) {
      throw new Error(`[${artifactLabel}] _locales/${locale}/messages.json not found in artifact.`);
    }
    try {
      catalogs[locale] = JSON.parse(raw);
    } catch {
      throw new Error(`[${artifactLabel}] _locales/${locale}/messages.json is not valid JSON.`);
    }
  }
  const msgRefs = new Set(
    [...JSON.stringify(manifest).matchAll(/__MSG_([A-Za-z0-9_@]+)__/g)].map((m) => m[1]),
  );
  for (const locale of REQUIRED_LOCALES) {
    for (const ref of msgRefs) {
      if (typeof catalogs[locale]?.[ref]?.message !== 'string') {
        throw new Error(
          `[${artifactLabel}] manifest references __MSG_${ref}__ but _locales/${locale}/messages.json does not define it.`,
        );
      }
    }
  }
}

export function verifyArtifactEntries({
  artifactLabel,
  entries,
  binaryEntries = new Map(),
  target,
  requireRelease,
  expectedAppKey,
  expectedPublicKeyOverride,
  officialExtensionId,
  expectedVersion = '',
  canonicalIconDir = null,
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

  // 1b. Localization gate (Phase 2C): default_locale + required _locales catalogs
  verifyManifestLocales({ artifactLabel, manifest, entries });

  // 2. Icon & brand asset integrity gate
  const verifiedIcons = verifyManifestIcons({
    artifactLabel,
    manifest,
    binaryEntries,
    textEntries: entries,
  });
  verifyCanonicalBrandIcons(artifactLabel, verifiedIcons, canonicalIconDir);

  // 3. Distribution-specific manifest.key & derived Extension ID checks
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

  // 4. Direct verification of expected public Dropbox App Key inside compiled JS bundles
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
    iconsVerified: true,
    verifiedIcons,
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
  canonicalIconDir = DEFAULT_CANONICAL_ICON_DIR,
}) {
  if (!fs.existsSync(path.join(outputDir, 'manifest.json'))) {
    throw new Error(`Built manifest not found at ${path.join(outputDir, 'manifest.json')}.`);
  }

  const envDropboxAppKey = env.WXT_DROPBOX_APP_KEY?.trim() ?? '';
  const defaultDropboxAppKey = readDefaultDropboxAppKeyFromSource(configPath);
  const expectedAppKey = envDropboxAppKey || defaultDropboxAppKey;
  const expectedPublicKeyOverride = env.WXT_EXTENSION_PUBLIC_KEY?.trim() ?? '';
  const officialExtensionId = readOfficialExtensionIdFromSource(configPath);

  const unpacked = collectArtifactEntriesFromDir(outputDir);
  const unpackedResult = verifyArtifactEntries({
    artifactLabel: path.basename(outputDir),
    entries: unpacked.textEntries,
    binaryEntries: unpacked.binaryEntries,
    target,
    requireRelease,
    expectedAppKey,
    expectedPublicKeyOverride,
    officialExtensionId,
    expectedVersion,
    canonicalIconDir,
  });

  let zipResult = null;
  if (zipPath) {
    if (!fs.existsSync(zipPath)) {
      throw new Error(`Expected Chrome extension ZIP not found at ${zipPath}.`);
    }
    const zip = readZipAllEntries(zipPath);
    zipResult = verifyArtifactEntries({
      artifactLabel: path.basename(zipPath),
      entries: zip.textEntries,
      binaryEntries: zip.binaryEntries,
      target,
      requireRelease,
      expectedAppKey,
      expectedPublicKeyOverride,
      officialExtensionId,
      expectedVersion,
      canonicalIconDir,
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

    if (JSON.stringify(zipResult.verifiedIcons) !== JSON.stringify(unpackedResult.verifiedIcons)) {
      throw new Error(
        `ZIP artifact (${path.basename(zipPath)}) icon assets do not match unpacked build (${path.basename(outputDir)}).`,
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
    iconsVerified: unpackedResult.iconsVerified,
    verifiedIcons: unpackedResult.verifiedIcons,
    scannedFiles: unpackedResult.scannedFiles,
    zipVerified: Boolean(zipResult),
    ...(zipResult
      ? {
          zipFile: path.basename(zipPath),
          zipBundledAppKeyVerified: zipResult.bundledAppKeyVerified,
          zipBundledAppKeyFiles: zipResult.bundledAppKeyFiles,
          zipIconsVerified: zipResult.iconsVerified,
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
