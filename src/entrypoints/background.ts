import { browser } from 'wxt/browser';
import { dropboxSpikeStorage } from '@/features/dropboxSpike/storage';
import { storageProbeRepository } from '@/repositories/storageProbeRepository';
import type { RuntimeRequest, RuntimeResponse } from '@/types/messages';

function isRuntimeRequest(message: unknown): message is RuntimeRequest {
  if (typeof message !== 'object' || message === null || !('type' in message)) {
    return false;
  }
  const type = (message as { type: unknown }).type;
  return (
    type === 'PING_BACKGROUND' ||
    type === 'READ_STORAGE_PROBE' ||
    type === 'READ_DROPBOX_SPIKE_SW_STATUS'
  );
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
    case 'READ_DROPBOX_SPIKE_SW_STATUS': {
      const [session, probeState] = await Promise.all([
        dropboxSpikeStorage.readSession(),
        dropboxSpikeStorage.readProbeState(),
      ]);
      return {
        ok: true,
        swActive: true,
        connected: session !== null,
        hasRefreshToken: session !== null && session.refreshToken.length > 0,
        expiresAt: session?.expiresAt ?? null,
        lastRev: probeState.lastRev,
      };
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
