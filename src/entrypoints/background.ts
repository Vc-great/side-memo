import { browser } from 'wxt/browser';
import { runContextProbe } from '@/features/fileAccessSpike/probeFileService';
import type { ContextProbeAction } from '@/features/fileAccessSpike/types';
import { storageProbeRepository } from '@/repositories/storageProbeRepository';
import type { RuntimeRequest, RuntimeResponse } from '@/types/messages';

function isContextProbeAction(value: unknown): value is ContextProbeAction {
  return value === 'inspect' || value === 'read' || value === 'write' || value === 'delete';
}

function isRuntimeRequest(message: unknown): message is RuntimeRequest {
  if (typeof message !== 'object' || message === null || !('type' in message)) {
    return false;
  }
  const candidate = message as { type: unknown; action?: unknown };
  if (candidate.type === 'PING_BACKGROUND' || candidate.type === 'READ_STORAGE_PROBE') {
    return true;
  }
  return candidate.type === 'FILE_ACCESS_SPIKE_BG_PROBE' && isContextProbeAction(candidate.action);
}

async function configureSidePanelBehavior(): Promise<void> {
  if (!browser.sidePanel?.setPanelBehavior) {
    return;
  }
  try {
    await browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (error) {
    console.error('[SideMemo] Failed to configure side panel behavior:', error);
  }
}

async function getOpenPanelOnActionClick(): Promise<boolean | null> {
  if (!browser.sidePanel?.getPanelBehavior) {
    return null;
  }
  try {
    const behavior = await browser.sidePanel.getPanelBehavior();
    return typeof behavior.openPanelOnActionClick === 'boolean'
      ? behavior.openPanelOnActionClick
      : null;
  } catch {
    return null;
  }
}

async function handleRuntimeRequest(request: RuntimeRequest): Promise<RuntimeResponse> {
  switch (request.type) {
    case 'PING_BACKGROUND': {
      const manifest = browser.runtime.getManifest();
      const openPanelOnActionClick = await getOpenPanelOnActionClick();
      return {
        ok: true,
        swActive: true,
        version: manifest.version,
        timestamp: new Date().toISOString(),
        openPanelOnActionClick,
      };
    }
    case 'READ_STORAGE_PROBE': {
      const [record, namespaceKeyCount] = await Promise.all([
        storageProbeRepository.read(),
        storageProbeRepository.countNamespaceKeys(),
      ]);
      return {
        ok: true,
        record,
        namespaceKeyCount,
      };
    }
    case 'FILE_ACCESS_SPIKE_BG_PROBE': {
      return runContextProbe(request.action, 'background', {
        sampleText: request.sampleText,
      });
    }
  }
}

export default defineBackground(() => {
  void configureSidePanelBehavior();

  browser.runtime.onInstalled.addListener(() => {
    void configureSidePanelBehavior();
  });

  browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isRuntimeRequest(message)) {
      return undefined;
    }

    void handleRuntimeRequest(message)
      .then((response) => sendResponse(response))
      .catch((error: unknown) => {
        const errorResponse: RuntimeResponse = {
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        };
        sendResponse(errorResponse);
      });

    return true;
  });
});
