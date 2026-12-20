import { chromeLocalStorageClient } from '@/repositories/storageClient';
import type { StorageClient } from '@/types/storage';
import { directoryHandleStore, type DirectoryHandleStore } from './handleStore';
import {
  FileAccessSpikeError,
  PROBE_FILE_APP,
  PROBE_FILE_MAGIC,
  PROBE_FILE_NAME,
  PROBE_FILE_PURPOSE,
  type ContextProbeAction,
  type ContextProbeResult,
  type DirectoryStatus,
  type LastWrittenProbeRecord,
  type ProbeDeleteResult,
  type ProbeFilePayload,
  type ProbeReadResult,
  type ProbeWriteResult,
  type SpikeContextCapabilities,
  type SpikeContextName,
  type SpikeDirectoryHandle,
  type SpikeDirectoryPicker,
  type SpikeErrorCode,
  type SpikePermissionMode,
  type SpikePermissionState,
} from './types';

export const SPIKE_STORAGE_NAMESPACE = 'sidememo:phase2b:spike:';
export const SPIKE_LAST_WRITE_KEY = `${SPIKE_STORAGE_NAMESPACE}last-write`;
export const SPIKE_PENDING_AUTO_WRITE_KEY = `${SPIKE_STORAGE_NAMESPACE}pending-auto-write`;

interface GlobalWithPicker {
  showDirectoryPicker?: SpikeDirectoryPicker;
  FileSystemDirectoryHandle?: unknown;
  indexedDB?: IDBFactory;
}

function getDefaultDirectoryPicker(): SpikeDirectoryPicker | null {
  const scope = globalThis as unknown as GlobalWithPicker;
  return typeof scope.showDirectoryPicker === 'function'
    ? scope.showDirectoryPicker.bind(globalThis)
    : null;
}

