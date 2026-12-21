import {
  DEFAULT_DROPBOX_APP_KEY,
  resolveDropboxAppKey,
  type DropboxAppKeySource,
} from '@/features/cloudBackup/publicAppConfig';

export type DropboxBuildChannel = 'production' | 'development';

export interface DropboxAppConfig {
  appKey: string;
  configured: boolean;
  channel: DropboxBuildChannel;
  source?: DropboxAppKeySource;
}

/**
 * Resolves Dropbox public OAuth App Key with priority:
 * 1. Explicit developer / CI `WXT_DROPBOX_APP_KEY`
 * 2. Built-in official SideMemo default public App Key (`DEFAULT_DROPBOX_APP_KEY`)
 *
 * Never reads client secrets; never exposes developer configuration inputs in formal Settings UI.
 */
export function getDropboxAppConfig(): DropboxAppConfig {
  const envKey =
    typeof import.meta.env?.WXT_DROPBOX_APP_KEY === 'string'
      ? import.meta.env.WXT_DROPBOX_APP_KEY
      : undefined;
  const resolved = resolveDropboxAppKey(envKey, DEFAULT_DROPBOX_APP_KEY);
  const channel: DropboxBuildChannel =
    import.meta.env?.MODE === 'development' ? 'development' : 'production';

  return {
    appKey: resolved.appKey,
    configured: resolved.configured,
    channel,
    source: resolved.source,
  };
}
