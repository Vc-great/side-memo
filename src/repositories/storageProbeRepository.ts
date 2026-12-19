import { chromeLocalStorageClient } from '@/repositories/storageClient';
import type { StorageClient, StorageProbeRecord } from '@/types/storage';

export const STORAGE_PROBE_NAMESPACE = 'sidememo:phase1:probe:';
export const STORAGE_PROBE_KEY = `${STORAGE_PROBE_NAMESPACE}record`;

export function isStorageProbeRecord(value: unknown): value is StorageProbeRecord {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.value === 'string' &&
    typeof candidate.revision === 'number' &&
    Number.isInteger(candidate.revision) &&
    candidate.revision >= 1 &&
    typeof candidate.updatedAt === 'string'
  );
}

export interface StorageProbeRepository {
  create(value: string): Promise<StorageProbeRecord>;
  read(): Promise<StorageProbeRecord | null>;
  update(value: string): Promise<StorageProbeRecord>;
  remove(): Promise<void>;
  clearNamespace(): Promise<number>;
  countNamespaceKeys(): Promise<number>;
}

/**
 * Isolated storage repository used strictly for Phase 1 Chrome Storage
 * technical verification (CRUD + reload/SW-restart persistence + cleanup).
 */
export function createStorageProbeRepository(
  client: StorageClient = chromeLocalStorageClient,
): StorageProbeRepository {
  return {
    async create(value: string): Promise<StorageProbeRecord> {
      const record: StorageProbeRecord = {
        id: 'probe-primary',
        value,
        revision: 1,
        updatedAt: new Date().toISOString(),
      };
      await client.set(STORAGE_PROBE_KEY, record);
      return record;
    },

    async read(): Promise<StorageProbeRecord | null> {
      const raw = await client.get<unknown>(STORAGE_PROBE_KEY);
      if (!isStorageProbeRecord(raw)) {
        return null;
      }
      return raw;
    },

    async update(value: string): Promise<StorageProbeRecord> {
      const existing = await this.read();
      const record: StorageProbeRecord = {
        id: existing?.id ?? 'probe-primary',
        value,
        revision: existing ? existing.revision + 1 : 1,
        updatedAt: new Date().toISOString(),
      };
      await client.set(STORAGE_PROBE_KEY, record);
      return record;
    },

    async remove(): Promise<void> {
      await client.remove(STORAGE_PROBE_KEY);
    },

    async clearNamespace(): Promise<number> {
      return client.clearByPrefix(STORAGE_PROBE_NAMESPACE);
    },

    async countNamespaceKeys(): Promise<number> {
      const items = await client.getByPrefix(STORAGE_PROBE_NAMESPACE);
      return Object.keys(items).length;
    },
  };
}

export const storageProbeRepository: StorageProbeRepository = createStorageProbeRepository();
