import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntdApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { StorageProbeCard } from '@/components/StorageProbeCard';
import { createStorageProbeRepository } from '@/repositories/storageProbeRepository';
import { sideMemoTheme } from '@/styles/theme';

function renderProbeCard(onVerifyWithBackground = vi.fn()) {
  const repository = createStorageProbeRepository();
  return render(
    <ConfigProvider locale={zhCN} theme={sideMemoTheme}>
      <AntdApp>
        <StorageProbeCard repository={repository} onVerifyWithBackground={onVerifyWithBackground} />
      </AntdApp>
    </ConfigProvider>,
  );
}

describe('StorageProbeCard', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('renders Chinese UI empty state and executes create, update, sw verify, and clean flows', async () => {
    const user = userEvent.setup();
    const verifySpy = vi.fn().mockResolvedValue({
      record: {
        id: 'probe-primary',
        value: 'updated-probe',
        revision: 2,
        updatedAt: '2026-12-19T12:00:00.000Z',
      },
      namespaceKeyCount: 1,
    });

    renderProbeCard(verifySpy);

    expect(screen.getByText('本地存储验证')).toBeInTheDocument();
    expect(await screen.findByTestId('probe-empty-state')).toHaveTextContent(
      '当前本地存储中暂无验证记录。',
    );

    const input = screen.getByTestId('probe-input');
    await user.clear(input);
    await user.type(input, 'created-probe');
    await user.click(screen.getByTestId('probe-create-btn'));

    expect(await screen.findByTestId('probe-record-value')).toHaveTextContent('created-probe');
    expect(screen.getByTestId('probe-record-revision')).toHaveTextContent('1');

    await user.clear(input);
    await user.type(input, 'updated-probe');
    await user.click(screen.getByTestId('probe-update-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('probe-record-value')).toHaveTextContent('updated-probe');
      expect(screen.getByTestId('probe-record-revision')).toHaveTextContent('2');
    });

    await user.click(screen.getByTestId('probe-sw-verify-btn'));
    expect(verifySpy).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('probe-sw-status')).toHaveTextContent('updated-probe');
    expect(screen.getByTestId('probe-sw-status')).toHaveTextContent('修订 v2');

    await user.click(screen.getByTestId('probe-clear-btn'));
    expect(await screen.findByTestId('probe-empty-state')).toBeInTheDocument();
    expect(screen.getByTestId('probe-key-count')).toHaveTextContent('键数：0');
  });
});
