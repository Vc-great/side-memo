import { t } from '@/i18n';
import {
  DropboxApiClient,
  type DropboxUploadWriteMode,
} from '@/features/cloudBackup/dropboxApiClient';
import { getDropboxAppConfig, type DropboxAppConfig } from '@/features/cloudBackup/dropboxConfig';
import {
  classifyIdentityError,
  createChromeIdentityBridge,
  type IdentityBridge,
} from '@/features/cloudBackup/identityBridge';
import {
  buildDropboxAuthorizeUrl,
  deriveCodeChallengeS256,
  generateCodeVerifier,
  generateOAuthState,
  parseOAuthCallbackUrl,
} from '@/features/cloudBackup/pkce';
import {
  buildCloudBackupEnvelope,
  computePayloadFingerprint,
  parseAndValidateCloudBackup,
  type ParsedCloudBackupPreview,
} from '@/features/cloudBackup/snapshotUtils';
import {
  backupRepository,
  type BackupImportMode,
  type BackupImportResult,
  type BackupRepository,
} from '@/repositories/backupRepository';
import {
  cloudBackupRepository,
  isCloudBackupLockFresh,
  type CloudBackupLockRecord,
  type CloudBackupRepository,
} from '@/repositories/cloudBackupRepository';
import {
  CLOUD_BACKUP_FILE_PATH,
  CloudBackupError,
  createDefaultCloudBackupState,
  getCloudIssueMessage,
  type CloudBackupIssue,
  type CloudBackupIssueKind,
  type CloudBackupState,
  type DropboxAuthSession,
  type DropboxFileMetadata,
} from '@/schemas/cloudBackup';
import {
  requestAllSidePanelsDraftFlush,
  type CloudBackupFlushResponse,
} from '@/services/cloudBackupBridge';
import {
  readActiveWorkspaceImportLock,
  runExclusiveWorkspaceImport,
  type ExclusiveImportOutcome,
} from '@/services/workspaceImportSync';

export const DEFAULT_AUTO_BACKUP_DEBOUNCE_MS = 5_000;
const BACKUP_WEB_LOCK_NAME = 'sidememo:cloud-backup-write-lock';
const DEFAULT_BACKUP_LOCK_LEASE_MS = 20_000;
const DEFAULT_BACKUP_LOCK_HEARTBEAT_MS = 5_000;
const DEFAULT_MAX_TRANSIENT_RETRIES = 2;
const DEFAULT_RETRY_BASE_DELAY_MS = 1_200;

export type ConnectDropboxOutcome =
  | {
      outcome: 'initialized';
      state: CloudBackupState;
      draftFlushWarning?: string;
    }
  | {
      outcome: 'existing_backup_found';
      state: CloudBackupState;
      remoteBackup: ParsedCloudBackupPreview;
      isOtherDevice: boolean;
    }
  | {
      outcome: 'corrupted_remote';
      state: CloudBackupState;
      error: string;
    }
  | {
      outcome: 'missing_remote';
      state: CloudBackupState;
    };

export interface BackupExecutionResult {
  executed: boolean;
  skippedReason?:
    | 'disconnected'
    | 'paused'
    | 'blocking_issue'
    | 'import_in_progress'
    | 'no_pending_changes'
    | 'session_changed';
  state: CloudBackupState;
  metadata?: DropboxFileMetadata;
}

export interface RestoreCloudBackupResult {
  importResult: BackupImportResult;
  state: CloudBackupState;
}

export interface DisconnectDropboxResult {
  state: CloudBackupState;
  remoteRevoked: boolean;
  warning: string | null;
}

export interface CloudBackupDiagnostics {
  configured: boolean;
  buildChannel: 'production' | 'development';
  connectionStatus: CloudBackupState['connectionStatus'];
  autoBackupEnabled: boolean;
  executionStatus: CloudBackupState['executionStatus'];
  pendingChanges: boolean;
  filePath: string;
  deviceIdMasked: string | null;
  hasRemoteRev: boolean;
  remoteRevPrefix: string | null;
  lastBackupAt: string | null;
  issueKind: CloudBackupIssueKind | null;
  identityPermissionGranted: boolean;
  redirectUri: string;
}

export interface CloudBackupCoordinatorOptions {
  repository?: CloudBackupRepository;
  backupRepo?: BackupRepository;
  apiClient?: DropboxApiClient;
  identityBridge?: IdentityBridge;
  getAppConfig?: () => DropboxAppConfig;
  requestDraftFlush?: () => Promise<CloudBackupFlushResponse>;
  runExclusiveImport?: typeof runExclusiveWorkspaceImport;
  readActiveImportLock?: typeof readActiveWorkspaceImportLock;
  debounceMs?: number;
  maxTransientRetries?: number;
  retryBaseDelayMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
}

const BLOCKING_ISSUE_KINDS: ReadonlySet<CloudBackupIssueKind> = new Set([
  'conflict',
  'reauth_required',
  'corrupted_remote',
  'unsupported_version',
  'missing_remote',
  'foreign_device',
  'account_mismatch',
]);

function isBlockingIssue(issue: CloudBackupIssue | null): boolean {
  return issue !== null && BLOCKING_ISSUE_KINDS.has(issue.kind);
}

function isTransientCategory(category: CloudBackupError['category']): boolean {
  return category === 'NETWORK_ERROR' || category === 'SERVER_ERROR' || category === 'RATE_LIMITED';
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function runWithOptionalWebLock<T>(lockName: string, task: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function') {
    return navigator.locks.request(lockName, task);
  }
  return task();
}

function toCloudBackupError(error: unknown, fallbackMessage: string): CloudBackupError {
  if (error instanceof CloudBackupError) {
    return error;
  }
  return new CloudBackupError({
    category: 'API_ERROR',
    message: error instanceof Error && error.message.trim() ? error.message : fallbackMessage,
    cause: error,
  });
}

function mapCategoryToIssueKind(category: CloudBackupError['category']): CloudBackupIssueKind {
  switch (category) {
    case 'CONFLICT':
      return 'conflict';
    case 'TOKEN_REVOKED':
    case 'TOKEN_EXPIRED':
      return 'reauth_required';
    case 'NETWORK_ERROR':
      return 'network_error';
    case 'RATE_LIMITED':
      return 'rate_limited';
    case 'SERVER_ERROR':
      return 'server_error';
    case 'VALIDATION_ERROR':
      return 'corrupted_remote';
    case 'UNSUPPORTED_VERSION':
      return 'unsupported_version';
    case 'NOT_FOUND':
      return 'missing_remote';
    case 'FOREIGN_DEVICE':
      return 'foreign_device';
    case 'DRAFT_FLUSH_FAILED':
      return 'draft_flush_failed';
    default:
      return 'unknown_error';
  }
}

export class CloudBackupCoordinator {
  private readonly repository: CloudBackupRepository;
  private readonly backupRepo: BackupRepository;
  private readonly apiClient: DropboxApiClient;
  private readonly identityBridge: IdentityBridge;
  private readonly getAppConfig: () => DropboxAppConfig;
  private readonly requestDraftFlush: () => Promise<CloudBackupFlushResponse>;
  private readonly runExclusiveImport: typeof runExclusiveWorkspaceImport;
  private readonly readActiveImportLock: typeof readActiveWorkspaceImportLock;
  private readonly debounceMs: number;
  private readonly maxTransientRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;

  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private localWriteChain: Promise<unknown> = Promise.resolve();
  private activeWritePromise: Promise<unknown> | null = null;
  private disconnecting = false;

