import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntdApp, ConfigProvider } from 'antd';
import enUS from 'antd/locale/en_US';
import zhCN from 'antd/locale/zh_CN';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { CloudBackupCard } from '@/features/cloudBackup/CloudBackupCard';
import type { CloudBackupCoordinator } from '@/features/cloudBackup/cloudBackupCoordinator';
import type { ParsedCloudBackupPreview } from '@/features/cloudBackup/snapshotUtils';
import { createDefaultCloudBackupState, type CloudBackupState } from '@/schemas/cloudBackup';
import { SCHEMA_VERSION } from '@/schemas/notes';
import { sideMemoTheme } from '@/styles/theme';
import { mockBrowserI18nLocale } from './i18nTestUtils';

function makeMockPreview(sourceDeviceId: string): ParsedCloudBackupPreview {
  return {
    envelope: {
      formatVersion: 1,
      app: 'SideMemo',
      sourceDeviceId,
      generatedAt: '2026-12-20T12:30:00.000Z',
      payload: {
        app: 'SideMemo',
        schemaVersion: SCHEMA_VERSION,
        exportedAt: '2026-12-20T12:30:00.000Z',
        folders: [],
        notes: [],
      },
    },
    payloadPreview: {
      folderCount: 2,
      trashedFolderCount: 0,
      activeNoteCount: 5,
      trashedNoteCount: 1,
      orphanFolderRefsNormalized: 0,
      payload: {
        app: 'SideMemo',
        schemaVersion: SCHEMA_VERSION,
        exportedAt: '2026-12-20T12:30:00.000Z',
        folders: [],
        notes: [],
      },
    },
    summary: {
      generatedAt: '2026-12-20T12:30:00.000Z',
      sourceDeviceId,
      rev: '015secretrev99999999999999',
      folderCount: 2,
      activeNoteCount: 5,
      trashedNoteCount: 1,
    },
    fingerprint: 'abcd1234',
  };
}

function createMockCoordinator(initialState: CloudBackupState) {
  let state = initialState;
  const mock = {
    getState: vi.fn(async () => state),
    reconcileOnStartup: vi.fn(async () => state),
    connectDropbox: vi.fn(),
    setAutoBackupEnabled: vi.fn(async (enabled: boolean) => {
      state = {
        ...state,
        autoBackupEnabled: enabled,
        autoBackupPauseReason: enabled ? null : 'user',
      };
      return state;
    }),
    backupNow: vi.fn(async () => ({ executed: true, state })),
    fetchCloudBackupPreview: vi.fn(async () => ({
      preview: makeMockPreview('99999999-9999-4999-8999-999999999999'),
      metadata: {
        id: 'id:1',
        name: 'sidememo-backup-v1.json',
        pathLower: '/sidememo-backup-v1.json',
        pathDisplay: '/sidememo-backup-v1.json',
        rev: '015secretrev99999999999999',
        size: 512,
        serverModified: '2026-12-20T12:30:00Z',
        contentHash: null,
      },
      isOtherDevice: true,
    })),
    restoreFromCloudBackup: vi.fn(async () => ({
      importResult: {
        mode: 'merge' as const,
        importedFolders: 2,
        importedNotes: 5,
        skippedFolders: 0,
        skippedNotes: 0,
        orphanFolderRefsNormalized: 0,
      },
      state: {
        ...state,
        autoBackupEnabled: false,
        autoBackupPauseReason: 'restored' as const,
      },
    })),
    takeOverAndWriteCloudBackup: vi.fn(async () => ({
      executed: true,
      state: {
        ...state,
        autoBackupEnabled: true,
        autoBackupPauseReason: null,
        issue: null,
      },
    })),
    recreateMissingCloudBackup: vi.fn(async () => ({ executed: true, state })),
    disconnectDropbox: vi.fn(async () => {
      state = createDefaultCloudBackupState('2026-12-20T12:40:00.000Z');
      return { state, remoteRevoked: true, warning: null };
    }),
  };

  return mock as unknown as CloudBackupCoordinator & typeof mock;
}

function renderCard(coordinator: CloudBackupCoordinator, configured = true) {
  return render(
    <ConfigProvider locale={zhCN} theme={sideMemoTheme}>
      <AntdApp>
        <CloudBackupCard
          coordinator={coordinator}
          appConfig={{
            appKey: configured ? 'public-app-key' : '',
            configured,
            channel: 'production',
          }}
        />
      </AntdApp>
    </ConfigProvider>,
  );
}

