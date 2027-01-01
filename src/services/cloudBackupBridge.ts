import { t } from '@/i18n';
import { browser } from 'wxt/browser';
import { DROPBOX_STATE_KEY } from '@/repositories/cloudBackupKeys';
import {
  CloudBackupStateSchema,
  createDefaultCloudBackupState,
  type CloudBackupState,
} from '@/schemas/cloudBackup';

const CLOUD_BACKUP_CHANNEL_NAME = 'sidememo:cloud-backup-bridge';
const DEFAULT_FLUSH_DISCOVERY_WINDOW_MS = 100;
const DEFAULT_FLUSH_RESPONSE_TIMEOUT_MS = 8_000;

export type CloudBackupFlushResponse = { ok: true } | { ok: false; error: string };

type CloudBackupBridgeMessage =
  | { type: 'CLOUD_BACKUP_FLUSH_REQUEST'; requestId: string }
  | { type: 'CLOUD_BACKUP_FLUSH_ACK'; requestId: string; instanceId: string }
  | {
      type: 'CLOUD_BACKUP_FLUSH_RESULT';
      requestId: string;
      instanceId: string;
      response: CloudBackupFlushResponse;
    };

interface BridgeChannelAdapter {
  postMessage: (message: CloudBackupBridgeMessage) => void;
  subscribe: (listener: (message: CloudBackupBridgeMessage) => void) => () => void;
  close: () => void;
}

type FallbackListener = {
  id: symbol;
  handler: (message: CloudBackupBridgeMessage) => void;
};

const fallbackListeners = new Set<FallbackListener>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFlushResponse(value: unknown): value is CloudBackupFlushResponse {
  if (!isRecord(value) || typeof value.ok !== 'boolean') {
    return false;
  }
  if (value.ok === true) {
    return true;
  }
  return typeof value.error === 'string';
}

function isBridgeMessage(value: unknown): value is CloudBackupBridgeMessage {
  if (!isRecord(value) || typeof value.type !== 'string' || typeof value.requestId !== 'string') {
    return false;
  }
  switch (value.type) {
    case 'CLOUD_BACKUP_FLUSH_REQUEST':
      return true;
    case 'CLOUD_BACKUP_FLUSH_ACK':
      return typeof value.instanceId === 'string';
    case 'CLOUD_BACKUP_FLUSH_RESULT':
      return typeof value.instanceId === 'string' && isFlushResponse(value.response);
    default:
      return false;
  }
}

