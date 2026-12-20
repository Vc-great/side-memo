import { defineConfig } from 'wxt';

const devExtensionPublicKey = process.env.WXT_EXTENSION_PUBLIC_KEY?.trim();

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
    ...(devExtensionPublicKey ? { key: devExtensionPublicKey } : {}),
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
  },
});
