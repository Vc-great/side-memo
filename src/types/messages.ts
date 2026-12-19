import type { StorageProbeRecord } from '@/types/storage';

export type RuntimeRequest = { type: 'PING_BACKGROUND' } | { type: 'READ_STORAGE_PROBE' };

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
  PingBackgroundResponse | ReadStorageProbeResponse | RuntimeErrorResponse;
