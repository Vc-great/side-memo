import type { Locale } from 'antd/es/locale';
import enUS from 'antd/locale/en_US';
import zhCN from 'antd/locale/zh_CN';

/** SideMemo only supports Simplified Chinese and English. */
export type AppLocale = 'zh_CN' | 'en';

export const DEFAULT_LOCALE: AppLocale = 'en';

/**
 * Normalize any browser UI language tag to a supported app locale.
 * Only `zh`, `zh-CN`, `zh_CN`, `zh-Hans*` (and `zh-SG`) map to Simplified Chinese.
 * Traditional Chinese (`zh-TW`, `zh-HK`, `zh-MO`, `zh-Hant*`) and every other language fall back to English.
 */
export function resolveAppLocale(raw: string | null | undefined): AppLocale {
  if (typeof raw !== 'string') return DEFAULT_LOCALE;
  const parts = raw.trim().replaceAll('_', '-').toLowerCase().split('-').filter(Boolean);
  if (parts[0] !== 'zh') return DEFAULT_LOCALE;
  const rest = parts.slice(1);
  if (rest.length === 0) return 'zh_CN';
  if (rest.includes('hant') || rest.some((p) => p === 'tw' || p === 'hk' || p === 'mo')) {
    return DEFAULT_LOCALE;
  }
  if (rest.includes('hans') || rest.includes('cn') || rest.includes('sg')) return 'zh_CN';
  return DEFAULT_LOCALE;
}

/** Read the browser UI language (extension API first, `navigator.language` as fallback). */
export function getUILanguage(): string {
  try {
    const globalBrowser = (globalThis as { browser?: { i18n?: { getUILanguage?: () => string } } })
      .browser;
    const globalChrome = (globalThis as { chrome?: { i18n?: { getUILanguage?: () => string } } })
      .chrome;
    const fromApi = (globalBrowser?.i18n ?? globalChrome?.i18n)?.getUILanguage?.();
    if (fromApi) return fromApi;
  } catch {
    // fall through to navigator.language
  }
  return typeof navigator !== 'undefined' ? (navigator.language ?? '') : '';
}

export function getAppLocale(): AppLocale {
  return resolveAppLocale(getUILanguage());
}

/** HTML `lang` attribute value for a locale. */
export function getHtmlLang(locale: AppLocale = getAppLocale()): string {
  return locale === 'zh_CN' ? 'zh-CN' : 'en';
}

/** BCP-47 tag used by `Intl` formatters. */
export function getIntlLocale(locale: AppLocale = getAppLocale()): string {
  return locale === 'zh_CN' ? 'zh-CN' : 'en-US';
}

/** Ant Design locale object for `ConfigProvider`. */
export function getAntdLocale(locale: AppLocale = getAppLocale()): Locale {
  return locale === 'zh_CN' ? zhCN : enUS;
}

/**
 * Set `<html lang>` and `document.title` for the current entrypoint.
 * `title` must be an already-translated string (resolve it with `t(...)` at the call site).
 */
export function applyDocumentLocale(title: string, locale: AppLocale = getAppLocale()): void {
  document.documentElement.lang = getHtmlLang(locale);
  document.title = title;
}

export function formatDateTime(
  value: Date | number | string,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' },
  locale: AppLocale = getAppLocale(),
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(getIntlLocale(locale), options).format(date);
}

export function formatNumber(
  value: number,
  options?: Intl.NumberFormatOptions,
  locale: AppLocale = getAppLocale(),
): string {
  return new Intl.NumberFormat(getIntlLocale(locale), options).format(value);
}
