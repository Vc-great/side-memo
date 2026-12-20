import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createSpikeAutoWriteCoordinator } from '@/features/fileAccessSpike/autoWriteCoordinator';
import {
  PROBE_FILE_APP,
  PROBE_FILE_MAGIC,
  PROBE_FILE_PURPOSE,
  type DirectoryStatus,
  type ProbeWriteResult,
} from '@/features/fileAccessSpike/types';
import {
  SPIKE_PENDING_AUTO_WRITE_KEY,
  type ProbeFileService,
} from '@/features/fileAccessSpike/probeFileService';
import { chromeLocalStorageClient } from '@/repositories/storageClient';

function makeWriteResult(version: number, sampleText: string): ProbeWriteResult {
  return {
    operation: version === 1 ? 'created' : 'updated',
    verified: true,
    writtenAt: new Date().toISOString(),
    context: 'options',
    payload: {
      magic: PROBE_FILE_MAGIC,
      app: PROBE_FILE_APP,
      purpose: PROBE_FILE_PURPOSE,
      probeId: `probe-${version}`,
      timestamp: new Date().toISOString(),
      version,
      sampleText,
      updatedByContext: 'options',
    },
  };
}

function makeStatus(canOperate: boolean): DirectoryStatus {
  return {
    apiSupported: true,
    hasHandle: true,
    directoryName: 'AutoWrite-Test',
    readPermission: canOperate ? 'granted' : 'prompt',
    readWritePermission: canOperate ? 'granted' : 'prompt',
    directoryAccessible: canOperate ? true : null,
    canOperate,
    checkedAt: new Date().toISOString(),
    checkedInContext: 'options',
    errorCode: canOperate ? null : 'PERMISSION_REQUIRED',
    errorMessage: canOperate ? null : '需要重新授权',
  };
}

function createStubService(
  writeImpl: (sampleText?: string) => Promise<ProbeWriteResult>,
  canOperate = true,
): ProbeFileService {
  const operable = canOperate;
  return {
    context: 'options',
    isPickerSupported: () => true,
    loadSavedHandle: async () => null,
    pickDirectory: async () => {
      throw new Error('not used');
    },
    requestPermission: async () => makeStatus(operable),
    inspectDirectoryStatus: async () => makeStatus(operable),
    readProbeFile: async () => {
      throw new Error('not used');
    },
    writeProbeFile: async (opts) => writeImpl(opts?.sampleText),
    deleteProbeFile: async () => {
      throw new Error('not used');
    },
    unbindDirectory: async () => undefined,
  };
}

