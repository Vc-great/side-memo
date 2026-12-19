import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-react'],
  manifest: {
    name: 'SideMemo',
    short_name: 'SideMemo',
    description: 'A lightweight, local-first Chrome side panel notes extension.',
    action: {
      default_title: 'Open SideMemo',
    },
    permissions: ['sidePanel', 'storage'],
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
  },
});
