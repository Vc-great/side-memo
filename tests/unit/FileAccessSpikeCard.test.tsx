import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App as AntdApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { FileAccessSpikeCard } from '@/features/fileAccessSpike/FileAccessSpikeCard';
import type { DirectoryHandleStore } from '@/features/fileAccessSpike/handleStore';
import { createProbeFileService } from '@/features/fileAccessSpike/probeFileService';
import type {
  ContextProbeResult,
  SpikeDirectoryHandle,
  SpikePermissionState,
} from '@/features/fileAccessSpike/types';
import { sideMemoTheme } from '@/styles/theme';

function createUiFakeDirectory(name: string, initialPermission: SpikePermissionState = 'granted') {
  const files = new Map<string, string>();
  let permission = initialPermission;

  const handle: SpikeDirectoryHandle = {
    kind: 'directory',
    name,
    queryPermission: async () => permission,
    requestPermission: async () => {
      permission = 'granted';
      return permission;
    },
    async getFileHandle(fileName, options) {
      if (!files.has(fileName) && !options?.create) {
        const err = new Error('not found');
        err.name = 'NotFoundError';
        throw err;
      }
      if (!files.has(fileName)) {
        files.set(fileName, '');
      }
      return {
        kind: 'file',
        name: fileName,
        async getFile() {
          return { text: async () => files.get(fileName) ?? '' };
        },
        async createWritable() {
          let buf = '';
          return {
            async write(chunk: string) {
              buf += chunk;
            },
            async close() {
              files.set(fileName, buf);
            },
          };
        },
      };
    },
    async removeEntry(fileName) {
      files.delete(fileName);
    },
    values() {
      return {
        async *[Symbol.asyncIterator]() {
          for (const key of files.keys()) {
            yield key;
          }
        },
      };
    },
  };

  return {
    handle,
    setPermission(next: SpikePermissionState) {
      permission = next;
    },
  };
}

function createMemoryStore(initial: SpikeDirectoryHandle | null = null): DirectoryHandleStore {
  let current = initial;
  return {
    async save(handle) {
      current = handle;
    },
    async load() {
      return current;
    },
    async clear() {
      current = null;
    },
  };
}

function renderCard(props: React.ComponentProps<typeof FileAccessSpikeCard>) {
  return render(
    <ConfigProvider locale={zhCN} theme={sideMemoTheme}>
      <AntdApp>
        <FileAccessSpikeCard {...props} />
      </AntdApp>
    </ConfigProvider>,
  );
}

describe('FileAccessSpikeCard UI', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('supports picking directory, writing, reading, deleting probe file, and unbinding', async () => {
    const user = userEvent.setup();
    const fakeDir = createUiFakeDirectory('iCloud-SideMemo-Test', 'granted');
    const store = createMemoryStore();
    const service = createProbeFileService({
      handleStore: store,
      getDirectoryPicker: () => async () => fakeDir.handle,
    });

    renderCard({ service, debounceMs: 50 });

    expect(screen.getByTestId('spike-current-dir')).toHaveTextContent('未绑定');
    expect(screen.getByTestId('spike-rw-permission-tag')).toHaveTextContent('未绑定目录');

    await user.click(screen.getByTestId('spike-pick-dir-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('spike-current-dir')).toHaveTextContent('iCloud-SideMemo-Test');
      expect(screen.getByTestId('spike-rw-permission-tag')).toHaveTextContent('granted');
    });

    await user.click(screen.getByTestId('spike-write-file-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('spike-last-result-alert')).toHaveTextContent('已创建并校验');
      expect(screen.getByTestId('spike-payload-preview')).toHaveTextContent(
        'sidememo-file-access-spike-v1',
      );
    });

    await user.click(screen.getByTestId('spike-read-file-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('spike-last-result-alert')).toHaveTextContent('读取并校验');
    });

    await user.click(screen.getByTestId('spike-delete-file-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('spike-last-result-alert')).toHaveTextContent('已清理测试文件');
    });

    await user.click(screen.getByTestId('spike-unbind-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('spike-current-dir')).toHaveTextContent('未绑定');
    });
  });

  it('shows re-authorization button when persisted handle has prompt permission and supports context probes', async () => {
    const user = userEvent.setup();
    const fakeDir = createUiFakeDirectory('Persisted-Dir', 'prompt');
    const store = createMemoryStore(fakeDir.handle);
    const service = createProbeFileService({
      handleStore: store,
      getDirectoryPicker: () => async () => fakeDir.handle,
    });

    const bgProbe = vi.fn(async (): Promise<ContextProbeResult> => ({
      ok: true,
      context: 'background',
      action: 'inspect',
      capabilities: {
        hasIndexedDB: true,
        hasShowDirectoryPicker: false,
        hasFileSystemDirectoryHandle: true,
      },
      status: {
        apiSupported: false,
        hasHandle: true,
        directoryName: 'Persisted-Dir',
        readPermission: 'granted',
        readWritePermission: 'granted',
        directoryAccessible: true,
        canOperate: true,
        checkedAt: new Date().toISOString(),
        checkedInContext: 'background',
        errorCode: null,
        errorMessage: null,
      },
    }));

    renderCard({ service, backgroundProbe: bgProbe });

    await waitFor(() => {
      expect(screen.getByTestId('spike-current-dir')).toHaveTextContent('Persisted-Dir');
      expect(screen.getByTestId('spike-rw-permission-tag')).toHaveTextContent('prompt');
      expect(screen.getByTestId('spike-reauth-btn')).toBeInTheDocument();
    });

    await user.click(screen.getByTestId('spike-reauth-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('spike-rw-permission-tag')).toHaveTextContent('granted');
      expect(screen.queryByTestId('spike-reauth-btn')).not.toBeInTheDocument();
    });

    await user.click(screen.getByTestId('spike-bg-inspect-btn'));
    await waitFor(() => {
      expect(bgProbe).toHaveBeenCalledWith('inspect');
      expect(screen.getByTestId('spike-context-background')).toHaveTextContent('Picker: 无');
    });
  });
});
