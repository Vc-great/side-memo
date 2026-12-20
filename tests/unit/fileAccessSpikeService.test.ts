import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { DirectoryHandleStore } from '@/features/fileAccessSpike/handleStore';
import {
  createProbeFileService,
  runContextProbe,
  SPIKE_LAST_WRITE_KEY,
} from '@/features/fileAccessSpike/probeFileService';
import {
  FileAccessSpikeError,
  PROBE_FILE_NAME,
  type SpikeDirectoryHandle,
  type SpikeFileHandle,
  type SpikePermissionState,
} from '@/features/fileAccessSpike/types';
import { noteRepository } from '@/repositories/noteRepository';
import { chromeLocalStorageClient } from '@/repositories/storageClient';

interface FakeDirectoryControls {
  handle: SpikeDirectoryHandle;
  files: Map<string, string>;
  setPermission(state: SpikePermissionState): void;
  setRequestResult(state: SpikePermissionState): void;
  setDirectoryMissing(missing: boolean): void;
  setNextReadError(error: Error | null): void;
  setNextWriteError(error: Error | null): void;
  setCorruptReadBackText(text: string | null): void;
  getAbortCount(): number;
}

function createFakeDirectoryHandle(
  name = 'SideMemo-iCloud-Probe',
  initialPermission: SpikePermissionState = 'granted',
): FakeDirectoryControls {
  const files = new Map<string, string>();
  let permission: SpikePermissionState = initialPermission;
  let requestResult: SpikePermissionState = 'granted';
  let directoryMissing = false;
  let nextReadError: Error | null = null;
  let nextWriteError: Error | null = null;
  let corruptReadBackAfterNextClose: string | null = null;
  let corruptReadBackArmed = false;
  let abortCount = 0;

  const makeNotFound = (message: string) => {
    const err = new Error(message);
    err.name = 'NotFoundError';
    return err;
  };

  const handle: SpikeDirectoryHandle = {
    kind: 'directory',
    name,
    async queryPermission() {
      return permission;
    },
    async requestPermission() {
      permission = requestResult;
      return permission;
    },
    async getFileHandle(fileName, options) {
      if (directoryMissing) {
        throw makeNotFound('Directory has been moved or deleted');
      }
      if (!files.has(fileName) && !options?.create) {
        throw makeNotFound(`File ${fileName} not found`);
      }
      if (!files.has(fileName) && options?.create) {
        files.set(fileName, '');
      }

      const fileHandle: SpikeFileHandle = {
        kind: 'file',
        name: fileName,
        async getFile() {
          if (nextReadError) {
            const err = nextReadError;
            nextReadError = null;
            throw err;
          }
          if (!files.has(fileName)) {
            throw makeNotFound(`File ${fileName} not found`);
          }
          return {
            async text() {
              if (corruptReadBackArmed && corruptReadBackAfterNextClose !== null) {
                const text = corruptReadBackAfterNextClose;
                corruptReadBackAfterNextClose = null;
                corruptReadBackArmed = false;
                return text;
              }
              return files.get(fileName) ?? '';
            },
          };
        },
        async createWritable() {
          let buffer = '';
          return {
            async write(data: string) {
              if (nextWriteError) {
                const err = nextWriteError;
                nextWriteError = null;
                throw err;
              }
              buffer += data;
            },
            async close() {
              files.set(fileName, buffer);
              if (corruptReadBackAfterNextClose !== null) {
                corruptReadBackArmed = true;
              }
            },
            async abort() {
              abortCount += 1;
            },
          };
        },
      };

      return fileHandle;
    },
    async removeEntry(fileName) {
      if (directoryMissing) {
        throw makeNotFound('Directory has been moved or deleted');
      }
      if (!files.has(fileName)) {
        throw makeNotFound(`File ${fileName} not found`);
      }
      files.delete(fileName);
    },
    values() {
      return {
        async *[Symbol.asyncIterator]() {
          if (directoryMissing) {
            throw makeNotFound('Directory missing');
          }
          for (const key of files.keys()) {
            yield key;
          }
        },
      };
    },
  };

  return {
    handle,
    files,
    setPermission(state) {
      permission = state;
    },
    setRequestResult(state) {
      requestResult = state;
    },
    setDirectoryMissing(missing) {
      directoryMissing = missing;
    },
    setNextReadError(error) {
      nextReadError = error;
    },
    setNextWriteError(error) {
      nextWriteError = error;
    },
    setCorruptReadBackText(text) {
      corruptReadBackAfterNextClose = text;
      corruptReadBackArmed = false;
    },
    getAbortCount() {
      return abortCount;
    },
  };
}

