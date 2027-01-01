import { generateChromeMessages, parseMessagesText, type ChromeMessage } from '@wxt-dev/i18n/build';
import { vi } from 'vitest';
import { browser } from 'wxt/browser';
import { resolveAppLocale, type AppLocale } from '@/i18n/locale';
import enYaml from '../../src/locales/en.yml?raw';
import zhCnYaml from '../../src/locales/zh_CN.yml?raw';

const catalogs: Record<AppLocale, Record<string, ChromeMessage>> = {
  en: generateChromeMessages(parseMessagesText(enYaml, 'YAML')),
  zh_CN: generateChromeMessages(parseMessagesText(zhCnYaml, 'YAML')),
};

export function getCompiledLocaleCatalog(locale: AppLocale): Record<string, ChromeMessage> {
  return catalogs[locale];
}

function applyChromeSubstitutions(entry: ChromeMessage, substitutions?: string | string[]): string {
  const subs =
    substitutions === undefined
      ? []
      : Array.isArray(substitutions)
        ? substitutions.map(String)
        : [String(substitutions)];

  let result = entry.message;

  if (entry.placeholders) {
    for (const [name, placeholder] of Object.entries(entry.placeholders)) {
      const resolved = placeholder.content.replace(/\$(\d+)/g, (match, indexStr: string) => {
        const idx = Number(indexStr) - 1;
        return idx >= 0 && idx < subs.length ? (subs[idx] ?? '') : match;
      });
      const pattern = new RegExp(`\\$${name}\\$`, 'gi');
      result = result.replace(pattern, () => resolved);
    }
  }

  result = result.replace(/\$(\d+)/g, (_match, indexStr: string) => {
    const idx = Number(indexStr) - 1;
    return idx >= 0 && idx < subs.length ? (subs[idx] ?? '') : '';
  });

  return result.replaceAll('$$', '$');
}

/**
 * Mocks `browser.i18n.getUILanguage` and `browser.i18n.getMessage` using the real compiled
 * `src/locales/{en,zh_CN}.yml` catalogs with Chrome's placeholder/substitution semantics.
 * Unsupported languages (including Traditional Chinese) automatically fall back to `en`.
 */
export function mockBrowserI18nLocale(uiLanguage: string): AppLocale {
  const appLocale = resolveAppLocale(uiLanguage);
  const catalog = catalogs[appLocale];

  vi.spyOn(browser.i18n, 'getUILanguage').mockReturnValue(uiLanguage);
  vi.spyOn(browser.i18n, 'getMessage').mockImplementation(((
    key: string,
    substitutions?: string | string[],
  ) => {
    const entry = catalog[key];
    if (!entry) {
      return '';
    }
    return applyChromeSubstitutions(entry, substitutions);
  }) as typeof browser.i18n.getMessage);

  return appLocale;
}
