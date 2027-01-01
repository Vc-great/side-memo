import { browser } from 'wxt/browser';
import { t } from '@/i18n';
import type { BackupImportMode } from '@/repositories/backupRepository';
import { IMPORT_LOCK_KEY, IMPORT_SYNC_KEY } from '@/repositories/notesStorageKeys';
import type { WorkspaceImportPrepareResponse, WorkspaceImportSyncMessage } from '@/types/messages';

const IMPORT_SYNC_CHANNEL_NAME = 'sidememo:workspace-import-sync';
const IMPORT_WEB_LOCK_NAME = 'sidememo:workspace-import-lock';

export const DEFAULT_IMPORT_HEARTBEAT_INTERVAL_MS = 4_000;
export const DEFAULT_IMPORT_LEASE_DURATION_MS = 15_000;
export const DEFAULT_PREPARE_DISCOVERY_WINDOW_MS = 120;
export const DEFAULT_PREPARE_RESPONSE_TIMEOUT_MS = 10_000;

export type WorkspaceImportLockPhase = 'preparing' | 'importing';

export interface WorkspaceImportLockRecord {
  importId: string;
  ownerId: string;
  mode: BackupImportMode;
  phase: WorkspaceImportLockPhase;
  startedAt: string;
  heartbeatAt: string;
  leaseDurationMs: number;
}

export interface ImportSyncMarker {
  importId: string;
  mode: BackupImportMode;
  completedAt: string;
}

export type ExclusiveImportFailureReason = 'CONCURRENT_IMPORT' | 'PREPARE_FAILED' | 'LOCK_FAILED';

export type ExclusiveImportOutcome<T> =
  | { ok: true; importId: string; value: T }
  | { ok: false; importId: string; reason: ExclusiveImportFailureReason; error: string };

export interface RunExclusiveWorkspaceImportOptions<T> {
  mode: BackupImportMode;
  execute: (importId: string) => Promise<T>;
  heartbeatIntervalMs?: number;
  leaseDurationMs?: number;
  discoveryWindowMs?: number;
  prepareTimeoutMs?: number;
}

export interface WorkspaceImportSyncHandlers {
  onPrepare: (importId: string, mode: BackupImportMode) => Promise<WorkspaceImportPrepareResponse>;
  onCompleted: (importId: string, mode: BackupImportMode) => Promise<unknown> | void;
  onAborted: (importId: string, requiresReload?: boolean) => Promise<unknown> | void;
  onLockObserved?: (lock: WorkspaceImportLockRecord | null) => void;
}

interface SyncChannelAdapter {
  postMessage: (message: WorkspaceImportSyncMessage) => void;
  subscribe: (listener: (message: WorkspaceImportSyncMessage) => void) => () => void;
  close: () => void;
}

type FallbackListener = {
  id: symbol;
  handler: (message: WorkspaceImportSyncMessage) => void;
};

const fallbackChannelListeners = new Set<FallbackListener>();
let activeLocalImportId: string | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBackupImportMode(value: unknown): value is BackupImportMode {
  return value === 'merge' || value === 'replace';
}

function isWorkspaceImportLockPhase(value: unknown): value is WorkspaceImportLockPhase {
  return value === 'preparing' || value === 'importing';
}

function isPrepareResponse(value: unknown): value is WorkspaceImportPrepareResponse {
  if (!isRecord(value) || typeof value.ok !== 'boolean') {
    return false;
  }
  if (value.ok === true) {
    return value.flushed === true;
  }
  return value.reason === 'FLUSH_FAILED' && typeof value.error === 'string';
}