describe('fileAccessSpike autoWriteCoordinator (T1.5)', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('debounces rapid triggers over 5 seconds into a single verified write', async () => {
    const writes: string[] = [];
    const service = createStubService(async (sampleText) => {
      writes.push(sampleText ?? '');
      return makeWriteResult(writes.length, sampleText ?? '');
    });

    const coordinator = createSpikeAutoWriteCoordinator({
      probeService: service,
      storageClient: chromeLocalStorageClient,
      debounceMs: 5_000,
    });

    await coordinator.trigger('第一次触发');
    await vi.advanceTimersByTimeAsync(2_000);
    await coordinator.trigger('第二次触发');
    await vi.advanceTimersByTimeAsync(2_000);
    await coordinator.trigger('第三次触发');

    // Still inside debounce window after last trigger
    expect(writes).toHaveLength(0);
    expect(coordinator.getSnapshot().pendingTask?.triggerCount).toBe(3);

    await vi.advanceTimersByTimeAsync(5_000);

    expect(writes).toEqual(['第三次触发']);
    expect(coordinator.getSnapshot().pendingTask).toBeNull();
    expect(coordinator.getSnapshot().lastResult?.payload.version).toBe(1);
    expect(await chromeLocalStorageClient.get(SPIKE_PENDING_AUTO_WRITE_KEY)).toBeNull();

    coordinator.dispose();
  });

  it('serializes overlapping writes when a new trigger arrives during an in-flight write', async () => {
    let resolveFirst!: (result: ProbeWriteResult) => void;
    let activeConcurrency = 0;
    let maxConcurrency = 0;
    const completedTexts: string[] = [];

    const service = createStubService(async (sampleText) => {
      activeConcurrency += 1;
      maxConcurrency = Math.max(maxConcurrency, activeConcurrency);
      try {
        if (completedTexts.length === 0) {
          const result = await new Promise<ProbeWriteResult>((resolve) => {
            resolveFirst = resolve;
          });
          completedTexts.push(result.payload.sampleText);
          return result;
        }
        const second = makeWriteResult(2, sampleText ?? '');
        completedTexts.push(second.payload.sampleText);
        return second;
      } finally {
        activeConcurrency -= 1;
      }
    });

    const coordinator = createSpikeAutoWriteCoordinator({
      probeService: service,
      storageClient: chromeLocalStorageClient,
      debounceMs: 5_000,
    });

    await coordinator.trigger('批次一');
    const flushPromise = coordinator.flushNow();

    // Trigger while first write is still in flight
    await coordinator.trigger('批次二');
    expect(maxConcurrency).toBe(1);

    resolveFirst(makeWriteResult(1, '批次一'));
    await flushPromise;

    expect(maxConcurrency).toBe(1);
    expect(completedTexts).toEqual(['批次一', '批次二']);
    expect(coordinator.getSnapshot().pendingTask).toBeNull();

    coordinator.dispose();
  });

  it('persists pending task across page close and reconciles automatically on reopen when granted', async () => {
    const writes: string[] = [];
    const service = createStubService(async (sampleText) => {
      writes.push(sampleText ?? '');
      return makeWriteResult(writes.length, sampleText ?? '');
    }, true);

    const beforeClose = createSpikeAutoWriteCoordinator({
      probeService: service,
      storageClient: chromeLocalStorageClient,
      debounceMs: 5_000,
    });

    await beforeClose.trigger('关闭前未落盘任务');
    // Simulate closing the Options page after 1 second (before 5s debounce fires)
    await vi.advanceTimersByTimeAsync(1_000);
    beforeClose.dispose();
    expect(writes).toHaveLength(0);
    expect(await chromeLocalStorageClient.get(SPIKE_PENDING_AUTO_WRITE_KEY)).not.toBeNull();

    // Reopen Options page with a brand-new coordinator instance
    const afterReopen = createSpikeAutoWriteCoordinator({
      probeService: service,
      storageClient: chromeLocalStorageClient,
      debounceMs: 5_000,
    });

    const restored = await afterReopen.restorePendingTaskOnOpen();
    expect(restored.foundPending).toBe(true);
    expect(restored.reconciled).toBe(true);
    expect(writes).toEqual(['关闭前未落盘任务']);
    expect(afterReopen.getSnapshot().reconciledOnOpen).toBe(true);
    expect(await chromeLocalStorageClient.get(SPIKE_PENDING_AUTO_WRITE_KEY)).toBeNull();

    afterReopen.dispose();
  });

  it('retains failed pending task and surfaces error when permission is missing or write fails', async () => {
    const failingService = createStubService(async () => {
      throw new Error('Simulated write I/O error');
    }, true);

    const coordinator = createSpikeAutoWriteCoordinator({
      probeService: failingService,
      storageClient: chromeLocalStorageClient,
      debounceMs: 5_000,
    });

    await coordinator.trigger('写入失败场景');
    await coordinator.flushNow();

    expect(coordinator.getSnapshot().pendingTask?.status).toBe('failed');
    expect(coordinator.getSnapshot().lastError).toContain('Simulated write I/O error');
    coordinator.dispose();

    // Reopen when permission has dropped to prompt
    const promptService = createStubService(async () => makeWriteResult(1, 'unused'), false);
    const reopened = createSpikeAutoWriteCoordinator({
      probeService: promptService,
      storageClient: chromeLocalStorageClient,
      debounceMs: 5_000,
    });

    const restored = await reopened.restorePendingTaskOnOpen();
    expect(restored.foundPending).toBe(true);
    expect(restored.reconciled).toBe(false);
    expect(restored.error).toContain('重新授权');
    reopened.dispose();
  });
});
