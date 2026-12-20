import { App as AntdApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSidePanelSpikeProbeListener } from '@/features/fileAccessSpike/contextBridge';
import '@/styles/global.css';
import { sideMemoTheme } from '@/styles/theme';
import App from './App';

registerSidePanelSpikeProbeListener();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('SideMemo sidepanel root element not found.');
}

createRoot(rootElement).render(
  <StrictMode>
    <ConfigProvider locale={zhCN} theme={sideMemoTheme}>
      <AntdApp>
        <App />
      </AntdApp>
    </ConfigProvider>
  </StrictMode>,
);
