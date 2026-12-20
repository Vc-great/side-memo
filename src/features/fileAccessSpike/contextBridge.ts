import { browser } from 'wxt/browser';
import { getSpikeContextCapabilities, runContextProbe } from './probeFileService';
import type { ContextProbeAction, ContextProbeResult } from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isContextProbeAction(value: unknown): value is ContextProbeAction {
  return value === 'inspect' || value === 'read' || value === 'write' || value === 'delete';
}

function isContextProbeResult(value: unknown): value is ContextProbeResult {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.ok === 'boolean' &&
    (value.context === 'options' ||
      value.context === 'sidepanel' ||
      value.context === 'background') &&
    isContextProbeAction(value.action) &&
    isRecord(value.capabilities)
  );
}

export async function probeBackgroundContext(
  action: ContextProbeAction,
  sampleText?: string,
): Promise<ContextProbeResult> {
  try {
    const response: unknown = await browser.runtime.sendMessage({
      type: 'FILE_ACCESS_SPIKE_BG_PROBE',
      action,
      sampleText,
    });
    if (isContextProbeResult(response)) {
      return response;
    }
    return {
      ok: false,
      context: 'background',
      action,
      capabilities: {
        hasIndexedDB: false,
        hasShowDirectoryPicker: false,
        hasFileSystemDirectoryHandle: false,
      },
      status: null,
      error: 'Background Service Worker 返回了非预期响应格式。',
    };
  } catch (error: unknown) {
    return {
      ok: false,
      context: 'background',
      action,
      capabilities: {
        hasIndexedDB: false,
        hasShowDirectoryPicker: false,
        hasFileSystemDirectoryHandle: false,
      },
      status: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function probeSidePanelContext(
  action: ContextProbeAction,
  sampleText?: string,
): Promise<ContextProbeResult> {
  try {
    const response: unknown = await browser.runtime.sendMessage({
      type: 'FILE_ACCESS_SPIKE_SIDEPANEL_PROBE',
      action,
      sampleText,
    });
    if (isContextProbeResult(response)) {
      return response;
    }
    return {
      ok: false,
      context: 'sidepanel',
      action,
      capabilities: getSpikeContextCapabilities(),
      status: null,
      error: 'Side Panel 未返回有效响应（请确认侧边栏页面当前已打开）。',
    };
  } catch (error: unknown) {
    const raw = error instanceof Error ? error.message : String(error);
    const closedHint =
      raw.includes('Receiving end does not exist') || raw.includes('message port closed')
        ? 'Side Panel 当前未打开，请先打开 SideMemo 侧边栏后再执行跨上下文检测。'
        : raw;
    return {
      ok: false,
      context: 'sidepanel',
      action,
      capabilities: {
        hasIndexedDB: false,
        hasShowDirectoryPicker: false,
        hasFileSystemDirectoryHandle: false,
      },
      status: null,
      error: closedHint,
    };
  }
}

/**
 * Registers a non-visual runtime message handler inside the Side Panel entrypoint
 * strictly for Phase 2B T1 cross-context verification (T1.4 / M04).
 * Does not render any UI inside Side Panel and does not touch formal note flows.
 */
export function registerSidePanelSpikeProbeListener(): () => void {
  if (!browser.runtime?.onMessage) {
    return () => undefined;
  }

  const listener = (
    message: unknown,
    _sender: unknown,
    sendResponse: (response?: unknown) => void,
  ): true | undefined => {
    if (
      !isRecord(message) ||
      message.type !== 'FILE_ACCESS_SPIKE_SIDEPANEL_PROBE' ||
      !isContextProbeAction(message.action)
    ) {
      return undefined;
    }

    const action = message.action;
    const sampleText = typeof message.sampleText === 'string' ? message.sampleText : undefined;
    void runContextProbe(action, 'sidepanel', { sampleText })
      .then((result) => sendResponse(result))
      .catch((error: unknown) => {
        sendResponse({
          ok: false,
          context: 'sidepanel',
          action,
          capabilities: getSpikeContextCapabilities(),
          status: null,
          error: error instanceof Error ? error.message : String(error),
        } satisfies ContextProbeResult);
      });

    return true;
  };

  browser.runtime.onMessage.addListener(listener);
  return () => {
    browser.runtime.onMessage.removeListener(listener);
  };
}
