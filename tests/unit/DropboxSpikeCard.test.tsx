import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntdApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { DropboxApiClient } from '@/features/dropboxSpike/dropboxApiClient';
import { DropboxSpikeCard } from '@/features/dropboxSpike/DropboxSpikeCard';
import {
  DropboxSpikeService,
  type IdentityBridge,
} from '@/features/dropboxSpike/dropboxSpikeService';
import { createDropboxSpikeStorage } from '@/features/dropboxSpike/storage';
import {
  DROPBOX_API_BASE_URL,
  DROPBOX_CONTENT_BASE_URL,
  DROPBOX_MINIMAL_SCOPES,
  DROPBOX_OAUTH_TOKEN_URL,
  DROPBOX_SPIKE_FILE_PATH,
} from '@/features/dropboxSpike/types';
import { sideMemoTheme } from '@/styles/theme';

function renderCard(service: DropboxSpikeService) {
  return render(
    <ConfigProvider locale={zhCN} theme={sideMemoTheme}>
      <AntdApp>
        <DropboxSpikeCard service={service} />
      </AntdApp>
    </ConfigProvider>,
  );
}

function createInteractiveSpikeService() {
  const storage = createDropboxSpikeStorage();
  let revCounter = 0;
  let content: string | null = null;
  let currentRev: string | null = null;
  const secretAccessToken = 'sl.ui-test-secret-access-token';
  const secretRefreshToken = 'ui-test-secret-refresh-token';

  const fetchFn: typeof fetch = vi.fn(async (input, init) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers = new Headers(init?.headers);

    if (url === DROPBOX_OAUTH_TOKEN_URL) {
      const params = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
      if (params.get('grant_type') === 'authorization_code') {
        return new Response(
          JSON.stringify({
            access_token: secretAccessToken,
            refresh_token: secretRefreshToken,
            token_type: 'bearer',
            expires_in: 14400,
            scope: DROPBOX_MINIMAL_SCOPES.join(' '),
            account_id: 'dbid:ui-test',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          access_token: 'sl.ui-test-refreshed-secret-token',
          token_type: 'bearer',
          expires_in: 14400,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url === `${DROPBOX_API_BASE_URL}/files/create_folder_v2`) {
      return new Response(JSON.stringify({ metadata: { name: 'spike' } }), { status: 200 });
    }

    if (url === `${DROPBOX_API_BASE_URL}/files/get_metadata`) {
      if (!content || !currentRev) {
        return new Response(
          JSON.stringify({
            error_summary: 'path/not_found/.',
            error: { '.tag': 'path', path: { '.tag': 'not_found' } },
          }),
          { status: 409 },
        );
      }
      return new Response(
        JSON.stringify({
          id: 'id:ui-probe',
          name: 'sidememo-probe.json',
          path_lower: DROPBOX_SPIKE_FILE_PATH,
          path_display: DROPBOX_SPIKE_FILE_PATH,
          rev: currentRev,
          size: content.length,
          server_modified: '2026-12-20T12:00:00Z',
        }),
        { status: 200 },
      );
    }

    if (url === `${DROPBOX_CONTENT_BASE_URL}/files/upload`) {
      const arg = JSON.parse(headers.get('Dropbox-API-Arg') ?? '{}') as {
        mode: unknown;
      };
      if (
        typeof arg.mode === 'object' &&
        arg.mode !== null &&
        (arg.mode as { '.tag'?: string })['.tag'] === 'update' &&
        (arg.mode as { update: string }).update !== currentRev
      ) {
        return new Response(
          JSON.stringify({
            error_summary: 'path/conflict/file/',
            error: {
              '.tag': 'path',
              reason: { '.tag': 'conflict', conflict: { '.tag': 'file' } },
            },
          }),
          { status: 409 },
        );
      }
      revCounter += 1;
      currentRev = `rev000${revCounter}`;
      const nextContent = typeof init?.body === 'string' ? init.body : '';
      content = nextContent;
      return new Response(
        JSON.stringify({
          id: 'id:ui-probe',
          name: 'sidememo-probe.json',
          path_lower: DROPBOX_SPIKE_FILE_PATH,
          path_display: DROPBOX_SPIKE_FILE_PATH,
          rev: currentRev,
          size: nextContent.length,
          server_modified: '2026-12-20T12:00:00Z',
        }),
        { status: 200 },
      );
    }

    if (url === `${DROPBOX_CONTENT_BASE_URL}/files/download`) {
      const meta = {
        id: 'id:ui-probe',
        name: 'sidememo-probe.json',
        path_lower: DROPBOX_SPIKE_FILE_PATH,
        path_display: DROPBOX_SPIKE_FILE_PATH,
        rev: currentRev,
        size: content?.length ?? 0,
        server_modified: '2026-12-20T12:00:00Z',
      };
      return new Response(content ?? '', {
        status: 200,
        headers: {
          'Dropbox-API-Result': JSON.stringify(meta),
        },
      });
    }

    if (url === `${DROPBOX_API_BASE_URL}/files/delete_v2`) {
      const oldRev = currentRev;
      content = null;
      currentRev = null;
      return new Response(JSON.stringify({ metadata: { rev: oldRev } }), { status: 200 });
    }

    if (url === `${DROPBOX_API_BASE_URL}/auth/token/revoke`) {
      return new Response('null', { status: 200 });
    }

    return new Response('{}', { status: 404 });
  });

  const redirectUri = 'https://uiext1234567890uiext1234567890ui.chromiumapp.org/';
  const identityBridge: IdentityBridge = {
    getExtensionId: () => 'uiext1234567890uiext1234567890ui',
    hasIdentityPermission: async () => true,
    requestIdentityPermission: async () => true,
    getRedirectUrl: () => redirectUri,
    launchWebAuthFlow: async (authUrl: string) => {
      const state = new URL(authUrl).searchParams.get('state') ?? '';
      return `${redirectUri}?code=ui-auth-code-secret&state=${encodeURIComponent(state)}`;
    },
  };

  const apiClient = new DropboxApiClient({ storage, fetchFn, sleepFn: async () => undefined });
  const service = new DropboxSpikeService({ storage, apiClient, identityBridge });
  return { service, secretAccessToken, secretRefreshToken };
}

describe('DropboxSpikeCard UI', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('transitions from disconnected to connected, runs probe & conflict actions, and never renders raw tokens', async () => {
    const user = userEvent.setup();
    const { service, secretAccessToken, secretRefreshToken } = createInteractiveSpikeService();

    const { container } = renderCard(service);

    expect(await screen.findByTestId('dropbox-spike-disconnected-view')).toBeInTheDocument();
    expect(screen.getByTestId('dropbox-spike-status-tag')).toHaveTextContent('未连接');
    expect(screen.getByTestId('dropbox-spike-redirect-uri')).toHaveTextContent(
      'https://uiext1234567890uiext1234567890ui.chromiumapp.org/',
    );

    // Connect with App Key
    await user.type(screen.getByTestId('dropbox-spike-app-key-input'), 'spike-ui-app-key');
    await user.click(screen.getByTestId('dropbox-spike-connect-btn'));

    expect(await screen.findByTestId('dropbox-spike-connected-view')).toBeInTheDocument();
    expect(screen.getByTestId('dropbox-spike-status-tag')).toHaveTextContent('已连接');
    expect(screen.getByTestId('dropbox-spike-file-name')).toHaveTextContent(
      'spike/sidememo-probe.json',
    );
    expect(screen.getByTestId('dropbox-spike-token-expiry')).toHaveTextContent('不展示 Token 原文');

    // Create -> Update -> Conflict -> Refresh -> Delete -> Disconnect
    await user.click(screen.getByTestId('dropbox-spike-create-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('dropbox-spike-rev')).toHaveTextContent('rev0001');
    });

    await user.click(screen.getByTestId('dropbox-spike-update-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('dropbox-spike-rev')).toHaveTextContent('rev0002');
    });

    await user.click(screen.getByTestId('dropbox-spike-conflict-btn'));
    expect(await screen.findByTestId('dropbox-spike-conflict-summary')).toHaveTextContent(
      'HTTP 409',
    );
    expect(screen.getByTestId('dropbox-spike-rev')).toHaveTextContent('rev0003');

    await user.click(screen.getByTestId('dropbox-spike-refresh-btn'));
    expect(await screen.findByTestId('dropbox-spike-feedback-alert')).toHaveTextContent(
      'Access Token 刷新成功',
    );

    // Ensure ZERO raw tokens appear anywhere in DOM
    expect(container.textContent).not.toContain(secretAccessToken);
    expect(container.textContent).not.toContain(secretRefreshToken);
    expect(container.textContent).not.toContain('sl.ui-test-refreshed-secret-token');
    expect(container.textContent).not.toContain('ui-auth-code-secret');

    await user.click(screen.getByTestId('dropbox-spike-delete-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('dropbox-spike-rev')).toHaveTextContent('暂无');
    });

    await user.click(screen.getByTestId('dropbox-spike-disconnect-btn'));
    expect(await screen.findByTestId('dropbox-spike-disconnected-view')).toBeInTheDocument();
    expect(screen.getByTestId('dropbox-spike-status-tag')).toHaveTextContent('未连接');
  });
});
