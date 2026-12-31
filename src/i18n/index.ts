/**
 * Shared i18n entry. UI code imports `t` and the locale helpers from `@/i18n`.
 * Message catalogs live in `src/locales/{en,zh_CN}.yml` (see docs/design/phase-2c-i18n-architecture.md).
 */
import { i18n } from '#i18n';

export const t = i18n.t;
export * from './locale';
