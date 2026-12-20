import { chromeLocalStorageClient } from '@/repositories/storageClient';
import type { StorageClient } from '@/types/storage';
import {
  classifyFileAccessError,
  probeFileService,
  SPIKE_PENDING_AUTO_WRITE_KEY,
  type ProbeFileService,
} from './probeFileService';
import type { PendingAutoWriteTask, ProbeWriteResult } from './types';

export const SPIKE_AUTO_WRITE_DEBOUNCE_MS = 5_000;

export interface AutoWriteCoordinatorSnapshot {
  pendingTask: PendingAutoWriteTask | null;
  isWriting: boolean;
  lastResult: ProbeWriteResult | null;
  lastError: string | null;
  reconciledOnOpen: boolean;
}

export interface AutoWriteCoordinatorOptions {
  probeService?: ProbeFileService;
  storageClient?: StorageClient;
  debounceMs?: number;
  onStateChange?: (snapshot: AutoWriteCoordinatorSnapshot) => void;
}

export interface SpikeAutoWriteCoordinator {
  getSnapshot(): AutoWriteCoordinatorSnapshot;
  trigger(sampleText?: string): Promise<PendingAutoWriteTask>;
  flushNow(): Promise<ProbeWriteResult | null>;
  restorePendingTaskOnOpen(): Promise<{
    foundPending: boolean;
    reconciled: boolean;
    result: ProbeWriteResult | null;
    error: string | null;
  }>;
  clearPendingTask(): Promise<void>;
  dispose(): void;
}

function isPendingAutoWriteTask(value: unknown): value is PendingAutoWriteTask {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.taskId === 'string' &&
    candidate.taskId.length > 0 &&
    typeof candidate.triggerCount === 'number' &&
    Number.isInteger(candidate.triggerCount) &&
    candidate.triggerCount >= 1 &&
    typeof candidate.sampleText === 'string' &&
    typeof candidate.requestedAt === 'string' &&
    typeof candidate.debounceMs === 'number' &&
    (candidate.status === 'pending' ||
      candidate.status === 'writing' ||
      candidate.status === 'failed') &&
    (typeof candidate.lastError === 'string' || candidate.lastError === null)
  );
}

