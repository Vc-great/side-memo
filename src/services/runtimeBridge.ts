import { browser } from 'wxt/browser';
import type {
  PingBackgroundResponse,
  ReadStorageProbeResponse,
  RuntimeErrorResponse,
  RuntimeRequest,
} from '@/types/messages';

function isErrorResponse(response: unknown): response is RuntimeErrorResponse {
  return (
    typeof response === 'object' &&
    response !== null &&
    'ok' in response &&
    (response as { ok: unknown }).ok === false
  );
}

async function sendRuntimeRequest<T extends PingBackgroundResponse | ReadStorageProbeResponse>(
  request: RuntimeRequest,
): Promise<T> {
  const response: unknown = await browser.runtime.sendMessage(request);
  if (!response || typeof response !== 'object') {
    throw new Error('Background service worker returned an empty response.');
  }
  if (isErrorResponse(response)) {
    throw new Error(response.error);
  }
  return response as T;
}

export function pingBackground(): Promise<PingBackgroundResponse> {
  return sendRuntimeRequest<PingBackgroundResponse>({ type: 'PING_BACKGROUND' });
}

export function readStorageProbeViaBackground(): Promise<ReadStorageProbeResponse> {
  return sendRuntimeRequest<ReadStorageProbeResponse>({ type: 'READ_STORAGE_PROBE' });
}