describe('CloudBackupCard UI', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders clean disconnected state without exposing App Key or Redirect URI inputs', async () => {
    const coordinator = createMockCoordinator(createDefaultCloudBackupState());
    renderCard(coordinator, true);

    expect(await screen.findByTestId('cloud-disconnected-view')).toBeVisible();
    expect(screen.getByTestId('cloud-connect-btn')).toHaveTextContent('连接 Dropbox');
    expect(screen.queryByPlaceholderText(/App Key/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/chromiumapp\.org/i)).not.toBeInTheDocument();
  });

  it('shows unconfigured notice and disables connect button when build has no App Key', async () => {
    const coordinator = createMockCoordinator(createDefaultCloudBackupState());
    renderCard(coordinator, false);

    expect(await screen.findByTestId('cloud-unconfigured-alert')).toBeVisible();
    expect(screen.getByTestId('cloud-connect-btn')).toBeDisabled();
  });

  it('renders connected state without exposing rev/token/HTTP status and supports restore & disconnect modals', async () => {
    const user = userEvent.setup();
    const connectedState: CloudBackupState = {
      ...createDefaultCloudBackupState('2026-12-20T12:30:00.000Z'),
      connectionStatus: 'connected',
      autoBackupEnabled: true,
      lastBackupAt: '2026-12-20T12:30:00.000Z',
      remoteRev: '015secretrev99999999999999',
      knownRemoteExisted: true,
    };
    const coordinator = createMockCoordinator(connectedState);
    renderCard(coordinator, true);

    expect(await screen.findByTestId('cloud-connected-view')).toBeVisible();
    expect(screen.getByTestId('cloud-connection-tag')).toHaveTextContent('已连接');
    expect(screen.getByTestId('cloud-status-tag')).toHaveTextContent('已备份');
    expect(screen.getByTestId('cloud-backup-now-btn')).toBeVisible();
    expect(screen.getByTestId('cloud-restore-btn')).toBeVisible();
    expect(screen.getByTestId('cloud-disconnect-btn')).toBeVisible();

    // Must NOT expose rev or HTTP status codes in formal cloud backup card (Section 5.2)
    expect(screen.getByTestId('cloud-backup-panel')).not.toHaveTextContent(
      '015secretrev99999999999999',
    );
    expect(screen.getByTestId('cloud-backup-panel')).not.toHaveTextContent('HTTP 200');

    // Open Restore modal -> default mode is merge
    await user.click(screen.getByTestId('cloud-restore-btn'));
    expect(await screen.findByTestId('cloud-restore-modal')).toBeInTheDocument();
    expect(screen.getByTestId('cloud-confirm-restore-btn')).toHaveTextContent('确认合并恢复');
    await user.click(screen.getByTestId('cloud-confirm-restore-btn'));

    await waitFor(() => {
      expect(coordinator.restoreFromCloudBackup).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'merge' }),
      );
    });

    // Open Disconnect modal -> requires explicit confirmation and explains no data deletion
    await user.click(screen.getByTestId('cloud-disconnect-btn'));
    const disconnectModal = await screen.findByTestId('cloud-disconnect-modal');
    expect(disconnectModal).toHaveTextContent('不会删除任何本地笔记');
    await user.click(screen.getByRole('button', { name: /确\s*认\s*断\s*开/ }));

    await waitFor(() => {
      expect(coordinator.disconnectDropbox).toHaveBeenCalledTimes(1);
    });
  });

  it('displays conflict alert and allows explicit takeover confirmation', async () => {
    const user = userEvent.setup();
    const conflictState: CloudBackupState = {
      ...createDefaultCloudBackupState('2026-12-20T12:30:00.000Z'),
      connectionStatus: 'connected',
      autoBackupEnabled: false,
      autoBackupPauseReason: 'conflict',
      pendingChanges: true,
      issue: {
        kind: 'conflict',
        message: '检测到云端备份文件已被其他设备更新。',
        occurredAt: '2026-12-20T12:30:00.000Z',
        retryCount: 0,
      },
    };
    const coordinator = createMockCoordinator(conflictState);
    renderCard(coordinator, true);

    expect(await screen.findByTestId('cloud-conflict-alert')).toBeVisible();
    expect(screen.getByTestId('cloud-status-tag')).toHaveTextContent('备份冲突');

    await user.click(screen.getByTestId('cloud-conflict-takeover-btn'));
    expect(await screen.findByTestId('cloud-takeover-modal')).toBeInTheDocument();
    await user.click(screen.getByTestId('cloud-confirm-takeover-btn'));

    await waitFor(() => {
      expect(coordinator.takeOverAndWriteCloudBackup).toHaveBeenCalledWith({
        expectedRev: '015secretrev99999999999999',
        enableAutoBackup: true,
      });
    });
  });
});

