import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createChromeLocalStorageClient } from '@/repositories/storageClient';

describe('createChromeLocalStorageClient', () => {
  const client = createChromeLocalStorageClient();

  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('clears only keys under a valid scoped namespace prefix', async () => {
    await client.set('sidememo:phase1:probe:one', 'a');
    await client.set('sidememo:phase1:probe:two', 'b');
    await client.set('sidememo:phase1:other:keep', 'c');

    const removed = await client.clearByPrefix('sidememo:phase1:probe:');
    expect(removed).toBe(2);

    await expect(client.get('sidememo:phase1:probe:one')).resolves.toBeNull();
    await expect(client.get('sidememo:phase1:probe:two')).resolves.toBeNull();
    await expect(client.get('sidememo:phase1:other:keep')).resolves.toBe('c');
  });

  it('writes multiple entries atomically via setMany and ignores empty payloads', async () => {
    await client.setMany({});
    await expect(client.getByPrefix('sidememo:v1:')).resolves.toEqual({});

    await client.setMany({
      'sidememo:v1:notes:a': { title: 'A' },
      'sidememo:v1:notes:b': { title: 'B' },
    });

    await expect(client.get('sidememo:v1:notes:a')).resolves.toEqual({ title: 'A' });
    await expect(client.get('sidememo:v1:notes:b')).resolves.toEqual({ title: 'B' });
  });

  it.each([
    ['empty string', ''],
    ['whitespace only', '   '],
    ['root delimiter', ':'],
    ['missing trailing delimiter', 'sidememo:phase1:probe'],
    ['root app namespace without sub-namespace', 'sidememo:'],
    ['empty namespace segment', 'sidememo::probe:'],
    ['trailing empty segment', 'sidememo:phase1::'],
    ['leading whitespace', ' sidememo:phase1:probe:'],
    ['trailing whitespace', 'sidememo:phase1:probe: '],
    ['wildcard character', 'sidememo:phase1:*'],
    ['uppercase characters', 'SideMemo:phase1:probe:'],
    ['non-sidememo namespace', 'other:phase1:probe:'],
  ])(
    'rejects dangerous or invalid clearByPrefix prefix (%s) without deleting data',
    async (_label, invalidPrefix) => {
      await client.set('sidememo:phase1:probe:record', 'important');
      await client.set('other:phase1:probe:record', 'external');

      await expect(client.clearByPrefix(invalidPrefix)).rejects.toThrow(
        /Invalid storage namespace prefix/,
      );

      await expect(client.get('sidememo:phase1:probe:record')).resolves.toBe('important');
      await expect(client.get('other:phase1:probe:record')).resolves.toBe('external');
    },
  );
});
