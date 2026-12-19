import { browser } from 'wxt/browser';
import type { BackupImportMode } from '@/repositories/backupRepository';
import { IMPORT_SYNC_KEY } from '@/repositories/notesStorageKeys';
import type { WorkspaceImportPrepareResponse, WorkspaceImportSyncMessage } from '@/types/messages';

interface ImportSyncMarker {
  importId: string;
  mode: BackupImportMode;
  completedAt: string;
}

export interface PrepareImportCoordinationResult {
  ok: boolean;
  hadOpenWorkspace: boolean;
  error?: string;
}

export interface WorkspaceImportSyncHandlers {
  onPrepare: (importId: string, mode: BackupImportMode) => Promise<WorkspaceImportPrepareResponse>;
  onCompleted: (importId: string, mode: BackupImportMode) => Promise<void> | void;
  onAborted: (importId: string) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBackupImportMode(value: unknown): value is BackupImportMode {
  return value === 'merge' || value === 'replace';
}

function isWorkspaceImportSyncMessage(value: unknown): value is WorkspaceImportSyncMessage {
  if (!isRecord(value) || typeof value.type !== 'string' || typeof value.importId !== 'string') {
    return false;
  }
  if (value.type === 'WORKSPACE_IMPORT_ABORTED') {
    return true;
  }
  if (
    (value.type === 'WORKSPACE_IMPORT_PREPARE' || value.type === 'WORKSPACE_IMPORT_COMPLETED') &&
    isBackupImportMode(value.mode)
  ) {
    return true;
  }
  return false;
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

function isImportSyncMarker(value: unknown): value is ImportSyncMarker {
  return (
    isRecord(value) &&
    typeof value.importId === 'string' &&
    isBackupImportMode(value.mode) &&
    typeof value.completedAt === 'string'
  );
}

function isNoReceiverError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes('Receiving end does not exist') ||
    message.includes('Could not establish connection') ||
    message.includes('message port closed') ||
    message.includes('No listeners available')
  );
}

/**
 * Coordinates with any open Side Panel before starting an Options backup import:
 * flushes unsaved drafts and pauses autosave writes during the import window.
 */
export async function prepareOpenWorkspacesForImport(
  importId: string,
  mode: BackupImportMode,
): Promise<PrepareImportCoordinationResult> {
  if (!browser.runtime?.sendMessage) {
    return { ok: true, hadOpenWorkspace: false };
  }

  try {
    const response: unknown = await browser.runtime.sendMessage({
      type: 'WORKSPACE_IMPORT_PREPARE',
      importId,
      mode,
    } satisfies WorkspaceImportSyncMessage);

    if (response === undefined) {
      return { ok: true, hadOpenWorkspace: false };
    }

    if (isPrepareResponse(response)) {
      if (response.ok) {
        return { ok: true, hadOpenWorkspace: true };
      }
      return {
        ok: false,
        hadOpenWorkspace: true,
        error: response.error,
      };
    }

    return { ok: true, hadOpenWorkspace: false };
  } catch (error: unknown) {
    if (isNoReceiverError(error)) {
      return { ok: true, hadOpenWorkspace: false };
    }
    const detail = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      hadOpenWorkspace: true,
      error: `无法与侧边栏同步未保存草稿：${detail}`,
    };
  }
}

/**
 * Notifies all open Side Panels that a backup import succeeded so they unlock and reload cleanly.
 * Also updates an isolated storage sync marker so multiple open panels reliably refresh.
 */
export async function notifyWorkspaceImportCompleted(
  importId: string,
  mode: BackupImportMode,
): Promise<void> {
  const marker: ImportSyncMarker = {
    importId,
    mode,
    completedAt: new Date().toISOString(),
  };

  if (browser.storage?.local?.set) {
    try {
      await browser.storage.local.set({ [IMPORT_SYNC_KEY]: marker });
    } catch (error: unknown) {
      console.warn('[SideMemo] 写入跨页面导入同步标记失败：', error);
    }
  }

  if (browser.runtime?.sendMessage) {
    try {
      await browser.runtime.sendMessage({
        type: 'WORKSPACE_IMPORT_COMPLETED',
        importId,
        mode,
      } satisfies WorkspaceImportSyncMessage);
    } catch (error: unknown) {
      if (!isNoReceiverError(error)) {
        console.warn('[SideMemo] 广播导入完成消息失败：', error);
      }
    }
  }
}

/**
 * Notifies open Side Panels that a prepared import was aborted or failed so they resume normal editing.
 */
export async function notifyWorkspaceImportAborted(importId: string): Promise<void> {
  if (!browser.runtime?.sendMessage) {
    return;
  }

  try {
    await browser.runtime.sendMessage({
      type: 'WORKSPACE_IMPORT_ABORTED',
      importId,
    } satisfies WorkspaceImportSyncMessage);
  } catch (error: unknown) {
    if (!isNoReceiverError(error)) {
      console.warn('[SideMemo] 广播导入取消消息失败：', error);
    }
  }
}

/**
 * Subscribes a Side Panel instance to external backup import lifecycle events.
 */
export function subscribeWorkspaceImportSync(handlers: WorkspaceImportSyncHandlers): () => void {
  const handledCompletedImportIds = new Set<string>();

  const triggerCompletedOnce = (importId: string, mode: BackupImportMode) => {
    if (handledCompletedImportIds.has(importId)) {
      return;
    }
    handledCompletedImportIds.add(importId);
    if (handledCompletedImportIds.size > 32) {
      const oldest = handledCompletedImportIds.values().next().value;
      if (oldest !== undefined) {
        handledCompletedImportIds.delete(oldest);
      }
    }
    void handlers.onCompleted(importId, mode);
  };

  const handleRuntimeMessage = (
    message: unknown,
    _sender: unknown,
    sendResponse: (response?: unknown) => void,
  ): boolean | undefined => {
    if (!isWorkspaceImportSyncMessage(message)) {
      return undefined;
    }

    switch (message.type) {
      case 'WORKSPACE_IMPORT_PREPARE': {
        void handlers
          .onPrepare(message.importId, message.mode)
          .then((response) => sendResponse(response))
          .catch((error: unknown) => {
            const detail = error instanceof Error ? error.message : String(error);
            sendResponse({
              ok: false,
              reason: 'FLUSH_FAILED',
              error: detail,
            } satisfies WorkspaceImportPrepareResponse);
          });
        return true;
      }
      case 'WORKSPACE_IMPORT_COMPLETED': {
        triggerCompletedOnce(message.importId, message.mode);
        return undefined;
      }
      case 'WORKSPACE_IMPORT_ABORTED': {
        handlers.onAborted(message.importId);
        return undefined;
      }
    }
  };

  const handleStorageChanged = (
    changes: Record<string, { newValue?: unknown }>,
    areaName: string,
  ) => {
    if (areaName !== 'local') {
      return;
    }
    const syncChange = changes[IMPORT_SYNC_KEY];
    if (!syncChange || !isImportSyncMarker(syncChange.newValue)) {
      return;
    }
    triggerCompletedOnce(syncChange.newValue.importId, syncChange.newValue.mode);
  };

  browser.runtime?.onMessage?.addListener(handleRuntimeMessage);
  browser.storage?.onChanged?.addListener(handleStorageChanged);

  return () => {
    browser.runtime?.onMessage?.removeListener(handleRuntimeMessage);
    browser.storage?.onChanged?.removeListener(handleStorageChanged);
  };
}
