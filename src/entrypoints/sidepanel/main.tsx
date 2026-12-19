import { App as AntdApp, ConfigProvider } from 'antd';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/styles/global.css';
import { sideMemoTheme } from '@/styles/theme';
import App from './App';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('SideMemo sidepanel root element not found.');
}

createRoot(rootElement).render(
  <StrictMode>
    <ConfigProvider theme={sideMemoTheme}>
      <AntdApp>
        <App />
      </AntdApp>
    </ConfigProvider>
  </StrictMode>,
);