function isWorkspaceImportSyncMessage(value: unknown): value is WorkspaceImportSyncMessage {
  if (!isRecord(value) || typeof value.type !== 'string' || typeof value.importId !== 'string') {
    return false;
  }
  switch (value.type) {
    case 'WORKSPACE_IMPORT_PREPARE':
    case 'WORKSPACE_IMPORT_COMPLETED':
      return isBackupImportMode(value.mode);
    case 'WORKSPACE_IMPORT_PREPARE_ACK':
      return typeof value.instanceId === 'string';
    case 'WORKSPACE_IMPORT_PREPARE_RESULT':
      return typeof value.instanceId === 'string' && isPrepareResponse(value.response);
    case 'WORKSPACE_IMPORT_ABORTED':
      return value.requiresReload === undefined || typeof value.requiresReload === 'boolean';
    default:
      return false;
  }
}

export function isWorkspaceImportLockRecord(value: unknown): value is WorkspaceImportLockRecord {
  return (
    isRecord(value) &&
    typeof value.importId === 'string' &&
    typeof value.ownerId === 'string' &&
    isBackupImportMode(value.mode) &&
    isWorkspaceImportLockPhase(value.phase) &&
    typeof value.startedAt === 'string' &&
    typeof value.heartbeatAt === 'string' &&
    typeof value.leaseDurationMs === 'number' &&
    Number.isFinite(value.leaseDurationMs) &&
    value.leaseDurationMs > 0
  );
}

export function isImportSyncMarker(value: unknown): value is ImportSyncMarker {
  return (
    isRecord(value) &&
    typeof value.importId === 'string' &&
    isBackupImportMode(value.mode) &&
    typeof value.completedAt === 'string'
  );
}

export function isImportLockFresh(
  lock: WorkspaceImportLockRecord,
  nowMs: number = Date.now(),
): boolean {
  const heartbeatMs = Date.parse(lock.heartbeatAt);
  if (Number.isNaN(heartbeatMs)) {
    return false;
  }
  return nowMs - heartbeatMs < lock.leaseDurationMs;
}

export async function readWorkspaceImportLock(): Promise<WorkspaceImportLockRecord | null> {
  if (!browser.storage?.local?.get) {
    return null;
  }
  try {
    const result = await browser.storage.local.get(IMPORT_LOCK_KEY);
    const raw = result[IMPORT_LOCK_KEY];
    return isWorkspaceImportLockRecord(raw) ? raw : null;
  } catch {
    return null;
  }
}

export async function readActiveWorkspaceImportLock(
  nowMs: number = Date.now(),
): Promise<WorkspaceImportLockRecord | null> {
  const lock = await readWorkspaceImportLock();
  if (!lock || !isImportLockFresh(lock, nowMs)) {
    return null;
  }
  return lock;
}

export async function readImportSyncMarker(): Promise<ImportSyncMarker | null> {
  if (!browser.storage?.local?.get) {
    return null;
  }
  try {
    const result = await browser.storage.local.get(IMPORT_SYNC_KEY);
    const raw = result[IMPORT_SYNC_KEY];
    return isImportSyncMarker(raw) ? raw : null;
  } catch {
    return null;
  }
}

function createSyncChannel(): SyncChannelAdapter {
  if (typeof BroadcastChannel === 'function') {
    const channel = new BroadcastChannel(IMPORT_SYNC_CHANNEL_NAME);
    const handlers = new Set<(message: WorkspaceImportSyncMessage) => void>();

    const onMessage = (event: MessageEvent<unknown>) => {
      if (!isWorkspaceImportSyncMessage(event.data)) {
        return;
      }
      for (const handler of handlers) {
        handler(event.data);
      }
    };

    channel.addEventListener('message', onMessage);

    return {
      postMessage(message) {
        channel.postMessage(message);
      },
      subscribe(listener) {
        handlers.add(listener);
        return () => {
          handlers.delete(listener);
        };
      },
      close() {
        channel.removeEventListener('message', onMessage);
        handlers.clear();
        channel.close();
      },
    };
  }

  const selfId = Symbol('sync-channel');
  const localHandlers = new Set<(message: WorkspaceImportSyncMessage) => void>();
  const entry: FallbackListener = {
    id: selfId,
    handler: (message) => {
      for (const handler of localHandlers) {
        handler(message);
      }
    },
  };
  fallbackChannelListeners.add(entry);

  return {
    postMessage(message) {
      for (const listener of fallbackChannelListeners) {
        if (listener.id !== selfId) {
          queueMicrotask(() => listener.handler(message));
        }
      }
    },
    subscribe(listener) {
      localHandlers.add(listener);
      return () => {
        localHandlers.delete(listener);
      };
    },
    close() {
      fallbackChannelListeners.delete(entry);
      localHandlers.clear();
    },
  };
}

