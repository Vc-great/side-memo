import { z } from 'zod';
import { encodeDropboxApiArgHeader, redactSensitiveText } from './pkce';
import type { DropboxSpikeStorage } from './storage';
import {
  DROPBOX_API_BASE_URL,
  DROPBOX_CONTENT_BASE_URL,
  DROPBOX_OAUTH_TOKEN_URL,
  DropboxSpikeError,
  type DropboxFileMetadata,
  type DropboxSpikeSession,
} from './types';

const TOKEN_EXPIRY_SKEW_MS = 60_000;
const DEFAULT_MAX_429_RETRIES = 2;
const MAX_RETRY_DELAY_MS = 10_000;
const BASE_RETRY_DELAY_MS = 1_000;
const REFRESH_WEB_LOCK_NAME = 'sidememo-dropbox-spike-token-refresh';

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
  storage: DropboxSpikeStorage;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
  max429Retries?: number;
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
  if (error instanceof DropboxSpikeError) {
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
  private readonly storage: DropboxSpikeStorage;
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;
  private readonly max429Retries: number;
  private inFlightRefreshPromise: Promise<{
    session: DropboxSpikeSession;
    httpStatus: number;
  }> | null = null;

  constructor(options: DropboxApiClientOptions) {
    this.storage = options.storage;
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
  }): Promise<{ session: DropboxSpikeSession; httpStatus: number }> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: params.code,
      client_id: params.appKey.trim(),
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
      throw new DropboxSpikeError({
        category: parsedError.oauthError === 'invalid_grant' ? 'TOKEN_REVOKED' : 'API_ERROR',
        httpStatus: response.status,
        dropboxErrorSummary: summary
          ? redactSensitiveText(summary, [params.code, params.codeVerifier])
          : null,
        message: `授权码换取 Token 失败（HTTP ${response.status}）。`,
      });
    }

    let jsonPayload: unknown;
    try {
      jsonPayload = JSON.parse(rawText);
    } catch (error: unknown) {
      throw new DropboxSpikeError({
        category: 'VALIDATION_ERROR',
        httpStatus: response.status,
        message: 'Dropbox Token 响应不是有效的 JSON。',
        cause: error,
      });
    }

    const parsed = OAuthTokenResponseSchema.safeParse(jsonPayload);
    if (!parsed.success || !parsed.data.refresh_token) {
      throw new DropboxSpikeError({
        category: 'VALIDATION_ERROR',
        httpStatus: response.status,
        message:
          'Dropbox 未返回有效的 Refresh Token，请确认授权参数包含 token_access_type=offline。',
      });
    }

    const nowMs = this.nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const session: DropboxSpikeSession = {
      accessToken: parsed.data.access_token,
      refreshToken: parsed.data.refresh_token,
      expiresAt: nowMs + parsed.data.expires_in * 1000,
      scope: parsed.data.scope ?? '',
      accountId: parsed.data.account_id ?? null,
      tokenType: parsed.data.token_type,
      connectedAt: nowIso,
      lastRefreshedAt: null,
    };

    await this.storage.saveSession(session);
    return { session, httpStatus: response.status };
  }

  /**
   * Singleflight Access Token refresh using persisted Refresh Token (no client_secret).
   * Concurrent callers share a single network refresh request.
   */
  async refreshAccessToken(options?: {
    force?: boolean;
    staleAccessToken?: string;
  }): Promise<{ session: DropboxSpikeSession; httpStatus: number }> {
    if (this.inFlightRefreshPromise) {
      return this.inFlightRefreshPromise;
    }

    const force = options?.force ?? false;
    const staleAccessToken = options?.staleAccessToken;

    const refreshTask = runWithOptionalWebLock(REFRESH_WEB_LOCK_NAME, async () => {
      const currentSession = await this.storage.readSession();
      if (!currentSession) {
        throw new DropboxSpikeError({
          category: 'TOKEN_REVOKED',
          message: '当前未找到已保存的 Dropbox 授权会话，请重新连接。',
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

      const config = await this.storage.readConfig();
      const appKey = config.appKey.trim();
      if (!appKey) {
        throw new DropboxSpikeError({
          category: 'CONFIG_INVALID',
          message: '缺少 Dropbox App Key，无法执行 Token 刷新。',
        });
      }

      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: currentSession.refreshToken,
        client_id: appKey,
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
            await this.storage.clearSession();
            throw new DropboxSpikeError({
              category: 'TOKEN_REVOKED',
              httpStatus: response.status,
              dropboxErrorSummary: parsedError.oauthError ?? parsedError.errorSummary,
              message: 'Dropbox 授权已被撤销或 Refresh Token 已失效，已清理本地凭证，请重新连接。',
            });
          }
        }
        if (response.status === 429) {
          throw new DropboxSpikeError({
            category: 'RATE_LIMITED',
            httpStatus: 429,
            retryAfterSeconds:
              parseRetryAfterHeader(response.headers) ?? parsedError.retryAfterSeconds,
            dropboxErrorSummary: parsedError.errorSummary ?? parsedError.oauthError,
            message: 'Token 刷新触发 Dropbox 速率限制（HTTP 429），请稍后重试。',
          });
        }
        throw new DropboxSpikeError({
          category: response.status >= 500 ? 'SERVER_ERROR' : 'API_ERROR',
          httpStatus: response.status,
          dropboxErrorSummary: parsedError.oauthError ?? parsedError.errorSummary,
          message: `刷新 Access Token 失败（HTTP ${response.status}）。`,
        });
      }

      let jsonPayload: unknown;
      try {
        jsonPayload = JSON.parse(rawText);
      } catch (error: unknown) {
        throw new DropboxSpikeError({
          category: 'VALIDATION_ERROR',
          httpStatus: response.status,
          message: '刷新 Token 响应不是有效的 JSON。',
          cause: error,
        });
      }

      const parsed = OAuthTokenResponseSchema.safeParse(jsonPayload);
      if (!parsed.success) {
        throw new DropboxSpikeError({
          category: 'VALIDATION_ERROR',
          httpStatus: response.status,
          message: '刷新 Token 响应结构异常。',
        });
      }

      const refreshedAtMs = this.nowFn();
      const updatedSession: DropboxSpikeSession = {
        ...currentSession,
        accessToken: parsed.data.access_token,
        // Dropbox typically keeps the original refresh token on refresh
        refreshToken: parsed.data.refresh_token ?? currentSession.refreshToken,
        tokenType: parsed.data.token_type,
        expiresAt: refreshedAtMs + parsed.data.expires_in * 1000,
        scope: parsed.data.scope ?? currentSession.scope,
        lastRefreshedAt: new Date(refreshedAtMs).toISOString(),
      };

      await this.storage.saveSession(updatedSession);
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
      throw new DropboxSpikeError({
        category: response.status === 401 ? 'TOKEN_REVOKED' : 'API_ERROR',
        httpStatus: response.status,
        dropboxErrorSummary: parsedError.errorSummary,
        message: `远端撤销 Dropbox Token 失败（HTTP ${response.status}）。`,
      });
    }

    return { httpStatus: response.status };
  }

  /**
   * Creates a folder relative to App Folder root. Treats existing folder conflict as idempotent success.
   */
  async ensureFolder(folderPath: string): Promise<{
    httpStatus: number;
    created: boolean;
    retries: number;
  }> {
    const { response, retries } = await this.requestAuthorizedWithRetry(
      `${DROPBOX_API_BASE_URL}/files/create_folder_v2`,
      (accessToken) => ({
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          path: folderPath,
          autorename: false,
        }),
      }),
    );

    if (response.ok) {
      return { httpStatus: response.status, created: true, retries };
    }

    const rawText = await response.text();
    const parsedError = parseDropboxErrorBody(rawText);
    if (
      response.status === 409 &&
      (parsedError.errorSummary?.includes('path/conflict/folder') ||
        parsedError.reasonTag === 'conflict')
    ) {
      return { httpStatus: response.status, created: false, retries };
    }

    throw this.buildApiError(response.status, parsedError, '创建测试目录失败');
  }

  async getMetadata(filePath: string): Promise<DropboxMetadataLookupResponse> {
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

    throw this.buildApiError(response.status, parsedError, '读取文件元数据失败');
  }

  /**
   * Uploads content using strict WriteMode (`add` or `update(rev)`) with `autorename: false`
   * and `strict_conflict: true`. Never uses unconditional `overwrite`.
   */
  async uploadFile(params: {
    path: string;
    content: string;
    mode: DropboxUploadWriteMode;
  }): Promise<DropboxHttpResponse<DropboxFileMetadata>> {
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
    );

    const rawText = await response.text();
    if (!response.ok) {
      const parsedError = parseDropboxErrorBody(rawText);
      throw this.buildApiError(response.status, parsedError, '上传测试文件失败');
    }

    const parsedJson: unknown = JSON.parse(rawText);
    return {
      httpStatus: response.status,
      data: toDropboxFileMetadata(parsedJson),
      retries,
    };
  }

  async downloadFile(filePath: string): Promise<DropboxDownloadResponse> {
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
    );

    const rawText = await response.text();
    if (!response.ok) {
      const parsedError = parseDropboxErrorBody(rawText);
      throw this.buildApiError(response.status, parsedError, '下载测试文件失败');
    }

    const resultHeader = response.headers.get('Dropbox-API-Result');
    if (!resultHeader) {
      throw new DropboxSpikeError({
        category: 'VALIDATION_ERROR',
        httpStatus: response.status,
        message: '下载响应缺少 Dropbox-API-Result 元数据头。',
      });
    }

    let metadata: DropboxFileMetadata;
    try {
      metadata = toDropboxFileMetadata(JSON.parse(resultHeader));
    } catch (error: unknown) {
      throw new DropboxSpikeError({
        category: 'VALIDATION_ERROR',
        httpStatus: response.status,
        message: '解析 Dropbox-API-Result 文件元数据失败。',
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

  async deleteFile(filePath: string): Promise<DropboxHttpResponse<{ deletedRev: string | null }>> {
    const { response, retries } = await this.requestAuthorizedWithRetry(
      `${DROPBOX_API_BASE_URL}/files/delete_v2`,
      (accessToken) => ({
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ path: filePath }),
      }),
    );

    const rawText = await response.text();
    if (!response.ok) {
      const parsedError = parseDropboxErrorBody(rawText);
      throw this.buildApiError(response.status, parsedError, '删除测试文件失败');
    }

    let deletedRev: string | null = null;
    try {
      const parsed: unknown = JSON.parse(rawText);
      if (
        isRecord(parsed) &&
        isRecord(parsed.metadata) &&
        typeof parsed.metadata.rev === 'string'
      ) {
        deletedRev = parsed.metadata.rev;
      }
    } catch {
      deletedRev = null;
    }

    return {
      httpStatus: response.status,
      data: { deletedRev },
      retries,
    };
  }

  private async ensureValidAccessToken(): Promise<string> {
    const session = await this.storage.readSession();
    if (!session) {
      throw new DropboxSpikeError({
        category: 'TOKEN_REVOKED',
        message: '当前尚未连接 Dropbox，请先完成 OAuth 授权。',
      });
    }

    if (session.expiresAt - this.nowFn() <= TOKEN_EXPIRY_SKEW_MS) {
      const refreshed = await this.refreshAccessToken({
        force: true,
        staleAccessToken: session.accessToken,
      });
      return refreshed.session.accessToken;
    }

    return session.accessToken;
  }

  private async requestAuthorizedWithRetry(
    url: string,
    buildInit: (accessToken: string) => RequestInit,
  ): Promise<{ response: Response; retries: number }> {
    let accessToken = await this.ensureValidAccessToken();
    let refreshedOn401 = false;
    let rateLimitRetries = 0;

    while (true) {
      const response = await this.executeFetch(url, buildInit(accessToken));

      if (response.status === 401 && !refreshedOn401) {
        refreshedOn401 = true;
        const refreshed = await this.refreshAccessToken({
          force: true,
          staleAccessToken: accessToken,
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

        throw new DropboxSpikeError({
          category: 'RATE_LIMITED',
          httpStatus: 429,
          retryAfterSeconds,
          dropboxErrorSummary: parsedError.errorSummary,
          message: `Dropbox API 触发速率限制（HTTP 429），已有限重试 ${rateLimitRetries} 次仍未恢复。`,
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
        throw new DropboxSpikeError({
          category: 'NETWORK_ERROR',
          message: '网络请求失败，请检查网络连接状态后重试（本地授权凭据已保留）。',
          cause: error,
        });
      }
      throw new DropboxSpikeError({
        category: 'NETWORK_ERROR',
        message: '请求 Dropbox 服务时发生未知传输异常。',
        cause: error,
      });
    }
  }

  private buildApiError(
    status: number,
    parsed: ParsedDropboxErrorBody,
    actionLabel: string,
  ): DropboxSpikeError {
    const summary = parsed.errorSummary ?? parsed.oauthError ?? null;

    if (status === 401) {
      return new DropboxSpikeError({
        category: summary?.includes('expired_access_token') ? 'TOKEN_EXPIRED' : 'TOKEN_REVOKED',
        httpStatus: status,
        dropboxErrorSummary: summary,
        message: `${actionLabel}：Dropbox 认证失败（HTTP 401），授权可能已失效或被撤销。`,
      });
    }

    if (status === 409) {
      if (summary?.includes('path/not_found') || parsed.reasonTag === 'not_found') {
        return new DropboxSpikeError({
          category: 'NOT_FOUND',
          httpStatus: status,
          dropboxErrorSummary: summary,
          message: `${actionLabel}：远端测试文件不存在（HTTP 409 path/not_found）。`,
        });
      }
      if (summary?.includes('conflict') || parsed.reasonTag === 'conflict') {
        return new DropboxSpikeError({
          category: 'CONFLICT',
          httpStatus: status,
          dropboxErrorSummary: summary,
          message: `${actionLabel}：检测到文件版本冲突（HTTP 409 ${summary ?? 'path/conflict'}），远端内容未被覆盖。`,
        });
      }
    }

    if (status === 429) {
      return new DropboxSpikeError({
        category: 'RATE_LIMITED',
        httpStatus: status,
        retryAfterSeconds: parsed.retryAfterSeconds,
        dropboxErrorSummary: summary,
        message: `${actionLabel}：触发 Dropbox API 限流（HTTP 429）。`,
      });
    }

    if (status >= 500) {
      return new DropboxSpikeError({
        category: 'SERVER_ERROR',
        httpStatus: status,
        dropboxErrorSummary: summary,
        message: `${actionLabel}：Dropbox 服务端暂时不可用（HTTP ${status}）。`,
      });
    }

    return new DropboxSpikeError({
      category: 'API_ERROR',
      httpStatus: status,
      dropboxErrorSummary: summary,
      message: `${actionLabel}（HTTP ${status}${summary ? `：${summary}` : ''}）。`,
    });
  }
}
