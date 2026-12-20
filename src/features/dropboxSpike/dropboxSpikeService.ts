import { browser } from 'wxt/browser';
import { DropboxApiClient } from './dropboxApiClient';
import {
  buildDropboxAuthorizeUrl,
  deriveCodeChallengeS256,
  generateCodeVerifier,
  generateOAuthState,
  parseOAuthCallbackUrl,
  redactSensitiveText,
} from './pkce';
import { dropboxSpikeStorage, type DropboxSpikeStorage } from './storage';
import {
  DROPBOX_SPIKE_DIR_PATH,
  DROPBOX_SPIKE_FILE_DISPLAY_NAME,
  DROPBOX_SPIKE_FILE_PATH,
  DropboxProbeDocumentSchema,
  DropboxSpikeError,
  type DropboxConflictVerificationResult,
  type DropboxProbeDocument,
  type DropboxReadProbeResult,
  type DropboxSpikeActionResult,
  type DropboxSpikeLogEntry,
  type DropboxSpikePublicStatus,
} from './types';

export interface IdentityBridge {
  getExtensionId(): string;
  hasIdentityPermission(): Promise<boolean>;
  requestIdentityPermission(): Promise<boolean>;
  getRedirectUrl(): string;
  launchWebAuthFlow(url: string): Promise<string>;
}

function classifyIdentityError(error: unknown): DropboxSpikeError {
  if (error instanceof DropboxSpikeError) {
    return error;
  }
  const rawMessage = error instanceof Error ? error.message : String(error);
  const lower = rawMessage.toLowerCase();
  if (
    lower.includes('did not approve') ||
    lower.includes('cancel') ||
    lower.includes('closed') ||
    lower.includes('aborted')
  ) {
    return new DropboxSpikeError({
      category: 'AUTH_CANCELLED',
      message: '用户取消了 Dropbox OAuth 授权窗口。',
      cause: error,
    });
  }
  return new DropboxSpikeError({
    category: 'API_ERROR',
    message: `OAuth 授权窗口执行失败：${redactSensitiveText(rawMessage)}`,
    cause: error,
  });
}

export function createChromeIdentityBridge(): IdentityBridge {
  return {
    getExtensionId(): string {
      try {
        return browser.runtime?.id ?? 'unknown-extension-id';
      } catch {
        return 'unknown-extension-id';
      }
    },

    async hasIdentityPermission(): Promise<boolean> {
      try {
        if (!browser.permissions?.contains) {
          return Boolean(browser.identity?.launchWebAuthFlow);
        }
        return await browser.permissions.contains({ permissions: ['identity'] });
      } catch {
        return false;
      }
    },

    async requestIdentityPermission(): Promise<boolean> {
      if (!browser.permissions?.request) {
        return Boolean(browser.identity?.launchWebAuthFlow);
      }
      return browser.permissions.request({ permissions: ['identity'] });
    },

    getRedirectUrl(): string {
      try {
        if (browser.identity?.getRedirectURL) {
          return browser.identity.getRedirectURL();
        }
      } catch {
        // Fallback to deterministic chromiumapp.org format before optional identity permission is granted
      }
      const extId = this.getExtensionId();
      return `https://${extId}.chromiumapp.org/`;
    },

    async launchWebAuthFlow(url: string): Promise<string> {
      if (!browser.identity?.launchWebAuthFlow) {
        throw new DropboxSpikeError({
          category: 'PERMISSION_DENIED',
          message: '当前扩展尚未获得 identity 权限或浏览器不支持 launchWebAuthFlow。',
        });
      }
      const redirectUrl = await browser.identity.launchWebAuthFlow({
        url,
        interactive: true,
      });
      if (!redirectUrl) {
        throw new DropboxSpikeError({
          category: 'AUTH_CANCELLED',
          message: '用户取消了 Dropbox OAuth 授权窗口。',
        });
      }
      return redirectUrl;
    },
  };
}

