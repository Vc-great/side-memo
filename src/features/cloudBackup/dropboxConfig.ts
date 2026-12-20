export type DropboxBuildChannel = 'production' | 'development';

export interface DropboxAppConfig {
  appKey: string;
  configured: boolean;
  channel: DropboxBuildChannel;
}

/**
 * Resolves Dropbox public OAuth App Key from build-time environment configuration.
 * Never reads client secrets; never exposes developer configuration inputs in formal Settings UI.
 */
export function getDropboxAppConfig(): DropboxAppConfig {
  const rawKey =
    typeof import.meta.env?.WXT_DROPBOX_APP_KEY === 'string'
      ? import.meta.env.WXT_DROPBOX_APP_KEY.trim()
      : '';
  const channel: DropboxBuildChannel =
    import.meta.env?.MODE === 'development' ? 'development' : 'production';

  return {
    appKey: rawKey,
    configured: rawKey.length > 0,
    channel,
  };
}