async function withOptionalWebLock<T>(
  callback: () => Promise<T>,
  onUnavailable: () => T,
): Promise<T> {
  if (typeof navigator !== 'undefined' && typeof navigator.locks?.request === 'function') {
    return navigator.locks.request(IMPORT_WEB_LOCK_NAME, { ifAvailable: true }, async (lock) => {
      if (lock === null) {
        return onUnavailable();
      }
      return callback();
    });
  }
  return callback();
}

async function releaseOwnedImportLock(importId: string, ownerId: string): Promise<void> {
  if (!browser.storage?.local?.remove) {
    return;
  }
  try {
    const current = await readWorkspaceImportLock();
    if (current === null || (current.importId === importId && current.ownerId === ownerId)) {
      await browser.storage.local.remove(IMPORT_LOCK_KEY);
    }
  } catch (error: unknown) {
    console.warn('[SideMemo] 释放外部导入独占锁失败：', error);
  }
}

interface PrepareCollector {
  waitForAll: (params: {
    mode: BackupImportMode;
    discoveryWindowMs: number;
    prepareTimeoutMs: number;
  }) => Promise<{ ok: true } | { ok: false; error: string }>;
  dispose: () => void;
}

function createPrepareCollector(channel: SyncChannelAdapter, importId: string): PrepareCollector {
  const discoveredInstances = new Set<string>();
  const resultsByInstance = new Map<string, WorkspaceImportPrepareResponse>();
  let firstFailureError: string | null = null;
  let discoveryClosed = false;
  let settled = false;
  let discoveryTimer: ReturnType<typeof setTimeout> | null = null;
  let responseTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  let resolveWait: ((outcome: { ok: true } | { ok: false; error: string }) => void) | null = null;

  const cleanupTimers = () => {
    if (discoveryTimer !== null) {
      clearTimeout(discoveryTimer);
      discoveryTimer = null;
    }
    if (responseTimeoutTimer !== null) {
      clearTimeout(responseTimeoutTimer);
      responseTimeoutTimer = null;
    }
  };

  const finish = (outcome: { ok: true } | { ok: false; error: string }) => {
    if (settled) {
      return;
    }
    settled = true;
    cleanupTimers();
    unsubscribeChannel();
    resolveWait?.(outcome);
  };

  const checkCompletion = () => {
    if (settled || !resolveWait) {
      return;
    }
    if (firstFailureError !== null) {
      finish({ ok: false, error: firstFailureError });
      return;
    }
    if (!discoveryClosed) {
      return;
    }
    if (discoveredInstances.size === 0) {
      finish({ ok: true });
      return;
    }
    for (const instanceId of discoveredInstances) {
      const result = resultsByInstance.get(instanceId);
      if (!result) {
        return;
      }
      if (!result.ok) {
        finish({ ok: false, error: result.error });
        return;
      }
    }
    finish({ ok: true });
  };

  const unsubscribeChannel = channel.subscribe((message) => {
    if (settled || message.importId !== importId) {
      return;
    }
    if (message.type === 'WORKSPACE_IMPORT_PREPARE_ACK') {
      discoveredInstances.add(message.instanceId);
      return;
    }
    if (message.type === 'WORKSPACE_IMPORT_PREPARE_RESULT') {
      discoveredInstances.add(message.instanceId);
      resultsByInstance.set(message.instanceId, message.response);
      if (!message.response.ok && firstFailureError === null) {
        firstFailureError = message.response.error;
      }
      checkCompletion();
    }
  });

  return {
    waitForAll({ mode, discoveryWindowMs, prepareTimeoutMs }) {
      return new Promise<{ ok: true } | { ok: false; error: string }>((resolve) => {
        resolveWait = resolve;

        channel.postMessage({
          type: 'WORKSPACE_IMPORT_PREPARE',
          importId,
          mode,
        });

        if (firstFailureError !== null) {
          checkCompletion();
          return;
        }

        discoveryTimer = setTimeout(() => {
          discoveryTimer = null;
          discoveryClosed = true;
          checkCompletion();
        }, discoveryWindowMs);

        responseTimeoutTimer = setTimeout(() => {
          responseTimeoutTimer = null;
          if (!settled) {
            finish({
              ok: false,
              error: t('backup.sync.timeout'),
            });
          }
        }, discoveryWindowMs + prepareTimeoutMs);
      });
    },
    dispose() {
      settled = true;
      cleanupTimers();
      unsubscribeChannel();
    },
  };
}