function createLogId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `log-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function createSyntheticProbeDocument(params: {
  probeId: string;
  revision: number;
  writer: string;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}): DropboxProbeDocument {
  return DropboxProbeDocumentSchema.parse({
    schema: 'sidememo-dropbox-spike-probe-v1',
    synthetic: true,
    probeId: params.probeId,
    revision: params.revision,
    writer: params.writer,
    virtualNote: {
      id: `virtual-note-${params.probeId}`,
      title: params.title,
      content: params.content,
      updatedAt: params.updatedAt,
    },
    createdAt: params.createdAt,
    updatedAt: params.updatedAt,
  });
}

export interface DropboxSpikeServiceOptions {
  storage?: DropboxSpikeStorage;
  apiClient?: DropboxApiClient;
  identityBridge?: IdentityBridge;
  nowFn?: () => number;
}

export class DropboxSpikeService {
  private readonly storage: DropboxSpikeStorage;
  private readonly apiClient: DropboxApiClient;
  private readonly identityBridge: IdentityBridge;
  private readonly nowFn: () => number;

  constructor(options: DropboxSpikeServiceOptions = {}) {
    this.storage = options.storage ?? dropboxSpikeStorage;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.apiClient =
      options.apiClient ??
      new DropboxApiClient({
        storage: this.storage,
        nowFn: this.nowFn,
      });
    this.identityBridge = options.identityBridge ?? createChromeIdentityBridge();
  }

  async getStatus(): Promise<DropboxSpikePublicStatus> {
    const [config, session, probeState, identityPermissionGranted] = await Promise.all([
      this.storage.readConfig(),
      this.storage.readSession(),
      this.storage.readProbeState(),
      this.identityBridge.hasIdentityPermission(),
    ]);

    const nowMs = this.nowFn();
    return {
      connected: session !== null,
      tokenExpired: session !== null ? session.expiresAt <= nowMs : false,
      expiresAt: session?.expiresAt ?? null,
      connectedAt: session?.connectedAt ?? null,
      lastRefreshedAt: session?.lastRefreshedAt ?? null,
      hasRefreshToken: session !== null && session.refreshToken.length > 0,
      scope: session?.scope || null,
      probeFileName: DROPBOX_SPIKE_FILE_DISPLAY_NAME,
      probeFilePath: probeState.probePath,
      lastRev: probeState.lastRev,
      lastOperationAt: probeState.lastOperationAt,
      lastServerModified: probeState.lastServerModified,
      identityPermissionGranted,
      redirectUri: this.identityBridge.getRedirectUrl(),
      appKey: config.appKey,
    };
  }

  async saveAppKey(appKey: string): Promise<void> {
    await this.storage.saveConfig({ appKey: appKey.trim() });
  }

  async getLogs(): Promise<DropboxSpikeLogEntry[]> {
    return this.storage.readLogs();
  }

  async clearLogs(): Promise<void> {
    await this.storage.clearLogs();
  }

  /**
   * Executes OAuth 2.0 Authorization Code + PKCE (S256) with offline access via chrome.identity.
   * Requests optional `identity` permission inside the user click gesture before starting auth.
   */
  async connect(appKeyInput: string): Promise<DropboxSpikeActionResult> {
    const startedAt = this.nowFn();
    const appKey = appKeyInput.trim();
    const secretsToRedact: string[] = [];

    try {
      if (!appKey) {
        throw new DropboxSpikeError({
          category: 'CONFIG_INVALID',
          message: '请先输入 Dropbox App Key（仅公开客户端 ID，无需 App Secret）。',
        });
      }

      // IMPORTANT: Request optional `identity` permission FIRST inside the user gesture!
      const alreadyGranted = await this.identityBridge.hasIdentityPermission();
      if (!alreadyGranted) {
        const granted = await this.identityBridge.requestIdentityPermission();
        if (!granted) {
          throw new DropboxSpikeError({
            category: 'PERMISSION_DENIED',
            message: '未授予扩展可选权限 identity，无法发起 Dropbox OAuth 授权。',
          });
        }
      }

      await this.storage.saveConfig({ appKey });

      const redirectUri = this.identityBridge.getRedirectUrl();
      const codeVerifier = generateCodeVerifier();
      secretsToRedact.push(codeVerifier);
      const codeChallenge = await deriveCodeChallengeS256(codeVerifier);
      const state = generateOAuthState();

      const authorizeUrl = buildDropboxAuthorizeUrl({
        appKey,
        redirectUri,
        codeChallenge,
        state,
      });

      let callbackUrl: string;
      try {
        callbackUrl = await this.identityBridge.launchWebAuthFlow(authorizeUrl);
      } catch (error: unknown) {
        throw classifyIdentityError(error);
      }

      const { code } = parseOAuthCallbackUrl(callbackUrl, state);
      secretsToRedact.push(code);

      const { session, httpStatus } = await this.apiClient.exchangeAuthorizationCode({
        appKey,
        code,
        codeVerifier,
        redirectUri,
      });
      secretsToRedact.push(session.accessToken, session.refreshToken);

      const nowIso = new Date(this.nowFn()).toISOString();
      const prevProbeState = await this.storage.readProbeState();
      await this.storage.saveProbeState({
        ...prevProbeState,
        lastOperationAt: nowIso,
      });

      const durationMs = Math.max(0, this.nowFn() - startedAt);
      await this.recordLog(
        {
          operation: 'oauth_connect',
          ok: true,
          httpStatus,
          rev: prevProbeState.lastRev,
          errorCategory: null,
          durationMs,
          summary:
            'PKCE (S256) 授权成功，已获取 Access Token 与 Refresh Token（无 Client Secret）。',
        },
        secretsToRedact,
      );

      return {
        status: await this.getStatus(),
        httpStatus,
        rev: prevProbeState.lastRev,
        durationMs,
      };
    } catch (error: unknown) {
      const spikeError = this.normalizeError(error, '连接 Dropbox 失败');
      const durationMs = Math.max(0, this.nowFn() - startedAt);
      await this.recordLog(
        {
          operation: 'oauth_connect',
          ok: false,
          httpStatus: spikeError.httpStatus,
          rev: null,
          errorCategory: spikeError.category,
          durationMs,
          summary: spikeError.message,
        },
        secretsToRedact,
      );
      throw spikeError;
    }
  }

  /**
   * Creates `/spike` folder (if needed), uploads synthetic `/spike/sidememo-probe.json`
   * with `WriteMode.add` (`autorename: false`), and verifies via immediate read-back.
   */
  async createProbeFile(): Promise<DropboxSpikeActionResult<DropboxReadProbeResult>> {
    const startedAt = this.nowFn();
    try {
      await this.apiClient.ensureFolder(DROPBOX_SPIKE_DIR_PATH);

      const nowIso = new Date(this.nowFn()).toISOString();
      const probeId = createLogId();
      const doc = createSyntheticProbeDocument({
        probeId,
        revision: 1,
        writer: 'spike-create',
        title: 'SideMemo Dropbox Spike 虚拟测试笔记',
        content: '# 虚拟测试笔记\n\n仅用于验证 Dropbox App Folder 读写与 rev 冲突检测。',
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      const uploadRes = await this.apiClient.uploadFile({
        path: DROPBOX_SPIKE_FILE_PATH,
        content: JSON.stringify(doc, null, 2),
        mode: 'add',
      });

      // Mandatory write-then-readback verification
      const readback = await this.apiClient.downloadFile(DROPBOX_SPIKE_FILE_PATH);
      const parsedDoc = this.parseProbeDocument(readback.text, readback.httpStatus);
      if (
        readback.metadata.rev !== uploadRes.data.rev ||
        parsedDoc.probeId !== doc.probeId ||
        parsedDoc.revision !== doc.revision
      ) {
        throw new DropboxSpikeError({
          category: 'VALIDATION_ERROR',
          httpStatus: readback.httpStatus,
          message: '写后回读校验失败：云端返回的版本或内容与刚写入的虚拟测试文件不一致。',
        });
      }

      const opTime = new Date(this.nowFn()).toISOString();
      await this.storage.saveProbeState({
        probePath: DROPBOX_SPIKE_FILE_PATH,
        lastRev: uploadRes.data.rev,
        lastOperationAt: opTime,
        lastServerModified: uploadRes.data.serverModified,
      });

      const durationMs = Math.max(0, this.nowFn() - startedAt);
      await this.recordLog({
        operation: 'create_probe',
        ok: true,
        httpStatus: uploadRes.httpStatus,
        rev: uploadRes.data.rev,
        errorCategory: null,
        durationMs,
        summary: `已创建虚拟测试文件并通过回读校验（revision=1，size=${uploadRes.data.size}B）。`,
      });

      return {
        status: await this.getStatus(),
        httpStatus: uploadRes.httpStatus,
        rev: uploadRes.data.rev,
        durationMs,
        data: {
          metadata: readback.metadata,
          document: parsedDoc,
        },
      };
    } catch (error: unknown) {
      const spikeError = this.normalizeError(error, '创建测试文件失败');
      const durationMs = Math.max(0, this.nowFn() - startedAt);
      await this.recordLog({
        operation: 'create_probe',
        ok: false,
        httpStatus: spikeError.httpStatus,
        rev: null,
        errorCategory: spikeError.category,
        durationMs,
        summary: spikeError.message,
      });
      throw spikeError;
    }
  }

  async readProbeFile(): Promise<DropboxSpikeActionResult<DropboxReadProbeResult>> {
    const startedAt = this.nowFn();
    try {
      const metaRes = await this.apiClient.getMetadata(DROPBOX_SPIKE_FILE_PATH);
      if (!metaRes.exists || !metaRes.metadata) {
        throw new DropboxSpikeError({
          category: 'NOT_FOUND',
          httpStatus: metaRes.httpStatus,
          dropboxErrorSummary: 'path/not_found',
          message: '远端尚不存在测试文件 /spike/sidememo-probe.json，请先点击「创建测试文件」。',
        });
      }

      const downloadRes = await this.apiClient.downloadFile(DROPBOX_SPIKE_FILE_PATH);
      const parsedDoc = this.parseProbeDocument(downloadRes.text, downloadRes.httpStatus);

      const opTime = new Date(this.nowFn()).toISOString();
      await this.storage.saveProbeState({
        probePath: DROPBOX_SPIKE_FILE_PATH,
        lastRev: downloadRes.metadata.rev,
        lastOperationAt: opTime,
        lastServerModified: downloadRes.metadata.serverModified,
      });

      const durationMs = Math.max(0, this.nowFn() - startedAt);
      await this.recordLog({
        operation: 'read_probe',
        ok: true,
        httpStatus: downloadRes.httpStatus,
        rev: downloadRes.metadata.rev,
        errorCategory: null,
        durationMs,
        summary: `读取并解析虚拟测试文件成功（revision=${parsedDoc.revision}，writer=${parsedDoc.writer}）。`,
      });

      return {
        status: await this.getStatus(),
        httpStatus: downloadRes.httpStatus,
        rev: downloadRes.metadata.rev,
        durationMs,
        data: {
          metadata: downloadRes.metadata,
          document: parsedDoc,
        },
      };
    } catch (error: unknown) {
      const spikeError = this.normalizeError(error, '读取测试文件失败');
      const durationMs = Math.max(0, this.nowFn() - startedAt);
      await this.recordLog({
        operation: 'read_probe',
        ok: false,
        httpStatus: spikeError.httpStatus,
        rev: null,
        errorCategory: spikeError.category,
        durationMs,
        summary: spikeError.message,
      });
      throw spikeError;
    }
  }

  /**
   * Reads current rev, performs conditional write using `WriteMode.update(rev)`,
   * and verifies the new rev & content via read-back.
   */
  async updateProbeFile(): Promise<DropboxSpikeActionResult<DropboxReadProbeResult>> {
    const startedAt = this.nowFn();
    try {
      const current = await this.apiClient.downloadFile(DROPBOX_SPIKE_FILE_PATH);
      const currentDoc = this.parseProbeDocument(current.text, current.httpStatus);
      const prevRev = current.metadata.rev;

      const nowIso = new Date(this.nowFn()).toISOString();
      const nextRevision = currentDoc.revision + 1;
      const updatedDoc = createSyntheticProbeDocument({
        probeId: currentDoc.probeId,
        revision: nextRevision,
        writer: `spike-update-r${nextRevision}`,
        title: currentDoc.virtualNote.title,
        content: `# 虚拟测试笔记（修订 v${nextRevision}）\n\n基于旧版本 rev=${prevRev} 条件更新于 ${nowIso}。`,
        createdAt: currentDoc.createdAt,
        updatedAt: nowIso,
      });

      const uploadRes = await this.apiClient.uploadFile({
        path: DROPBOX_SPIKE_FILE_PATH,
        content: JSON.stringify(updatedDoc, null, 2),
        mode: { '.tag': 'update', update: prevRev },
      });

      const readback = await this.apiClient.downloadFile(DROPBOX_SPIKE_FILE_PATH);
      const parsedReadback = this.parseProbeDocument(readback.text, readback.httpStatus);
      if (
        readback.metadata.rev !== uploadRes.data.rev ||
        parsedReadback.revision !== nextRevision
      ) {
        throw new DropboxSpikeError({
          category: 'VALIDATION_ERROR',
          httpStatus: readback.httpStatus,
          message: '更新后回读校验失败：云端版本或修订号与预期不符。',
        });
      }

      const opTime = new Date(this.nowFn()).toISOString();
      await this.storage.saveProbeState({
        probePath: DROPBOX_SPIKE_FILE_PATH,
        lastRev: uploadRes.data.rev,
        lastOperationAt: opTime,
        lastServerModified: uploadRes.data.serverModified,
      });

      const durationMs = Math.max(0, this.nowFn() - startedAt);
      await this.recordLog({
        operation: 'update_probe',
        ok: true,
        httpStatus: uploadRes.httpStatus,
        rev: uploadRes.data.rev,
        errorCategory: null,
        durationMs,
        summary: `条件更新成功并回读一致（rev: ${prevRev} → ${uploadRes.data.rev}，revision=${nextRevision}）。`,
      });

      return {
        status: await this.getStatus(),
        httpStatus: uploadRes.httpStatus,
        rev: uploadRes.data.rev,
        durationMs,
        data: {
          metadata: readback.metadata,
          document: parsedReadback,
        },
      };
    } catch (error: unknown) {
      const spikeError = this.normalizeError(error, '更新测试文件失败');
      const durationMs = Math.max(0, this.nowFn() - startedAt);
      await this.recordLog({
        operation: 'update_probe',
        ok: false,
        httpStatus: spikeError.httpStatus,
        rev: null,
        errorCategory: spikeError.category,
        durationMs,
        summary: spikeError.message,
      });
      throw spikeError;
    }
  }

  /**
   * Executes the 7-step Dropbox rev conditional write conflict verification:
   * 1. Ensure probe file exists & capture rev1 (both A and B read rev1).
   * 2. Operation A writes with WriteMode.update(rev1) -> succeeds with rev2.
   * 3. Operation B writes with stale WriteMode.update(rev1) & autorename=false -> MUST fail with HTTP 409 CONFLICT.
   * 4. Read back file -> confirm rev === rev2 and Operation A content is intact (never overwritten by B).
   */
  async verifyConflict(): Promise<DropboxSpikeActionResult<DropboxConflictVerificationResult>> {
    const startedAt = this.nowFn();
    try {
      await this.apiClient.ensureFolder(DROPBOX_SPIKE_DIR_PATH);
      const lookup = await this.apiClient.getMetadata(DROPBOX_SPIKE_FILE_PATH);
      if (!lookup.exists) {
        const nowIso = new Date(this.nowFn()).toISOString();
        const seedDoc = createSyntheticProbeDocument({
          probeId: createLogId(),
          revision: 1,
          writer: 'conflict-seed',
          title: 'SideMemo Dropbox Spike 冲突验证基线',
          content: '冲突验证初始基线内容',
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        await this.apiClient.uploadFile({
          path: DROPBOX_SPIKE_FILE_PATH,
          content: JSON.stringify(seedDoc, null, 2),
          mode: 'add',
        });
      }

      // Two independent readers read the same rev1 baseline
      const [readA, readB] = await Promise.all([
        this.apiClient.downloadFile(DROPBOX_SPIKE_FILE_PATH),
        this.apiClient.downloadFile(DROPBOX_SPIKE_FILE_PATH),
      ]);
      const docA = this.parseProbeDocument(readA.text, readA.httpStatus);
      const docB = this.parseProbeDocument(readB.text, readB.httpStatus);
      const rev1 = readA.metadata.rev;
      if (readB.metadata.rev !== rev1) {
        throw new DropboxSpikeError({
          category: 'VALIDATION_ERROR',
          message: '并发基线读取阶段发现 rev 不一致，请重试冲突验证。',
        });
      }

      // Operation A writes using rev1 -> expects rev2
      const writerATime = new Date(this.nowFn()).toISOString();
      const writerADoc = createSyntheticProbeDocument({
        probeId: docA.probeId,
        revision: docA.revision + 1,
        writer: 'conflict-writer-A',
        title: docA.virtualNote.title,
        content: `操作 A 基于 ${rev1} 写入成功（${writerATime}）`,
        createdAt: docA.createdAt,
        updatedAt: writerATime,
      });
      const writeARes = await this.apiClient.uploadFile({
        path: DROPBOX_SPIKE_FILE_PATH,
        content: JSON.stringify(writerADoc, null, 2),
        mode: { '.tag': 'update', update: rev1 },
      });
      const rev2 = writeARes.data.rev;
      if (rev2 === rev1) {
        throw new DropboxSpikeError({
          category: 'VALIDATION_ERROR',
          httpStatus: writeARes.httpStatus,
          message: '操作 A 写入后 rev 未发生变化，不符合预期。',
        });
      }

      // Operation B attempts stale write using rev1 (autorename: false, strict_conflict: true)
      const writerBTime = new Date(this.nowFn()).toISOString();
      const writerBDoc = createSyntheticProbeDocument({
        probeId: docB.probeId,
        revision: docB.revision + 1,
        writer: 'conflict-writer-B-stale',
        title: docB.virtualNote.title,
        content: `操作 B 试图使用过期 ${rev1} 覆盖写入（应被拒绝）`,
        createdAt: docB.createdAt,
        updatedAt: writerBTime,
      });

      let conflictError: DropboxSpikeError | null = null;
      try {
        await this.apiClient.uploadFile({
          path: DROPBOX_SPIKE_FILE_PATH,
          content: JSON.stringify(writerBDoc, null, 2),
          mode: { '.tag': 'update', update: rev1 },
        });
      } catch (error: unknown) {
        if (error instanceof DropboxSpikeError) {
          conflictError = error;
        } else {
          throw error;
        }
      }

      if (
        !conflictError ||
        conflictError.category !== 'CONFLICT' ||
        conflictError.httpStatus !== 409
      ) {
        throw new DropboxSpikeError({
          category: 'VALIDATION_ERROR',
          httpStatus: conflictError?.httpStatus ?? 200,
          message: conflictError
            ? `旧 rev 写入未返回预期的 HTTP 409 CONFLICT，实际返回：${conflictError.category}（HTTP ${String(conflictError.httpStatus)}）。`
            : '严重异常：使用过期 rev1 写入竟然未被 Dropbox 拒绝！',
        });
      }

      // Read back to prove Operation A's content was NOT overwritten
      const readback = await this.apiClient.downloadFile(DROPBOX_SPIKE_FILE_PATH);
      const readbackDoc = this.parseProbeDocument(readback.text, readback.httpStatus);
      const contentPreserved =
        readback.metadata.rev === rev2 && readbackDoc.writer === 'conflict-writer-A';

      if (!contentPreserved) {
        throw new DropboxSpikeError({
          category: 'VALIDATION_ERROR',
          httpStatus: readback.httpStatus,
          message: '冲突回读校验失败：操作 A 写入的内容或版本 rev2 未保持完整。',
        });
      }

      const opTime = new Date(this.nowFn()).toISOString();
      await this.storage.saveProbeState({
        probePath: DROPBOX_SPIKE_FILE_PATH,
        lastRev: rev2,
        lastOperationAt: opTime,
        lastServerModified: readback.metadata.serverModified,
      });

      const result: DropboxConflictVerificationResult = {
        initialRev: rev1,
        writerARev: rev2,
        writerBStatus: conflictError.httpStatus,
        writerBErrorCategory: conflictError.category,
        writerBErrorSummary: conflictError.dropboxErrorSummary ?? 'path/conflict/file',
        readbackRev: readback.metadata.rev,
        readbackWriter: readbackDoc.writer,
        contentPreserved,
      };

      const durationMs = Math.max(0, this.nowFn() - startedAt);
      await this.recordLog({
        operation: 'conflict_check',
        ok: true,
        httpStatus: conflictError.httpStatus,
        rev: rev2,
        errorCategory: conflictError.category,
        durationMs,
        summary: `冲突检测通过：A 写入成功（${rev1} → ${rev2}），B 用旧 rev 写入返回 HTTP 409（${result.writerBErrorSummary}），A 内容完整保留。`,
      });

      return {
        status: await this.getStatus(),
        httpStatus: conflictError.httpStatus,
        rev: rev2,
        durationMs,
        data: result,
      };
    } catch (error: unknown) {
      const spikeError = this.normalizeError(error, '验证版本冲突失败');
      const durationMs = Math.max(0, this.nowFn() - startedAt);
      await this.recordLog({
        operation: 'conflict_check',
        ok: false,
        httpStatus: spikeError.httpStatus,
        rev: null,
        errorCategory: spikeError.category,
        durationMs,
        summary: spikeError.message,
      });
      throw spikeError;
    }
  }

  async deleteProbeFile(): Promise<DropboxSpikeActionResult> {
    const startedAt = this.nowFn();
    try {
      const delRes = await this.apiClient.deleteFile(DROPBOX_SPIKE_FILE_PATH);
      const opTime = new Date(this.nowFn()).toISOString();
      await this.storage.saveProbeState({
        probePath: DROPBOX_SPIKE_FILE_PATH,
        lastRev: null,
        lastOperationAt: opTime,
        lastServerModified: null,
      });

      const durationMs = Math.max(0, this.nowFn() - startedAt);
      await this.recordLog({
        operation: 'delete_probe',
        ok: true,
        httpStatus: delRes.httpStatus,
        rev: delRes.data.deletedRev,
        errorCategory: null,
        durationMs,
        summary: '已显式删除云端测试文件 /spike/sidememo-probe.json。',
      });

      return {
        status: await this.getStatus(),
        httpStatus: delRes.httpStatus,
        rev: null,
        durationMs,
      };
    } catch (error: unknown) {
      const spikeError = this.normalizeError(error, '删除测试文件失败');
      const durationMs = Math.max(0, this.nowFn() - startedAt);
      await this.recordLog({
        operation: 'delete_probe',
        ok: false,
        httpStatus: spikeError.httpStatus,
        rev: null,
        errorCategory: spikeError.category,
        durationMs,
        summary: spikeError.message,
      });
      throw spikeError;
    }
  }

  async forceRefreshToken(): Promise<DropboxSpikeActionResult> {
    const startedAt = this.nowFn();
    try {
      const { session, httpStatus } = await this.apiClient.refreshAccessToken({ force: true });
      const opTime = new Date(this.nowFn()).toISOString();
      const prevState = await this.storage.readProbeState();
      await this.storage.saveProbeState({
        ...prevState,
        lastOperationAt: opTime,
      });

      const durationMs = Math.max(0, this.nowFn() - startedAt);
      await this.recordLog(
        {
          operation: 'token_refresh',
          ok: true,
          httpStatus,
          rev: prevState.lastRev,
          errorCategory: null,
          durationMs,
          summary: `Refresh Token 刷新成功，新有效期至 ${new Date(session.expiresAt).toLocaleString('zh-CN')}。`,
        },
        [session.accessToken, session.refreshToken],
      );

      return {
        status: await this.getStatus(),
        httpStatus,
        rev: prevState.lastRev,
        durationMs,
      };
    } catch (error: unknown) {
      const spikeError = this.normalizeError(error, '刷新 Token 失败');
      const durationMs = Math.max(0, this.nowFn() - startedAt);
      await this.recordLog({
        operation: 'token_refresh',
        ok: false,
        httpStatus: spikeError.httpStatus,
        rev: null,
        errorCategory: spikeError.category,
        durationMs,
        summary: spikeError.message,
      });
      throw spikeError;
    }
  }

  /**
   * Disconnects from Dropbox: best-effort remote token revocation + mandatory local credential cleanup.
   */
  async disconnect(): Promise<DropboxSpikeActionResult<{ remoteRevoked: boolean }>> {
    const startedAt = this.nowFn();
    const session = await this.storage.readSession();
    const secrets = session ? [session.accessToken, session.refreshToken] : [];

    let remoteRevoked = false;
    let revokeStatus: number | null = null;
    let revokeNote = '本地凭证已清除。';

    if (session) {
      try {
        const res = await this.apiClient.revokeAccessToken(session.accessToken);
        remoteRevoked = true;
        revokeStatus = res.httpStatus;
        revokeNote = '已调用 Dropbox /2/auth/token/revoke 撤销授权并清除本地凭证。';
      } catch (error: unknown) {
        const err = this.normalizeError(error, '远端撤销失败');
        revokeStatus = err.httpStatus;
        revokeNote = `远端撤销未成功（${err.category}），已强制清除本地全部凭证。`;
      }
    }

    await Promise.all([this.storage.clearSession(), this.storage.clearProbeState()]);

    const durationMs = Math.max(0, this.nowFn() - startedAt);
    await this.recordLog(
      {
        operation: 'disconnect',
        ok: true,
        httpStatus: revokeStatus,
        rev: null,
        errorCategory: null,
        durationMs,
        summary: revokeNote,
      },
      secrets,
    );

    return {
      status: await this.getStatus(),
      httpStatus: revokeStatus,
      rev: null,
      durationMs,
      data: { remoteRevoked },
    };
  }

  private parseProbeDocument(rawText: string, httpStatus: number): DropboxProbeDocument {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch (error: unknown) {
      throw new DropboxSpikeError({
        category: 'VALIDATION_ERROR',
        httpStatus,
        message: '远端测试文件不是有效的 JSON 格式。',
        cause: error,
      });
    }

    const validated = DropboxProbeDocumentSchema.safeParse(parsedJson);
    if (!validated.success) {
      throw new DropboxSpikeError({
        category: 'VALIDATION_ERROR',
        httpStatus,
        message: '远端测试文件结构不符合 sidememo-dropbox-spike-probe-v1 Schema。',
      });
    }

    return validated.data;
  }

  private normalizeError(error: unknown, fallbackLabel: string): DropboxSpikeError {
    if (error instanceof DropboxSpikeError) {
      return error;
    }
    const rawMessage = error instanceof Error ? error.message : String(error);
    return new DropboxSpikeError({
      category: 'API_ERROR',
      message: `${fallbackLabel}：${redactSensitiveText(rawMessage)}`,
      cause: error,
    });
  }

  private async recordLog(
    entry: Omit<DropboxSpikeLogEntry, 'id' | 'timestamp'>,
    knownSecrets: readonly string[] = [],
  ): Promise<void> {
    await this.storage.appendLog(
      {
        id: createLogId(),
        timestamp: new Date(this.nowFn()).toISOString(),
        ...entry,
      },
      knownSecrets,
    );
  }
}

export const dropboxSpikeService = new DropboxSpikeService();
