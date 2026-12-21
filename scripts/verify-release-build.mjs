import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const OUTPUT_DIR = path.resolve(process.cwd(), '.output/chrome-mv3');
const PUBLIC_CONFIG_PATH = path.resolve(
  process.cwd(),
  'src/features/cloudBackup/publicAppConfig.ts',
);

const FORBIDDEN_BUNDLE_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /WXT_DROPBOX_APP_SECRET/,
  /DROPBOX_APP_SECRET/,
  /client_secret\s*[:=]\s*['"][^'"]+['"]/,
];

function deriveChromeExtensionIdFromBase64PublicKey(base64PublicKey) {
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

function readDefaultDropboxAppKeyFromSource() {
  const source = fs.readFileSync(PUBLIC_CONFIG_PATH, 'utf-8');
  const match = source.match(/export const DEFAULT_DROPBOX_APP_KEY\s*=\s*'([^']*)';/);
  return match ? match[1].trim() : '';
}

function readOfficialExtensionIdFromSource() {
  const source = fs.readFileSync(PUBLIC_CONFIG_PATH, 'utf-8');
  const match = source.match(/export const OFFICIAL_EXTENSION_ID\s*=\s*'([a-p]{32})';/);
  return match ? match[1] : '';
}

function collectTextFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTextFiles(fullPath));
    } else if (/\.(js|mjs|json|html|css)$/i.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

function parseArgs(argv) {
  let target = 'unpacked';
  let requireRelease = false;
  for (const arg of argv) {
    if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length).trim().toLowerCase();
    } else if (arg === '--require-release') {
      requireRelease = true;
    }
  }
  if (target !== 'unpacked' && target !== 'cws') {
    throw new Error(`Invalid --target="${target}". Expected "unpacked" or "cws".`);
  }
  return { target, requireRelease };
}

function main() {
  const { target, requireRelease } = parseArgs(process.argv.slice(2));
  const manifestPath = path.join(OUTPUT_DIR, 'manifest.json');

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Built manifest not found at ${manifestPath}. Run build first.`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));

  // 1. Minimal permissions boundary
  const permissions = [...(manifest.permissions ?? [])].sort();
  if (JSON.stringify(permissions) !== JSON.stringify(['sidePanel', 'storage'])) {
    throw new Error(`Unexpected manifest.permissions: ${JSON.stringify(permissions)}`);
  }
  if (JSON.stringify(manifest.optional_permissions ?? []) !== JSON.stringify(['identity'])) {
    throw new Error(
      `Unexpected manifest.optional_permissions: ${JSON.stringify(manifest.optional_permissions)}`,
    );
  }
  if (manifest.host_permissions !== undefined || manifest.optional_host_permissions !== undefined) {
    throw new Error('host_permissions and optional_host_permissions must remain undefined.');
  }

  // 2. Distribution-specific manifest.key rules
  const officialExtensionId = readOfficialExtensionIdFromSource();
  let derivedExtensionId = null;

  if (target === 'cws') {
    if (manifest.key !== undefined) {
      throw new Error('Chrome Web Store build MUST NOT contain manifest.key.');
    }
  } else {
    if (typeof manifest.key !== 'string' || manifest.key.trim().length === 0) {
      throw new Error('Unpacked build MUST contain a valid manifest.key to pin Extension ID.');
    }
    derivedExtensionId = deriveChromeExtensionIdFromBase64PublicKey(manifest.key.trim());
    const hasCustomPublicKeyOverride = Boolean(process.env.WXT_EXTENSION_PUBLIC_KEY?.trim());
    if (
      !hasCustomPublicKeyOverride &&
      officialExtensionId &&
      derivedExtensionId !== officialExtensionId
    ) {
      throw new Error(
        `Derived Extension ID (${derivedExtensionId}) does not match OFFICIAL_EXTENSION_ID (${officialExtensionId}).`,
      );
    }
  }

  // 3. Strict release gate for Dropbox public App Key
  const envDropboxAppKey = process.env.WXT_DROPBOX_APP_KEY?.trim() ?? '';
  const defaultDropboxAppKey = readDefaultDropboxAppKeyFromSource();
  const effectiveDropboxAppKey = envDropboxAppKey || defaultDropboxAppKey;

  if (requireRelease && !effectiveDropboxAppKey) {
    throw new Error(
      'Release verification failed: Dropbox public App Key is missing (neither WXT_DROPBOX_APP_KEY nor DEFAULT_DROPBOX_APP_KEY is configured).',
    );
  }

  // 4. Secret / private key leak scan across built artifacts
  const builtFiles = collectTextFiles(OUTPUT_DIR);
  for (const filePath of builtFiles) {
    const content = fs.readFileSync(filePath, 'utf-8');
    for (const pattern of FORBIDDEN_BUNDLE_PATTERNS) {
      if (pattern.test(content)) {
        throw new Error(
          `Forbidden secret or private key pattern (${pattern}) found in ${path.relative(OUTPUT_DIR, filePath)}.`,
        );
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        target,
        requireRelease,
        manifestHasKey: manifest.key !== undefined,
        derivedExtensionId,
        redirectUri: derivedExtensionId ? `https://${derivedExtensionId}.chromiumapp.org/` : null,
        dropboxAppKeyConfigured: Boolean(effectiveDropboxAppKey),
        dropboxAppKeySource: envDropboxAppKey
          ? 'env'
          : defaultDropboxAppKey
            ? 'default'
            : 'unconfigured',
        scannedFiles: builtFiles.length,
      },
      null,
      2,
    ),
  );
}

main();
