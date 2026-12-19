import { theme, type ThemeConfig } from 'antd';

/**
 * Compact Ant Design theme tuned for Chrome's narrow side panel viewport.
 */
export const sideMemoTheme: ThemeConfig = {
  algorithm: theme.compactAlgorithm,
  token: {
    colorPrimary: '#2f54eb',
    colorInfo: '#2f54eb',
    colorBgLayout: '#f6f8fb',
    colorBgContainer: '#ffffff',
    colorBorderSecondary: '#e5e9f2',
    borderRadius: 6,
    fontSize: 13,
  },
  components: {
    Card: {
      paddingLG: 12,
      headerHeight: 38,
    },
    Button: {
      controlHeight: 28,
    },
    Input: {
      controlHeight: 28,
    },
  },
};
