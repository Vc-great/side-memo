import {
  CLOUD_BACKUP_LOCK_KEY,
  CLOUD_DEVICE_ID_KEY,
  DROPBOX_SESSION_KEY,
  DROPBOX_STATE_KEY,
} from '@/repositories/cloudBackupKeys';
import { chromeLocalStorageClient } from '@/repositories/storageClient';
import {
  CloudBackupStateSchema,
  createDefaultCloudBackupState,
  DropboxAuthSessionSchema,
  type CloudBackupState,
  type DropboxAuthSession,
} from '@/schemas/cloudBackup';
import { UuidSchema } from '@/schemas/notes';
import type { StorageClient } from '@/types/storage';

export interface CloudBackupLockRecord {
  lockId: string;
  ownerId: string;
  acquiredAt: string;
  heartbeatAt: string;
  leaseDurationMs: number;
}

export interface CloudBackupRepository {
  getOrCreateDeviceId(): Promise<string>;
  readDeviceId(): Promise<string | null>;
  readSession(): Promise<DropboxAuthSession | null>;
  saveSession(session: DropboxAuthSession): Promise<void>;
  clearSession(): Promise<void>;
  readState(): Promise<CloudBackupState>;
  saveState(state: CloudBackupState): Promise<CloudBackupState>;
  updateState(updater: (current: CloudBackupState) => CloudBackupState): Promise<CloudBackupState>;
  recordLocalDataMutation(nowIso?: string): Promise<CloudBackupState>;
  readBackupLock(): Promise<CloudBackupLockRecord | null>;
  writeBackupLock(lock: CloudBackupLockRecord): Promise<void>;
  clearBackupLock(lockId?: string, ownerId?: string): Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isCloudBackupLockRecord(value: unknown): value is CloudBackupLockRecord {
  return (
    isRecord(value) &&
    typeof value.lockId === 'string' &&
    typeof value.ownerId === 'string' &&
    typeof value.acquiredAt === 'string' &&
    typeof value.heartbeatAt === 'string' &&
    typeof value.leaseDurationMs === 'number' &&
    Number.isFinite(value.leaseDurationMs) &&
    value.leaseDurationMs > 0
  );
}

export function isCloudBackupLockFresh(
  lock: CloudBackupLockRecord,
  nowMs: number = Date.now(),
): boolean {
  const heartbeatMs = Date.parse(lock.heartbeatAt);
  if (Number.isNaN(heartbeatMs)) {
    return false;
  }
  return nowMs - heartbeatMs < lock.leaseDurationMs;
}

export function createCloudBackupRepository(
  client: StorageClient = chromeLocalStorageClient,
): CloudBackupRepository {
  let stateUpdateChain: Promise<unknown> = Promise.resolve();

  function enqueueStateOperation<T>(task: () => Promise<T>): Promise<T> {
    const next = stateUpdateChain.then(task, task);
    stateUpdateChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  return {
    async readDeviceId(): Promise<string | null> {
      const raw = await client.get<unknown>(CLOUD_DEVICE_ID_KEY);
      if (raw === null) {
        return null;
      }
      const parsed = UuidSchema.safeParse(raw);
      return parsed.success ? parsed.data : null;
    },

    async getOrCreateDeviceId(): Promise<string> {
      const existing = await this.readDeviceId();
      if (existing !== null) {
        return existing;
      }
      const generated = crypto.randomUUID();
      await client.set(CLOUD_DEVICE_ID_KEY, generated);
      return generated;
    },

    async readSession(): Promise<DropboxAuthSession | null> {
      const raw = await client.get<unknown>(DROPBOX_SESSION_KEY);
      if (raw === null) {
        return null;
      }
      const parsed = DropboxAuthSessionSchema.safeParse(raw);
      if (!parsed.success) {
        console.warn('[SideMemo] 检测到损坏的 Dropbox 会话记录，已安全忽略。');
        return null;
      }
      return parsed.data;
    },

    async saveSession(session: DropboxAuthSession): Promise<void> {
      const validated = DropboxAuthSessionSchema.parse(session);
      await client.set(DROPBOX_SESSION_KEY, validated);
    },

    async clearSession(): Promise<void> {
      await client.remove(DROPBOX_SESSION_KEY);
    },

    async readState(): Promise<CloudBackupState> {
      const raw = await client.get<unknown>(DROPBOX_STATE_KEY);
      if (raw === null) {
        return createDefaultCloudBackupState();
      }
      const parsed = CloudBackupStateSchema.safeParse(raw);
      if (!parsed.success) {
        console.warn('[SideMemo] 检测到损坏的云端备份状态记录，已回退默认状态。');
        return createDefaultCloudBackupState();
      }
      return parsed.data;
    },

    async saveState(state: CloudBackupState): Promise<CloudBackupState> {
      return enqueueStateOperation(async () => {
        const validated = CloudBackupStateSchema.parse(state);
        await client.set(DROPBOX_STATE_KEY, validated);
        return validated;
      });
    },

    async updateState(
      updater: (current: CloudBackupState) => CloudBackupState,
    ): Promise<CloudBackupState> {
      return enqueueStateOperation(async () => {
        const current = await this.readState();
        const next = CloudBackupStateSchema.parse(updater(current));
        await client.set(DROPBOX_STATE_KEY, next);
        return next;
      });
    },

    async recordLocalDataMutation(nowIso?: string): Promise<CloudBackupState> {
      const timestamp = nowIso ?? new Date().toISOString();
      return this.updateState((current) => ({
        ...current,
        localMutationSeq: current.localMutationSeq + 1,
        pendingChanges: current.connectionStatus === 'disconnected' ? false : true,
        updatedAt: timestamp,
      }));
    },

    async readBackupLock(): Promise<CloudBackupLockRecord | null> {
      const raw = await client.get<unknown>(CLOUD_BACKUP_LOCK_KEY);
      return isCloudBackupLockRecord(raw) ? raw : null;
    },

    async writeBackupLock(lock: CloudBackupLockRecord): Promise<void> {
      await client.set(CLOUD_BACKUP_LOCK_KEY, lock);
    },

    async clearBackupLock(lockId?: string, ownerId?: string): Promise<void> {
      if (lockId === undefined || ownerId === undefined) {
        await client.remove(CLOUD_BACKUP_LOCK_KEY);
        return;
      }
      const current = await this.readBackupLock();
      if (current === null || (current.lockId === lockId && current.ownerId === ownerId)) {
        await client.remove(CLOUD_BACKUP_LOCK_KEY);
      }
    },
  };
}

export const cloudBackupRepository: CloudBackupRepository = createCloudBackupRepository();
