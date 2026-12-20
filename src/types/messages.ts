import type { ContextProbeAction, ContextProbeResult } from '@/features/fileAccessSpike/types';
import type { BackupImportMode } from '@/repositories/backupRepository';
import type { StorageProbeRecord } from '@/types/storage';

export type RuntimeRequest =
  | { type: 'PING_BACKGROUND' }
  | { type: 'READ_STORAGE_PROBE' }
  | { type: 'FILE_ACCESS_SPIKE_BG_PROBE'; action: ContextProbeAction; sampleText?: string };

export type SidePanelSpikeProbeRequest = {
  type: 'FILE_ACCESS_SPIKE_SIDEPANEL_PROBE';
  action: ContextProbeAction;
  sampleText?: string;
};

export type WorkspaceImportPrepareResponse =
  { ok: true; flushed: true } | { ok: false; reason: 'FLUSH_FAILED'; error: string };

export type WorkspaceImportSyncMessage =
  | { type: 'WORKSPACE_IMPORT_PREPARE'; importId: string; mode: BackupImportMode }
  | { type: 'WORKSPACE_IMPORT_PREPARE_ACK'; importId: string; instanceId: string }
  | {
      type: 'WORKSPACE_IMPORT_PREPARE_RESULT';
      importId: string;
      instanceId: string;
      response: WorkspaceImportPrepareResponse;
    }
  | { type: 'WORKSPACE_IMPORT_COMPLETED'; importId: string; mode: BackupImportMode }
  | { type: 'WORKSPACE_IMPORT_ABORTED'; importId: string; requiresReload?: boolean };

export interface PingBackgroundResponse {
  ok: true;
  swActive: true;
  version: string;
  timestamp: string;
  openPanelOnActionClick: boolean | null;
}

export interface ReadStorageProbeResponse {
  ok: true;
  record: StorageProbeRecord | null;
  namespaceKeyCount: number;
}

export interface RuntimeErrorResponse {
  ok: false;
  error: string;
}

export type RuntimeResponse =
  PingBackgroundResponse | ReadStorageProbeResponse | ContextProbeResult | RuntimeErrorResponse;
