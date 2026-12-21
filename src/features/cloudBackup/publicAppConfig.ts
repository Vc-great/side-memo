/**
 * SideMemo centralized public distribution & OAuth application configuration.
 *
 * Security boundaries:
 * - Contains ONLY public identifiers (Dropbox public OAuth App Key and Chrome extension SPKI public key).
 * - NEVER place App Secret, Access Token, Refresh Token, or extension signing private keys (.pem) here.
 * - NEVER put a placeholder or fake App Key here to bypass configuration checks.
 */

export type DistributionTarget = 'unpacked' | 'cws';
export type DropboxAppKeySource = 'env' | 'default' | 'unconfigured';

/**
 * Official SideMemo Dropbox OAuth 2.0 Public Client App Key (Scoped access + App folder, PKCE S256).
 *
 * Registered with exact Redirect URI `https://focchnhijoccdbhdfhdngbkaheafbkjh.chromiumapp.org/`
 * and minimal 3 App Folder scopes (`files.metadata.read`, `files.content.read`, `files.content.write`).
 */
export const DEFAULT_DROPBOX_APP_KEY = '8a0f1m64q7yoy7h';

/**
 * Official SideMemo Chrome Web Store Draft RSA-2048 SPKI public key (Base64 DER, public-only).
 *
 * Included as `manifest.key` ONLY for unpacked/developer-mode builds (local dev, CI unpacked,
 * GitHub Releases unpacked) so all non-store distributions share the exact same Extension ID
 * as the Chrome Web Store build. Stripped automatically when `WXT_DISTRIBUTION_TARGET=cws`.
 */
export const DEFAULT_EXTENSION_PUBLIC_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsPBvfYxtSTkfXn7hbudL4ijW5XZQFVajSQmWuqpjMe1Or1h4udjzhP2WFhC7g49DL5y3g5ep2zYojmGp0Pkmw8GqWlEpou38R8yx8xG5C1WWecy3q64vHFO9UEQiF7Qui9zzSROhaftZGFpKC1+L3VRRtTGsW3465l61eak39VsJT2fVsf6R3yZ7bZhYoMDqP4YypaSXgCNxhm+T5lc+iLPks+MXrr+47ekwI+7m+CVhF3ROnz7bT93eVWQycjvBnVmhQ+GFyPwQdg2VRWaHIIMVJhpKkHRQMFopLF9Px3NLWFun3Sv5QV3bWP3G8VaY7ytW1j+Kvfx10LoE7WybYwIDAQAB';

/**
 * Deterministic 32-character Chrome Extension ID derived from DEFAULT_EXTENSION_PUBLIC_KEY.
 */
export const OFFICIAL_EXTENSION_ID = 'focchnhijoccdbhdfhdngbkaheafbkjh';

/**
 * Exact OAuth Redirect URI returned by `chrome.identity.getRedirectURL()` for OFFICIAL_EXTENSION_ID.
 * Must be registered verbatim (including the trailing slash) in Dropbox Developer Console.
 */
export const OFFICIAL_DROPBOX_REDIRECT_URI = `https://${OFFICIAL_EXTENSION_ID}.chromiumapp.org/`;

/**
 * Minimal verified Dropbox App Folder scopes required by SideMemo Phase 2B V1.
 */
export const DROPBOX_REQUIRED_SCOPES = [
  'files.metadata.read',
  'files.content.read',
  'files.content.write',
] as const;

export interface ResolvedDropboxAppKey {
  appKey: string;
  configured: boolean;
  source: DropboxAppKeySource;
}

export function normalizeDistributionTarget(raw?: string | null): DistributionTarget {
  const normalized = (raw ?? '').trim().toLowerCase();
  if (!normalized || normalized === 'unpacked') {
    return 'unpacked';
  }
  if (normalized === 'cws') {
    return 'cws';
  }
  throw new Error(`Invalid WXT_DISTRIBUTION_TARGET="${raw ?? ''}". Expected "unpacked" or "cws".`);
}

/**
 * Resolves Dropbox public App Key with strict priority:
 * 1. Explicit developer / CI environment variable (`WXT_DROPBOX_APP_KEY`)
 * 2. Built-in official SideMemo default public App Key (`DEFAULT_DROPBOX_APP_KEY`)
 */
export function resolveDropboxAppKey(
  envAppKey?: string | null,
  defaultAppKey: string = DEFAULT_DROPBOX_APP_KEY,
): ResolvedDropboxAppKey {
  const trimmedEnv = typeof envAppKey === 'string' ? envAppKey.trim() : '';
  if (trimmedEnv.length > 0) {
    return {
      appKey: trimmedEnv,
      configured: true,
      source: 'env',
    };
  }

  const trimmedDefault = defaultAppKey.trim();
  if (trimmedDefault.length > 0) {
    return {
      appKey: trimmedDefault,
      configured: true,
      source: 'default',
    };
  }

  return {
    appKey: '',
    configured: false,
    source: 'unconfigured',
  };
}

/**
 * Resolves `manifest.key` according to distribution target:
 * - `cws`: ALWAYS omitted (Chrome Web Store manages signing and rejects `manifest.key`).
 * - `unpacked`: uses `WXT_EXTENSION_PUBLIC_KEY` override when set, otherwise `DEFAULT_EXTENSION_PUBLIC_KEY`.
 */
export function resolveManifestPublicKey(options: {
  target: DistributionTarget;
  envPublicKey?: string | null;
  defaultPublicKey?: string;
}): string | undefined {
  if (options.target === 'cws') {
    return undefined;
  }

  const trimmedEnv = typeof options.envPublicKey === 'string' ? options.envPublicKey.trim() : '';
  if (trimmedEnv.length > 0) {
    return trimmedEnv;
  }

  const fallback = (options.defaultPublicKey ?? DEFAULT_EXTENSION_PUBLIC_KEY).trim();
  return fallback.length > 0 ? fallback : undefined;
}

/**
 * Validates formal release build prerequisites. Throws if required OAuth or manifest.key
 * configuration is missing so release pipelines never emit a broken or Dropbox-disabled package.
 */
export function assertReleaseBuildConfig(options: {
  target: DistributionTarget;
  resolvedDropboxKey: ResolvedDropboxAppKey;
  manifestPublicKey?: string;
}): void {
  if (!options.resolvedDropboxKey.configured) {
    throw new Error(
      '[SideMemo] Release build blocked: Dropbox public App Key is missing. Set WXT_DROPBOX_APP_KEY or configure DEFAULT_DROPBOX_APP_KEY before building a formal release package.',
    );
  }
  if (options.target === 'unpacked' && !options.manifestPublicKey) {
    throw new Error(
      '[SideMemo] Release build blocked: unpacked distribution requires a pinned Chrome extension public key (manifest.key).',
    );
  }
}
