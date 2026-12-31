import { App as AntdApp, ConfigProvider } from 'antd';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { applyDocumentLocale, getAntdLocale, t } from '@/i18n';
import '@/styles/global.css';
import { sideMemoTheme } from '@/styles/theme';
import App from './App';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('SideMemo sidepanel root element not found.');
}

applyDocumentLocale(t('document.sidepanelTitle'));

createRoot(rootElement).render(
  <StrictMode>
    <ConfigProvider locale={getAntdLocale()} theme={sideMemoTheme}>
      <AntdApp>
        <App />
      </AntdApp>
    </ConfigProvider>
  </StrictMode>,
);
