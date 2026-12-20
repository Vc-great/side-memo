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
import { createDefaultCloudBackupState } from '@/schemas/cloudBackup';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { sideMemoTheme } from '@/styles/theme';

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
