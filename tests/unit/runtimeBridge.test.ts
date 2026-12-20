import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  pingBackground,
  readDropboxSpikeSwStatus,
  readStorageProbeViaBackground,
} from '@/services/runtimeBridge';

function mockRuntimeResponse(response: unknown) {
  return vi
    .spyOn(browser.runtime, 'sendMessage')
    .mockImplementation((async () => response) as unknown as typeof browser.runtime.sendMessage);
}

describe('runtimeBridge', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('pingBackground', () => {
    it.each([true, false, null])(
      'returns validated response when openPanelOnActionClick is %s',
      async (openPanelOnActionClick) => {
        const validResponse = {
          ok: true,
          swActive: true,
          version: '0.1.0',
          timestamp: '2026-12-19T12:00:00.000Z',
          openPanelOnActionClick,
        };
        mockRuntimeResponse(validResponse);

        await expect(pingBackground()).resolves.toEqual(validResponse);
      },
    );

    it('throws reported error when background returns an error response', async () => {
      mockRuntimeResponse({
        ok: false,
        error: 'Service worker busy',
      });

      await expect(pingBackground()).rejects.toThrow('Service worker busy');
    });

    it('throws fallback error when background returns an empty error message', async () => {
      mockRuntimeResponse({
        ok: false,
        error: '   ',
      });

      await expect(pingBackground()).rejects.toThrow(
        'Background service worker returned an error for PING_BACKGROUND.',
      );
    });

    it.each([
      ['undefined', undefined],
      ['null', null],
      ['string primitive', 'ok'],
      ['array', []],
      ['empty object', {}],
      ['error response missing error string', { ok: false, error: 500 }],
      [
        'swActive false',
        {
          ok: true,
          swActive: false,
          version: '0.1.0',
          timestamp: '2026-12-19T12:00:00.000Z',
          openPanelOnActionClick: true,
        },
      ],
      [
        'empty version',
        {
          ok: true,
          swActive: true,
          version: '',
          timestamp: '2026-12-19T12:00:00.000Z',
          openPanelOnActionClick: true,
        },
      ],
      [
        'non-string timestamp',
        {
          ok: true,
          swActive: true,
          version: '0.1.0',
          timestamp: 123456,
          openPanelOnActionClick: true,
        },
      ],
      [
        'invalid openPanelOnActionClick type',
        {
          ok: true,
          swActive: true,
          version: '0.1.0',
          timestamp: '2026-12-19T12:00:00.000Z',
          openPanelOnActionClick: 'true',
        },
      ],
    ])('rejects invalid or malformed ping response (%s)', async (_label, invalidResponse) => {
      mockRuntimeResponse(invalidResponse);

      await expect(pingBackground()).rejects.toThrow(
        /Background service worker returned an? (invalid|malformed) response for PING_BACKGROUND\./,
      );
    });
  });

  describe('readStorageProbeViaBackground', () => {
    it('returns validated response with null record or valid probe record', async () => {
      const emptyResponse = {
        ok: true,
        record: null,
        namespaceKeyCount: 0,
      };
      mockRuntimeResponse(emptyResponse);
      await expect(readStorageProbeViaBackground()).resolves.toEqual(emptyResponse);

      const populatedResponse = {
        ok: true,
        record: {
          id: 'probe-primary',
          value: 'persisted-value',
          revision: 2,
          updatedAt: '2026-12-19T12:00:00.000Z',
        },
        namespaceKeyCount: 1,
      };
      mockRuntimeResponse(populatedResponse);
      await expect(readStorageProbeViaBackground()).resolves.toEqual(populatedResponse);
    });

    it('throws reported error when background returns an error response', async () => {
      mockRuntimeResponse({
        ok: false,
        error: 'Storage read failed',
      });

      await expect(readStorageProbeViaBackground()).rejects.toThrow('Storage read failed');
    });

    it.each([
      ['undefined', undefined],
      ['null', null],
      ['missing record field', { ok: true, namespaceKeyCount: 0 }],
      ['malformed record object', { ok: true, record: { id: 'only-id' }, namespaceKeyCount: 1 }],
      [
        'record with invalid revision',
        {
          ok: true,
          record: {
            id: 'probe-primary',
            value: 'bad-rev',
            revision: 0,
            updatedAt: '2026-12-19T12:00:00.000Z',
          },
          namespaceKeyCount: 1,
        },
      ],
      ['negative namespaceKeyCount', { ok: true, record: null, namespaceKeyCount: -1 }],
      ['non-integer namespaceKeyCount', { ok: true, record: null, namespaceKeyCount: 1.5 }],
      ['string namespaceKeyCount', { ok: true, record: null, namespaceKeyCount: '1' }],
      ['error response with non-string error', { ok: false, error: null }],
    ])('rejects invalid or malformed probe response (%s)', async (_label, invalidResponse) => {
      mockRuntimeResponse(invalidResponse);

      await expect(readStorageProbeViaBackground()).rejects.toThrow(
        /Background service worker returned an? (invalid|malformed) response for READ_STORAGE_PROBE\./,
      );
    });
  });

  describe('readDropboxSpikeSwStatus', () => {
    it('returns validated sanitized Dropbox Spike SW status and rejects malformed payloads', async () => {
      const validResponse = {
        ok: true,
        swActive: true,
        connected: true,
        hasRefreshToken: true,
        expiresAt: 1_800_000_000_000,
        lastRev: 'rev001',
      };
      mockRuntimeResponse(validResponse);
      await expect(readDropboxSpikeSwStatus()).resolves.toEqual(validResponse);

      mockRuntimeResponse({
        ok: true,
        swActive: true,
        connected: 'yes',
        hasRefreshToken: true,
        expiresAt: null,
        lastRev: null,
      });
      await expect(readDropboxSpikeSwStatus()).rejects.toThrow(
        /malformed response for READ_DROPBOX_SPIKE_SW_STATUS/,
      );
    });
  });
});
