import { t } from '@/i18n';
import { z } from 'zod';
import { encodeDropboxApiArgHeader, redactSensitiveText } from '@/features/cloudBackup/pkce';
import {
  cloudBackupRepository,
  type CloudBackupRepository,
} from '@/repositories/cloudBackupRepository';
import {
  CloudBackupError,
  DROPBOX_API_BASE_URL,
  DROPBOX_CONTENT_BASE_URL,
  DROPBOX_OAUTH_TOKEN_URL,
  type DropboxAuthSession,
  type DropboxFileMetadata,
} from '@/schemas/cloudBackup';

const TOKEN_EXPIRY_SKEW_MS = 60_000;
const DEFAULT_MAX_429_RETRIES = 2;
const MAX_RETRY_DELAY_MS = 10_000;
const BASE_RETRY_DELAY_MS = 1_000;
const REFRESH_WEB_LOCK_NAME = 'sidememo-dropbox-token-refresh';

const OAuthTokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().min(1).default('bearer'),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
  account_id: z.string().optional(),
});

const DropboxFileMetadataResponseSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  path_lower: z.string().min(1),
  path_display: z.string().min(1),
  rev: z.string().min(1),
  size: z.number().nonnegative(),
  server_modified: z.string().min(1),
  content_hash: z.string().nullable().optional(),
});

export type DropboxUploadWriteMode = 'add' | { '.tag': 'update'; update: string };

export interface DropboxHttpResponse<T> {
  httpStatus: number;
  data: T;
  retries: number;
}

export interface DropboxDownloadResponse {
  httpStatus: number;
  metadata: DropboxFileMetadata;
  text: string;
  retries: number;
}

export interface DropboxMetadataLookupResponse {
  httpStatus: number;
  exists: boolean;
  metadata: DropboxFileMetadata | null;
  retries: number;
}

export interface DropboxApiClientOptions {
  repository?: CloudBackupRepository;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
  max429Retries?: number;
}

export interface DropboxRequestSessionGuard {
  expectedSessionId?: string;
}

interface ParsedDropboxErrorBody {
  errorSummary: string | null;
  oauthError: string | null;
  oauthErrorDescription: string | null;
  retryAfterSeconds: number | null;
  rootTag: string | null;
  reasonTag: string | null;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseDropboxErrorBody(rawText: string): ParsedDropboxErrorBody {
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!isRecord(parsed)) {
      return {
        errorSummary: null,
        oauthError: null,
        oauthErrorDescription: null,
        retryAfterSeconds: null,
        rootTag: null,
        reasonTag: null,
      };
    }

    const errorSummary = typeof parsed.error_summary === 'string' ? parsed.error_summary : null;
    const oauthError = typeof parsed.error === 'string' ? parsed.error : null;
    const oauthErrorDescription =
      typeof parsed.error_description === 'string' ? parsed.error_description : null;

    let retryAfterSeconds: number | null = null;
    let rootTag: string | null = null;
    let reasonTag: string | null = null;

    if (isRecord(parsed.error)) {
      rootTag = typeof parsed.error['.tag'] === 'string' ? parsed.error['.tag'] : null;
      if (
        typeof parsed.error.retry_after === 'number' &&
        Number.isFinite(parsed.error.retry_after)
      ) {
        retryAfterSeconds = parsed.error.retry_after;
      }
      if (isRecord(parsed.error.reason) && typeof parsed.error.reason['.tag'] === 'string') {
        reasonTag = parsed.error.reason['.tag'];
      } else if (isRecord(parsed.error.path) && typeof parsed.error.path['.tag'] === 'string') {
        reasonTag = parsed.error.path['.tag'];
      }
    }

    return {
      errorSummary,
      oauthError,
      oauthErrorDescription,
      retryAfterSeconds,
      rootTag,
      reasonTag,
    };
  } catch {
    return {
      errorSummary: null,
      oauthError: null,
      oauthErrorDescription: null,
      retryAfterSeconds: null,
      rootTag: null,
      reasonTag: null,
    };
  }
}

