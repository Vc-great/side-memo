import { z } from 'zod';
import { BackupPayloadSchema, IsoDateTimeSchema, UuidSchema } from '@/schemas/notes';

export const CLOUD_BACKUP_FORMAT_VERSION = 1 as const;
export const CLOUD_BACKUP_FILE_PATH = '/sidememo-backup-v1.json' as const;
export const CLOUD_BACKUP_DISPLAY_FILE_NAME = 'sidememo-backup-v1.json' as const;

export const DROPBOX_OAUTH_AUTHORIZE_URL = 'https://www.dropbox.com/oauth2/authorize' as const;
export const DROPBOX_OAUTH_TOKEN_URL = 'https://api.dropboxapi.com/oauth2/token' as const;
export const DROPBOX_API_BASE_URL = 'https://api.dropboxapi.com/2' as const;
export const DROPBOX_CONTENT_BASE_URL = 'https://content.dropboxapi.com/2' as const;

/**
 * Minimal Dropbox Scoped Access (App Folder) scopes verified in Phase 2B T1:
 * - files.metadata.read: /2/files/get_metadata
 * - files.content.read:  /2/files/download
 * - files.content.write: /2/files/upload
 */
export const DROPBOX_MINIMAL_SCOPES = [
  'files.metadata.read',
  'files.content.read',
  'files.content.write',
] as const;

export const CloudBackupConnectionStatusSchema = z.enum([
  'disconnected',
  'connected',
  'reauth_required',
]);
export type CloudBackupConnectionStatus = z.infer<typeof CloudBackupConnectionStatusSchema>;

export const CloudBackupExecutionStatusSchema = z.enum(['idle', 'backing_up', 'restoring']);
export type CloudBackupExecutionStatus = z.infer<typeof CloudBackupExecutionStatusSchema>;

export const CloudBackupPauseReasonSchema = z.enum([
  'user',
  'restored',
  'conflict',
  'foreign_device',
  'reauth',
  'corrupted_remote',
  'missing_remote',
]);
export type CloudBackupPauseReason = z.infer<typeof CloudBackupPauseReasonSchema>;

export const CloudBackupIssueKindSchema = z.enum([
  'conflict',
  'reauth_required',
  'network_error',
  'rate_limited',
  'server_error',
  'corrupted_remote',
  'unsupported_version',
  'missing_remote',
  'foreign_device',
  'account_mismatch',
  'draft_flush_failed',
  'unknown_error',
]);
export type CloudBackupIssueKind = z.infer<typeof CloudBackupIssueKindSchema>;

export const CloudBackupRemoteSummarySchema = z.strictObject({
  generatedAt: IsoDateTimeSchema,
  sourceDeviceId: UuidSchema,
  rev: z.string().min(1),
  folderCount: z.number().int().min(0),
  activeNoteCount: z.number().int().min(0),
  trashedNoteCount: z.number().int().min(0),
});
export type CloudBackupRemoteSummary = z.infer<typeof CloudBackupRemoteSummarySchema>;

export const CloudBackupIssueSchema = z.strictObject({
  kind: CloudBackupIssueKindSchema,
  message: z.string().min(1),
  occurredAt: IsoDateTimeSchema,
  retryCount: z.number().int().min(0),
  remoteSummary: CloudBackupRemoteSummarySchema.nullable().optional(),
});
export type CloudBackupIssue = z.infer<typeof CloudBackupIssueSchema>;

/**
 * Persisted OAuth session stored strictly in chrome.storage.local.
 * NEVER exported into backups, NEVER synced to chrome.storage.sync, NEVER displayed in UI.
 */
export const DropboxAuthSessionSchema = z.strictObject({
  sessionId: UuidSchema,
  clientId: z.string().min(1),
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: z.number().finite(),
  scope: z.string(),
  accountId: z.string().nullable(),
  tokenType: z.string().min(1),
  connectedAt: IsoDateTimeSchema,
  lastRefreshedAt: IsoDateTimeSchema.nullable(),
});
export type DropboxAuthSession = z.infer<typeof DropboxAuthSessionSchema>;

/**
 * Multi-dimensional cloud backup state stored in chrome.storage.local.
 * Never collapsed into a single boolean.
 */
export const CloudBackupStateSchema = z.strictObject({
  provider: z.literal('dropbox'),
  connectionStatus: CloudBackupConnectionStatusSchema,
  autoBackupEnabled: z.boolean(),
  autoBackupPauseReason: CloudBackupPauseReasonSchema.nullable(),
  executionStatus: CloudBackupExecutionStatusSchema,
  pendingChanges: z.boolean(),
  localMutationSeq: z.number().int().min(0),
  lastBackedUpMutationSeq: z.number().int().min(0),
  lastBackedUpFingerprint: z.string().nullable(),
  lastBackupAt: IsoDateTimeSchema.nullable(),
  remoteRev: z.string().nullable(),
  remoteServerModified: z.string().nullable(),
  remoteFilePath: z.literal(CLOUD_BACKUP_FILE_PATH),
  remoteOwnerDeviceId: UuidSchema.nullable(),
  accountId: z.string().nullable(),
  knownRemoteExisted: z.boolean(),
  issue: CloudBackupIssueSchema.nullable(),
  updatedAt: IsoDateTimeSchema,
});
export type CloudBackupState = z.infer<typeof CloudBackupStateSchema>;

/**
 * Independent strict Zod contract for the Dropbox cloud backup file `/sidememo-backup-v1.json`.
 * Never stores tokens, OAuth config, temporary drafts, or device credentials.
 */
