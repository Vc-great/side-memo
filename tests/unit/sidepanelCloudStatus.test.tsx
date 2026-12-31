import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntdApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import SidePanelApp from '@/entrypoints/sidepanel/App';
import { cloudBackupCoordinator } from '@/features/cloudBackup/cloudBackupCoordinator';
import { noteRepository } from '@/repositories/noteRepository';
import { createDefaultCloudBackupState, deriveSidePanelCloudStatus } from '@/schemas/cloudBackup';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { sideMemoTheme } from '@/styles/theme';
import { mockBrowserI18nLocale } from './i18nTestUtils';

vi.mock('@/features/editor/MarkdownEditor', () => ({
  default: ({ value, onChange }: { value: string; onChange: (val: string) => void }) => (
    <textarea data-testid="mock-editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

function renderSidePanel() {
  return render(
    <ConfigProvider locale={zhCN} theme={sideMemoTheme}>
      <AntdApp>
        <SidePanelApp />
      </AntdApp>
    </ConfigProvider>,
  );
}

describe('Side Panel Cloud Backup Footer Status', () => {
  beforeEach(() => {
    fakeBrowser.reset();
    useWorkspaceStore.getState().reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hides cloud status completely when Dropbox is disconnected (preserves Phase 2A footer)', async () => {
    await noteRepository.create({ title: '本地笔记', content: '离线内容' });
    vi.spyOn(cloudBackupCoordinator, 'reconcileOnStartup').mockResolvedValue(
      createDefaultCloudBackupState(),
    );

    renderSidePanel();

    await waitFor(() => {
      expect(screen.getByTestId('save-status')).toHaveTextContent('已保存');
    });
    expect(screen.queryByTestId('cloud-backup-status')).not.toBeInTheDocument();
  });

  it('distinguishes local save status from cloud backup status when connected', async () => {
    await noteRepository.create({ title: '云端笔记', content: '已备份' });
    vi.spyOn(cloudBackupCoordinator, 'reconcileOnStartup').mockResolvedValue({
      ...createDefaultCloudBackupState('2026-12-20T12:00:00.000Z'),
      connectionStatus: 'connected',
      autoBackupEnabled: true,
      pendingChanges: false,
      lastBackupAt: '2026-12-20T12:00:00.000Z',
    });

    renderSidePanel();

    await waitFor(() => {
      expect(screen.getByTestId('save-status')).toHaveTextContent('本地已保存');
      expect(screen.getByTestId('cloud-backup-status')).toHaveTextContent('已备份');
    });
  });

  it('shows actionable conflict status in Side Panel footer and opens Options on click', async () => {
    const user = userEvent.setup();
    await noteRepository.create({ title: '冲突笔记', content: '内容' });
    const openOptionsSpy = vi
      .spyOn(browser.runtime, 'openOptionsPage')
      .mockResolvedValue(undefined);
    vi.spyOn(cloudBackupCoordinator, 'reconcileOnStartup').mockResolvedValue({
      ...createDefaultCloudBackupState('2026-12-20T12:00:00.000Z'),
      connectionStatus: 'connected',
      autoBackupEnabled: false,
      autoBackupPauseReason: 'conflict',
      pendingChanges: true,
      issue: {
        kind: 'conflict',
        message: '云端备份存在版本冲突',
        occurredAt: '2026-12-20T12:00:00.000Z',
        retryCount: 0,
      },
    });

    renderSidePanel();

    const conflictBtn = await screen.findByTestId('cloud-backup-status');
    expect(conflictBtn).toHaveTextContent('备份冲突');
    await user.click(conflictBtn);
    expect(openOptionsSpy).toHaveBeenCalledTimes(1);
  });
});

describe.each([['en'], ['fr']])(
  'deriveSidePanelCloudStatus in English (ui language %s)',
  (uiLanguage) => {
    beforeEach(() => {
      mockBrowserI18nLocale(uiLanguage);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    const base = {
      ...createDefaultCloudBackupState('2026-12-20T12:00:00.000Z'),
      connectionStatus: 'connected' as const,
      autoBackupEnabled: true,
    };
    const issueOf = (kind: 'conflict' | 'network_error' | 'foreign_device') => ({
      kind,
      message: '旧的中文持久化文案',
      occurredAt: '2026-12-20T12:00:00.000Z',
      retryCount: 0,
    });

    it('returns null while disconnected', () => {
      expect(deriveSidePanelCloudStatus(createDefaultCloudBackupState())).toBeNull();
    });

    it('localizes every status label/detail in English and never leaks persisted Chinese', () => {
      const states = [
        { ...base, connectionStatus: 'reauth_required' as const },
        { ...base, issue: issueOf('conflict') },
        { ...base, executionStatus: 'backing_up' as const },
        { ...base, issue: issueOf('network_error') },
        { ...base, autoBackupEnabled: false, issue: issueOf('foreign_device') },
        { ...base, autoBackupEnabled: false, autoBackupPauseReason: 'restored' as const },
        { ...base, autoBackupEnabled: false },
        { ...base, pendingChanges: true },
        { ...base, lastBackupAt: '2026-12-20T12:00:00.000Z' },
        { ...base },
      ];
      const results = states.map((state) => deriveSidePanelCloudStatus(state));
      expect(results.map((result) => result?.label)).toEqual([
        'Reconnect',
        'Conflict',
        'Backing up',
        'Backup failed',
        'Paused',
        'Paused',
        'Paused',
        'Pending',
        'Backed up',
        'Backed up',
      ]);
      for (const result of results) {
        expect(`${result?.label} ${result?.detail}`).not.toMatch(/[\u4e00-\u9fff]/);
      }
      expect(results[8]?.detail).toMatch(/^Last successful cloud backup: .*2026/);
      expect(results[9]?.detail).toBe('The cloud backup is up to date.');
      expect(results[7]?.detail).toContain('saved on this device');
    });

    it('keeps Chinese labels and actionable flags unchanged under zh-CN', () => {
      mockBrowserI18nLocale('zh-CN');
      expect(deriveSidePanelCloudStatus({ ...base, issue: issueOf('conflict') })).toMatchObject({
        kind: 'conflict',
        label: '备份冲突',
        actionable: true,
      });
      expect(deriveSidePanelCloudStatus({ ...base, pendingChanges: true })).toMatchObject({
        label: '待备份',
        actionable: false,
      });
    });
  },
);