/**
 * Runs a backup import (or interrupted replace recovery) under an exclusive cross-page lock:
 * 1. Prevents concurrent imports within the same page and across multiple Options pages.
 * 2. Publishes a storage-backed lease with periodic heartbeat so >15s imports never unlock early.
 * 3. Discovers and waits for ALL open Side Panel instances to flush drafts and lock writes.
 * 4. Notifies all open Side Panels on completion or abort and cleanly releases the lock.
 */
export async function runExclusiveWorkspaceImport<T>(
  options: RunExclusiveWorkspaceImportOptions<T>,
): Promise<ExclusiveImportOutcome<T>> {
  const importId = crypto.randomUUID();
  const ownerId = crypto.randomUUID();
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_IMPORT_HEARTBEAT_INTERVAL_MS;
  const leaseDurationMs = options.leaseDurationMs ?? DEFAULT_IMPORT_LEASE_DURATION_MS;
  const discoveryWindowMs = options.discoveryWindowMs ?? DEFAULT_PREPARE_DISCOVERY_WINDOW_MS;
  const prepareTimeoutMs = options.prepareTimeoutMs ?? DEFAULT_PREPARE_RESPONSE_TIMEOUT_MS;

  if (activeLocalImportId !== null) {
    return {
      ok: false,
      importId,
      reason: 'CONCURRENT_IMPORT',
      error: t('backup.sync.concurrent'),
    };
  }

  activeLocalImportId = importId;

  try {
    return await withOptionalWebLock<ExclusiveImportOutcome<T>>(
      async () => {
        const existingLock = await readActiveWorkspaceImportLock();
        if (existingLock !== null) {
          return {
            ok: false,
            importId,
            reason: 'CONCURRENT_IMPORT',
            error: t('backup.sync.concurrent'),
          };
        }

        const channel = createSyncChannel();
        const prepareCollector = createPrepareCollector(channel, importId);

        const startedAt = new Date().toISOString();
        let currentLock: WorkspaceImportLockRecord = {
          importId,
          ownerId,
          mode: options.mode,
          phase: 'preparing',
          startedAt,
          heartbeatAt: startedAt,
          leaseDurationMs,
        };

        if (browser.storage?.local?.set) {
          try {
            await browser.storage.local.set({ [IMPORT_LOCK_KEY]: currentLock });
            const verified = await readWorkspaceImportLock();
            if (!verified || verified.importId !== importId || verified.ownerId !== ownerId) {
              prepareCollector.dispose();
              channel.close();
              return {
                ok: false,
                importId,
                reason: 'CONCURRENT_IMPORT',
                error: t('backup.sync.concurrent'),
              };
            }
          } catch (error: unknown) {
            prepareCollector.dispose();
            channel.close();
            const detail = error instanceof Error ? error.message : String(error);
            return {
              ok: false,
              importId,
              reason: 'LOCK_FAILED',
              error: t('backup.sync.lockFailed', [detail]),
            };
          }
        }

        let lockHeld = true;
        let heartbeatTimer: ReturnType<typeof setInterval> | null = setInterval(() => {
          if (!lockHeld || !browser.storage?.local?.set) {
            return;
          }
          currentLock = {
            ...currentLock,
            heartbeatAt: new Date().toISOString(),
          };
          void browser.storage.local.set({ [IMPORT_LOCK_KEY]: currentLock }).catch((err) => {
            console.warn('[SideMemo] 续期导入锁心跳失败：', err);
          });
        }, heartbeatIntervalMs);

        const stopHeartbeat = () => {
          lockHeld = false;
          if (heartbeatTimer !== null) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
          }
        };

        try {
          const prepareOutcome = await prepareCollector.waitForAll({
            mode: options.mode,
            discoveryWindowMs,
            prepareTimeoutMs,
          });

          if (!prepareOutcome.ok) {
            channel.postMessage({
              type: 'WORKSPACE_IMPORT_ABORTED',
              importId,
              requiresReload: false,
            });
            return {
              ok: false,
              importId,
              reason: 'PREPARE_FAILED',
              error: prepareOutcome.error,
            };
          }

          currentLock = {
            ...currentLock,
            phase: 'importing',
            heartbeatAt: new Date().toISOString(),
          };
          if (browser.storage?.local?.set) {
            await browser.storage.local.set({ [IMPORT_LOCK_KEY]: currentLock });
          }

          let value: T;
          try {
            value = await options.execute(importId);
          } catch (executeError: unknown) {
            channel.postMessage({
              type: 'WORKSPACE_IMPORT_ABORTED',
              importId,
              requiresReload: true,
            });
            throw executeError;
          }

          const marker: ImportSyncMarker = {
            importId,
            mode: options.mode,
            completedAt: new Date().toISOString(),
          };
          if (browser.storage?.local?.set) {
            try {
              await browser.storage.local.set({ [IMPORT_SYNC_KEY]: marker });
            } catch (error: unknown) {
              console.warn('[SideMemo] 写入跨页面导入同步标记失败：', error);
            }
          }

          channel.postMessage({
            type: 'WORKSPACE_IMPORT_COMPLETED',
            importId,
            mode: options.mode,
          });

          return {
            ok: true,
            importId,
            value,
          };
        } finally {
          prepareCollector.dispose();
          stopHeartbeat();
          await releaseOwnedImportLock(importId, ownerId);
          channel.close();
        }
      },
      () => ({
        ok: false,
        importId,
        reason: 'CONCURRENT_IMPORT',
        error: t('backup.sync.concurrent'),
      }),
    );
  } finally {
    if (activeLocalImportId === importId) {
      activeLocalImportId = null;
    }
  }
}