function parseRetryAfterHeader(headers: Headers): number | null {
  const raw = headers.get('Retry-After');
  if (!raw) {
    return null;
  }
  const parsed = Number.parseFloat(raw.trim());
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }
  return parsed;
}

function toDropboxFileMetadata(raw: unknown): DropboxFileMetadata {
  const parsed = DropboxFileMetadataResponseSchema.parse(raw);
  return {
    id: parsed.id,
    name: parsed.name,
    pathLower: parsed.path_lower,
    pathDisplay: parsed.path_display,
    rev: parsed.rev,
    size: parsed.size,
    serverModified: parsed.server_modified,
    contentHash: parsed.content_hash ?? null,
  };
}

function isNetworkFailure(error: unknown): boolean {
  if (error instanceof CloudBackupError) {
    return false;
  }
  if (error instanceof TypeError) {
    return true;
  }
  if (error instanceof DOMException && error.name === 'AbortError') {
    return true;
  }
  return false;
}

async function runWithOptionalWebLock<T>(lockName: string, task: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request(lockName, task);
  }
  return task();
}

export class DropboxApiClient {
  private readonly repository: CloudBackupRepository;
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;
  private readonly max429Retries: number;
  private inFlightRefreshPromise: Promise<{
    session: DropboxAuthSession;
    httpStatus: number;
  }> | null = null;

  constructor(options: DropboxApiClientOptions = {}) {
    this.repository = options.repository ?? cloudBackupRepository;
    this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.max429Retries = options.max429Retries ?? DEFAULT_MAX_429_RETRIES;
  }

  /**
   * Exchanges OAuth 2.0 Authorization Code + PKCE verifier for Access Token & Refresh Token.
   * Strictly public-client PKCE: never transmits `client_secret`.
   */
  async exchangeAuthorizationCode(params: {
    appKey: string;
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<{ session: DropboxAuthSession; httpStatus: number }> {
    const clientId = params.appKey.trim();
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: params.code,
      client_id: clientId,
      code_verifier: params.codeVerifier,
      redirect_uri: params.redirectUri,
    });

    const response = await this.executeFetch(DROPBOX_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });

    const rawText = await response.text();
    if (!response.ok) {
      const parsedError = parseDropboxErrorBody(rawText);
      const summary =
        parsedError.oauthErrorDescription ?? parsedError.oauthError ?? parsedError.errorSummary;
      throw new CloudBackupError({
        category: parsedError.oauthError === 'invalid_grant' ? 'TOKEN_REVOKED' : 'API_ERROR',
        httpStatus: response.status,
        dropboxErrorSummary: summary
          ? redactSensitiveText(summary, [params.code, params.codeVerifier])
          : null,
        message: t('cloudBackup.msg.authVerifyFailed'),
      });
    }

    let jsonPayload: unknown;
    try {
      jsonPayload = JSON.parse(rawText);
    } catch (error: unknown) {
      throw new CloudBackupError({
        category: 'VALIDATION_ERROR',
        httpStatus: response.status,
        message: t('cloudBackup.msg.authResponseMalformed'),
        cause: error,
      });
    }

    const parsed = OAuthTokenResponseSchema.safeParse(jsonPayload);
    if (!parsed.success || !parsed.data.refresh_token) {
      throw new CloudBackupError({
        category: 'VALIDATION_ERROR',
        httpStatus: response.status,
        message: t('cloudBackup.msg.noRefreshToken'),
      });
    }

    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const session: DropboxAuthSession = {
      sessionId: crypto.randomUUID(),
      clientId,
      accessToken: parsed.data.access_token,
      refreshToken: parsed.data.refresh_token,
      expiresAt: nowMs + parsed.data.expires_in * 1000,
      scope: parsed.data.scope ?? '',
      accountId: parsed.data.account_id ?? null,
      tokenType: parsed.data.token_type,
      connectedAt: nowIso,
      lastRefreshedAt: null,
    };

