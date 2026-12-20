import { z } from 'zod';

export const DROPBOX_SPIKE_NAMESPACE = 'sidememo:spike:dropbox:' as const;
export const DROPBOX_SPIKE_CONFIG_KEY = `${DROPBOX_SPIKE_NAMESPACE}config` as const;
export const DROPBOX_SPIKE_SESSION_KEY = `${DROPBOX_SPIKE_NAMESPACE}session` as const;
export const DROPBOX_SPIKE_STATE_KEY = `${DROPBOX_SPIKE_NAMESPACE}state` as const;
export const DROPBOX_SPIKE_LOGS_KEY = `${DROPBOX_SPIKE_NAMESPACE}logs` as const;

/**
 * Dropbox App Folder API paths are always relative to `/Apps/<AppName>/`.
 */
export const DROPBOX_SPIKE_DIR_PATH = '/spike' as const;
export const DROPBOX_SPIKE_FILE_PATH = '/spike/sidememo-probe.json' as const;
export const DROPBOX_SPIKE_FILE_DISPLAY_NAME = 'spike/sidememo-probe.json' as const;

export const DROPBOX_OAUTH_AUTHORIZE_URL = 'https://www.dropbox.com/oauth2/authorize' as const;
export const DROPBOX_OAUTH_TOKEN_URL = 'https://api.dropboxapi.com/oauth2/token' as const;
export const DROPBOX_API_BASE_URL = 'https://api.dropboxapi.com/2' as const;
export const DROPBOX_CONTENT_BASE_URL = 'https://content.dropboxapi.com/2' as const;

/**
 * Minimal Dropbox Scoped Access (App Folder) scopes needed for the Spike:
 * - files.metadata.read: /2/files/get_metadata
 * - files.content.read:  /2/files/download
 * - files.content.write: /2/files/create_folder_v2, /2/files/upload, /2/files/delete_v2
 *
 * Explicitly NOT requested:
 * - files.metadata.write (only needed for custom property groups / templates)
 * - account_info.read (not required; token endpoint already returns account_id)
 */
export const DROPBOX_MINIMAL_SCOPES = [
  'files.metadata.read',
  'files.content.read',
  'files.content.write',
] as const;

export type DropboxSpikeErrorCategory =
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
  | 'VALIDATION_ERROR';

export type DropboxSpikeOperation =
  | 'oauth_connect'
  | 'token_refresh'
  | 'token_revoke'
  | 'disconnect'
  | 'ensure_folder'
  | 'create_probe'
  | 'read_probe'
  | 'update_probe'
  | 'conflict_check'
  | 'delete_probe'
  | 'metadata_check';

export const DropboxSpikeConfigSchema = z.strictObject({
  appKey: z.string(),
});

export type DropboxSpikeConfig = z.infer<typeof DropboxSpikeConfigSchema>;

export const DropboxSpikeSessionSchema = z.strictObject({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: z.number().finite(),
  scope: z.string(),
  accountId: z.string().nullable(),
  tokenType: z.string().min(1),
  connectedAt: z.string().min(1),
  lastRefreshedAt: z.string().nullable(),
});

export type DropboxSpikeSession = z.infer<typeof DropboxSpikeSessionSchema>;

export const DropboxSpikeProbeStateSchema = z.strictObject({
  probePath: z.string().min(1),
  lastRev: z.string().nullable(),
  lastOperationAt: z.string().nullable(),
  lastServerModified: z.string().nullable(),
});

export type DropboxSpikeProbeState = z.infer<typeof DropboxSpikeProbeStateSchema>;

export const DropboxSpikeLogEntrySchema = z.strictObject({
  id: z.string().min(1),
  timestamp: z.string().min(1),
  operation: z.enum([
    'oauth_connect',
    'token_refresh',
    'token_revoke',
    'disconnect',
    'ensure_folder',
    'create_probe',
    'read_probe',
    'update_probe',
    'conflict_check',
    'delete_probe',
    'metadata_check',
  ]),
  ok: z.boolean(),
  httpStatus: z.number().int().nullable(),
  rev: z.string().nullable(),
  errorCategory: z
    .enum([
      'AUTH_CANCELLED',
      'AUTH_DENIED',
      'AUTH_STATE_MISMATCH',
      'PERMISSION_DENIED',
      'CONFIG_INVALID',
      'TOKEN_EXPIRED',
      'TOKEN_REVOKED',
      'CONFLICT',
      'NOT_FOUND',
      'RATE_LIMITED',
      'NETWORK_ERROR',
      'SERVER_ERROR',
      'API_ERROR',
      'VALIDATION_ERROR',
    ])
    .nullable(),
  durationMs: z.number().nonnegative(),
  summary: z.string(),
});

export type DropboxSpikeLogEntry = z.infer<typeof DropboxSpikeLogEntrySchema>;

/**
 * Synthetic probe JSON document stored at `/spike/sidememo-probe.json`.
 * Never contains real user notes.
 */
export const DropboxProbeDocumentSchema = z.strictObject({
  schema: z.literal('sidememo-dropbox-spike-probe-v1'),
  synthetic: z.literal(true),
  probeId: z.string().min(1),
  revision: z.number().int().positive(),
  writer: z.string().min(1),
  virtualNote: z.strictObject({
    id: z.string().min(1),
    title: z.string().min(1),
    content: z.string(),
    updatedAt: z.string().min(1),
  }),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});

export type DropboxProbeDocument = z.infer<typeof DropboxProbeDocumentSchema>;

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

export interface DropboxSpikePublicStatus {
  connected: boolean;
  tokenExpired: boolean;
  expiresAt: number | null;
  connectedAt: string | null;
  lastRefreshedAt: string | null;
  hasRefreshToken: boolean;
  scope: string | null;
  probeFileName: string;
  probeFilePath: string;
  lastRev: string | null;
  lastOperationAt: string | null;
  lastServerModified: string | null;
  identityPermissionGranted: boolean;
  redirectUri: string;
  appKey: string;
}

export interface DropboxSpikeActionResult<T = undefined> {
  status: DropboxSpikePublicStatus;
  httpStatus: number | null;
  rev: string | null;
  durationMs: number;
  data?: T;
}

export interface DropboxReadProbeResult {
  metadata: DropboxFileMetadata;
  document: DropboxProbeDocument;
}

export interface DropboxConflictVerificationResult {
  initialRev: string;
  writerARev: string;
  writerBStatus: number;
  writerBErrorCategory: DropboxSpikeErrorCategory;
  writerBErrorSummary: string;
  readbackRev: string;
  readbackWriter: string;
  contentPreserved: boolean;
}

export interface DropboxSpikeErrorOptions {
  category: DropboxSpikeErrorCategory;
  message: string;
  httpStatus?: number | null;
  dropboxErrorSummary?: string | null;
  retryAfterSeconds?: number | null;
  cause?: unknown;
}

export class DropboxSpikeError extends Error {
  readonly category: DropboxSpikeErrorCategory;
  readonly httpStatus: number | null;
  readonly dropboxErrorSummary: string | null;
  readonly retryAfterSeconds: number | null;

  constructor(options: DropboxSpikeErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'DropboxSpikeError';
    this.category = options.category;
    this.httpStatus = options.httpStatus ?? null;
    this.dropboxErrorSummary = options.dropboxErrorSummary ?? null;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
  }
}