export function getSpikeContextCapabilities(): SpikeContextCapabilities {
  const scope = globalThis as unknown as GlobalWithPicker;
  return {
    hasIndexedDB: typeof scope.indexedDB !== 'undefined' && scope.indexedDB !== null,
    hasShowDirectoryPicker: typeof scope.showDirectoryPicker === 'function',
    hasFileSystemDirectoryHandle: typeof scope.FileSystemDirectoryHandle === 'function',
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSpikeContextName(value: unknown): value is SpikeContextName {
  return value === 'options' || value === 'sidepanel' || value === 'background';
}

export function isOwnedProbePayload(value: unknown): value is ProbeFilePayload {
  if (!isRecord(value)) {
    return false;
  }
  return (
    value.magic === PROBE_FILE_MAGIC &&
    value.app === PROBE_FILE_APP &&
    value.purpose === PROBE_FILE_PURPOSE &&
    typeof value.probeId === 'string' &&
    value.probeId.trim().length > 0 &&
    typeof value.timestamp === 'string' &&
    value.timestamp.trim().length > 0 &&
    typeof value.version === 'number' &&
    Number.isInteger(value.version) &&
    value.version >= 1 &&
    typeof value.sampleText === 'string' &&
    isSpikeContextName(value.updatedByContext)
  );
}

function isLastWrittenProbeRecord(value: unknown): value is LastWrittenProbeRecord {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.probeId === 'string' &&
    typeof value.timestamp === 'string' &&
    typeof value.version === 'number' &&
    typeof value.sampleText === 'string' &&
    isSpikeContextName(value.updatedByContext) &&
    typeof value.recordedAt === 'string'
  );
}

function getDomErrorName(error: unknown): string | undefined {
  if (error instanceof Error) {
    return error.name;
  }
  if (isRecord(error) && typeof error.name === 'string') {
    return error.name;
  }
  return undefined;
}

export function classifyFileAccessError(
  error: unknown,
  fallbackMessage: string,
): FileAccessSpikeError {
  if (error instanceof FileAccessSpikeError) {
    return error;
  }

  const rawName = getDomErrorName(error);
  const rawMessage = error instanceof Error ? error.message : String(error);

  if (rawName === 'AbortError') {
    return new FileAccessSpikeError('USER_CANCELLED', '用户已取消目录选择或授权操作。', rawName);
  }
  if (rawName === 'NotAllowedError' || rawName === 'SecurityError') {
    return new FileAccessSpikeError(
      'PERMISSION_DENIED',
      `缺少有效的目录读写权限（${rawName}）：请重新授权后再执行。`,
      rawName,
    );
  }
  if (rawName === 'NotFoundError') {
    return new FileAccessSpikeError(
      'DIRECTORY_UNAVAILABLE',
      '目标目录或测试文件不存在（目录可能已被移动、重命名或删除），请重新选择目录。',
      rawName,
    );
  }
  if (rawName === 'NotReadableError') {
    return new FileAccessSpikeError(
      'CLOUD_FILE_UNAVAILABLE',
      '无法读取目标文件（如文件位于 iCloud 仅云端未下载状态或磁盘权限受限，请先在 Finder 下载本地副本或检查权限）。',
      rawName,
    );
  }
  return new FileAccessSpikeError(
    'IO_ERROR',
    `${fallbackMessage}${rawMessage ? `：${rawMessage}` : ''}`,
    rawName,
  );
}

function generateProbeId(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  return `probe-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function queryHandlePermission(
  handle: SpikeDirectoryHandle,
  mode: SpikePermissionMode,
): Promise<SpikePermissionState | 'unavailable'> {
  if (typeof handle.queryPermission !== 'function') {
    return 'unavailable';
  }
  return handle.queryPermission({ mode });
}

async function probeDirectoryAccessibility(handle: SpikeDirectoryHandle): Promise<{
  accessible: boolean;
  errorCode: SpikeErrorCode | null;
  errorMessage: string | null;
}> {
  if (typeof handle.values !== 'function') {
    return { accessible: true, errorCode: null, errorMessage: null };
  }

  try {
    const iterator = handle.values()[Symbol.asyncIterator]();
    await iterator.next();
    return { accessible: true, errorCode: null, errorMessage: null };
  } catch (error: unknown) {
    const classified = classifyFileAccessError(error, '检查目录可访问性失败');
    return {
      accessible: false,
      errorCode: classified.code,
      errorMessage: classified.message,
    };
  }
}

export interface ProbeFileServiceOptions {
  handleStore?: DirectoryHandleStore;
  storageClient?: StorageClient;
  getDirectoryPicker?: () => SpikeDirectoryPicker | null;
  context?: SpikeContextName;
}

export interface ProbeFileService {
  readonly context: SpikeContextName;
  isPickerSupported(): boolean;
  loadSavedHandle(): Promise<SpikeDirectoryHandle | null>;
  pickDirectory(): Promise<{ handle: SpikeDirectoryHandle; status: DirectoryStatus }>;
  requestPermission(preloadedHandle: SpikeDirectoryHandle): Promise<DirectoryStatus>;
  inspectDirectoryStatus(preloadedHandle?: SpikeDirectoryHandle | null): Promise<DirectoryStatus>;
  readProbeFile(preloadedHandle?: SpikeDirectoryHandle | null): Promise<ProbeReadResult>;
  writeProbeFile(options?: {
    handle?: SpikeDirectoryHandle | null;
    sampleText?: string;
  }): Promise<ProbeWriteResult>;
  deleteProbeFile(preloadedHandle?: SpikeDirectoryHandle | null): Promise<ProbeDeleteResult>;
  unbindDirectory(): Promise<void>;
}

export function createProbeFileService(options: ProbeFileServiceOptions = {}): ProbeFileService {
  const handleStore = options.handleStore ?? directoryHandleStore;
  const storageClient = options.storageClient ?? chromeLocalStorageClient;
  const getDirectoryPicker = options.getDirectoryPicker ?? getDefaultDirectoryPicker;
  const context: SpikeContextName = options.context ?? 'options';

  async function resolveHandle(
    preloadedHandle?: SpikeDirectoryHandle | null,
  ): Promise<SpikeDirectoryHandle> {
    const handle = preloadedHandle ?? (await handleStore.load());
    if (!handle) {
      throw new FileAccessSpikeError('NO_HANDLE', '当前尚未绑定测试目录，请先选择目录。');
    }
    return handle;
  }

  async function ensurePermission(
    handle: SpikeDirectoryHandle,
    mode: SpikePermissionMode,
  ): Promise<void> {
    const state = await queryHandlePermission(handle, mode);
    if (state === 'granted' || state === 'unavailable') {
      return;
    }
    if (state === 'prompt') {
      throw new FileAccessSpikeError(
        'PERMISSION_REQUIRED',
        '目录句柄已存在，但当前尚未获得有效读写授权（状态为 prompt），请点击「重新授权」确认权限。',
      );
    }
    throw new FileAccessSpikeError(
      'PERMISSION_DENIED',
      '目录读写权限已被拒绝或撤销（状态为 denied），请点击「重新授权」或重新选择目录。',
    );
  }

  async function readExistingProbeFileIfPresent(
    handle: SpikeDirectoryHandle,
  ): Promise<{ exists: false } | { exists: true; payload: ProbeFilePayload }> {
    let fileHandle;
    try {
      fileHandle = await handle.getFileHandle(PROBE_FILE_NAME, { create: false });
    } catch (error: unknown) {
      if (getDomErrorName(error) === 'NotFoundError') {
        const access = await probeDirectoryAccessibility(handle);
        if (!access.accessible) {
          throw new FileAccessSpikeError(
            access.errorCode ?? 'DIRECTORY_UNAVAILABLE',
            access.errorMessage ?? '目标目录不可访问，可能已被移动、重命名或删除。',
          );
        }
        return { exists: false };
      }
      throw classifyFileAccessError(error, `读取 ${PROBE_FILE_NAME} 失败`);
    }

    let rawText: string;
    try {
      const file = await fileHandle.getFile();
      rawText = await file.text();
    } catch (error: unknown) {
      throw classifyFileAccessError(error, `读取 ${PROBE_FILE_NAME} 内容失败`);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new FileAccessSpikeError(
        'UNOWNED_FILE_CONFLICT',
        `目录中已存在同名文件 ${PROBE_FILE_NAME}，但其内容不是有效 JSON，无法确认归属。为避免覆盖或误删已有文件，已停止操作。`,
      );
    }

    if (!isOwnedProbePayload(parsed)) {
      throw new FileAccessSpikeError(
        'UNOWNED_FILE_CONFLICT',
        `目录中已存在同名文件 ${PROBE_FILE_NAME}，但不包含 SideMemo T1 测试文件签名，无法确认归属。为保护已有文件，已停止写入或删除，请检查目录内容。`,
      );
    }

    return { exists: true, payload: parsed };
  }

  return {
    context,

    isPickerSupported(): boolean {
      return getDirectoryPicker() !== null;
    },

    async loadSavedHandle(): Promise<SpikeDirectoryHandle | null> {
      return handleStore.load();
    },

    async inspectDirectoryStatus(
      preloadedHandle?: SpikeDirectoryHandle | null,
    ): Promise<DirectoryStatus> {
      const checkedAt = new Date().toISOString();
      const apiSupported = getDirectoryPicker() !== null;
      let handle: SpikeDirectoryHandle | null;
      try {
        handle = preloadedHandle !== undefined ? preloadedHandle : await handleStore.load();
      } catch (error: unknown) {
        const classified = classifyFileAccessError(error, '从 IndexedDB 读取目录句柄失败');
        return {
          apiSupported,
          hasHandle: false,
          directoryName: null,
          readPermission: 'unavailable',
          readWritePermission: 'unavailable',
          directoryAccessible: null,
          canOperate: false,
          checkedAt,
          checkedInContext: context,
          errorCode: classified.code,
          errorMessage: classified.message,
        };
      }

      if (!handle) {
        return {
          apiSupported,
          hasHandle: false,
          directoryName: null,
          readPermission: 'unavailable',
          readWritePermission: 'unavailable',
          directoryAccessible: null,
          canOperate: false,
          checkedAt,
          checkedInContext: context,
          errorCode: null,
          errorMessage: null,
        };
      }

      let readPermission: SpikePermissionState | 'unavailable';
      let readWritePermission: SpikePermissionState | 'unavailable';
      try {
        [readPermission, readWritePermission] = await Promise.all([
          queryHandlePermission(handle, 'read'),
          queryHandlePermission(handle, 'readwrite'),
        ]);
      } catch (error: unknown) {
        const classified = classifyFileAccessError(error, '查询目录权限状态失败');
        return {
          apiSupported,
          hasHandle: true,
          directoryName: handle.name,
          readPermission: 'unavailable',
          readWritePermission: 'unavailable',
          directoryAccessible: false,
          canOperate: false,
          checkedAt,
          checkedInContext: context,
          errorCode: classified.code,
          errorMessage: classified.message,
        };
      }

      if (readWritePermission === 'granted' || readWritePermission === 'unavailable') {
        const access = await probeDirectoryAccessibility(handle);
        return {
          apiSupported,
          hasHandle: true,
          directoryName: handle.name,
          readPermission,
          readWritePermission,
          directoryAccessible: access.accessible,
          canOperate: access.accessible,
          checkedAt,
          checkedInContext: context,
          errorCode: access.errorCode,
          errorMessage: access.errorMessage,
        };
      }

      return {
        apiSupported,
        hasHandle: true,
        directoryName: handle.name,
        readPermission,
        readWritePermission,
        directoryAccessible: null,
        canOperate: false,
        checkedAt,
        checkedInContext: context,
        errorCode: readWritePermission === 'prompt' ? 'PERMISSION_REQUIRED' : 'PERMISSION_DENIED',
        errorMessage:
          readWritePermission === 'prompt'
            ? '已恢复目录句柄，但当前读写权限为 prompt（未授权），需要用户触发重新授权。'
            : '已恢复目录句柄，但读写权限已被拒绝或撤销（denied），需要重新授权或重选目录。',
      };
    },

    async pickDirectory(): Promise<{ handle: SpikeDirectoryHandle; status: DirectoryStatus }> {
      const picker = getDirectoryPicker();
      if (!picker) {
        throw new FileAccessSpikeError(
          'API_UNSUPPORTED',
          '当前运行上下文不支持 showDirectoryPicker API（仅支持在桌面 Chrome 扩展页面中调用）。',
        );
      }

      let handle: SpikeDirectoryHandle;
      try {
        handle = await picker({ id: 'sidememo-t1-probe', mode: 'readwrite' });
      } catch (error: unknown) {
        throw classifyFileAccessError(error, '打开目录选择器失败');
      }

      let rwState = await queryHandlePermission(handle, 'readwrite');
      if (rwState !== 'granted' && typeof handle.requestPermission === 'function') {
        try {
          rwState = await handle.requestPermission({ mode: 'readwrite' });
        } catch (error: unknown) {
          throw classifyFileAccessError(error, '请求目录读写权限失败');
        }
      }

      await handleStore.save(handle);
      const status = await this.inspectDirectoryStatus(handle);

      if (rwState !== 'granted' && rwState !== 'unavailable') {
        throw new FileAccessSpikeError(
          'PERMISSION_DENIED',
          `已选择目录「${handle.name}」，但未授予读写权限（当前状态：${rwState}）。`,
        );
      }

      return { handle, status };
    },

    async requestPermission(preloadedHandle: SpikeDirectoryHandle): Promise<DirectoryStatus> {
      if (typeof preloadedHandle.requestPermission !== 'function') {
        return this.inspectDirectoryStatus(preloadedHandle);
      }

      // Call requestPermission before any async IndexedDB/queryPermission work
      // so Chrome's transient user activation is preserved.
      let result: SpikePermissionState;
      try {
        result = await preloadedHandle.requestPermission({ mode: 'readwrite' });
      } catch (error: unknown) {
        throw classifyFileAccessError(error, '请求目录读写权限失败');
      }

      const status = await this.inspectDirectoryStatus(preloadedHandle);
      if (result !== 'granted') {
        throw new FileAccessSpikeError(
          'PERMISSION_DENIED',
          `目录「${preloadedHandle.name}」读写权限未被授予（当前状态：${result}）。`,
        );
      }
      return status;
    },

    async readProbeFile(preloadedHandle?: SpikeDirectoryHandle | null): Promise<ProbeReadResult> {
      const handle = await resolveHandle(preloadedHandle);
      await ensurePermission(handle, 'read');

      const existing = await readExistingProbeFileIfPresent(handle);
      const readAt = new Date().toISOString();

      if (!existing.exists) {
        return {
          exists: false,
          payload: null,
          externallyModified: false,
          modificationDetail: null,
          readAt,
          context,
        };
      }

      const rawLastWritten = await storageClient.get<unknown>(SPIKE_LAST_WRITE_KEY);
      const lastWritten = isLastWrittenProbeRecord(rawLastWritten) ? rawLastWritten : null;

      let externallyModified = false;
      let modificationDetail: string | null = null;
      if (lastWritten) {
        const diffs: string[] = [];
        if (existing.payload.probeId !== lastWritten.probeId) {
          diffs.push('probeId');
        }
        if (existing.payload.version !== lastWritten.version) {
          diffs.push('version');
        }
        if (existing.payload.timestamp !== lastWritten.timestamp) {
          diffs.push('timestamp');
        }
        if (existing.payload.sampleText !== lastWritten.sampleText) {
          diffs.push('sampleText');
        }
        if (diffs.length > 0) {
          externallyModified = true;
          modificationDetail = `检测到测试文件字段（${diffs.join('、')}）与最近一次扩展写入记录不一致，可能被外部程序或另一端修改。`;
        }
      }

      return {
        exists: true,
        payload: existing.payload,
        externallyModified,
        modificationDetail,
        readAt,
        context,
      };
    },

    async writeProbeFile(
      writeOptions: {
        handle?: SpikeDirectoryHandle | null;
        sampleText?: string;
      } = {},
    ): Promise<ProbeWriteResult> {
      const handle = await resolveHandle(writeOptions.handle);
      await ensurePermission(handle, 'readwrite');

      const existing = await readExistingProbeFileIfPresent(handle);
      const operation: 'created' | 'updated' = existing.exists ? 'updated' : 'created';
      const nextVersion = existing.exists ? existing.payload.version + 1 : 1;
      const now = new Date().toISOString();

      const payload: ProbeFilePayload = {
        magic: PROBE_FILE_MAGIC,
        app: PROBE_FILE_APP,
        purpose: PROBE_FILE_PURPOSE,
        probeId: generateProbeId(),
        timestamp: now,
        version: nextVersion,
        sampleText:
          writeOptions.sampleText ??
          `SideMemo Phase 2B T1 测试载荷（上下文：${context}，版本 v${nextVersion}）`,
        updatedByContext: context,
      };

      let fileHandle;
      try {
        fileHandle = await handle.getFileHandle(PROBE_FILE_NAME, { create: true });
      } catch (error: unknown) {
        throw classifyFileAccessError(error, `创建或打开 ${PROBE_FILE_NAME} 失败`);
      }

      let writable;
      try {
        writable = await fileHandle.createWritable();
        await writable.write(`${JSON.stringify(payload, null, 2)}\n`);
        await writable.close();
      } catch (error: unknown) {
        if (writable && typeof writable.abort === 'function') {
          try {
            await writable.abort();
          } catch {
            // Ignore abort cleanup error and preserve the original write failure.
          }
        }
        throw classifyFileAccessError(error, `写入 ${PROBE_FILE_NAME} 失败`);
      }

      // Mandatory read-back content verification after write.
      let verifiedText: string;
      try {
        const readBackFile = await fileHandle.getFile();
        verifiedText = await readBackFile.text();
      } catch (error: unknown) {
        throw classifyFileAccessError(error, `写入后回读校验 ${PROBE_FILE_NAME} 失败`);
      }

      let verifiedParsed: unknown;
      try {
        verifiedParsed = JSON.parse(verifiedText);
      } catch {
        throw new FileAccessSpikeError(
          'VERIFICATION_FAILED',
          `写入后回读 ${PROBE_FILE_NAME} 失败：文件内容不是合法 JSON。`,
        );
      }

      if (
        !isOwnedProbePayload(verifiedParsed) ||
        verifiedParsed.probeId !== payload.probeId ||
        verifiedParsed.timestamp !== payload.timestamp ||
        verifiedParsed.version !== payload.version ||
        verifiedParsed.sampleText !== payload.sampleText ||
        verifiedParsed.updatedByContext !== payload.updatedByContext
      ) {
        throw new FileAccessSpikeError(
          'VERIFICATION_FAILED',
          `写入后回读校验失败：磁盘上的 ${PROBE_FILE_NAME} 内容与预期写入载荷不一致。`,
        );
      }

      const lastWriteRecord: LastWrittenProbeRecord = {
        probeId: payload.probeId,
        timestamp: payload.timestamp,
        version: payload.version,
        sampleText: payload.sampleText,
        updatedByContext: payload.updatedByContext,
        recordedAt: new Date().toISOString(),
      };
      await storageClient.set(SPIKE_LAST_WRITE_KEY, lastWriteRecord);

      return {
        operation,
        payload,
        verified: true,
        writtenAt: lastWriteRecord.recordedAt,
        context,
      };
    },

    async deleteProbeFile(
      preloadedHandle?: SpikeDirectoryHandle | null,
    ): Promise<ProbeDeleteResult> {
      const handle = await resolveHandle(preloadedHandle);
      await ensurePermission(handle, 'readwrite');

      const existing = await readExistingProbeFileIfPresent(handle);
      const deletedAt = new Date().toISOString();

      if (!existing.exists) {
        await storageClient.remove(SPIKE_LAST_WRITE_KEY);
        return {
          deleted: false,
          existedBefore: false,
          deletedAt,
          context,
        };
      }

      try {
        await handle.removeEntry(PROBE_FILE_NAME);
      } catch (error: unknown) {
        throw classifyFileAccessError(error, `删除 ${PROBE_FILE_NAME} 失败`);
      }

      await storageClient.remove(SPIKE_LAST_WRITE_KEY);

      return {
        deleted: true,
        existedBefore: true,
        deletedAt,
        context,
      };
    },

    async unbindDirectory(): Promise<void> {
      await handleStore.clear();
      await storageClient.clearByPrefix(SPIKE_STORAGE_NAMESPACE);
    },
  };
}

export const probeFileService: ProbeFileService = createProbeFileService({ context: 'options' });

export async function runContextProbe(
  action: ContextProbeAction,
  context: SpikeContextName,
  options: { sampleText?: string; service?: ProbeFileService } = {},
): Promise<ContextProbeResult> {
  const service = options.service ?? createProbeFileService({ context });
  const capabilities = getSpikeContextCapabilities();

  try {
    const status = await service.inspectDirectoryStatus();
    if (action === 'inspect') {
      return {
        ok: true,
        context,
        action,
        capabilities,
        status,
      };
    }

    if (action === 'read') {
      const readResult = await service.readProbeFile();
      return {
        ok: true,
        context,
        action,
        capabilities,
        status,
        readResult,
      };
    }

    if (action === 'write') {
      const writeResult = await service.writeProbeFile({ sampleText: options.sampleText });
      const updatedStatus = await service.inspectDirectoryStatus();
      return {
        ok: true,
        context,
        action,
        capabilities,
        status: updatedStatus,
        writeResult,
      };
    }

    const deleteResult = await service.deleteProbeFile();
    const updatedStatus = await service.inspectDirectoryStatus();
    return {
      ok: true,
      context,
      action,
      capabilities,
      status: updatedStatus,
      deleteResult,
    };
  } catch (error: unknown) {
    const classified = classifyFileAccessError(error, `${context} 上下文执行 ${action} 失败`);
    const fallbackStatus = await service.inspectDirectoryStatus().catch(() => null);
    return {
      ok: false,
      context,
      action,
      capabilities,
      status: fallbackStatus,
      errorCode: classified.code,
      error: classified.message,
    };
  }
}