function createBridgeChannel(): BridgeChannelAdapter {
  if (typeof BroadcastChannel === 'function') {
    const channel = new BroadcastChannel(CLOUD_BACKUP_CHANNEL_NAME);
    const handlers = new Set<(message: CloudBackupBridgeMessage) => void>();

    const onMessage = (event: MessageEvent<unknown>) => {
      if (!isBridgeMessage(event.data)) {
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

  const selfId = Symbol('cloud-backup-bridge');
  const localHandlers = new Set<(message: CloudBackupBridgeMessage) => void>();
  const entry: FallbackListener = {
    id: selfId,
    handler: (message) => {
      for (const handler of localHandlers) {
        handler(message);
      }
    },
  };
  fallbackListeners.add(entry);

  return {
    postMessage(message) {
      for (const listener of fallbackListeners) {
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
      fallbackListeners.delete(entry);
      localHandlers.clear();
    },
  };
}

/**
 * Requests all open Side Panel instances to flush unsaved editor drafts to Chrome Storage
 * before executing a manual "Backup Now" or device takeover upload.
 */
export async function requestAllSidePanelsDraftFlush(options?: {
  discoveryWindowMs?: number;
  responseTimeoutMs?: number;
}): Promise<CloudBackupFlushResponse> {
  const discoveryWindowMs = options?.discoveryWindowMs ?? DEFAULT_FLUSH_DISCOVERY_WINDOW_MS;
  const responseTimeoutMs = options?.responseTimeoutMs ?? DEFAULT_FLUSH_RESPONSE_TIMEOUT_MS;
  const requestId = crypto.randomUUID();
  const channel = createBridgeChannel();

  const discoveredInstances = new Set<string>();
  const resultsByInstance = new Map<string, CloudBackupFlushResponse>();
  let firstFailure: string | null = null;
  let discoveryClosed = false;
  let settled = false;

  return new Promise<CloudBackupFlushResponse>((resolve) => {
    let discoveryTimer: ReturnType<typeof setTimeout> | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (outcome: CloudBackupFlushResponse) => {
      if (settled) {
        return;
      }
      settled = true;
      if (discoveryTimer !== null) {
        clearTimeout(discoveryTimer);
      }
      if (timeoutTimer !== null) {
        clearTimeout(timeoutTimer);
      }
      unsubscribe();
      channel.close();
      resolve(outcome);
    };

    const checkDone = () => {
      if (settled) {
        return;
      }
      if (firstFailure !== null) {
        finish({ ok: false, error: firstFailure });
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
        const res = resultsByInstance.get(instanceId);
        if (!res) {
          return;
        }
        if (!res.ok) {
          finish({ ok: false, error: res.error });
          return;
        }
      }
      finish({ ok: true });
    };

    const unsubscribe = channel.subscribe((message) => {
      if (settled || message.requestId !== requestId) {
        return;
      }
      if (message.type === 'CLOUD_BACKUP_FLUSH_ACK') {
        discoveredInstances.add(message.instanceId);
        return;
      }
      if (message.type === 'CLOUD_BACKUP_FLUSH_RESULT') {
        discoveredInstances.add(message.instanceId);
        resultsByInstance.set(message.instanceId, message.response);
        if (!message.response.ok && firstFailure === null) {
          firstFailure = message.response.error;
        }
        checkDone();
      }
    });

    channel.postMessage({
      type: 'CLOUD_BACKUP_FLUSH_REQUEST',
      requestId,
    });

    discoveryTimer = setTimeout(() => {
      discoveryTimer = null;
      discoveryClosed = true;
      checkDone();
    }, discoveryWindowMs);

    timeoutTimer = setTimeout(() => {
      timeoutTimer = null;
      if (!settled) {
        finish({
          ok: false,
          error: t('cloudBackup.msg.draftFlushTimeout'),
        });
      }
    }, discoveryWindowMs + responseTimeoutMs);
  });
}

/**
 * Registers a Side Panel instance to answer draft-flush requests from Options before manual backup.
 */
export function subscribeSidePanelDraftFlushRequests(
  onFlushRequest: () => Promise<CloudBackupFlushResponse>,
): () => void {
  const instanceId = crypto.randomUUID();
  const channel = createBridgeChannel();

  const unsubscribe = channel.subscribe((message) => {
    if (message.type !== 'CLOUD_BACKUP_FLUSH_REQUEST') {
      return;
    }

    channel.postMessage({
      type: 'CLOUD_BACKUP_FLUSH_ACK',
      requestId: message.requestId,
      instanceId,
    });

    void Promise.resolve()
      .then(() => onFlushRequest())
      .then((response) => {
        channel.postMessage({
          type: 'CLOUD_BACKUP_FLUSH_RESULT',
          requestId: message.requestId,
          instanceId,
          response,
        });
      })
      .catch((error: unknown) => {
        channel.postMessage({
          type: 'CLOUD_BACKUP_FLUSH_RESULT',
          requestId: message.requestId,
          instanceId,
          response: {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          },
        });
      });
  });

  return () => {
    unsubscribe();
    channel.close();
  };
}

/**
 * Subscribes to persisted CloudBackupState updates across Side Panel and Options via storage.onChanged.
 */
export function subscribeCloudBackupState(onChange: (state: CloudBackupState) => void): () => void {
  const handleStorageChanged = (
    changes: Record<string, { newValue?: unknown }>,
    areaName: string,
  ) => {
    if (areaName !== 'local') {
      return;
    }
    const stateChange = changes[DROPBOX_STATE_KEY];
    if (!stateChange) {
      return;
    }
    if (stateChange.newValue === undefined) {
      onChange(createDefaultCloudBackupState());
      return;
    }
    const parsed = CloudBackupStateSchema.safeParse(stateChange.newValue);
    if (parsed.success) {
      onChange(parsed.data);
    }
  };

  browser.storage?.onChanged?.addListener(handleStorageChanged);
  return () => {
    browser.storage?.onChanged?.removeListener(handleStorageChanged);
  };
}
