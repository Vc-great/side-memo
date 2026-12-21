import {
  backupRepository,
  BackupValidationError,
  type BackupPreview,
  type BackupRepository,
} from '@/repositories/backupRepository';
import {
  CLOUD_BACKUP_FORMAT_VERSION,
  CloudBackupEnvelopeSchema,
  CloudBackupError,
  type CloudBackupEnvelope,
  type CloudBackupRemoteSummary,
  type DropboxFileMetadata,
} from '@/schemas/cloudBackup';
import type { BackupPayload } from '@/schemas/notes';

export interface ParsedCloudBackupPreview {
  envelope: CloudBackupEnvelope;
  payloadPreview: BackupPreview;
  summary: CloudBackupRemoteSummary;
  fingerprint: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Computes a deterministic SHA-256 fingerprint of canonical business data (folders + notes),
 * ignoring transient envelope timestamps so startup consistency reconciliation can reliably detect
 * unsynced local mutations even if Chrome crashed between a note write and updating pendingChanges.
 */
export async function computePayloadFingerprint(payload: BackupPayload): Promise<string> {
  const canonicalFolders = [...payload.folders]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((folder) => ({
      id: folder.id,
      name: folder.name,
      sortOrder: folder.sortOrder,
      createdAt: folder.createdAt,
      updatedAt: folder.updatedAt,
      deletedAt: folder.deletedAt,
    }));

  const canonicalNotes = [...payload.notes]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((note) => ({
      id: note.id,
      folderId: note.folderId,
      title: note.title,
      content: note.content,
      pinned: note.pinned,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      revision: note.revision,
      deletedAt: note.deletedAt,
    }));

  const canonicalJson = JSON.stringify({
    schemaVersion: payload.schemaVersion,
    folders: canonicalFolders,
    notes: canonicalNotes,
  });

  const encoded = new TextEncoder().encode(canonicalJson);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

export function buildCloudBackupEnvelope(params: {
  sourceDeviceId: string;
  payload: BackupPayload;
  generatedAt?: string;
}): CloudBackupEnvelope {
  const generatedAt = params.generatedAt ?? new Date().toISOString();
  return CloudBackupEnvelopeSchema.parse({
    formatVersion: CLOUD_BACKUP_FORMAT_VERSION,
    app: 'SideMemo',
    sourceDeviceId: params.sourceDeviceId,
    generatedAt,
    payload: params.payload,
  });
}

/**
 * Parses and strictly validates a cloud backup JSON string downloaded from Dropbox.
 * Distinguishes unsupported future format versions from corrupted JSON/schema so callers
 * never overwrite unrecognized remote backups.
 */
export async function parseAndValidateCloudBackup(
  rawJson: string,
  metadata: DropboxFileMetadata,
  backupRepo: BackupRepository = backupRepository,
): Promise<ParsedCloudBackupPreview> {
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawJson);
  } catch (error: unknown) {
    throw new CloudBackupError({
      category: 'VALIDATION_ERROR',
      message: '云端备份文件不是有效的 JSON 格式，为防止误覆盖已暂停自动备份。',
      cause: error,
    });
  }

  if (
    isRecord(decoded) &&
    typeof decoded.formatVersion === 'number' &&
    decoded.formatVersion > CLOUD_BACKUP_FORMAT_VERSION
  ) {
    throw new CloudBackupError({
      category: 'UNSUPPORTED_VERSION',
      message: `云端备份文件版本（v${decoded.formatVersion}）高于当前 SideMemo 支持的版本（v${CLOUD_BACKUP_FORMAT_VERSION}），请升级扩展后再恢复，切勿直接覆盖。`,
    });
  }

  const parsedEnvelope = CloudBackupEnvelopeSchema.safeParse(decoded);
  if (!parsedEnvelope.success) {
    const firstIssue = parsedEnvelope.error.issues[0];
    const detail = firstIssue
      ? `${firstIssue.path.join('.') || 'root'}: ${firstIssue.message}`
      : '数据结构不符合预期';
    throw new CloudBackupError({
      category: 'VALIDATION_ERROR',
      message: `云端备份文件格式校验未通过（${detail}），为防止误覆盖已暂停自动备份。`,
    });
  }

  let payloadPreview: BackupPreview;
  try {
    payloadPreview = backupRepo.parseAndValidateBackup(JSON.stringify(parsedEnvelope.data.payload));
  } catch (error: unknown) {
    if (error instanceof BackupValidationError) {
      throw new CloudBackupError({
        category: 'VALIDATION_ERROR',
        message: `云端备份数据校验失败：${error.message}`,
        cause: error,
      });
    }
    throw error;
  }

  const normalizedEnvelope: CloudBackupEnvelope = {
    ...parsedEnvelope.data,
    payload: payloadPreview.payload,
  };

  const fingerprint = await computePayloadFingerprint(payloadPreview.payload);

  const summary: CloudBackupRemoteSummary = {
    generatedAt: normalizedEnvelope.generatedAt,
    sourceDeviceId: normalizedEnvelope.sourceDeviceId,
    rev: metadata.rev,
    folderCount: payloadPreview.folderCount,
    activeNoteCount: payloadPreview.activeNoteCount,
    trashedNoteCount: payloadPreview.trashedNoteCount,
  };

  return {
    envelope: normalizedEnvelope,
    payloadPreview,
    summary,
    fingerprint,
  };
}
