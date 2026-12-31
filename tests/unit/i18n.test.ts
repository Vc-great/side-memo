import { afterEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import enUS from 'antd/locale/en_US';
import zhCN from 'antd/locale/zh_CN';
import {
  applyDocumentLocale,
  formatDateTime,
  formatNumber,
  getAntdLocale,
  getAppLocale,
  getHtmlLang,
  resolveAppLocale,
  t,
} from '@/i18n';
import en from '../../src/locales/en.yml?raw';
import zh from '../../src/locales/zh_CN.yml?raw';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('resolveAppLocale', () => {
  it.each([
    ['zh', 'zh_CN'],
    ['zh-CN', 'zh_CN'],
    ['zh_CN', 'zh_CN'],
    ['zh-cn', 'zh_CN'],
    ['zh-Hans', 'zh_CN'],
    ['zh-Hans-CN', 'zh_CN'],
    ['zh-SG', 'zh_CN'],
    ['zh-TW', 'en'],
    ['zh-HK', 'en'],
    ['zh-Hant', 'en'],
    ['zh-Hant-TW', 'en'],
    ['en', 'en'],
    ['en-US', 'en'],
    ['fr', 'en'],
    ['de', 'en'],
    ['ja', 'en'],
    ['ro', 'en'],
    ['', 'en'],
    [null, 'en'],
    [undefined, 'en'],
  ] as const)('%s -> %s', (input, expected) => {
    expect(resolveAppLocale(input)).toBe(expected);
  });
});

describe('browser UI language integration', () => {
  it('reads getUILanguage and maps to locale, html lang and antd locale', () => {
    vi.spyOn(browser.i18n, 'getUILanguage').mockReturnValue('zh-CN');
    expect(getAppLocale()).toBe('zh_CN');
    expect(getHtmlLang()).toBe('zh-CN');
    expect(getAntdLocale()).toBe(zhCN);
  });

  it('falls back to English for unsupported languages', () => {
    vi.spyOn(browser.i18n, 'getUILanguage').mockReturnValue('fr');
    expect(getAppLocale()).toBe('en');
    expect(getHtmlLang()).toBe('en');
    expect(getAntdLocale()).toBe(enUS);
  });

  it('applyDocumentLocale sets html lang and title', () => {
    applyDocumentLocale('Hello', 'zh_CN');
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(document.title).toBe('Hello');
    applyDocumentLocale('Hi', 'en');
    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe('Hi');
  });

  it('formats dates and numbers per locale', () => {
    const date = new Date(Date.UTC(2026, 0, 2, 3, 4));
    expect(formatDateTime(date, { dateStyle: 'long', timeZone: 'UTC' }, 'en')).toBe(
      'January 2, 2026',
    );
    expect(formatDateTime(date, { dateStyle: 'long', timeZone: 'UTC' }, 'zh_CN')).toBe(
      '2026年1月2日',
    );
    expect(formatDateTime('invalid')).toBe('');
    expect(formatNumber(1234567.5, undefined, 'en')).toBe('1,234,567.5');
  });
});

describe('@wxt-dev/i18n message lookup', () => {
  it('reads messages, substitutions and plurals through browser.i18n', () => {
    const spy = vi.spyOn(browser.i18n, 'getMessage').mockImplementation(((
      key: string,
      subs?: string[],
    ) => {
      const raw: Record<string, string> = {
        document_optionsTitle: 'SideMemo Settings',
        greeting: 'Hello $1',
        items: 'no items | one item | $1 items',
      };
      // Emulate Chrome's positional `$1` substitution.
      return (raw[key] ?? '').replace('$1', subs?.[0] ?? '$1');
    }) as typeof browser.i18n.getMessage);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(t('document.optionsTitle')).toBe('SideMemo Settings');
    expect(spy).toHaveBeenCalledWith('document_optionsTitle');
    // @ts-expect-error test-only key not in the generated catalog
    expect(t('greeting', ['Ann'])).toBe('Hello Ann');
    // @ts-expect-error test-only key not in the generated catalog
    expect(t('items', 0)).toBe('no items');
    // @ts-expect-error test-only key not in the generated catalog
    expect(t('items', 1)).toBe('one item');
    // @ts-expect-error test-only key not in the generated catalog
    expect(t('items', 5)).toBe('5 items');
  });
});

describe('locale catalogs', () => {
  it('en and zh_CN define the same top-level keys', () => {
    const keysOf = (src: string) =>
      src
        .split('\n')
        .filter((l) => /^\s*[A-Za-z]/.test(l) && !l.trimStart().startsWith('#'))
        .map((l) => l.replace(/:.*$/, '').trim());
    expect(keysOf(zh)).toEqual(keysOf(en));
  });
});