    await this.repository.saveSession(session);
    return { session, httpStatus: response.status };
  }

  /**
   * Singleflight Access Token refresh using persisted Refresh Token (no client_secret).
   * Concurrent callers across tabs/pages share a single refresh via Web Locks + in-process dedupe.
   */
  async refreshAccessToken(options?: {
    force?: boolean;
    staleAccessToken?: string;
    expectedSessionId?: string;
  }): Promise<{ session: DropboxAuthSession; httpStatus: number }> {
    if (this.inFlightRefreshPromise) {
      const shared = await this.inFlightRefreshPromise;
      if (
        options?.expectedSessionId !== undefined &&
        shared.session.sessionId !== options.expectedSessionId
      ) {
        throw new CloudBackupError({
          category: 'SESSION_CHANGED',
          message: t('cloudBackup.msg.sessionChangedReq'),
        });
      }
      return shared;
    }

    const force = options?.force ?? false;
    const staleAccessToken = options?.staleAccessToken;
    const expectedSessionId = options?.expectedSessionId;

    const refreshTask = runWithOptionalWebLock(REFRESH_WEB_LOCK_NAME, async () => {
      const currentSession = await this.repository.readSession();
      if (!currentSession) {
        throw new CloudBackupError({
          category: 'TOKEN_REVOKED',
          message: t('cloudBackup.msg.noValidAuth'),
        });
      }

      if (expectedSessionId !== undefined && currentSession.sessionId !== expectedSessionId) {
        throw new CloudBackupError({
          category: 'SESSION_CHANGED',
          message: t('cloudBackup.msg.sessionChangedReq'),
        });
      }

      const nowMs = this.nowFn();
      const tokenChangedByPeer =
        staleAccessToken !== undefined && currentSession.accessToken !== staleAccessToken;
      const stillFresh = currentSession.expiresAt - nowMs > TOKEN_EXPIRY_SKEW_MS;

      if (tokenChangedByPeer && stillFresh) {
        return { session: currentSession, httpStatus: 200 };
      }

      if (!force && stillFresh) {
        return { session: currentSession, httpStatus: 200 };
      }

      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: currentSession.refreshToken,
        client_id: currentSession.clientId,
      });

      const response = await this.executeFetch(DROPBOX_OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      });

      const rawText = await response.text();
      if (!response.ok) {
        const parsedError = parseDropboxErrorBody(rawText);
        if (response.status === 400 || response.status === 401) {
          if (
            parsedError.oauthError === 'invalid_grant' ||
            parsedError.oauthError === 'invalid_token' ||
            parsedError.errorSummary?.includes('invalid_access_token')
          ) {
            const latestBeforeClear = await this.repository.readSession();
            if (latestBeforeClear?.sessionId === currentSession.sessionId) {
              await this.repository.clearSession();
            }
            throw new CloudBackupError({
              category: 'TOKEN_REVOKED',
              httpStatus: response.status,
              dropboxErrorSummary: parsedError.oauthError ?? parsedError.errorSummary,
              message: t('cloudBackup.msg.authRevokedReconnect'),
            });
          }
        }
        if (response.status === 429) {
          throw new CloudBackupError({
            category: 'RATE_LIMITED',
            httpStatus: 429,
            retryAfterSeconds:
              parseRetryAfterHeader(response.headers) ?? parsedError.retryAfterSeconds,
            dropboxErrorSummary: parsedError.errorSummary ?? parsedError.oauthError,
            message: t('cloudBackup.msg.tooManyRequests'),
          });
        }
        throw new CloudBackupError({
          category: response.status >= 500 ? 'SERVER_ERROR' : 'API_ERROR',
          httpStatus: response.status,
          dropboxErrorSummary: parsedError.oauthError ?? parsedError.errorSummary,
          message:
            response.status >= 500
              ? t('cloudBackup.msg.dropboxUnavailable')
              : t('cloudBackup.msg.refreshFailed'),
        });
      }

      let jsonPayload: unknown;
      try {
        jsonPayload = JSON.parse(rawText);
      } catch (error: unknown) {
        throw new CloudBackupError({
          category: 'VALIDATION_ERROR',
          httpStatus: response.status,
          message: t('cloudBackup.msg.refreshMalformed'),
          cause: error,
        });
      }

      const parsed = OAuthTokenResponseSchema.safeParse(jsonPayload);
      if (!parsed.success) {
        throw new CloudBackupError({
          category: 'VALIDATION_ERROR',
          httpStatus: response.status,
          message: t('cloudBackup.msg.refreshBadShape'),
        });
      }

      // Guard against disconnect or account switch that happened while refresh network call was in flight
      const latestSession = await this.repository.readSession();
      if (!latestSession || latestSession.sessionId !== currentSession.sessionId) {
        throw new CloudBackupError({
          category: 'SESSION_CHANGED',
          message: t('cloudBackup.msg.refreshStale'),
        });
      }

      const refreshedAtMs = this.nowFn();
      const updatedSession: DropboxAuthSession = {
        ...latestSession,
        accessToken: parsed.data.access_token,
        refreshToken: parsed.data.refresh_token ?? latestSession.refreshToken,
        tokenType: parsed.data.token_type,
        expiresAt: refreshedAtMs + parsed.data.expires_in * 1000,
        scope: parsed.data.scope ?? latestSession.scope,
        lastRefreshedAt: new Date(refreshedAtMs).toISOString(),
      };

      await this.repository.saveSession(updatedSession);
      return { session: updatedSession, httpStatus: response.status };
    });

    this.inFlightRefreshPromise = refreshTask;
    try {
      return await refreshTask;
    } finally {
      if (this.inFlightRefreshPromise === refreshTask) {
        this.inFlightRefreshPromise = null;
      }
    }
  }

  /**
   * Revokes the current access token (which in Dropbox also invalidates the linked refresh grant).
   */
  async revokeAccessToken(accessToken: string): Promise<{ httpStatus: number }> {
    const response = await this.executeFetch(`${DROPBOX_API_BASE_URL}/auth/token/revoke`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (!response.ok) {
      const rawText = await response.text();
      const parsedError = parseDropboxErrorBody(rawText);
      throw new CloudBackupError({
        category: response.status === 401 ? 'TOKEN_REVOKED' : 'API_ERROR',
        httpStatus: response.status,
        dropboxErrorSummary: parsedError.errorSummary,
        message: t('cloudBackup.msg.revokeRemoteFailed'),
      });
    }

    return { httpStatus: response.status };
  }

  async getMetadata(
    filePath: string,
    guard?: DropboxRequestSessionGuard,
  ): Promise<DropboxMetadataLookupResponse> {
    const { response, retries } = await this.requestAuthorizedWithRetry(
      `${DROPBOX_API_BASE_URL}/files/get_metadata`,
      (accessToken) => ({
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          path: filePath,
          include_deleted: false,
        }),
      }),
      guard,
    );

    const rawText = await response.text();
    if (response.ok) {
      const parsedJson: unknown = JSON.parse(rawText);
      return {
        httpStatus: response.status,
        exists: true,
        metadata: toDropboxFileMetadata(parsedJson),
        retries,
      };
    }

    const parsedError = parseDropboxErrorBody(rawText);
    if (
      response.status === 409 &&
      (parsedError.errorSummary?.includes('path/not_found') ||
        parsedError.reasonTag === 'not_found')
    ) {
      return {
        httpStatus: response.status,
        exists: false,
        metadata: null,
        retries,
      };
    }

    throw this.buildApiError(response.status, parsedError, t('cloudBackup.msg.checkFailed'));
  }

  /**
   * Uploads content using strict WriteMode (`add` or `update(rev)`) with `autorename: false`
   * and `strict_conflict: true`. Never uses unconditional `overwrite`.
   */
  async uploadFile(
    params: {
      path: string;
      content: string;
      mode: DropboxUploadWriteMode;
    },
    guard?: DropboxRequestSessionGuard,
  ): Promise<DropboxHttpResponse<DropboxFileMetadata>> {
    const apiArg = encodeDropboxApiArgHeader({
      path: params.path,
      mode: params.mode,
      autorename: false,
      mute: true,
      strict_conflict: true,
    });

    const { response, retries } = await this.requestAuthorizedWithRetry(
      `${DROPBOX_CONTENT_BASE_URL}/files/upload`,
      (accessToken) => ({
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/octet-stream',
          'Dropbox-API-Arg': apiArg,
        },
        body: params.content,
      }),
      guard,
    );

    const rawText = await response.text();
    if (!response.ok) {
      const parsedError = parseDropboxErrorBody(rawText);
      throw this.buildApiError(response.status, parsedError, t('cloudBackup.msg.uploadFailed'));
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch (error: unknown) {
      throw new CloudBackupError({
        category: 'VALIDATION_ERROR',
        httpStatus: response.status,
        message: t('cloudBackup.msg.uploadMalformed'),
        cause: error,
      });
    }

    return {
      httpStatus: response.status,
      data: toDropboxFileMetadata(parsedJson),
      retries,
    };
  }

  async downloadFile(
    filePath: string,
    guard?: DropboxRequestSessionGuard,
  ): Promise<DropboxDownloadResponse> {
    const apiArg = encodeDropboxApiArgHeader({ path: filePath });

    const { response, retries } = await this.requestAuthorizedWithRetry(
      `${DROPBOX_CONTENT_BASE_URL}/files/download`,
      (accessToken) => ({
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Dropbox-API-Arg': apiArg,
        },
      }),
      guard,
    );

    const rawText = await response.text();
    if (!response.ok) {
      const parsedError = parseDropboxErrorBody(rawText);
      throw this.buildApiError(response.status, parsedError, t('cloudBackup.msg.downloadFailed'));
    }

    const resultHeader = response.headers.get('Dropbox-API-Result');
    if (!resultHeader) {
      throw new CloudBackupError({
        category: 'VALIDATION_ERROR',
        httpStatus: response.status,
        message: t('cloudBackup.msg.downloadNoMeta'),
      });
    }

    let metadata: DropboxFileMetadata;
    try {
      metadata = toDropboxFileMetadata(JSON.parse(resultHeader));
    } catch (error: unknown) {
      throw new CloudBackupError({
        category: 'VALIDATION_ERROR',
        httpStatus: response.status,
        message: t('cloudBackup.msg.metaParseFailed'),
        cause: error,
      });
    }

    return {
      httpStatus: response.status,
      metadata,
      text: rawText,
      retries,
    };
  }

  private async ensureValidAccessToken(guard?: DropboxRequestSessionGuard): Promise<string> {
    const session = await this.repository.readSession();
    if (!session) {
      throw new CloudBackupError({
        category: 'TOKEN_REVOKED',
        message: t('cloudBackup.msg.notConnectedAuthorize'),
      });
    }

    if (guard?.expectedSessionId !== undefined && session.sessionId !== guard.expectedSessionId) {
      throw new CloudBackupError({
        category: 'SESSION_CHANGED',
        message: t('cloudBackup.msg.sessionChangedReq'),
      });
    }

    if (session.expiresAt - this.nowFn() <= TOKEN_EXPIRY_SKEW_MS) {
      const refreshed = await this.refreshAccessToken({
        force: true,
        staleAccessToken: session.accessToken,
        expectedSessionId: guard?.expectedSessionId,
      });
      return refreshed.session.accessToken;
    }

    return session.accessToken;
  }

  private async requestAuthorizedWithRetry(
    url: string,
    buildInit: (accessToken: string) => RequestInit,
    guard?: DropboxRequestSessionGuard,
  ): Promise<{ response: Response; retries: number }> {
    let accessToken = await this.ensureValidAccessToken(guard);
    let refreshedOn401 = false;
    let rateLimitRetries = 0;

    while (true) {
      if (guard?.expectedSessionId !== undefined) {
        const current = await this.repository.readSession();
        if (!current || current.sessionId !== guard.expectedSessionId) {
          throw new CloudBackupError({
            category: 'SESSION_CHANGED',
            message: t('cloudBackup.msg.sessionChangedReq'),
          });
        }
      }

      const response = await this.executeFetch(url, buildInit(accessToken));

      if (response.status === 401 && !refreshedOn401) {
        refreshedOn401 = true;
        const refreshed = await this.refreshAccessToken({
          force: true,
          staleAccessToken: accessToken,
          expectedSessionId: guard?.expectedSessionId,
        });
        accessToken = refreshed.session.accessToken;
        continue;
      }

      if (response.status === 429) {
        const headerRetryAfter = parseRetryAfterHeader(response.headers);
        const rawText = await response.text();
        const parsedError = parseDropboxErrorBody(rawText);
        const retryAfterSeconds = headerRetryAfter ?? parsedError.retryAfterSeconds;

        if (rateLimitRetries < this.max429Retries) {
          rateLimitRetries += 1;
          const delayMs =
            retryAfterSeconds !== null
              ? Math.min(Math.max(Math.round(retryAfterSeconds * 1000), 100), MAX_RETRY_DELAY_MS)
              : Math.min(BASE_RETRY_DELAY_MS * 2 ** (rateLimitRetries - 1), MAX_RETRY_DELAY_MS);
          await this.sleepFn(delayMs);
          continue;
        }

        throw new CloudBackupError({
          category: 'RATE_LIMITED',
          httpStatus: 429,
          retryAfterSeconds,
          dropboxErrorSummary: parsedError.errorSummary,
          message: t('cloudBackup.msg.rateLimitedKept'),
        });
      }

      return { response, retries: rateLimitRetries };
    }
  }

  private async executeFetch(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchFn(url, init);
    } catch (error: unknown) {
      if (isNetworkFailure(error)) {
        throw new CloudBackupError({
          category: 'NETWORK_ERROR',
          message: t('cloudBackup.msg.networkDown'),
          cause: error,
        });
      }
      throw new CloudBackupError({
        category: 'NETWORK_ERROR',
        message: t('cloudBackup.msg.networkError'),
        cause: error,
      });
    }
  }

  private buildApiError(
    status: number,
    parsed: ParsedDropboxErrorBody,
    actionLabel: string,
  ): CloudBackupError {
    const summary = parsed.errorSummary ?? parsed.oauthError ?? null;

    if (status === 401) {
      return new CloudBackupError({
        category: summary?.includes('expired_access_token') ? 'TOKEN_EXPIRED' : 'TOKEN_REVOKED',
        httpStatus: status,
        dropboxErrorSummary: summary,
        message: t('cloudBackup.msg.authRevokedSettings'),
      });
    }

    if (status === 409) {
      if (summary?.includes('path/not_found') || parsed.reasonTag === 'not_found') {
        return new CloudBackupError({
          category: 'NOT_FOUND',
          httpStatus: status,
          dropboxErrorSummary: summary,
          message: t('cloudBackup.msg.remoteNotFound'),
        });
      }
      if (summary?.includes('conflict') || parsed.reasonTag === 'conflict') {
        return new CloudBackupError({
          category: 'CONFLICT',
          httpStatus: status,
          dropboxErrorSummary: summary,
          message: t('cloudBackup.msg.conflictDetected'),
        });
      }
    }

    if (status === 429) {
      return new CloudBackupError({
        category: 'RATE_LIMITED',
        httpStatus: status,
        retryAfterSeconds: parsed.retryAfterSeconds,
        dropboxErrorSummary: summary,
        message: t('cloudBackup.msg.rateLimited'),
      });
    }

    if (status >= 500) {
      return new CloudBackupError({
        category: 'SERVER_ERROR',
        httpStatus: status,
        dropboxErrorSummary: summary,
        message: t('cloudBackup.msg.serverDown'),
      });
    }

    return new CloudBackupError({
      category: 'API_ERROR',
      httpStatus: status,
      dropboxErrorSummary: summary,
      message: t('cloudBackup.msg.apiErrorRetry', [actionLabel]),
    });
  }
}