describe.each([['en'], ['zh-TW']])('CloudBackupCard in English (ui language %s)', (uiLanguage) => {
  beforeEach(() => {
    fakeBrowser.reset();
    mockBrowserI18nLocale(uiLanguage);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function renderEnglishCard(coordinator: CloudBackupCoordinator, configured = true) {
    return render(
      <ConfigProvider locale={enUS} theme={sideMemoTheme}>
        <AntdApp>
          <CloudBackupCard
            coordinator={coordinator}
            appConfig={{
              appKey: configured ? 'public-app-key' : '',
              configured,
              channel: 'production',
            }}
          />
        </AntdApp>
      </ConfigProvider>,
    );
  }

  it('renders the disconnected state in English and does not claim end-to-end encryption', async () => {
    const coordinator = createMockCoordinator(createDefaultCloudBackupState());
    renderEnglishCard(coordinator, false);

    const panel = await screen.findByTestId('cloud-backup-panel');
    expect(screen.getByTestId('cloud-connect-btn')).toHaveTextContent('Connect Dropbox');
    expect(screen.getByTestId('cloud-connection-tag')).toHaveTextContent('Not connected');
    expect(screen.getByTestId('cloud-unconfigured-alert')).toHaveTextContent(
      'This build has no Dropbox app key configured',
    );
    expect(panel).toHaveTextContent('It is not end-to-end encrypted');
    expect(panel.textContent ?? '').not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('renders connected state, restore modal and disconnect wording in English', async () => {
    const user = userEvent.setup();
    const coordinator = createMockCoordinator({
      ...createDefaultCloudBackupState('2026-12-20T12:30:00.000Z'),
      connectionStatus: 'connected',
      autoBackupEnabled: true,
      lastBackupAt: '2026-12-20T12:30:00.000Z',
      remoteRev: '015secretrev99999999999999',
      knownRemoteExisted: true,
    });
    renderEnglishCard(coordinator);

    const panel = await screen.findByTestId('cloud-connected-view');
    expect(screen.getByTestId('cloud-connection-tag')).toHaveTextContent('Connected');
    expect(screen.getByTestId('cloud-status-tag')).toHaveTextContent('Backed up');
    expect(screen.getByTestId('cloud-backup-now-btn')).toHaveTextContent('Back up now');
    expect(screen.getByTestId('cloud-last-backup-time')).toHaveTextContent(/2026/);
    expect(screen.getByTestId('cloud-last-backup-time')).not.toHaveTextContent('Never');
    expect(panel).not.toHaveTextContent('015secretrev99999999999999');

    await user.click(screen.getByTestId('cloud-restore-btn'));
    const restoreModal = await screen.findByTestId('cloud-restore-modal');
    expect(restoreModal).toHaveTextContent('Another device');
    expect(screen.getByTestId('cloud-confirm-restore-btn')).toHaveTextContent(
      'Confirm merge restore',
    );
    await user.click(screen.getByTestId('cloud-restore-mode-replace'));
    expect(screen.getByTestId('cloud-restore-replace-warning')).toHaveTextContent(
      'no cross-key atomic transactions',
    );
    expect(restoreModal.textContent ?? '').not.toMatch(/[\u4e00-\u9fff]/);
    await user.click(screen.getByTestId('cloud-cancel-restore-btn'));

    await user.click(screen.getByTestId('cloud-disconnect-btn'));
    const disconnect = await screen.findByTestId('cloud-disconnect-modal');
    expect(disconnect).toHaveTextContent(
      'No local notes and no backup file in Dropbox will be deleted',
    );
    expect(disconnect.textContent ?? '').not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('renders conflict issue text by kind (ignoring persisted Chinese message) without leaking rev', async () => {
    const coordinator = createMockCoordinator({
      ...createDefaultCloudBackupState('2026-12-20T12:30:00.000Z'),
      connectionStatus: 'connected',
      autoBackupEnabled: false,
      autoBackupPauseReason: 'conflict',
      remoteRev: '015secretrev99999999999999',
      issue: {
        kind: 'conflict',
        message: '检测到云端备份文件已被其他设备更新。',
        occurredAt: '2026-12-20T12:30:00.000Z',
        retryCount: 0,
      },
    });
    renderEnglishCard(coordinator);

    const alert = await screen.findByTestId('cloud-conflict-alert');
    expect(alert).toHaveTextContent('Cloud backup version conflict detected');
    expect(alert).toHaveTextContent('updated by another device or an outside action');
    expect(alert.textContent ?? '').not.toMatch(/[\u4e00-\u9fff]/);
    expect(screen.getByTestId('cloud-status-tag')).toHaveTextContent('Conflict');
    expect(screen.getByTestId('cloud-backup-panel')).not.toHaveTextContent('015secret');
  });

  it('shows the English reauth banner by issue kind', async () => {
    const coordinator = createMockCoordinator({
      ...createDefaultCloudBackupState('2026-12-20T12:30:00.000Z'),
      connectionStatus: 'reauth_required',
      issue: {
        kind: 'reauth_required',
        message: 'Dropbox 授权已失效',
        occurredAt: '2026-12-20T12:30:00.000Z',
        retryCount: 0,
      },
    });
    renderEnglishCard(coordinator);
    const alert = await screen.findByTestId('cloud-reauth-alert');
    expect(alert).toHaveTextContent('The Dropbox authorization has expired; reconnect required');
    expect(alert.textContent ?? '').not.toMatch(/[\u4e00-\u9fff]/);
    expect(screen.getByTestId('cloud-status-tag')).toHaveTextContent('Reconnect');
  });
});
