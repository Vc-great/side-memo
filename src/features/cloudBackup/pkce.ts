import { t } from '@/i18n';
import {
  CloudBackupError,
  DROPBOX_MINIMAL_SCOPES,
  DROPBOX_OAUTH_AUTHORIZE_URL,
} from '@/schemas/cloudBackup';

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Generates an RFC 7636 PKCE code_verifier (64 base64url chars from 48 random bytes).
 */
export function generateCodeVerifier(randomBytesLength = 48): string {
  const bytes = new Uint8Array(randomBytesLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

/**
 * Derives an RFC 7636 S256 PKCE code_challenge from a code_verifier using Web Crypto SHA-256.
 */
export async function deriveCodeChallengeS256(codeVerifier: string): Promise<string> {
  const encoded = new TextEncoder().encode(codeVerifier);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return bytesToBase64Url(new Uint8Array(digest));
}

/**
 * Generates a high-entropy OAuth CSRF state parameter (43 base64url chars from 32 random bytes).
 */
export function generateOAuthState(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export interface BuildDropboxAuthorizeUrlParams {
  appKey: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  scopes?: readonly string[];
}

/**
 * Builds the Dropbox OAuth 2.0 Authorization Code + PKCE (S256) URL with offline access.
 */
export function buildDropboxAuthorizeUrl(params: BuildDropboxAuthorizeUrlParams): string {
  const appKey = params.appKey.trim();
  if (!appKey) {
    throw new CloudBackupError({
      category: 'CONFIG_INVALID',
      message: t('cloudBackup.msg.appKeyMissing'),
    });
  }

  const scopes = params.scopes ?? DROPBOX_MINIMAL_SCOPES;
  const url = new URL(DROPBOX_OAUTH_AUTHORIZE_URL);
  url.searchParams.set('client_id', appKey);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('token_access_type', 'offline');
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', params.state);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', scopes.join(' '));
  return url.toString();
}

export interface ParsedOAuthCallback {
  code: string;
  state: string;
}

/**
 * Parses and validates the redirect URL returned by chrome.identity.launchWebAuthFlow().
 * Strictly validates CSRF state before returning the authorization code.
 */
export function parseOAuthCallbackUrl(
  callbackUrl: string,
  expectedState: string,
): ParsedOAuthCallback {
  let parsed: URL;
  try {
    parsed = new URL(callbackUrl);
  } catch (error: unknown) {
    throw new CloudBackupError({
      category: 'API_ERROR',
      message: t('cloudBackup.msg.callbackInvalid'),
      cause: error,
    });
  }

  const errorCode = parsed.searchParams.get('error');
  if (errorCode) {
    if (errorCode === 'access_denied') {
      throw new CloudBackupError({
        category: 'AUTH_DENIED',
        message: t('cloudBackup.msg.userDenied'),
        dropboxErrorSummary: errorCode,
      });
    }
    throw new CloudBackupError({
      category: 'API_ERROR',
      message: t('cloudBackup.msg.authReturnedError', [redactSensitiveText(errorCode)]),
      dropboxErrorSummary: redactSensitiveText(errorCode),
    });
  }

  const returnedState = parsed.searchParams.get('state');
  if (!returnedState || returnedState !== expectedState) {
    throw new CloudBackupError({
      category: 'AUTH_STATE_MISMATCH',
      message: t('cloudBackup.msg.stateMismatch'),
    });
  }

  const code = parsed.searchParams.get('code');
  if (!code || code.trim().length === 0) {
    throw new CloudBackupError({
      category: 'API_ERROR',
      message: t('cloudBackup.msg.codeMissing'),
    });
  }

  return {
    code: code.trim(),
    state: returnedState,
  };
}

/**
 * Dropbox requires the `Dropbox-API-Arg` header to be HTTP-header-safe ASCII JSON:
 * every character >= 0x7F must be escaped as `\uXXXX`.
 */
export function encodeDropboxApiArgHeader(arg: unknown): string {
  const json = JSON.stringify(arg);
  return json.replace(/[\u007f-\uffff]/g, (char) => {
    return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`;
  });
}

const SENSITIVE_PATTERNS: readonly RegExp[] = [
  /(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi,
  /\bsl\.[A-Za-z0-9._~+/=-]{8,}\b/g,
  /((?:access_token|refresh_token|code_verifier|client_secret|authorization_code|code)\s*[:=]\s*["']?)[^\s"',&}]+/gi,
];

/**
 * Defense-in-depth sanitizer ensuring tokens, auth codes, or PKCE verifiers never appear in logs or UI messages.
 */
export function redactSensitiveText(input: string, knownSecrets: readonly string[] = []): string {
  let sanitized = input;

  for (const secret of knownSecrets) {
    if (secret && secret.length >= 6) {
      sanitized = sanitized.split(secret).join('[REDACTED]');
    }
  }

  sanitized = sanitized.replace(SENSITIVE_PATTERNS[0]!, '$1[REDACTED]');
  sanitized = sanitized.replace(SENSITIVE_PATTERNS[1]!, '[REDACTED_DROPBOX_TOKEN]');
  sanitized = sanitized.replace(SENSITIVE_PATTERNS[2]!, '$1[REDACTED]');

  return sanitized;
}