export const CloudBackupEnvelopeSchema = z.strictObject({
  formatVersion: z.literal(CLOUD_BACKUP_FORMAT_VERSION),
  app: z.literal('SideMemo'),
  sourceDeviceId: UuidSchema,
  generatedAt: IsoDateTimeSchema,
  payload: BackupPayloadSchema,
});
export type CloudBackupEnvelope = z.infer<typeof CloudBackupEnvelopeSchema>;

export interface DropboxFileMetadata {
  id: string;
  name: string;
  pathLower: string;
  pathDisplay: string;
  rev: string;
  size: number;
  serverModified: string;
  contentHash: string | null;
}

export type CloudBackupErrorCategory =
  | 'AUTH_CANCELLED'
  | 'AUTH_DENIED'
  | 'AUTH_STATE_MISMATCH'
  | 'PERMISSION_DENIED'
  | 'CONFIG_INVALID'
  | 'TOKEN_EXPIRED'
  | 'TOKEN_REVOKED'
  | 'CONFLICT'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'SERVER_ERROR'
  | 'API_ERROR'
  | 'VALIDATION_ERROR'
  | 'UNSUPPORTED_VERSION'
  | 'FOREIGN_DEVICE'
  | 'DRAFT_FLUSH_FAILED'
  | 'SESSION_CHANGED'
  | 'LOCK_BUSY';

export interface CloudBackupErrorOptions {
  category: CloudBackupErrorCategory;
  message: string;
  httpStatus?: number | null;
  dropboxErrorSummary?: string | null;
  retryAfterSeconds?: number | null;
  cause?: unknown;
}

export class CloudBackupError extends Error {
  readonly category: CloudBackupErrorCategory;
  readonly httpStatus: number | null;
  readonly dropboxErrorSummary: string | null;
  readonly retryAfterSeconds: number | null;

  constructor(options: CloudBackupErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'CloudBackupError';
    this.category = options.category;
    this.httpStatus = options.httpStatus ?? null;
    this.dropboxErrorSummary = options.dropboxErrorSummary ?? null;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
  }
}

export type SidePanelCloudStatusKind =
  'backed_up' | 'pending' | 'backing_up' | 'reauth_required' | 'failed' | 'conflict' | 'paused';

export interface SidePanelCloudStatusDisplay {
  kind: SidePanelCloudStatusKind;
  label: string;
  detail: string;
  actionable: boolean;
}

export function createDefaultCloudBackupState(
  nowIso: string = new Date().toISOString(),
): CloudBackupState {
  return {
    provider: 'dropbox',
    connectionStatus: 'disconnected',
    autoBackupEnabled: false,
    autoBackupPauseReason: null,
    executionStatus: 'idle',
    pendingChanges: false,
    localMutationSeq: 0,
    lastBackedUpMutationSeq: 0,
    lastBackedUpFingerprint: null,
    lastBackupAt: null,
    remoteRev: null,
    remoteServerModified: null,
    remoteFilePath: CLOUD_BACKUP_FILE_PATH,
    remoteOwnerDeviceId: null,
    accountId: null,
    knownRemoteExisted: false,
    issue: null,
    updatedAt: nowIso,
  };
}

/**
 * Maps multi-dimensional CloudBackupState to the concise Side Panel footer status label.
 * Returns null when Dropbox is not connected so Phase 2A footer remains untouched.
 */
export function deriveSidePanelCloudStatus(
  state: CloudBackupState,
): SidePanelCloudStatusDisplay | null {
  if (state.connectionStatus === 'disconnected') {
    return null;
  }

  if (state.connectionStatus === 'reauth_required') {
    return {
      kind: 'reauth_required',
      label: '待连接',
      detail: state.issue?.message ?? 'Dropbox 授权已失效，请前往设置重新连接。',
      actionable: true,
    };
  }

  if (state.issue?.kind === 'conflict') {
    return {
      kind: 'conflict',
      label: '备份冲突',
      detail: state.issue.message,
      actionable: true,
    };
  }

  if (state.executionStatus === 'backing_up') {
    return {
      kind: 'backing_up',
      label: '备份中',
      detail: '正在将已保存的笔记备份到 Dropbox…',
      actionable: false,
    };
  }

  if (
    state.issue !== null &&
    state.issue.kind !== 'foreign_device' &&
    state.issue.kind !== 'reauth_required'
  ) {
    return {
      kind: 'failed',
      label: '备份失败',
      detail: state.issue.message,
      actionable: true,
    };
  }

  if (!state.autoBackupEnabled) {
    const detail =
      state.issue?.kind === 'foreign_device'
        ? state.issue.message
        : state.autoBackupPauseReason === 'restored'
          ? '恢复备份后已暂停自动备份，请前往设置确认后重新开启。'
          : '自动备份已暂停，可在设置中恢复或手动立即备份。';
    return {
      kind: 'paused',
      label: '已暂停',
      detail,
      actionable: true,
    };
  }

  if (state.pendingChanges) {
    return {
      kind: 'pending',
      label: '待备份',
      detail: '检测到新的本地修改，将在短暂停顿后自动备份至 Dropbox。',
      actionable: false,
    };
  }

  return {
    kind: 'backed_up',
    label: '已备份',
    detail: state.lastBackupAt ? `最近成功备份：${state.lastBackupAt}` : '云端备份已是最新。',
    actionable: false,
  };
}
