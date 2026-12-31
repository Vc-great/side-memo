import { t } from '@/i18n';

const SAFE_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

export type ExternalLinkBlockReason = 'EMPTY' | 'INVALID_URL' | 'UNSUPPORTED_PROTOCOL';

/**
 * 返回外链被安全策略拦截的稳定原因码；若链接安全则返回 `null`。
 * 仅允许 `http:`、`https:`、`mailto:`，拒绝危险协议、相对路径、空字符串与非法 URL。
 */
export function getExternalLinkBlockReason(rawUrl: string): ExternalLinkBlockReason | null {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return 'EMPTY';
  }

  try {
    const parsed = new URL(trimmed);
    if (!SAFE_EXTERNAL_PROTOCOLS.has(parsed.protocol)) {
      return 'UNSUPPORTED_PROTOCOL';
    }
    if (parsed.protocol === 'mailto:') {
      return parsed.pathname.trim().length > 0 ? null : 'INVALID_URL';
    }
    return parsed.hostname.length > 0 ? null : 'INVALID_URL';
  } catch {
    return 'INVALID_URL';
  }
}

/**
 * 根据稳定拦截原因码返回本地化提示文案。
 */
export function getBlockedLinkMessage(reason: ExternalLinkBlockReason = 'INVALID_URL'): string {
  switch (reason) {
    case 'EMPTY':
      return t('editor.link.blockedEmpty');
    case 'UNSUPPORTED_PROTOCOL':
      return t('editor.link.blockedUnsupported');
    case 'INVALID_URL':
    default:
      return t('editor.link.blockedInvalid');
  }
}

/**
 * 校验外部链接是否使用受信任的安全协议（仅允许 `http:`、`https:`、`mailto:`）。
 * 拒绝 `javascript:`、`data:`、`vbscript:`、`file:`、相对路径、空字符串及格式非法 URL。
 */
export function isSafeExternalUrl(rawUrl: string): boolean {
  return getExternalLinkBlockReason(rawUrl) === null;
}

/**
 * 仅在 URL 通过协议白名单校验时，以 `noopener,noreferrer` 在新标签页安全打开外部链接。
 */
export function openSafeExternalLink(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!isSafeExternalUrl(trimmed)) {
    return false;
  }

  window.open(trimmed, '_blank', 'noopener,noreferrer');
  return true;
}
