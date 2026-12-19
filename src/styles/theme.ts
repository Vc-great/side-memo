import { theme, type ThemeConfig } from 'antd';

/**
 * Unified Ant Design theme shared by Side Panel and Options.
 * Uses the default algorithm (non-compact) with consistent typography and control heights:
 * - Body text: 14px
 * - Secondary / helper text: 13px
 * - Card title: 15px–16px
 * - Page title: 18px
 * - Default Button / Input height: 32px
 */
export const sideMemoTheme: ThemeConfig = {
  algorithm: theme.defaultAlgorithm,
  token: {
    colorPrimary: '#2f54eb',
    colorInfo: '#2f54eb',
    colorBgLayout: '#f6f8fb',
    colorBgContainer: '#ffffff',
    colorBorderSecondary: '#e5e9f2',
    borderRadius: 6,
    fontSize: 14,
    fontSizeSM: 13,
    fontSizeLG: 16,
    fontSizeHeading4: 18,
    fontSizeHeading5: 15,
    controlHeight: 32,
  },
  components: {
    Card: {
      headerFontSize: 16,
      headerFontSizeSM: 15,
      headerHeight: 48,
      headerPadding: 16,
      bodyPadding: 16,
    },
    Button: {
      controlHeight: 32,
    },
    Input: {
      controlHeight: 32,
    },
  },
};
