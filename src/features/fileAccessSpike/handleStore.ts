import type { SpikeDirectoryHandle } from './types';

export const SPIKE_IDB_NAME = 'sidememo-file-access-spike-v1';
export const SPIKE_IDB_VERSION = 1;
export const SPIKE_IDB_STORE_NAME = 'handles';
export const SPIKE_DIRECTORY_HANDLE_KEY = 'probe-directory-handle';

export interface DirectoryHandleStore {
  save(handle: SpikeDirectoryHandle): Promise<void>;
  load(): Promise<SpikeDirectoryHandle | null>;
  clear(): Promise<void>;
}

export function isSpikeDirectoryHandle(value: unknown): value is SpikeDirectoryHandle {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    candidate.kind === 'directory' &&
    typeof candidate.name === 'string' &&
    typeof candidate.getFileHandle === 'function' &&
    typeof candidate.removeEntry === 'function'
  );
}

function getDefaultIndexedDB(): IDBFactory | null {
  if (typeof globalThis.indexedDB === 'undefined' || globalThis.indexedDB === null) {
    return null;
  }
  return globalThis.indexedDB;
}

function openHandleDatabase(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = idb.open(SPIKE_IDB_NAME, SPIKE_IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SPIKE_IDB_STORE_NAME)) {
        db.createObjectStore(SPIKE_IDB_STORE_NAME);
      }
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('无法打开文件句柄 IndexedDB 数据库。'));
    };
    request.onblocked = () => {
      reject(new Error('文件句柄 IndexedDB 数据库升级被阻塞，请关闭其他占用页面后重试。'));
    };
  });
}

function runStoreTransaction<T>(
  idb: IDBFactory,
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openHandleDatabase(idb).then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let settled = false;
        let resultValue: T;

        const finishReject = (reason: unknown) => {
          if (settled) {
            return;
          }
          settled = true;
          db.close();
          reject(reason instanceof Error ? reason : new Error(String(reason)));
        };

        let tx: IDBTransaction;
        try {
          tx = db.transaction(SPIKE_IDB_STORE_NAME, mode);
        } catch (error: unknown) {
          finishReject(error);
          return;
        }

        const store = tx.objectStore(SPIKE_IDB_STORE_NAME);
        let request: IDBRequest<T>;
        try {
          request = executor(store);
        } catch (error: unknown) {
          finishReject(error);
          return;
        }

        request.onsuccess = () => {
          resultValue = request.result;
        };
        request.onerror = () => {
          finishReject(request.error ?? new Error('IndexedDB 请求执行失败。'));
        };

        tx.oncomplete = () => {
          if (settled) {
            return;
          }
          settled = true;
          db.close();
          resolve(resultValue);
        };
        tx.onerror = () => {
          finishReject(tx.error ?? new Error('IndexedDB 事务执行失败。'));
        };
        tx.onabort = () => {
          finishReject(tx.error ?? new Error('IndexedDB 事务已中止。'));
        };
      }),
  );
}

/**
 * Minimal isolated IndexedDB persistence boundary for FileSystemDirectoryHandle.
 * Storing a handle ONLY persists the directory reference; permission state must
 * always be verified via queryPermission / requestPermission before file I/O.
 */
export function createDirectoryHandleStore(
  getIndexedDB: () => IDBFactory | null = getDefaultIndexedDB,
): DirectoryHandleStore {
  return {
    async save(handle: SpikeDirectoryHandle): Promise<void> {
      const idb = getIndexedDB();
      if (!idb) {
        throw new Error('当前运行环境不支持 IndexedDB，无法持久化目录句柄。');
      }
      await runStoreTransaction(idb, 'readwrite', (store) =>
        store.put(handle, SPIKE_DIRECTORY_HANDLE_KEY),
      );
    },

    async load(): Promise<SpikeDirectoryHandle | null> {
      const idb = getIndexedDB();
      if (!idb) {
        return null;
      }
      const raw = await runStoreTransaction<unknown>(idb, 'readonly', (store) =>
        store.get(SPIKE_DIRECTORY_HANDLE_KEY),
      );
      if (raw === undefined || raw === null) {
        return null;
      }
      if (!isSpikeDirectoryHandle(raw)) {
        return null;
      }
      return raw;
    },

    async clear(): Promise<void> {
      const idb = getIndexedDB();
      if (!idb) {
        return;
      }
      await runStoreTransaction(idb, 'readwrite', (store) =>
        store.delete(SPIKE_DIRECTORY_HANDLE_KEY),
      );
    },
  };
}

export const directoryHandleStore: DirectoryHandleStore = createDirectoryHandleStore();
