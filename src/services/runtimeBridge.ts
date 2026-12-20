import { browser } from 'wxt/browser';
import { isStorageProbeRecord } from '@/repositories/storageProbeRepository';
import type {
  PingBackgroundResponse,
  ReadDropboxSpikeSwStatusResponse,
  ReadStorageProbeResponse,
  RuntimeErrorResponse,
  RuntimeRequest,
} from '@/types/messages';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRuntimeErrorResponse(response: unknown): response is RuntimeErrorResponse {
  return isRecord(response) && response.ok === false && typeof response.error === 'string';
}

function isPingBackgroundResponse(response: unknown): response is PingBackgroundResponse {
  if (!isRecord(response)) {
    return false;
  }
  return (
    response.ok === true &&
    response.swActive === true &&
    typeof response.version === 'string' &&
    response.version.length > 0 &&
    typeof response.timestamp === 'string' &&
    response.timestamp.length > 0 &&
    (typeof response.openPanelOnActionClick === 'boolean' ||
      response.openPanelOnActionClick === null)
  );
}

function isReadStorageProbeResponse(response: unknown): response is ReadStorageProbeResponse {
  if (!isRecord(response)) {
    return false;
  }
  return (
    response.ok === true &&
    (response.record === null || isStorageProbeRecord(response.record)) &&
    typeof response.namespaceKeyCount === 'number' &&
    Number.isInteger(response.namespaceKeyCount) &&
    response.namespaceKeyCount >= 0
  );
}

function isReadDropboxSpikeSwStatusResponse(
  response: unknown,
): response is ReadDropboxSpikeSwStatusResponse {
  if (!isRecord(response)) {
    return false;
  }
  return (
    response.ok === true &&
    response.swActive === true &&
    typeof response.connected === 'boolean' &&
    typeof response.hasRefreshToken === 'boolean' &&
    (response.expiresAt === null || typeof response.expiresAt === 'number') &&
    (response.lastRev === null || typeof response.lastRev === 'string')
  );
}

async function sendRuntimeRequest<
  T extends PingBackgroundResponse | ReadStorageProbeResponse | ReadDropboxSpikeSwStatusResponse,
>(request: RuntimeRequest, isValidResponse: (response: unknown) => response is T): Promise<T> {
  const response: unknown = await browser.runtime.sendMessage(request);
  if (!isRecord(response)) {
    throw new Error(`Background service worker returned an invalid response for ${request.type}.`);
  }
  if (isRuntimeErrorResponse(response)) {
    throw new Error(
      response.error.trim() || `Background service worker returned an error for ${request.type}.`,
    );
  }
  if (!isValidResponse(response)) {
    throw new Error(`Background service worker returned a malformed response for ${request.type}.`);
  }
  return response;
}

export function pingBackground(): Promise<PingBackgroundResponse> {
  return sendRuntimeRequest({ type: 'PING_BACKGROUND' }, isPingBackgroundResponse);
}

export function readStorageProbeViaBackground(): Promise<ReadStorageProbeResponse> {
  return sendRuntimeRequest({ type: 'READ_STORAGE_PROBE' }, isReadStorageProbeResponse);
}

export function readDropboxSpikeSwStatus(): Promise<ReadDropboxSpikeSwStatusResponse> {
  return sendRuntimeRequest(
    { type: 'READ_DROPBOX_SPIKE_SW_STATUS' },
    isReadDropboxSpikeSwStatusResponse,
  );
}
