export type SpikePermissionMode = 'read' | 'readwrite';

export type SpikePermissionState = 'granted' | 'prompt' | 'denied';

export type SpikeContextName = 'options' | 'sidepanel' | 'background';

export type ContextProbeAction = 'inspect' | 'read' | 'write' | 'delete';

export interface SpikeWritableFileStream {
  write(data: string): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

export interface SpikeFileLike {
  text(): Promise<string>;
  lastModified?: number;
  size?: number;
}

export interface SpikeFileHandle {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<SpikeFileLike>;
  createWritable(): Promise<SpikeWritableFileStream>;
}

export interface SpikeDirectoryHandle {
  readonly kind: 'directory';
  readonly name: string;
  queryPermission?(descriptor?: { mode?: SpikePermissionMode }): Promise<SpikePermissionState>;
  requestPermission?(descriptor?: { mode?: SpikePermissionMode }): Promise<SpikePermissionState>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<SpikeFileHandle>;
  removeEntry(name: string): Promise<void>;
  values?(): AsyncIterable<unknown>;
}

export type SpikeDirectoryPicker = (options?: {
  id?: string;
  mode?: SpikePermissionMode;
}) => Promise<SpikeDirectoryHandle>;

export const PROBE_FILE_NAME = 'sidememo-probe.json';
export const PROBE_FILE_MAGIC = 'sidememo-file-access-spike-v1';
export const PROBE_FILE_APP = 'SideMemo';
export const PROBE_FILE_PURPOSE = 'phase-2b-t1-file-access-spike';

export interface ProbeFilePayload {
  magic: typeof PROBE_FILE_MAGIC;
  app: typeof PROBE_FILE_APP;
  purpose: typeof PROBE_FILE_PURPOSE;
  probeId: string;
  timestamp: string;
  version: number;
  sampleText: string;
  updatedByContext: SpikeContextName;
}

export interface LastWrittenProbeRecord {
  probeId: string;
  timestamp: string;
  version: number;
  sampleText: string;
  updatedByContext: SpikeContextName;
  recordedAt: string;
}

export type SpikeErrorCode =
  | 'API_UNSUPPORTED'
  | 'USER_CANCELLED'
  | 'NO_HANDLE'
  | 'PERMISSION_REQUIRED'
  | 'PERMISSION_DENIED'
  | 'DIRECTORY_UNAVAILABLE'
  | 'UNOWNED_FILE_CONFLICT'
  | 'CLOUD_FILE_UNAVAILABLE'
  | 'VERIFICATION_FAILED'
  | 'IO_ERROR';

export class FileAccessSpikeError extends Error {
  readonly code: SpikeErrorCode;
  readonly rawErrorName?: string;

  constructor(code: SpikeErrorCode, message: string, rawErrorName?: string) {
    super(message);
    this.name = 'FileAccessSpikeError';
    this.code = code;
    this.rawErrorName = rawErrorName;
  }
}

export interface SpikeContextCapabilities {
  hasIndexedDB: boolean;
  hasShowDirectoryPicker: boolean;
  hasFileSystemDirectoryHandle: boolean;
}

export interface DirectoryStatus {
  apiSupported: boolean;
  hasHandle: boolean;
  directoryName: string | null;
  readPermission: SpikePermissionState | 'unavailable';
  readWritePermission: SpikePermissionState | 'unavailable';
  directoryAccessible: boolean | null;
  canOperate: boolean;
  checkedAt: string;
  checkedInContext: SpikeContextName;
  errorCode: SpikeErrorCode | null;
  errorMessage: string | null;
}

export interface ProbeReadResult {
  exists: boolean;
  payload: ProbeFilePayload | null;
  externallyModified: boolean;
  modificationDetail: string | null;
  readAt: string;
  context: SpikeContextName;
}

export interface ProbeWriteResult {
  operation: 'created' | 'updated';
  payload: ProbeFilePayload;
  verified: true;
  writtenAt: string;
  context: SpikeContextName;
}

export interface ProbeDeleteResult {
  deleted: boolean;
  existedBefore: boolean;
  deletedAt: string;
  context: SpikeContextName;
}

export type PendingAutoWriteStatus = 'pending' | 'writing' | 'failed';

export interface PendingAutoWriteTask {
  taskId: string;
  triggerCount: number;
  sampleText: string;
  requestedAt: string;
  debounceMs: number;
  status: PendingAutoWriteStatus;
  lastError: string | null;
}

export interface ContextProbeResult {
  ok: boolean;
  context: SpikeContextName;
  action: ContextProbeAction;
  capabilities: SpikeContextCapabilities;
  status: DirectoryStatus | null;
  readResult?: ProbeReadResult | null;
  writeResult?: ProbeWriteResult | null;
  deleteResult?: ProbeDeleteResult | null;
  errorCode?: SpikeErrorCode | null;
  error?: string;
}
