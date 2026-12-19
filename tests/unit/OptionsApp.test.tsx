import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntdApp, ConfigProvider } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import OptionsApp from '@/entrypoints/options/App';
import { storageProbeRepository } from '@/repositories/storageProbeRepository';
import { sideMemoTheme } from '@/styles/theme';

function renderOptionsApp() {
  return render(
    <ConfigProvider theme={sideMemoTheme}>
      <AntdApp>
        <OptionsApp />
      </AntdApp>
    </ConfigProvider>,
  );
}

describe('Options App', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('displays an error alert when initial storage read fails and recovers on refresh', async () => {
    const user = userEvent.setup();
    const readSpy = vi
      .spyOn(storageProbeRepository, 'read')
      .mockRejectedValueOnce(new Error('Storage quota unavailable'));

    renderOptionsApp();

    const initialAlert = await screen.findByTestId('options-probe-error');
    expect(initialAlert).toHaveTextContent('Storage quota unavailable');

    readSpy.mockRestore();
    await storageProbeRepository.create('recovered-probe');

    await user.click(screen.getByTestId('options-refresh-probe-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('options-probe-error')).not.toBeInTheDocument();
      expect(screen.getByTestId('options-probe-value')).toHaveTextContent(
        'recovered-probe (rev 1)',
      );
      expect(screen.getByTestId('options-probe-count')).toHaveTextContent('1');
    });
  });

  it('catches manual refresh storage failures without unhandled rejection and shows UI feedback', async () => {
    const user = userEvent.setup();
    renderOptionsApp();

    expect(await screen.findByTestId('options-probe-empty')).toBeInTheDocument();

    vi.spyOn(storageProbeRepository, 'read').mockRejectedValueOnce(
      new Error('Manual refresh failed'),
    );

    await user.click(screen.getByTestId('options-refresh-probe-btn'));

    const refreshAlert = await screen.findByTestId('options-probe-error');
    expect(refreshAlert).toHaveTextContent('Manual refresh failed');
  });
});
