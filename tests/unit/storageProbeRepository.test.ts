import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import {
  createStorageProbeRepository,
  STORAGE_PROBE_KEY,
  STORAGE_PROBE_NAMESPACE,
} from '@/repositories/storageProbeRepository';

describe('storageProbeRepository', () => {
  const repository = createStorageProbeRepository();

  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('returns null when no probe record exists', async () => {
    await expect(repository.read()).resolves.toBeNull();
    await expect(repository.countNamespaceKeys()).resolves.toBe(0);
  });

  it('supports create, read, update, and remove lifecycle', async () => {
    const created = await repository.create('initial value');
    expect(created.id).toBe('probe-primary');
    expect(created.value).toBe('initial value');
    expect(created.revision).toBe(1);

    const fetched = await repository.read();
    expect(fetched).toEqual(created);

    const updated = await repository.update('updated value');
    expect(updated.value).toBe('updated value');
    expect(updated.revision).toBe(2);

    const fetchedAfterUpdate = await repository.read();
    expect(fetchedAfterUpdate?.value).toBe('updated value');
    expect(fetchedAfterUpdate?.revision).toBe(2);

    await repository.remove();
    await expect(repository.read()).resolves.toBeNull();
  });

  it('clears only keys inside the isolated probe namespace', async () => {
    await repository.create('probe record');
    await fakeBrowser.storage.local.set({
      [`${STORAGE_PROBE_NAMESPACE}extra`]: { temp: true },
      'sidememo:other:preserved': 'keep-me',
    });

    await expect(repository.countNamespaceKeys()).resolves.toBe(2);

    const removedCount = await repository.clearNamespace();
    expect(removedCount).toBe(2);
    await expect(repository.countNamespaceKeys()).resolves.toBe(0);

    const preserved = await fakeBrowser.storage.local.get('sidememo:other:preserved');
    expect(preserved['sidememo:other:preserved']).toBe('keep-me');
  });

  it('returns null safely when stored payload is malformed', async () => {
    await fakeBrowser.storage.local.set({
      [STORAGE_PROBE_KEY]: { invalid: true },
    });

    await expect(repository.read()).resolves.toBeNull();
  });
});