function generateTaskId(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  return `autowrite-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Isolated T1.5 auto-write PoC coordinator.
 * Implements 5s debouncing, strictly serial file writes, read-back verification,
 * failure reporting, and Chrome Storage persistence so pending tasks survive
 * page close and can be reconciled on reopen.
 */
export function createSpikeAutoWriteCoordinator(
  options: AutoWriteCoordinatorOptions = {},
): SpikeAutoWriteCoordinator {
  const service = options.probeService ?? probeFileService;
  const storageClient = options.storageClient ?? chromeLocalStorageClient;
  const debounceMs = options.debounceMs ?? SPIKE_AUTO_WRITE_DEBOUNCE_MS;
  const onStateChange = options.onStateChange;

  let pendingTask: PendingAutoWriteTask | null = null;
  let isWriting = false;
  let lastResult: ProbeWriteResult | null = null;
  let lastError: string | null = null;
  let reconciledOnOpen = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let activeRunPromise: Promise<ProbeWriteResult | null> | null = null;
  let hasQueuedFollowUp = false;
  let disposed = false;

  function emitSnapshot(): void {
    onStateChange?.({
      pendingTask: pendingTask ? { ...pendingTask } : null,
      isWriting,
      lastResult,
      lastError,
      reconciledOnOpen,
    });
  }

  function clearTimer(): void {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  async function persistPendingTask(task: PendingAutoWriteTask | null): Promise<void> {
    if (task === null) {
      await storageClient.remove(SPIKE_PENDING_AUTO_WRITE_KEY);
      return;
    }
    await storageClient.set(SPIKE_PENDING_AUTO_WRITE_KEY, task);
  }

  async function executeSerialWrite(isReconcile = false): Promise<ProbeWriteResult | null> {
    if (activeRunPromise) {
      hasQueuedFollowUp = true;
      return activeRunPromise;
    }

    const run = async (): Promise<ProbeWriteResult | null> => {
      let latestResult: ProbeWriteResult | null = null;

      while (pendingTask && !disposed) {
        const snapshotTask: PendingAutoWriteTask = {
          ...pendingTask,
          status: 'writing',
          lastError: null,
        };
        const executingTaskId = snapshotTask.taskId;
        const executingTriggerCount = snapshotTask.triggerCount;

        pendingTask = snapshotTask;
        isWriting = true;
        lastError = null;
        hasQueuedFollowUp = false;
        emitSnapshot();

        try {
          await persistPendingTask(snapshotTask);
          const result = await service.writeProbeFile({
            sampleText: snapshotTask.sampleText,
          });
          latestResult = result;
          lastResult = result;
          lastError = null;
          if (isReconcile) {
            reconciledOnOpen = true;
          }

          const superseded =
            pendingTask !== null &&
            (pendingTask.taskId !== executingTaskId ||
              pendingTask.triggerCount !== executingTriggerCount);

          if (!superseded) {
            pendingTask = null;
            await persistPendingTask(null);
          }
        } catch (error: unknown) {
          const classified = classifyFileAccessError(error, '模拟自动写入失败');
          lastError = classified.message;
          const failedTask: PendingAutoWriteTask = {
            ...(pendingTask ?? snapshotTask),
            status: 'failed',
            lastError: classified.message,
          };
          pendingTask = failedTask;
          await persistPendingTask(failedTask).catch(() => undefined);
          isWriting = false;
          emitSnapshot();
          return latestResult;
        } finally {
          isWriting = false;
        }

        emitSnapshot();

        if (!hasQueuedFollowUp || !pendingTask) {
          break;
        }
      }

      return latestResult;
    };

    activeRunPromise = run().finally(() => {
      activeRunPromise = null;
    });

    return activeRunPromise;
  }

  function scheduleTimer(): void {
    clearTimer();
    if (disposed) {
      return;
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void executeSerialWrite(false);
    }, debounceMs);
  }

  return {
    getSnapshot(): AutoWriteCoordinatorSnapshot {
      return {
        pendingTask: pendingTask ? { ...pendingTask } : null,
        isWriting,
        lastResult,
        lastError,
        reconciledOnOpen,
      };
    },

    async trigger(sampleText?: string): Promise<PendingAutoWriteTask> {
      const nextCount = (pendingTask?.triggerCount ?? 0) + 1;
      const now = new Date().toISOString();
      const nextTask: PendingAutoWriteTask = {
        taskId: pendingTask?.taskId ?? generateTaskId(),
        triggerCount: nextCount,
        sampleText:
          sampleText ??
          `模拟自动写入（防抖 ${debounceMs / 1000}s，累计合并触发 ${nextCount} 次，请求时间 ${now}）`,
        requestedAt: now,
        debounceMs,
        status: 'pending',
        lastError: null,
      };

      pendingTask = nextTask;
      lastError = null;
      reconciledOnOpen = false;
      await persistPendingTask(nextTask);
      emitSnapshot();

      if (isWriting) {
        // Queue one serial follow-up write after current in-flight write completes.
        hasQueuedFollowUp = true;
        clearTimer();
      } else {
        scheduleTimer();
      }

      return { ...nextTask };
    },

    async flushNow(): Promise<ProbeWriteResult | null> {
      clearTimer();
      if (!pendingTask) {
        return null;
      }
      return executeSerialWrite(false);
    },

    async restorePendingTaskOnOpen(): Promise<{
      foundPending: boolean;
      reconciled: boolean;
      result: ProbeWriteResult | null;
      error: string | null;
    }> {
      const raw = await storageClient.get<unknown>(SPIKE_PENDING_AUTO_WRITE_KEY);
      if (!isPendingAutoWriteTask(raw)) {
        return { foundPending: false, reconciled: false, result: null, error: null };
      }

      pendingTask = raw;
      lastError = raw.lastError;
      emitSnapshot();

      const status = await service.inspectDirectoryStatus();
      if (!status.canOperate) {
        const message =
          status.errorMessage ??
          '检测到页面关闭前遗留的待执行模拟写入任务，但当前目录尚未具备有效读写权限，请重新授权后补做。';
        const awaitingTask: PendingAutoWriteTask = {
          ...raw,
          status: 'failed',
          lastError: message,
        };
        pendingTask = awaitingTask;
        lastError = message;
        await persistPendingTask(awaitingTask);
        emitSnapshot();
        return { foundPending: true, reconciled: false, result: null, error: message };
      }

      if (raw.status === 'pending' || raw.status === 'writing') {
        const result = await executeSerialWrite(true);
        return {
          foundPending: true,
          reconciled: result !== null,
          result,
          error: result === null ? lastError : null,
        };
      }

      return {
        foundPending: true,
        reconciled: false,
        result: null,
        error: raw.lastError,
      };
    },

    async clearPendingTask(): Promise<void> {
      clearTimer();
      hasQueuedFollowUp = false;
      pendingTask = null;
      lastError = null;
      reconciledOnOpen = false;
      await persistPendingTask(null);
      emitSnapshot();
    },

    dispose(): void {
      // Intentionally do NOT remove the persisted pending task from storage so
      // closing the page before debounce expires allows reopen reconciliation.
      disposed = true;
      clearTimer();
    },
  };
}
