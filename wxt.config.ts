import { defineConfig } from 'wxt';
import {
  DEFAULT_DROPBOX_APP_KEY,
  DEFAULT_EXTENSION_PUBLIC_KEY,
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
  if (!resolvedDropboxKey.configured) {
    throw new Error(
      '[SideMemo] Release build blocked: Dropbox public App Key is missing. Set WXT_DROPBOX_APP_KEY or configure DEFAULT_DROPBOX_APP_KEY before building a formal release package.',
    );
  }
  if (distributionTarget === 'unpacked' && !manifestPublicKey) {
    throw new Error(
      '[SideMemo] Release build blocked: unpacked distribution requires a pinned Chrome extension public key (manifest.key).',
    );
  }
}

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'SideMemo',
    short_name: 'SideMemo',
    description: '轻量级、本地优先的 Chrome 侧边栏笔记扩展。',
    action: {
      default_title: '打开 SideMemo',
    },
    permissions: ['sidePanel', 'storage'],
    optional_permissions: ['identity'],
    ...(manifestPublicKey ? { key: manifestPublicKey } : {}),
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
  },
});
