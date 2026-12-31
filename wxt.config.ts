import { defineConfig } from 'wxt';
import {
  DEFAULT_DROPBOX_APP_KEY,
  DEFAULT_EXTENSION_PUBLIC_KEY,
  assertReleaseBuildConfig,
  normalizeDistributionTarget,
  resolveDropboxAppKey,
  resolveManifestPublicKey,
} from './src/features/cloudBackup/publicAppConfig.ts';

if (process.env.WXT_DROPBOX_APP_SECRET?.trim() || process.env.DROPBOX_APP_SECRET?.trim()) {
  throw new Error(
    '[SideMemo] Refusing to build: Dropbox App Secret must NEVER be configured or bundled in the extension client.',
  );
}

const distributionTarget = normalizeDistributionTarget(process.env.WXT_DISTRIBUTION_TARGET);
const requireReleaseConfig = process.env.WXT_REQUIRE_RELEASE_CONFIG === 'true';
const resolvedDropboxKey = resolveDropboxAppKey(
  process.env.WXT_DROPBOX_APP_KEY,
  DEFAULT_DROPBOX_APP_KEY,
);
const manifestPublicKey = resolveManifestPublicKey({
  target: distributionTarget,
  envPublicKey: process.env.WXT_EXTENSION_PUBLIC_KEY,
  defaultPublicKey: DEFAULT_EXTENSION_PUBLIC_KEY,
});

if (requireReleaseConfig) {
  assertReleaseBuildConfig({
    target: distributionTarget,
    resolvedDropboxKey,
    manifestPublicKey,
  });
}

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react', '@wxt-dev/i18n/module'],
  manifest: {
    name: 'SideMemo',
    short_name: 'SideMemo',
    default_locale: 'en',
    description: '__MSG_manifest_description__',
    minimum_chrome_version: '116',
    action: {
      default_title: '__MSG_manifest_actionTitle__',
      default_icon: {
        16: 'icon/16.png',
        24: 'icon/24.png',
        32: 'icon/32.png',
      },
    },
    permissions: ['sidePanel', 'storage'],
    optional_permissions: ['identity'],
    ...(manifestPublicKey ? { key: manifestPublicKey } : {}),
    icons: {
      16: 'icon/16.png',
      24: 'icon/24.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
  },
});
