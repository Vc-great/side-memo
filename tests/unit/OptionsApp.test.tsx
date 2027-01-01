import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntdApp, ConfigProvider } from 'antd';
import enUS from 'antd/locale/en_US';
import zhCN from 'antd/locale/zh_CN';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import OptionsApp from '@/entrypoints/options/App';
import { folderRepository } from '@/repositories/folderRepository';
import { noteRepository } from '@/repositories/noteRepository';
import { storageProbeRepository } from '@/repositories/storageProbeRepository';
import { sideMemoTheme } from '@/styles/theme';
import { mockBrowserI18nLocale } from './i18nTestUtils';

function renderOptionsApp() {
  return render(
    <ConfigProvider locale={zhCN} theme={sideMemoTheme}>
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

  it('renders backup card, extension summary, and storage diagnostics with live counts', async () => {
    const folder = await folderRepository.create({ name: '研发记录' });
    await noteRepository.create({
      title: '架构笔记',
      content: '本地优先',
      folderId: folder.id,
    });
    const trashed = await noteRepository.create({ title: '待清理' });
    await noteRepository.softDelete(trashed.id);

    renderOptionsApp();

    expect(screen.getByRole('heading', { name: 'SideMemo 设置' })).toBeInTheDocument();
    expect(screen.getByTestId('options-subtitle')).toHaveTextContent(
      '云端备份、本地数据管理与存储诊断',
    );
    expect(screen.getByTestId('options-cloud-backup-card')).toBeInTheDocument();
    expect(screen.getByTestId('options-backup-card')).toBeInTheDocument();
    expect(screen.getByTestId('backup-export-btn')).toBeInTheDocument();
    expect(screen.getByTestId('backup-import-btn')).toBeInTheDocument();

    expect(screen.getByTestId('options-summary-card')).toBeInTheDocument();
    expect(screen.getByTestId('options-permissions')).toHaveTextContent('sidePanel');
    expect(screen.getByTestId('options-permissions')).toHaveTextContent('storage');
    const privacyLink = screen.getByTestId('options-privacy-policy-link');
    expect(privacyLink).toHaveAttribute(
      'href',
      'https://github.com/Vc-great/side-memo/blob/main/PRIVACY.md',
    );
    expect(privacyLink).toHaveAttribute('target', '_blank');
    expect(privacyLink).toHaveAttribute('rel', 'noopener noreferrer');

    expect(screen.getByTestId('options-diagnostics-card')).toBeInTheDocument();
    expect(screen.getByTestId('options-schema-version')).toHaveTextContent('v1');

    await waitFor(() => {
      expect(screen.getByTestId('options-notes-stats')).toHaveTextContent(
        '活跃目录 1 · 活跃笔记 1 · 回收站笔记 1',
      );
      expect(screen.getByTestId('options-probe-count')).toHaveTextContent('0');
      expect(screen.getByTestId('options-probe-empty')).toHaveTextContent(
        '当前暂无已存储的验证记录。',
      );
    });
  });

  it('displays an error alert when initial storage read fails and recovers on refresh', async () => {
    const user = userEvent.setup();
    const readSpy = vi
      .spyOn(storageProbeRepository, 'read')
      .mockRejectedValueOnce(new Error('Storage quota unavailable'));

    renderOptionsApp();

    expect(screen.getByRole('heading', { name: 'SideMemo 设置' })).toBeInTheDocument();

    const initialAlert = await screen.findByTestId('options-probe-error');
    expect(initialAlert).toHaveTextContent('读取存储诊断状态失败');
    expect(initialAlert).toHaveTextContent('Storage quota unavailable');

    readSpy.mockRestore();
    await storageProbeRepository.create('recovered-probe');

    await user.click(screen.getByTestId('options-refresh-probe-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('options-probe-error')).not.toBeInTheDocument();
      expect(screen.getByTestId('options-probe-value')).toHaveTextContent(
        'recovered-probe（修订 v1）',
      );
      expect(screen.getByTestId('options-probe-count')).toHaveTextContent('1');
    });
  });

  it('catches manual refresh storage failures without unhandled rejection and shows UI feedback', async () => {
    const user = userEvent.setup();
    renderOptionsApp();

    expect(await screen.findByTestId('options-probe-empty')).toHaveTextContent(
      '当前暂无已存储的验证记录。',
    );

    vi.spyOn(storageProbeRepository, 'read').mockRejectedValueOnce(
      new Error('Manual refresh failed'),
    );

    await user.click(screen.getByTestId('options-refresh-probe-btn'));

    const refreshAlert = await screen.findByTestId('options-probe-error');
    expect(refreshAlert).toHaveTextContent('读取存储诊断状态失败');
    expect(refreshAlert).toHaveTextContent('Manual refresh failed');
  });
});

describe.each([
  ['en', 'en'],
  ['zh-TW (unsupported, falls back to English)', 'zh-TW'],
  ['de (unsupported, falls back to English)', 'de'],
])('Options App in English: %s', (_label, uiLanguage) => {
  beforeEach(() => {
    fakeBrowser.reset();
    mockBrowserI18nLocale(uiLanguage);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the settings page, summary and diagnostics in English without Chinese residue', async () => {
    const folder = await folderRepository.create({ name: 'Work' });
    await noteRepository.create({
      title: 'Architecture',
      content: 'local-first',
      folderId: folder.id,
    });
    const trashed = await noteRepository.create({ title: 'Old' });
    await noteRepository.softDelete(trashed.id);

    const { container } = render(
      <ConfigProvider locale={enUS} theme={sideMemoTheme}>
        <AntdApp>
          <OptionsApp />
        </AntdApp>
      </ConfigProvider>,
    );

    expect(screen.getByRole('heading', { name: 'SideMemo Settings' })).toBeInTheDocument();
    expect(screen.getByTestId('options-subtitle')).toHaveTextContent(
      'Cloud backup, local data management and storage diagnostics',
    );
    const privacyLink = screen.getByTestId('options-privacy-policy-link');
    expect(privacyLink).toHaveTextContent('View the full privacy policy (PRIVACY.en.md)');
    expect(privacyLink).toHaveAttribute(
      'href',
      'https://github.com/Vc-great/side-memo/blob/main/PRIVACY.en.md',
    );
    expect(screen.getByTestId('options-summary-card')).toHaveTextContent('Manifest V3');
    expect(screen.getByTestId('options-summary-card')).toHaveTextContent('sends no telemetry');

    await waitFor(() => {
      expect(screen.getByTestId('options-notes-stats')).toHaveTextContent(
        'Active folders 1 · Active notes 1 · Trashed notes 1',
      );
      expect(screen.getByTestId('options-probe-empty')).toHaveTextContent(
        'No stored verification record yet.',
      );
      expect(screen.getByTestId('options-cloud-diag-summary')).toHaveTextContent(
        'Dropbox (App Folder) · Not connected',
      );
    });
    expect(screen.getByTestId('options-cloud-diag-meta')).toHaveTextContent('rev:none');
    expect(container.textContent ?? '').not.toMatch(/[\u4e00-\u9fff]/);
  });
});