function createMemoryHandleStore(): DirectoryHandleStore {
  let saved: SpikeDirectoryHandle | null = null;
  return {
    async save(handle) {
      saved = handle;
    },
    async load() {
      return saved;
    },
    async clear() {
      saved = null;
    },
  };
}

describe('fileAccessSpike probeFileService (T1.1–T1.4, T1.6)', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('binds directory via showDirectoryPicker, persists handle, and distinguishes handle presence from permission', async () => {
    const store = createMemoryHandleStore();
    const fakeDir = createFakeDirectoryHandle('iCloud-Test-Dir', 'prompt');
    fakeDir.setRequestResult('granted');

    const service = createProbeFileService({
      handleStore: store,
      storageClient: chromeLocalStorageClient,
      getDirectoryPicker: () => async () => fakeDir.handle,
      context: 'options',
    });

    const { status } = await service.pickDirectory();
    expect(status.hasHandle).toBe(true);
    expect(status.directoryName).toBe('iCloud-Test-Dir');
    expect(status.readWritePermission).toBe('granted');
    expect(status.canOperate).toBe(true);

    // Simulate browser restart where handle persists in IndexedDB but permission drops to prompt.
    fakeDir.setPermission('prompt');
    const afterRestart = await service.inspectDirectoryStatus();
    expect(afterRestart.hasHandle).toBe(true);
    expect(afterRestart.directoryName).toBe('iCloud-Test-Dir');
    expect(afterRestart.readWritePermission).toBe('prompt');
    expect(afterRestart.canOperate).toBe(false);
    expect(afterRestart.errorCode).toBe('PERMISSION_REQUIRED');

    // Re-authorization restores operation capability.
    fakeDir.setRequestResult('granted');
    const reauthed = await service.requestPermission(fakeDir.handle);
    expect(reauthed.readWritePermission).toBe('granted');
    expect(reauthed.canOperate).toBe(true);
  });

  it('handles user picker cancellation without wiping existing handle, and reports denied authorization', async () => {
    const store = createMemoryHandleStore();
    const existingDir = createFakeDirectoryHandle('Existing-Dir', 'granted');
    await store.save(existingDir.handle);

    const cancelService = createProbeFileService({
      handleStore: store,
      getDirectoryPicker: () => async () => {
        const abortError = new Error('The user aborted a request.');
        abortError.name = 'AbortError';
        throw abortError;
      },
    });

    await expect(cancelService.pickDirectory()).rejects.toMatchObject({
      code: 'USER_CANCELLED',
    });
    expect((await store.load())?.name).toBe('Existing-Dir');

    const deniedDir = createFakeDirectoryHandle('Denied-Dir', 'prompt');
    deniedDir.setRequestResult('denied');
    const deniedService = createProbeFileService({
      handleStore: store,
      getDirectoryPicker: () => async () => deniedDir.handle,
    });

    await expect(deniedService.pickDirectory()).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    const status = await deniedService.inspectDirectoryStatus();
    expect(status.hasHandle).toBe(true);
    expect(status.readWritePermission).toBe('denied');
    expect(status.canOperate).toBe(false);
  });

  it('creates, reads, updates, verifies, and deletes sidememo-probe.json without touching formal notes', async () => {
    const formalNote = await noteRepository.create({
      title: '正式笔记',
      content: '不得受 T1 影响',
    });
    const store = createMemoryHandleStore();
    const fakeDir = createFakeDirectoryHandle('Probe-Dir', 'granted');
    await store.save(fakeDir.handle);

    const service = createProbeFileService({
      handleStore: store,
      storageClient: chromeLocalStorageClient,
      getDirectoryPicker: () => async () => fakeDir.handle,
      context: 'options',
    });

    // Create v1
    const created = await service.writeProbeFile({ sampleText: '首次写入测试' });
    expect(created.operation).toBe('created');
    expect(created.verified).toBe(true);
    expect(created.payload.version).toBe(1);
    expect(created.payload.sampleText).toBe('首次写入测试');
    expect(fakeDir.files.has(PROBE_FILE_NAME)).toBe(true);

    // Read & verify
    const read1 = await service.readProbeFile();
    expect(read1.exists).toBe(true);
    expect(read1.externallyModified).toBe(false);
    expect(read1.payload?.probeId).toBe(created.payload.probeId);

    // Update -> v2
    const updated = await service.writeProbeFile({ sampleText: '二次更新测试' });
    expect(updated.operation).toBe('updated');
    expect(updated.payload.version).toBe(2);

    // Delete & verify gone
    const deleted = await service.deleteProbeFile();
    expect(deleted.deleted).toBe(true);
    expect(deleted.existedBefore).toBe(true);
    expect(fakeDir.files.has(PROBE_FILE_NAME)).toBe(false);

    // Unbind clears spike storage namespace only, leaving formal notes intact.
    await service.unbindDirectory();
    expect(await store.load()).toBeNull();
    expect(await chromeLocalStorageClient.get(SPIKE_LAST_WRITE_KEY)).toBeNull();
    const stillThere = await noteRepository.getById(formalNote.id);
    expect(stillThere?.content).toBe('不得受 T1 影响');
  });

  it('blocks overwrite and deletion when an unowned sidememo-probe.json already exists', async () => {
    const store = createMemoryHandleStore();
    const fakeDir = createFakeDirectoryHandle('Shared-Dir', 'granted');
    const foreignContent = JSON.stringify({ owner: 'someone-else', important: true });
    fakeDir.files.set(PROBE_FILE_NAME, foreignContent);
    await store.save(fakeDir.handle);

    const service = createProbeFileService({ handleStore: store });

    await expect(service.writeProbeFile()).rejects.toMatchObject({
      code: 'UNOWNED_FILE_CONFLICT',
    });
    await expect(service.deleteProbeFile()).rejects.toMatchObject({
      code: 'UNOWNED_FILE_CONFLICT',
    });
    await expect(service.readProbeFile()).rejects.toMatchObject({
      code: 'UNOWNED_FILE_CONFLICT',
    });

    // Original user file must remain completely untouched.
    expect(fakeDir.files.get(PROBE_FILE_NAME)).toBe(foreignContent);
  });

  it('detects external modification, missing directory, cloud-only NotReadableError, write failure, and read-back mismatch', async () => {
    const store = createMemoryHandleStore();
    const fakeDir = createFakeDirectoryHandle('Edge-Case-Dir', 'granted');
    await store.save(fakeDir.handle);

    const service = createProbeFileService({ handleStore: store });
    const written = await service.writeProbeFile({ sampleText: '初始值' });

    // 1. External app edits owned probe file
    const tamperedPayload = { ...written.payload, sampleText: '被 TextEdit 修改' };
    fakeDir.files.set(PROBE_FILE_NAME, JSON.stringify(tamperedPayload));
    const readModified = await service.readProbeFile();
    expect(readModified.externallyModified).toBe(true);
    expect(readModified.modificationDetail).toContain('sampleText');

    // 2. Cloud-only / dataless file triggers NotReadableError
    const notReadable = new Error('File is cloud-only and not downloaded');
    notReadable.name = 'NotReadableError';
    fakeDir.setNextReadError(notReadable);
    await expect(service.readProbeFile()).rejects.toMatchObject({
      code: 'CLOUD_FILE_UNAVAILABLE',
    });

    // 3. Write stream error calls abort() and surfaces IO_ERROR
    fakeDir.setNextWriteError(new Error('Disk full'));
    await expect(service.writeProbeFile()).rejects.toBeInstanceOf(FileAccessSpikeError);
    expect(fakeDir.getAbortCount()).toBe(1);

    // 4. Read-back verification mismatch throws VERIFICATION_FAILED
    fakeDir.setCorruptReadBackText(JSON.stringify({ ...written.payload, sampleText: '坏数据' }));
    await expect(service.writeProbeFile({ sampleText: '期望数据' })).rejects.toMatchObject({
      code: 'VERIFICATION_FAILED',
    });

    // 5. Directory moved / renamed / deleted
    fakeDir.setDirectoryMissing(true);
    const status = await service.inspectDirectoryStatus();
    expect(status.hasHandle).toBe(true);
    expect(status.directoryAccessible).toBe(false);
    expect(status.canOperate).toBe(false);
    expect(status.errorCode).toBe('DIRECTORY_UNAVAILABLE');
  });

  it('supports cross-context probe execution for background and sidepanel contexts', async () => {
    const store = createMemoryHandleStore();
    const fakeDir = createFakeDirectoryHandle('Cross-Context-Dir', 'granted');
    await store.save(fakeDir.handle);

    const bgService = createProbeFileService({
      handleStore: store,
      context: 'background',
      getDirectoryPicker: () => null,
    });
    const bgWrite = await runContextProbe('write', 'background', { service: bgService });
    expect(bgWrite.ok).toBe(true);
    expect(bgWrite.writeResult?.payload.updatedByContext).toBe('background');

    const spService = createProbeFileService({
      handleStore: store,
      context: 'sidepanel',
    });
    const spRead = await runContextProbe('read', 'sidepanel', { service: spService });
    expect(spRead.ok).toBe(true);
    expect(spRead.readResult?.payload?.version).toBe(1);
    expect(spRead.readResult?.payload?.updatedByContext).toBe('background');
  });
});