/**
 * Subscribes a Side Panel instance to external backup import lifecycle events across all tabs/windows.
 */
export function subscribeWorkspaceImportSync(handlers: WorkspaceImportSyncHandlers): () => void {
  const instanceId = crypto.randomUUID();
  const channel = createSyncChannel();
  const preparedImportIds = new Set<string>();
  const completedImportIds = new Set<string>();
  const abortedImportIds = new Set<string>();

  const rememberBounded = (set: Set<string>, key: string) => {
    set.add(key);
    if (set.size > 32) {
      const oldest = set.values().next().value;
      if (oldest !== undefined) {
        set.delete(oldest);
      }
    }
  };

  const triggerPrepareOnce = (importId: string, mode: BackupImportMode) => {
    if (preparedImportIds.has(importId)) {
      return;
    }
    rememberBounded(preparedImportIds, importId);

    // Immediately ACK discovery before awaiting async disk flush so Options waits for ALL instances.
    channel.postMessage({
      type: 'WORKSPACE_IMPORT_PREPARE_ACK',
      importId,
      instanceId,
    });

    void Promise.resolve()
      .then(() => handlers.onPrepare(importId, mode))
      .then((response) => {
        channel.postMessage({
          type: 'WORKSPACE_IMPORT_PREPARE_RESULT',
          importId,
          instanceId,
          response,
        });
      })
      .catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        channel.postMessage({
          type: 'WORKSPACE_IMPORT_PREPARE_RESULT',
          importId,
          instanceId,
          response: {
            ok: false,
            reason: 'FLUSH_FAILED',
            error: detail,
          },
        });
      });
  };

  const triggerCompletedOnce = (importId: string, mode: BackupImportMode) => {
    if (completedImportIds.has(importId)) {
      return;
    }
    rememberBounded(completedImportIds, importId);
    void handlers.onCompleted(importId, mode);
  };

  const triggerAbortedOnce = (importId: string, requiresReload?: boolean) => {
    if (abortedImportIds.has(importId) || completedImportIds.has(importId)) {
      return;
    }
    rememberBounded(abortedImportIds, importId);
    void handlers.onAborted(importId, requiresReload);
  };

  const unsubscribeChannel = channel.subscribe((message) => {
    switch (message.type) {
      case 'WORKSPACE_IMPORT_PREPARE': {
        triggerPrepareOnce(message.importId, message.mode);
        break;
      }
      case 'WORKSPACE_IMPORT_COMPLETED': {
        triggerCompletedOnce(message.importId, message.mode);
        break;
      }
      case 'WORKSPACE_IMPORT_ABORTED': {
        triggerAbortedOnce(message.importId, message.requiresReload);
        break;
      }
      default:
        break;
    }
  });

  const handleStorageChanged = (
    changes: Record<string, { newValue?: unknown }>,
    areaName: string,
  ) => {
    if (areaName !== 'local') {
      return;
    }

    const lockChange = changes[IMPORT_LOCK_KEY];
    if (lockChange) {
      if (isWorkspaceImportLockRecord(lockChange.newValue)) {
        const lock = lockChange.newValue;
        handlers.onLockObserved?.(isImportLockFresh(lock) ? lock : null);
        if (lock.phase === 'preparing' && isImportLockFresh(lock)) {
          triggerPrepareOnce(lock.importId, lock.mode);
        }
      } else {
        handlers.onLockObserved?.(null);
      }
    }

    const syncChange = changes[IMPORT_SYNC_KEY];
    if (syncChange && isImportSyncMarker(syncChange.newValue)) {
      triggerCompletedOnce(syncChange.newValue.importId, syncChange.newValue.mode);
    }
  };

  browser.storage?.onChanged?.addListener(handleStorageChanged);

  return () => {
    unsubscribeChannel();
    channel.close();
    browser.storage?.onChanged?.removeListener(handleStorageChanged);
  };
}

/**
 * Observes the shared exclusive import lock state (used by Options pages to show concurrent import state).
 */
export function subscribeImportLockState(
  onChange: (activeLock: WorkspaceImportLockRecord | null) => void,
): () => void {
  const handleStorageChanged = (
    changes: Record<string, { newValue?: unknown }>,
    areaName: string,
  ) => {
    if (areaName !== 'local') {
      return;
    }
    const lockChange = changes[IMPORT_LOCK_KEY];
    if (!lockChange) {
      return;
    }
    if (
      isWorkspaceImportLockRecord(lockChange.newValue) &&
      isImportLockFresh(lockChange.newValue)
    ) {
      onChange(lockChange.newValue);
    } else {
      onChange(null);
    }
  };

  browser.storage?.onChanged?.addListener(handleStorageChanged);
  return () => {
    browser.storage?.onChanged?.removeListener(handleStorageChanged);
  };
}
