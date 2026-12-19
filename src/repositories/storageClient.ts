import { browser } from 'wxt/browser';
import type { StorageClient } from '@/types/storage';

const SAFE_CLEAR_PREFIX_PATTERN = /^sidememo:[a-z0-9_-]+(?::[a-z0-9_-]+)*:$/;

function assertValidClearPrefix(prefix: string): void {
  if (!SAFE_CLEAR_PREFIX_PATTERN.test(prefix)) {
    throw new Error(
      `Invalid storage namespace prefix "${prefix}". Prefix must match "sidememo:<namespace>:" with non-empty segments.`,
    );
  }
}

/**
 * Minimal Chrome Storage API (local area) boundary.
 * Keeps browser.storage access isolated behind a narrow interface
 * for Phase 1 verification and future Phase 2 repositories.
 */
export function createChromeLocalStorageClient(): StorageClient {
  return {
    async get<T>(key: string): Promise<T | null> {
      const result = await browser.storage.local.get(key);
      if (!(key in result) || result[key] === undefined) {
        return null;
      }
      return result[key] as T;
    },

    async set<T>(key: string, value: T): Promise<void> {
      await browser.storage.local.set({ [key]: value });
    },

    async setMany(entries: Record<string, unknown>): Promise<void> {
      if (Object.keys(entries).length === 0) {
        return;
      }
      await browser.storage.local.set(entries);
    },

    async remove(keys: string | string[]): Promise<void> {
      const keyList = Array.isArray(keys) ? keys : [keys];
      if (keyList.length === 0) {
        return;
      }
      await browser.storage.local.remove(keyList);
    },

    async getByPrefix(prefix: string): Promise<Record<string, unknown>> {
      const allItems = await browser.storage.local.get(null);
      const matched: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(allItems)) {
        if (key.startsWith(prefix)) {
          matched[key] = value;
        }
      }
      return matched;
    },

    async clearByPrefix(prefix: string): Promise<number> {
      assertValidClearPrefix(prefix);
      const matched = await this.getByPrefix(prefix);
      const keys = Object.keys(matched);
      if (keys.length === 0) {
        return 0;
      }
      await browser.storage.local.remove(keys);
      return keys.length;
    },
  };
}

export const chromeLocalStorageClient: StorageClient = createChromeLocalStorageClient();