  constructor(options: CloudBackupCoordinatorOptions = {}) {
    this.repository = options.repository ?? cloudBackupRepository;
    this.backupRepo = options.backupRepo ?? backupRepository;
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.apiClient =
      options.apiClient ??
      new DropboxApiClient({
        repository: this.repository,
        sleepFn: this.sleepFn,
        nowFn: this.nowFn,
      });
    this.identityBridge = options.identityBridge ?? createChromeIdentityBridge();
    this.getAppConfig = options.getAppConfig ?? getDropboxAppConfig;
    this.requestDraftFlush = options.requestDraftFlush ?? requestAllSidePanelsDraftFlush;
    this.runExclusiveImport = options.runExclusiveImport ?? runExclusiveWorkspaceImport;
    this.readActiveImportLock = options.readActiveImportLock ?? readActiveWorkspaceImportLock;
    this.debounceMs = options.debounceMs ?? DEFAULT_AUTO_BACKUP_DEBOUNCE_MS;
    this.maxTransientRetries = options.maxTransientRetries ?? DEFAULT_MAX_TRANSIENT_RETRIES;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
  }

  private nowIso(): string {
    return new Date(this.nowFn()).toISOString();
  }

  cancelPendingDebounce(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  async getState(): Promise<CloudBackupState> {
    return this.repository.readState();
  }

  async getDeviceId(): Promise<string> {
    return this.repository.getOrCreateDeviceId();
  }

  async getDiagnostics(): Promise<CloudBackupDiagnostics> {
    const appConfig = this.getAppConfig();
    const [state, deviceId, identityPermissionGranted] = await Promise.all([
      this.repository.readState(),
      this.repository.readDeviceId(),
      this.identityBridge.hasIdentityPermission(),
    ]);

    return {
      configured: appConfig.configured,
      buildChannel: appConfig.channel,
      connectionStatus: state.connectionStatus,
      autoBackupEnabled: state.autoBackupEnabled,
      executionStatus: state.executionStatus,
      pendingChanges: state.pendingChanges,
      filePath: state.remoteFilePath,
      deviceIdMasked: deviceId ? `${deviceId.slice(0, 8)}…` : null,
      hasRemoteRev: state.remoteRev !== null,
      remoteRevPrefix: state.remoteRev ? `${state.remoteRev.slice(0, 8)}…` : null,
      lastBackupAt: state.lastBackupAt,
      issueKind: state.issue?.kind ?? null,
      identityPermissionGranted,
      redirectUri: this.identityBridge.getRedirectUrl(),
    };
  }

  /**
   * Executes Dropbox OAuth 2.0 Authorization Code + PKCE (S256) and initializes cloud backup safely.
   * Never overwrites an existing cloud backup file on initial connection.
   */
  async connectDropbox(): Promise<ConnectDropboxOutcome> {
    const appConfig = this.getAppConfig();
    if (!appConfig.configured) {
      throw new CloudBackupError({
        category: 'CONFIG_INVALID',
        message: t('cloudBackup.msg.configMissing'),
      });
    }

    const permissionGranted = await this.identityBridge.requestIdentityPermission();
    if (!permissionGranted) {
      throw new CloudBackupError({
        category: 'PERMISSION_DENIED',
        message: t('cloudBackup.msg.identityDenied'),
      });
    }

    this.cancelPendingDebounce();

    const redirectUri = this.identityBridge.getRedirectUrl();
    const codeVerifier = generateCodeVerifier();
    const codeChallenge = await deriveCodeChallengeS256(codeVerifier);
    const stateParam = generateOAuthState();

    const authorizeUrl = buildDropboxAuthorizeUrl({
      appKey: appConfig.appKey,
      redirectUri,
      codeChallenge,
      state: stateParam,
    });

    let callbackUrl: string;
    try {
      callbackUrl = await this.identityBridge.launchWebAuthFlow(authorizeUrl);
    } catch (error: unknown) {
      throw classifyIdentityError(error);
    }

    const { code } = parseOAuthCallbackUrl(callbackUrl, stateParam);
    const { session } = await this.apiClient.exchangeAuthorizationCode({
      appKey: appConfig.appKey,
      code,
      codeVerifier,
      redirectUri,
    });

    return this.initializeConnectedSession(session);
  }

  /**
   * Post-OAuth initialization flow (also testable directly after OAuth exchange):
   * checks remote file existence, prevents overwriting existing backups, or creates first backup cleanly.
   */
  async initializeConnectedSession(session: DropboxAuthSession): Promise<ConnectDropboxOutcome> {
    const localDeviceId = await this.repository.getOrCreateDeviceId();
    const previousState = await this.repository.readState();
    const accountChanged =
      previousState.accountId !== null &&
      session.accountId !== null &&
      previousState.accountId !== session.accountId;

    const sameAccountKnownRemote = !accountChanged && previousState.knownRemoteExisted;
    const guard = { expectedSessionId: session.sessionId };

    // Inspect remote cloud backup file without modifying anything yet
    const metadataLookup = await this.apiClient.getMetadata(CLOUD_BACKUP_FILE_PATH, guard);

    if (!metadataLookup.exists) {
      if (sameAccountKnownRemote) {
        const now = this.nowIso();
        const missingState = await this.repository.saveState({
          ...createDefaultCloudBackupState(now),
          connectionStatus: 'connected',
          autoBackupEnabled: false,
          autoBackupPauseReason: 'missing_remote',
          pendingChanges: true,
          localMutationSeq: Math.max(previousState.localMutationSeq, 1),
          lastBackedUpMutationSeq: previousState.lastBackedUpMutationSeq,
          lastBackedUpFingerprint: previousState.lastBackedUpFingerprint,
          lastBackupAt: previousState.lastBackupAt,
          accountId: session.accountId,
          knownRemoteExisted: true,
          issue: {
            kind: 'missing_remote',
            message: t('cloudBackup.msg.remoteGonePaused'),
            occurredAt: now,
            retryCount: 0,
          },
          updatedAt: now,
        });
        return { outcome: 'missing_remote', state: missingState };
      }

      // First-time clean initialization: safely flush open Side Panel drafts if any, then create initial backup via WriteMode.add
      let draftFlushWarning: string | undefined;
      try {
        const flushOutcome = await this.requestDraftFlush();
        if (!flushOutcome.ok) {
          draftFlushWarning = flushOutcome.error;
        }
      } catch {
        // Non-fatal on initial connect; we back up persisted Chrome Storage data and keep dirty drafts tracked once saved.
      }

      const preSeq = previousState.localMutationSeq;
      const localPayload = await this.backupRepo.exportBackup();
      const fingerprint = await computePayloadFingerprint(localPayload);
      const generatedAt = this.nowIso();
      const envelope = buildCloudBackupEnvelope({
        sourceDeviceId: localDeviceId,
        payload: localPayload,
        generatedAt,
      });

      const uploaded = await this.apiClient.uploadFile(
        {
          path: CLOUD_BACKUP_FILE_PATH,
          content: JSON.stringify(envelope, null, 2),
          mode: 'add',
        },
        guard,
      );

      if (!uploaded.data.rev || uploaded.data.size <= 0) {
        throw new CloudBackupError({
          category: 'VALIDATION_ERROR',
          message: t('cloudBackup.msg.firstWriteVerify'),
        });
      }

      await this.assertSessionUnchanged(session.sessionId);

      // Persist `connectionStatus: 'connected'` BEFORE running post-connect fingerprint reconciliation.
      // This closes the R14 race window where a local edit saved between post-upload snapshot read
      // and state persistence could see `connectionStatus === 'disconnected'` in `notifyLocalDataChanged()`.
      await this.repository.updateState((latest) => {
        const hasNewerSeq = latest.localMutationSeq > preSeq;
        return {
          ...createDefaultCloudBackupState(generatedAt),
          connectionStatus: 'connected',
          autoBackupEnabled: true,
          autoBackupPauseReason: null,
          executionStatus: 'idle',
          pendingChanges: hasNewerSeq,
          localMutationSeq: latest.localMutationSeq,
          lastBackedUpMutationSeq: preSeq,
          lastBackedUpFingerprint: fingerprint,
          lastBackupAt: generatedAt,
          remoteRev: uploaded.data.rev,
          remoteServerModified: uploaded.data.serverModified,
          remoteOwnerDeviceId: localDeviceId,
          accountId: session.accountId,
          knownRemoteExisted: true,
          issue: null,
          updatedAt: generatedAt,
        };
      });

      // Reuse canonical startup fingerprint reconciliation after `connected` is persisted
      // so any edit saved during upload or right before persistence is guaranteed to be detected.
      const finalState = await this.reconcileOnStartup({
        triggerCatchup: false,
        expectedSessionId: session.sessionId,
        expectedAccountId: session.accountId,
        markPendingOnReadError: true,
      });

      if (
        finalState.connectionStatus === 'connected' &&
        finalState.autoBackupEnabled &&
        finalState.pendingChanges &&
        finalState.executionStatus !== 'restoring' &&
        !isBlockingIssue(finalState.issue) &&
        (await this.isSessionStillActive(session.sessionId, session.accountId)) &&
        (await this.readActiveImportLock()) === null &&
        this.debounceTimer === null
      ) {
        this.scheduleDebouncedAutoBackup();
      }

      return {
        outcome: 'initialized',
        state: finalState,
        ...(draftFlushWarning ? { draftFlushWarning } : {}),
      };
    }

    // Remote backup file already exists: NEVER overwrite it automatically!
    const downloaded = await this.apiClient.downloadFile(CLOUD_BACKUP_FILE_PATH, guard);
    try {
      const parsed = await parseAndValidateCloudBackup(
        downloaded.text,
        downloaded.metadata,
        this.backupRepo,
      );
      await this.assertSessionUnchanged(session.sessionId);

      const now = this.nowIso();
      const isOtherDevice = parsed.envelope.sourceDeviceId !== localDeviceId;
      const localPayload = await this.backupRepo.exportBackup();
      const localFingerprint = await computePayloadFingerprint(localPayload);
      const localMatchesRemote = localFingerprint === parsed.fingerprint;

      const nextState = await this.repository.saveState({
        ...createDefaultCloudBackupState(now),
        connectionStatus: 'connected',
        autoBackupEnabled: false,
        autoBackupPauseReason: isOtherDevice ? 'foreign_device' : 'user',
        executionStatus: 'idle',
        pendingChanges: !localMatchesRemote,
        localMutationSeq: previousState.localMutationSeq,
        lastBackedUpMutationSeq: localMatchesRemote ? previousState.localMutationSeq : 0,
        lastBackedUpFingerprint: localMatchesRemote ? parsed.fingerprint : null,
        lastBackupAt: parsed.envelope.generatedAt,
        remoteRev: downloaded.metadata.rev,
        remoteServerModified: downloaded.metadata.serverModified,
        remoteOwnerDeviceId: parsed.envelope.sourceDeviceId,
        accountId: session.accountId,
        knownRemoteExisted: true,
        issue: isOtherDevice
          ? {
              kind: 'foreign_device',
              message: t('cloudBackup.msg.foreignDevice'),
              occurredAt: now,
              retryCount: 0,
              remoteSummary: parsed.summary,
            }
          : null,
        updatedAt: now,
      });

      return {
        outcome: 'existing_backup_found',
        state: nextState,
        remoteBackup: parsed,
        isOtherDevice,
      };
    } catch (error: unknown) {
      const cloudErr = toCloudBackupError(error, t('cloudBackup.msg.remoteValidateFailed'));
      if (cloudErr.category === 'SESSION_CHANGED') {
        throw cloudErr;
      }
      const now = this.nowIso();
      const issueKind: CloudBackupIssueKind =
        cloudErr.category === 'UNSUPPORTED_VERSION' ? 'unsupported_version' : 'corrupted_remote';
      const corruptedState = await this.repository.saveState({
        ...createDefaultCloudBackupState(now),
        connectionStatus: 'connected',
        autoBackupEnabled: false,
        autoBackupPauseReason: 'corrupted_remote',
        executionStatus: 'idle',
        pendingChanges: true,
        localMutationSeq: previousState.localMutationSeq,
        remoteRev: downloaded.metadata.rev,
        remoteServerModified: downloaded.metadata.serverModified,
        remoteOwnerDeviceId: null,
        accountId: session.accountId,
        knownRemoteExisted: true,
        issue: {
          kind: issueKind,
          message: cloudErr.message,
          occurredAt: now,
          retryCount: 0,
        },
        updatedAt: now,
      });

      return {
        outcome: 'corrupted_remote',
        state: corruptedState,
        error: cloudErr.message,
      };
    }
  }

  /**
   * Non-blocking hook called after local business data (notes/folders/import) is persisted to Chrome Storage.
   * Persists pending state and schedules a 5-second debounced auto-backup when eligible.
   */
  async notifyLocalDataChanged(): Promise<void> {
    if (this.disconnecting) {
      return;
    }

    try {
      const current = await this.repository.readState();
      if (current.connectionStatus === 'disconnected') {
        return;
      }

      // Never trigger auto-backup during cloud restore/import
      if (current.executionStatus === 'restoring') {
        return;
      }

      const activeImportLock = await this.readActiveImportLock();
      const updated = await this.repository.recordLocalDataMutation(this.nowIso());

      if (activeImportLock !== null) {
        return;
      }

      if (
        updated.connectionStatus === 'connected' &&
        updated.autoBackupEnabled &&
        !isBlockingIssue(updated.issue)
      ) {
        this.scheduleDebouncedAutoBackup();
      }
    } catch (error: unknown) {
      // Cloud backup tracking must NEVER interfere with local note saving
      console.warn('[SideMemo] 记录待备份状态失败（本地笔记已正常保存）：', error);
    }
  }

  scheduleDebouncedAutoBackup(): void {
    this.cancelPendingDebounce();
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.executeBackup({ trigger: 'auto' }).catch((error: unknown) => {
        console.warn('[SideMemo] 自动云端备份未能完成（本地数据已保留）：', error);
      });
    }, this.debounceMs);
  }

  /**
   * Startup reconciliation run when Side Panel or Options opens.
   * Detects non-ACID storage gaps via canonical snapshot fingerprint comparison and catches up
   * interrupted/pending backups (Side Panel close/reopen, Chrome restart, SW hibernation).
   */
  async reconcileOnStartup(options?: {
    triggerCatchup?: boolean;
    expectedSessionId?: string;
    expectedAccountId?: string | null;
    markPendingOnReadError?: boolean;
  }): Promise<CloudBackupState> {
    const triggerCatchup = options?.triggerCatchup ?? true;
    const expectedSessionId = options?.expectedSessionId;
    const expectedAccountId = options?.expectedAccountId;
    const markPendingOnReadError = options?.markPendingOnReadError ?? false;

    const isExpectedSessionActive = async (): Promise<boolean> => {
      if (expectedSessionId === undefined) {
        return !this.disconnecting;
      }
      return this.isSessionStillActive(expectedSessionId, expectedAccountId ?? null);
    };

    if (!(await isExpectedSessionActive())) {
      return this.repository.readState();
    }

    const [state, session] = await Promise.all([
      this.repository.readState(),
      this.repository.readSession(),
    ]);

    if (state.connectionStatus === 'disconnected') {
      return state;
    }

    if (
      expectedSessionId !== undefined &&
      (session === null ||
        session.sessionId !== expectedSessionId ||
        (expectedAccountId !== undefined &&
          expectedAccountId !== null &&
          session.accountId !== expectedAccountId))
    ) {
      return state;
    }

    // If state claims connected but OAuth session is gone, transition honestly to reauth_required
    if (state.connectionStatus === 'connected' && session === null) {
      const now = this.nowIso();
      return this.repository.updateState((current) => ({
        ...current,
        connectionStatus: 'reauth_required',
        autoBackupEnabled: false,
        autoBackupPauseReason: 'reauth',
        executionStatus: 'idle',
        issue: {
          kind: 'reauth_required',
          message: t('cloudBackup.msg.credentialMissing'),
          occurredAt: now,
          retryCount: 0,
        },
        updatedAt: now,
      }));
    }

    let nextState = state;

    // Recover stale executionStatus left behind by a hard Chrome quit mid-operation
    if (nextState.executionStatus === 'backing_up') {
      const backupLock = await this.repository.readBackupLock();
      if (backupLock === null || !isCloudBackupLockFresh(backupLock, this.nowFn())) {
        if (!(await isExpectedSessionActive())) {
          return this.repository.readState();
        }
        nextState = await this.repository.updateState((current) => ({
          ...current,
          executionStatus: 'idle',
          updatedAt: this.nowIso(),
        }));
      }
    } else if (nextState.executionStatus === 'restoring') {
      const importLock = await this.readActiveImportLock();
      if (importLock === null) {
        if (!(await isExpectedSessionActive())) {
          return this.repository.readState();
        }
        nextState = await this.repository.updateState((current) => ({
          ...current,
          executionStatus: 'idle',
          updatedAt: this.nowIso(),
        }));
      }
    }

    // Canonical fingerprint reconciliation: catches local saves where pendingChanges update was interrupted
    // or skipped while `connectionStatus` was still `'disconnected'` during initial connect.
    const observedFingerprint = nextState.lastBackedUpFingerprint;
    try {
      const localPayload = await this.backupRepo.exportBackup();
      const currentFingerprint = await computePayloadFingerprint(localPayload);

      if (!(await isExpectedSessionActive())) {
        return this.repository.readState();
      }

      if (
        observedFingerprint !== null &&
        currentFingerprint !== observedFingerprint &&
        !nextState.pendingChanges
      ) {
        nextState = await this.repository.updateState((current) => {
          if (
            current.connectionStatus !== 'connected' ||
            (expectedAccountId !== undefined &&
              expectedAccountId !== null &&
              current.accountId !== expectedAccountId) ||
            current.lastBackedUpFingerprint === null ||
            current.lastBackedUpFingerprint === currentFingerprint ||
            current.pendingChanges
          ) {
            return current;
          }
          return {
            ...current,
            localMutationSeq: Math.max(
              current.localMutationSeq,
              current.lastBackedUpMutationSeq + 1,
            ),
            pendingChanges: true,
            updatedAt: this.nowIso(),
          };
        });
      }
    } catch (error: unknown) {
      console.warn('[SideMemo] 启动数据一致性对账失败：', error);
      if (
        markPendingOnReadError &&
        (await isExpectedSessionActive()) &&
        !nextState.pendingChanges
      ) {
        nextState = await this.repository.updateState((current) => {
          if (
            current.connectionStatus !== 'connected' ||
            (expectedAccountId !== undefined &&
              expectedAccountId !== null &&
              current.accountId !== expectedAccountId) ||
            current.lastBackedUpFingerprint !== observedFingerprint ||
            current.pendingChanges
          ) {
            return current;
          }
          return {
            ...current,
            localMutationSeq: Math.max(
              current.localMutationSeq,
              current.lastBackedUpMutationSeq + 1,
            ),
            pendingChanges: true,
            updatedAt: this.nowIso(),
          };
        });
      }
    }

    if (
      triggerCatchup &&
      (await isExpectedSessionActive()) &&
      nextState.connectionStatus === 'connected' &&
      nextState.autoBackupEnabled &&
      nextState.pendingChanges &&
      nextState.executionStatus !== 'restoring' &&
      !isBlockingIssue(nextState.issue)
    ) {
      const importLock = await this.readActiveImportLock();
      if (importLock === null) {
        const result = await this.executeBackup({ trigger: 'auto' });
        return result.state;
      }
    }

    return nextState;
  }

  /**
   * Manual "Backup Now" entry point:
   * - Flushes open Side Panel drafts first (aborts if draft save failed)
   * - Skips the 5-second debounce wait
   * - Reuses the same strict serial coordinator and rev conflict protection
   * - Allowed while auto-backup is paused without re-enabling auto-backup
   */
  async backupNow(): Promise<BackupExecutionResult> {
    this.cancelPendingDebounce();

    const flushOutcome = await this.requestDraftFlush();
    if (!flushOutcome.ok) {
      throw new CloudBackupError({
        category: 'DRAFT_FLUSH_FAILED',
        message: flushOutcome.error || t('cloudBackup.msg.draftBlockBackup'),
      });
    }

    return this.executeBackup({ trigger: 'manual' });
  }

  /**
   * Serialized cloud backup execution protected by in-process queue + Web Locks + storage lease.
   */
  async executeBackup(params: { trigger: 'auto' | 'manual' }): Promise<BackupExecutionResult> {
    const task = this.localWriteChain.then(
      () => this.executeBackupSerialized(params),
      () => this.executeBackupSerialized(params),
    );
    this.localWriteChain = task.then(
      () => undefined,
      () => undefined,
    );
    this.activeWritePromise = task;
    try {
      return await task;
    } finally {
      if (this.activeWritePromise === task) {
        this.activeWritePromise = null;
      }
    }
  }

  private async executeBackupSerialized(params: {
    trigger: 'auto' | 'manual';
  }): Promise<BackupExecutionResult> {
    return runWithOptionalWebLock(BACKUP_WEB_LOCK_NAME, async () => {
      return this.withStorageBackupLock(async () => {
        if (this.disconnecting) {
          return {
            executed: false,
            skippedReason: 'disconnected',
            state: await this.repository.readState(),
          };
        }

        const activeImportLock = await this.readActiveImportLock();
        if (activeImportLock !== null) {
          if (params.trigger === 'manual') {
            throw new CloudBackupError({
              category: 'LOCK_BUSY',
              message: t('cloudBackup.msg.importInProgress'),
            });
          }
          return {
            executed: false,
            skippedReason: 'import_in_progress',
            state: await this.repository.readState(),
          };
        }

        const [state, session, localDeviceId] = await Promise.all([
          this.repository.readState(),
          this.repository.readSession(),
          this.repository.getOrCreateDeviceId(),
        ]);

        if (state.connectionStatus !== 'connected' || session === null) {
          if (state.connectionStatus === 'connected' && session === null) {
            const now = this.nowIso();
            const reauthState = await this.repository.updateState((current) => ({
              ...current,
              connectionStatus: 'reauth_required',
              autoBackupEnabled: false,
              autoBackupPauseReason: 'reauth',
              executionStatus: 'idle',
              issue: {
                kind: 'reauth_required',
                message: t('cloudBackup.msg.reauthGoSettings'),
                occurredAt: now,
                retryCount: 0,
              },
              updatedAt: now,
            }));
            if (params.trigger === 'manual') {
              throw new CloudBackupError({
                category: 'TOKEN_REVOKED',
                message: t('cloudBackup.msg.reauthFirst'),
              });
            }
            return { executed: false, skippedReason: 'disconnected', state: reauthState };
          }

          if (params.trigger === 'manual') {
            throw new CloudBackupError({
              category: 'TOKEN_REVOKED',
              message: t('cloudBackup.msg.notConnectedBackup'),
            });
          }
          return { executed: false, skippedReason: 'disconnected', state };
        }

        if (state.executionStatus === 'restoring') {
          return { executed: false, skippedReason: 'import_in_progress', state };
        }

        if (isBlockingIssue(state.issue)) {
          if (params.trigger === 'manual') {
            throw new CloudBackupError({
              category:
                state.issue?.kind === 'conflict'
                  ? 'CONFLICT'
                  : state.issue?.kind === 'foreign_device'
                    ? 'FOREIGN_DEVICE'
                    : state.issue?.kind === 'missing_remote'
                      ? 'NOT_FOUND'
                      : 'VALIDATION_ERROR',
              message: state.issue
                ? getCloudIssueMessage(state.issue.kind)
                : t('cloudBackup.msg.pendingIssue'),
            });
          }
          return { executed: false, skippedReason: 'blocking_issue', state };
        }

        // Enforce single-primary-device ownership guard
        if (state.remoteOwnerDeviceId !== null && state.remoteOwnerDeviceId !== localDeviceId) {
          const now = this.nowIso();
          const foreignState = await this.repository.updateState((current) => ({
            ...current,
            autoBackupEnabled: false,
            autoBackupPauseReason: 'foreign_device',
            issue: {
              kind: 'foreign_device',
              message: t('cloudBackup.msg.foreignWriteBlocked'),
              occurredAt: now,
              retryCount: 0,
            },
            updatedAt: now,
          }));
          if (params.trigger === 'manual') {
            throw new CloudBackupError({
              category: 'FOREIGN_DEVICE',
              message: foreignState.issue
                ? getCloudIssueMessage(foreignState.issue.kind)
                : t('cloudBackup.msg.foreignShort'),
            });
          }
          return { executed: false, skippedReason: 'blocking_issue', state: foreignState };
        }

        if (params.trigger === 'auto' && !state.autoBackupEnabled) {
          return { executed: false, skippedReason: 'paused', state };
        }

        if (
          params.trigger === 'auto' &&
          !state.pendingChanges &&
          state.issue === null &&
          state.remoteRev !== null
        ) {
          return { executed: false, skippedReason: 'no_pending_changes', state };
        }

        const guard = { expectedSessionId: session.sessionId };
        const snapshotMutationSeq = state.localMutationSeq;

        await this.repository.updateState((current) => ({
          ...current,
          executionStatus: 'backing_up',
          updatedAt: this.nowIso(),
        }));

        try {
          const localPayload = await this.backupRepo.exportBackup();
          const snapshotFingerprint = await computePayloadFingerprint(localPayload);
          const generatedAt = this.nowIso();
          const envelope = buildCloudBackupEnvelope({
            sourceDeviceId: localDeviceId,
            payload: localPayload,
            generatedAt,
          });
          const serialized = JSON.stringify(envelope, null, 2);

          let writeMode: DropboxUploadWriteMode;
          if (state.remoteRev !== null) {
            writeMode = { '.tag': 'update', update: state.remoteRev };
          } else if (!state.knownRemoteExisted) {
            writeMode = 'add';
          } else {
            const check = await this.apiClient.getMetadata(CLOUD_BACKUP_FILE_PATH, guard);
            if (check.exists) {
              throw new CloudBackupError({
                category: 'CONFLICT',
                message: t('cloudBackup.msg.unknownRemoteVersion'),
              });
            }
            throw new CloudBackupError({
              category: 'NOT_FOUND',
              message: t('cloudBackup.msg.remoteMissingRecreate'),
            });
          }

          const uploadResult = await this.uploadWithBoundedTransientRetry(
            {
              path: CLOUD_BACKUP_FILE_PATH,
              content: serialized,
              mode: writeMode,
            },
            guard,
          );

          if (!uploadResult.data.rev || uploadResult.data.size <= 0) {
            throw new CloudBackupError({
              category: 'VALIDATION_ERROR',
              message: t('cloudBackup.msg.writeMetaIncomplete'),
            });
          }

          // Strict session isolation check: if user disconnected or switched account during upload, ignore stale result!
          const sessionStillValid = await this.isSessionStillActive(
            session.sessionId,
            session.accountId,
          );
          if (!sessionStillValid) {
            return {
              executed: false,
              skippedReason: 'session_changed',
              state: await this.repository.readState(),
            };
          }

          const finishedAt = this.nowIso();
          const updatedState = await this.repository.updateState((latest) => {
            if (latest.connectionStatus === 'disconnected') {
              return latest;
            }
            const hasNewerLocalEdits = latest.localMutationSeq > snapshotMutationSeq;
            return {
              ...latest,
              executionStatus: 'idle',
              pendingChanges: hasNewerLocalEdits,
              lastBackedUpMutationSeq: Math.max(
                latest.lastBackedUpMutationSeq,
                snapshotMutationSeq,
              ),
              lastBackedUpFingerprint: snapshotFingerprint,
              lastBackupAt: generatedAt,
              remoteRev: uploadResult.data.rev,
              remoteServerModified: uploadResult.data.serverModified,
              remoteOwnerDeviceId: localDeviceId,
              knownRemoteExisted: true,
              issue: null,
              updatedAt: finishedAt,
            };
          });

          // If new local mutations occurred while this upload was in flight, schedule another debounced pass
          if (
            updatedState.pendingChanges &&
            updatedState.connectionStatus === 'connected' &&
            updatedState.autoBackupEnabled &&
            !isBlockingIssue(updatedState.issue)
          ) {
            this.scheduleDebouncedAutoBackup();
          }

          return {
            executed: true,
            state: updatedState,
            metadata: uploadResult.data,
          };
        } catch (error: unknown) {
          const cloudErr = toCloudBackupError(error, t('cloudBackup.msg.backupFailed'));

          if (cloudErr.category === 'SESSION_CHANGED') {
            return {
              executed: false,
              skippedReason: 'session_changed',
              state: await this.repository.readState(),
            };
          }

          const sessionStillValid = await this.isSessionStillActive(
            session.sessionId,
            session.accountId,
          );
          if (!sessionStillValid && cloudErr.category !== 'TOKEN_REVOKED') {
            return {
              executed: false,
              skippedReason: 'session_changed',
              state: await this.repository.readState(),
            };
          }

          const updatedErrorState = await this.persistBackupErrorState(cloudErr);
          if (params.trigger === 'manual') {
            throw cloudErr;
          }
          return {
            executed: false,
            state: updatedErrorState,
          };
        }
      });
    });
  }

  /**
   * Downloads and validates the current cloud backup file for preview before restore or conflict resolution.
   */
  async fetchCloudBackupPreview(): Promise<{
    preview: ParsedCloudBackupPreview;
    metadata: DropboxFileMetadata;
    isOtherDevice: boolean;
  }> {
    const [session, localDeviceId] = await Promise.all([
      this.repository.readSession(),
      this.repository.getOrCreateDeviceId(),
    ]);

    if (!session) {
      throw new CloudBackupError({
        category: 'TOKEN_REVOKED',
        message: t('cloudBackup.msg.notConnectedOrExpired'),
      });
    }

    try {
      const downloaded = await this.apiClient.downloadFile(CLOUD_BACKUP_FILE_PATH, {
        expectedSessionId: session.sessionId,
      });
      const preview = await parseAndValidateCloudBackup(
        downloaded.text,
        downloaded.metadata,
        this.backupRepo,
      );
      return {
        preview,
        metadata: downloaded.metadata,
        isOtherDevice: preview.envelope.sourceDeviceId !== localDeviceId,
      };
    } catch (error: unknown) {
      const cloudErr = toCloudBackupError(error, t('cloudBackup.msg.fetchFailed'));
      if (
        cloudErr.category === 'TOKEN_REVOKED' ||
        cloudErr.category === 'TOKEN_EXPIRED' ||
        cloudErr.category === 'VALIDATION_ERROR' ||
        cloudErr.category === 'UNSUPPORTED_VERSION' ||
        cloudErr.category === 'NOT_FOUND'
      ) {
        await this.persistBackupErrorState(cloudErr);
      }
      throw cloudErr;
    }
  }

  /**
   * Restores a validated cloud backup using the existing Phase 2A BackupRepository + workspaceImportSync
   * exclusive lock, draft flush, and replace-recovery snapshot mechanisms.
   * Always pauses auto-backup during and after restore until explicitly re-enabled by the user.
   */
  async restoreFromCloudBackup(params: {
    preview: ParsedCloudBackupPreview;
    mode: BackupImportMode;
  }): Promise<RestoreCloudBackupResult> {
    this.cancelPendingDebounce();

    const localDeviceId = await this.repository.getOrCreateDeviceId();
    const beforeState = await this.repository.readState();

    // Pause auto-backup & mark restoring BEFORE running import so zero auto-backups can fire mid-restore
    await this.repository.updateState((current) => ({
      ...current,
      autoBackupEnabled: false,
      autoBackupPauseReason: 'restored',
      executionStatus: 'restoring',
      updatedAt: this.nowIso(),
    }));

    let outcome: ExclusiveImportOutcome<BackupImportResult>;
    try {
      outcome = await this.runExclusiveImport({
        mode: params.mode,
        execute: (importId) =>
          this.backupRepo.importBackup(params.preview.payloadPreview.payload, params.mode, {
            importId,
          }),
      });
    } catch (error: unknown) {
      await this.repository.updateState((current) => ({
        ...current,
        executionStatus: 'idle',
        updatedAt: this.nowIso(),
      }));
      throw error;
    }

    if (!outcome.ok) {
      await this.repository.updateState((current) => ({
        ...current,
        autoBackupEnabled: beforeState.autoBackupEnabled,
        autoBackupPauseReason: beforeState.autoBackupPauseReason,
        executionStatus: 'idle',
        updatedAt: this.nowIso(),
      }));
      throw new CloudBackupError({
        category: outcome.reason === 'CONCURRENT_IMPORT' ? 'LOCK_BUSY' : 'DRAFT_FLUSH_FAILED',
        message: outcome.error,
      });
    }

    const postPayload = await this.backupRepo.exportBackup();
    const postFingerprint = await computePayloadFingerprint(postPayload);
    const matchesCloud = postFingerprint === params.preview.fingerprint;
    const isOtherDevice = params.preview.envelope.sourceDeviceId !== localDeviceId;
    const now = this.nowIso();

    const nextState = await this.repository.updateState((current) => ({
      ...current,
      // Explicitly keep auto-backup paused after restore per Phase 2B spec
      autoBackupEnabled: false,
      autoBackupPauseReason: isOtherDevice ? 'foreign_device' : 'restored',
      executionStatus: 'idle',
      pendingChanges: !matchesCloud,
      lastBackedUpMutationSeq: matchesCloud
        ? current.localMutationSeq
        : current.lastBackedUpMutationSeq,
      lastBackedUpFingerprint: matchesCloud ? postFingerprint : current.lastBackedUpFingerprint,
      lastBackupAt: params.preview.envelope.generatedAt,
      remoteRev: params.preview.summary.rev,
      remoteOwnerDeviceId: params.preview.envelope.sourceDeviceId,
      knownRemoteExisted: true,
      issue: isOtherDevice
        ? {
            kind: 'foreign_device',
            message: t('cloudBackup.msg.restoredForeignPaused'),
            occurredAt: now,
            retryCount: 0,
            remoteSummary: params.preview.summary,
          }
        : null,
      updatedAt: now,
    }));

    return {
      importResult: outcome.value,
      state: nextState,
    };
  }

  /**
   * Explicitly takes over the cloud backup file as primary writer (used for foreign-device takeover
   * or user-confirmed conflict resolution). Always re-checks cloud rev immediately before writing
   * and strictly uses WriteMode.update(expectedRev) — never unconditional overwrite.
   */
  async takeOverAndWriteCloudBackup(params: {
    expectedRev: string;
    enableAutoBackup?: boolean;
  }): Promise<BackupExecutionResult> {
    this.cancelPendingDebounce();

    const flushOutcome = await this.requestDraftFlush();
    if (!flushOutcome.ok) {
      throw new CloudBackupError({
        category: 'DRAFT_FLUSH_FAILED',
        message: flushOutcome.error || t('cloudBackup.msg.draftBlockTakeover'),
      });
    }

    return runWithOptionalWebLock(BACKUP_WEB_LOCK_NAME, async () => {
      return this.withStorageBackupLock(async () => {
        const [session, localDeviceId, state] = await Promise.all([
          this.repository.readSession(),
          this.repository.getOrCreateDeviceId(),
          this.repository.readState(),
        ]);

        if (!session || state.connectionStatus !== 'connected') {
          throw new CloudBackupError({
            category: 'TOKEN_REVOKED',
            message: t('cloudBackup.msg.notConnectedOrExpired'),
          });
        }

        const guard = { expectedSessionId: session.sessionId };
        const latestMeta = await this.apiClient.getMetadata(CLOUD_BACKUP_FILE_PATH, guard);
        if (!latestMeta.exists || !latestMeta.metadata) {
          const err = new CloudBackupError({
            category: 'NOT_FOUND',
            message: t('cloudBackup.msg.remoteRemoved'),
          });
          await this.persistBackupErrorState(err);
          throw err;
        }

        if (latestMeta.metadata.rev !== params.expectedRev) {
          const err = new CloudBackupError({
            category: 'CONFLICT',
            message: t('cloudBackup.msg.remoteChangedDuringTakeover'),
          });
          await this.persistBackupErrorState(err);
          throw err;
        }

        const snapshotMutationSeq = state.localMutationSeq;
        await this.repository.updateState((current) => ({
          ...current,
          executionStatus: 'backing_up',
          updatedAt: this.nowIso(),
        }));

        try {
          const localPayload = await this.backupRepo.exportBackup();
          const snapshotFingerprint = await computePayloadFingerprint(localPayload);
          const generatedAt = this.nowIso();
          const envelope = buildCloudBackupEnvelope({
            sourceDeviceId: localDeviceId,
            payload: localPayload,
            generatedAt,
          });

          const uploaded = await this.apiClient.uploadFile(
            {
              path: CLOUD_BACKUP_FILE_PATH,
              content: JSON.stringify(envelope, null, 2),
              mode: { '.tag': 'update', update: params.expectedRev },
            },
            guard,
          );

          await this.assertSessionUnchanged(session.sessionId);

          const enableAuto = params.enableAutoBackup ?? true;
          const finishedAt = this.nowIso();
          const updatedState = await this.repository.updateState((latest) => {
            const hasNewerEdits = latest.localMutationSeq > snapshotMutationSeq;
            return {
              ...latest,
              autoBackupEnabled: enableAuto,
              autoBackupPauseReason: enableAuto ? null : 'user',
              executionStatus: 'idle',
              pendingChanges: hasNewerEdits,
              lastBackedUpMutationSeq: Math.max(
                latest.lastBackedUpMutationSeq,
                snapshotMutationSeq,
              ),
              lastBackedUpFingerprint: snapshotFingerprint,
              lastBackupAt: generatedAt,
              remoteRev: uploaded.data.rev,
              remoteServerModified: uploaded.data.serverModified,
              remoteOwnerDeviceId: localDeviceId,
              knownRemoteExisted: true,
              issue: null,
              updatedAt: finishedAt,
            };
          });

          if (updatedState.pendingChanges && updatedState.autoBackupEnabled) {
            this.scheduleDebouncedAutoBackup();
          }

          return {
            executed: true,
            state: updatedState,
            metadata: uploaded.data,
          };
        } catch (error: unknown) {
          const cloudErr = toCloudBackupError(error, t('cloudBackup.msg.takeoverFailed'));
          if (cloudErr.category !== 'SESSION_CHANGED') {
            await this.persistBackupErrorState(cloudErr);
          }
          throw cloudErr;
        }
      });
    });
  }

  /**
   * Explicitly recreates a cloud backup file after user confirms it was deleted remotely.
   * Re-checks that the file is still absent and writes strictly with WriteMode.add.
   */
  async recreateMissingCloudBackup(enableAutoBackup = true): Promise<BackupExecutionResult> {
    this.cancelPendingDebounce();

    const flushOutcome = await this.requestDraftFlush();
    if (!flushOutcome.ok) {
      throw new CloudBackupError({
        category: 'DRAFT_FLUSH_FAILED',
        message: flushOutcome.error || t('cloudBackup.msg.draftBlockCreate'),
      });
    }

    return runWithOptionalWebLock(BACKUP_WEB_LOCK_NAME, async () => {
      return this.withStorageBackupLock(async () => {
        const [session, localDeviceId, state] = await Promise.all([
          this.repository.readSession(),
          this.repository.getOrCreateDeviceId(),
          this.repository.readState(),
        ]);

        if (!session || state.connectionStatus !== 'connected') {
          throw new CloudBackupError({
            category: 'TOKEN_REVOKED',
            message: t('cloudBackup.msg.notConnectedOrExpired'),
          });
        }

        const guard = { expectedSessionId: session.sessionId };
        const lookup = await this.apiClient.getMetadata(CLOUD_BACKUP_FILE_PATH, guard);
        if (lookup.exists) {
          const err = new CloudBackupError({
            category: 'CONFLICT',
            message: t('cloudBackup.msg.remoteReappeared'),
          });
          await this.persistBackupErrorState(err);
          throw err;
        }

        const snapshotMutationSeq = state.localMutationSeq;
        await this.repository.updateState((current) => ({
          ...current,
          executionStatus: 'backing_up',
          updatedAt: this.nowIso(),
        }));

        try {
          const localPayload = await this.backupRepo.exportBackup();
          const snapshotFingerprint = await computePayloadFingerprint(localPayload);
          const generatedAt = this.nowIso();
          const envelope = buildCloudBackupEnvelope({
            sourceDeviceId: localDeviceId,
            payload: localPayload,
            generatedAt,
          });

          const uploaded = await this.apiClient.uploadFile(
            {
              path: CLOUD_BACKUP_FILE_PATH,
              content: JSON.stringify(envelope, null, 2),
              mode: 'add',
            },
            guard,
          );

          await this.assertSessionUnchanged(session.sessionId);

          const finishedAt = this.nowIso();
          const updatedState = await this.repository.updateState((latest) => {
            const hasNewerEdits = latest.localMutationSeq > snapshotMutationSeq;
            return {
              ...latest,
              autoBackupEnabled: enableAutoBackup,
              autoBackupPauseReason: enableAutoBackup ? null : 'user',
              executionStatus: 'idle',
              pendingChanges: hasNewerEdits,
              lastBackedUpMutationSeq: Math.max(
                latest.lastBackedUpMutationSeq,
                snapshotMutationSeq,
              ),
              lastBackedUpFingerprint: snapshotFingerprint,
              lastBackupAt: generatedAt,
              remoteRev: uploaded.data.rev,
              remoteServerModified: uploaded.data.serverModified,
              remoteOwnerDeviceId: localDeviceId,
              knownRemoteExisted: true,
              issue: null,
              updatedAt: finishedAt,
            };
          });

          if (updatedState.pendingChanges && updatedState.autoBackupEnabled) {
            this.scheduleDebouncedAutoBackup();
          }

          return {
            executed: true,
            state: updatedState,
            metadata: uploaded.data,
          };
        } catch (error: unknown) {
          const cloudErr = toCloudBackupError(error, t('cloudBackup.msg.createFailed'));
          if (cloudErr.category !== 'SESSION_CHANGED') {
            await this.persistBackupErrorState(cloudErr);
          }
          throw cloudErr;
        }
      });
    });
  }

  /**
   * Pauses or resumes automatic cloud backups.
   */
  async setAutoBackupEnabled(enabled: boolean): Promise<CloudBackupState> {
    const current = await this.repository.readState();
    if (current.connectionStatus !== 'connected') {
      throw new CloudBackupError({
        category: 'TOKEN_REVOKED',
        message: t('cloudBackup.msg.connectBeforeToggle'),
      });
    }

    if (!enabled) {
      this.cancelPendingDebounce();
      return this.repository.updateState((latest) => ({
        ...latest,
        autoBackupEnabled: false,
        autoBackupPauseReason: 'user',
        updatedAt: this.nowIso(),
      }));
    }

    if (isBlockingIssue(current.issue)) {
      throw new CloudBackupError({
        category:
          current.issue?.kind === 'conflict'
            ? 'CONFLICT'
            : current.issue?.kind === 'foreign_device'
              ? 'FOREIGN_DEVICE'
              : 'VALIDATION_ERROR',
        message: current.issue
          ? getCloudIssueMessage(current.issue.kind)
          : t('cloudBackup.msg.resolveBeforeAuto'),
      });
    }

    const updated = await this.repository.updateState((latest) => ({
      ...latest,
      autoBackupEnabled: true,
      autoBackupPauseReason: null,
      issue: latest.issue && !isBlockingIssue(latest.issue) ? null : latest.issue,
      updatedAt: this.nowIso(),
    }));

    if (updated.pendingChanges) {
      this.scheduleDebouncedAutoBackup();
    }

    return updated;
  }

  /**
   * Disconnects Dropbox cleanly:
   * - Stops future automatic backups and waits safely for any in-flight local write to finish
   * - Revokes OAuth token remotely (with honest guidance if remote revocation fails)
   * - Clears local credentials and association state
   * - NEVER deletes local notes or the Dropbox cloud backup file
   */
  async disconnectDropbox(): Promise<DisconnectDropboxResult> {
    this.disconnecting = true;
    this.cancelPendingDebounce();

    try {
      const existingSession = await this.repository.readSession();

      // Clear local session first so any in-flight or peer request immediately sees SESSION_CHANGED
      await this.repository.clearSession();

      if (this.activeWritePromise !== null) {
        try {
          await Promise.race([this.activeWritePromise, this.sleepFn(3_000)]);
        } catch {
          // Ignore errors from superseded write
        }
      }

      const disconnectedState = await this.repository.saveState(
        createDefaultCloudBackupState(this.nowIso()),
      );
      await this.repository.clearBackupLock();

      let remoteRevoked = true;
      let warning: string | null = null;

      if (existingSession?.accessToken) {
        try {
          await this.apiClient.revokeAccessToken(existingSession.accessToken);
        } catch {
          remoteRevoked = false;
          warning = t('cloudBackup.msg.disconnectRemoteRevokeFailed');
        }
      }

      return {
        state: disconnectedState,
        remoteRevoked,
        warning,
      };
    } finally {
      this.disconnecting = false;
    }
  }

  private async uploadWithBoundedTransientRetry(
    params: {
      path: string;
      content: string;
      mode: DropboxUploadWriteMode;
    },
    guard: { expectedSessionId: string },
  ) {
    let attempt = 0;
    while (true) {
      try {
        return await this.apiClient.uploadFile(params, guard);
      } catch (error: unknown) {
        const cloudErr = toCloudBackupError(error, t('cloudBackup.msg.uploadFailed'));
        if (!isTransientCategory(cloudErr.category) || attempt >= this.maxTransientRetries) {
          throw cloudErr;
        }
        attempt += 1;
        const delayMs =
          cloudErr.retryAfterSeconds !== null
            ? Math.min(Math.max(cloudErr.retryAfterSeconds * 1000, 100), 10_000)
            : Math.min(this.retryBaseDelayMs * 2 ** (attempt - 1), 10_000);
        await this.sleepFn(delayMs);
      }
    }
  }

  private async persistBackupErrorState(cloudErr: CloudBackupError): Promise<CloudBackupState> {
    const now = this.nowIso();
    const issueKind = mapCategoryToIssueKind(cloudErr.category);

    return this.repository.updateState((current) => {
      if (current.connectionStatus === 'disconnected') {
        return current;
      }

      const prevRetries = current.issue?.kind === issueKind ? current.issue.retryCount : 0;
      const nextIssue: CloudBackupIssue = {
        kind: issueKind,
        message: cloudErr.message,
        occurredAt: now,
        retryCount: isTransientCategory(cloudErr.category) ? prevRetries + 1 : 0,
      };

      if (issueKind === 'reauth_required') {
        return {
          ...current,
          connectionStatus: 'reauth_required',
          autoBackupEnabled: false,
          autoBackupPauseReason: 'reauth',
          executionStatus: 'idle',
          pendingChanges: true,
          issue: nextIssue,
          updatedAt: now,
        };
      }

      if (issueKind === 'conflict') {
        return {
          ...current,
          autoBackupEnabled: false,
          autoBackupPauseReason: 'conflict',
          executionStatus: 'idle',
          pendingChanges: true,
          issue: nextIssue,
          updatedAt: now,
        };
      }

      if (issueKind === 'missing_remote') {
        return {
          ...current,
          autoBackupEnabled: false,
          autoBackupPauseReason: 'missing_remote',
          executionStatus: 'idle',
          pendingChanges: true,
          issue: nextIssue,
          updatedAt: now,
        };
      }

      if (issueKind === 'corrupted_remote' || issueKind === 'unsupported_version') {
        return {
          ...current,
          autoBackupEnabled: false,
          autoBackupPauseReason: 'corrupted_remote',
          executionStatus: 'idle',
          pendingChanges: true,
          issue: nextIssue,
          updatedAt: now,
        };
      }

      return {
        ...current,
        executionStatus: 'idle',
        pendingChanges: true,
        issue: nextIssue,
        updatedAt: now,
      };
    });
  }

  private async isSessionStillActive(
    expectedSessionId: string,
    expectedAccountId: string | null,
  ): Promise<boolean> {
    if (this.disconnecting) {
      return false;
    }
    const latestSession = await this.repository.readSession();
    if (!latestSession || latestSession.sessionId !== expectedSessionId) {
      return false;
    }
    if (expectedAccountId !== null && latestSession.accountId !== expectedAccountId) {
      return false;
    }
    return true;
  }

  private async assertSessionUnchanged(expectedSessionId: string): Promise<void> {
    const latest = await this.repository.readSession();
    if (!latest || latest.sessionId !== expectedSessionId) {
      throw new CloudBackupError({
        category: 'SESSION_CHANGED',
        message: t('cloudBackup.msg.sessionChangedOp'),
      });
    }
  }

  private async withStorageBackupLock<T>(task: () => Promise<T>): Promise<T> {
    const lockId = crypto.randomUUID();
    const ownerId = crypto.randomUUID();

    // Brief wait if another context holds a fresh storage lease lock
    for (let waitAttempt = 0; waitAttempt < 10; waitAttempt += 1) {
      const existing = await this.repository.readBackupLock();
      if (existing === null || !isCloudBackupLockFresh(existing, this.nowFn())) {
        break;
      }
      await this.sleepFn(200);
    }

    const now = this.nowIso();
    let lockRecord: CloudBackupLockRecord = {
      lockId,
      ownerId,
      acquiredAt: now,
      heartbeatAt: now,
      leaseDurationMs: DEFAULT_BACKUP_LOCK_LEASE_MS,
    };

    try {
      await this.repository.writeBackupLock(lockRecord);
    } catch {
      // Proceed under Web Lock if storage lease write fails transiently
    }

    let held = true;
    const heartbeatTimer = setInterval(() => {
      if (!held) {
        return;
      }
      lockRecord = {
        ...lockRecord,
        heartbeatAt: this.nowIso(),
      };
      void this.repository.writeBackupLock(lockRecord).catch(() => undefined);
    }, DEFAULT_BACKUP_LOCK_HEARTBEAT_MS);

    try {
      return await task();
    } finally {
      held = false;
      clearInterval(heartbeatTimer);
      await this.repository.clearBackupLock(lockId, ownerId).catch(() => undefined);
    }
  }
}

export const cloudBackupCoordinator = new CloudBackupCoordinator();
