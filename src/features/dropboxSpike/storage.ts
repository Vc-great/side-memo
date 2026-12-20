import { chromeLocalStorageClient } from '@/repositories/storageClient';
import type { StorageClient } from '@/types/storage';
import { redactSensitiveText } from './pkce';
import {
  DROPBOX_SPIKE_CONFIG_KEY,
  DROPBOX_SPIKE_FILE_PATH,
  DROPBOX_SPIKE_LOGS_KEY,
  DROPBOX_SPIKE_SESSION_KEY,
  DROPBOX_SPIKE_STATE_KEY,
  DropboxSpikeConfigSchema,
  DropboxSpikeLogEntrySchema,
  DropboxSpikeProbeStateSchema,
  DropboxSpikeSessionSchema,
  type DropboxSpikeConfig,
  type DropboxSpikeLogEntry,
  type DropboxSpikeProbeState,
  type DropboxSpikeSession,
} from './types';

const MAX_SPIKE_LOG_ENTRIES = 50;

export interface DropboxSpikeStorage {
  readConfig(): Promise<DropboxSpikeConfig>;
  saveConfig(config: DropboxSpikeConfig): Promise<void>;
  readSession(): Promise<DropboxSpikeSession | null>;
  saveSession(session: DropboxSpikeSession): Promise<void>;
  clearSession(): Promise<void>;
  readProbeState(): Promise<DropboxSpikeProbeState>;
  saveProbeState(state: DropboxSpikeProbeState): Promise<void>;
  clearProbeState(): Promise<void>;
  readLogs(): Promise<DropboxSpikeLogEntry[]>;
  appendLog(entry: DropboxSpikeLogEntry, knownSecrets?: readonly string[]): Promise<void>;
  clearLogs(): Promise<void>;
}

function createDefaultProbeState(): DropboxSpikeProbeState {
  return {
    probePath: DROPBOX_SPIKE_FILE_PATH,
    lastRev: null,
    lastOperationAt: null,
    lastServerModified: null,
  };
}

export function createDropboxSpikeStorage(
  client: StorageClient = chromeLocalStorageClient,
): DropboxSpikeStorage {
  return {
    async readConfig(): Promise<DropboxSpikeConfig> {
      const raw = await client.get<unknown>(DROPBOX_SPIKE_CONFIG_KEY);
      if (raw === null) {
        return { appKey: '' };
      }
      const parsed = DropboxSpikeConfigSchema.safeParse(raw);
      if (!parsed.success) {
        console.warn('[SideMemo][DropboxSpike] Ignoring corrupted config record.');
        return { appKey: '' };
      }
      return parsed.data;
    },

    async saveConfig(config: DropboxSpikeConfig): Promise<void> {
      const validated = DropboxSpikeConfigSchema.parse({
        appKey: config.appKey.trim(),
      });
      await client.set(DROPBOX_SPIKE_CONFIG_KEY, validated);
    },

    async readSession(): Promise<DropboxSpikeSession | null> {
      const raw = await client.get<unknown>(DROPBOX_SPIKE_SESSION_KEY);
      if (raw === null) {
        return null;
      }
      const parsed = DropboxSpikeSessionSchema.safeParse(raw);
      if (!parsed.success) {
        console.warn('[SideMemo][DropboxSpike] Ignoring corrupted session record.');
        return null;
      }
      return parsed.data;
    },

    async saveSession(session: DropboxSpikeSession): Promise<void> {
      const validated = DropboxSpikeSessionSchema.parse(session);
      await client.set(DROPBOX_SPIKE_SESSION_KEY, validated);
    },

    async clearSession(): Promise<void> {
      await client.remove(DROPBOX_SPIKE_SESSION_KEY);
    },

    async readProbeState(): Promise<DropboxSpikeProbeState> {
      const raw = await client.get<unknown>(DROPBOX_SPIKE_STATE_KEY);
      if (raw === null) {
        return createDefaultProbeState();
      }
      const parsed = DropboxSpikeProbeStateSchema.safeParse(raw);
      if (!parsed.success) {
        console.warn('[SideMemo][DropboxSpike] Ignoring corrupted probe state record.');
        return createDefaultProbeState();
      }
      return parsed.data;
    },

    async saveProbeState(state: DropboxSpikeProbeState): Promise<void> {
      const validated = DropboxSpikeProbeStateSchema.parse(state);
      await client.set(DROPBOX_SPIKE_STATE_KEY, validated);
    },

    async clearProbeState(): Promise<void> {
      await client.remove(DROPBOX_SPIKE_STATE_KEY);
    },

    async readLogs(): Promise<DropboxSpikeLogEntry[]> {
      const raw = await client.get<unknown>(DROPBOX_SPIKE_LOGS_KEY);
      if (!Array.isArray(raw)) {
        return [];
      }
      const validEntries: DropboxSpikeLogEntry[] = [];
      for (const item of raw) {
        const parsed = DropboxSpikeLogEntrySchema.safeParse(item);
        if (parsed.success) {
          validEntries.push(parsed.data);
        }
      }
      return validEntries;
    },

    async appendLog(
      entry: DropboxSpikeLogEntry,
      knownSecrets: readonly string[] = [],
    ): Promise<void> {
      const sanitizedEntry = DropboxSpikeLogEntrySchema.parse({
        ...entry,
        summary: redactSensitiveText(entry.summary, knownSecrets),
      });
      const existing = await this.readLogs();
      const updated = [sanitizedEntry, ...existing].slice(0, MAX_SPIKE_LOG_ENTRIES);
      await client.set(DROPBOX_SPIKE_LOGS_KEY, updated);
    },

    async clearLogs(): Promise<void> {
      await client.remove(DROPBOX_SPIKE_LOGS_KEY);
    },
  };
}

export const dropboxSpikeStorage: DropboxSpikeStorage = createDropboxSpikeStorage();
