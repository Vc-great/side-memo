const SAFE_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/**
 * 校验外部链接是否使用受信任的安全协议（仅允许 `http:`、`https:`、`mailto:`）。
 * 拒绝 `javascript:`、`data:`、`vbscript:`、`file:`、相对路径、空字符串及格式非法 URL。
 */
export function isSafeExternalUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return false;
  }

  try {
    const parsed = new URL(trimmed);
    if (!SAFE_EXTERNAL_PROTOCOLS.has(parsed.protocol)) {
      return false;
    }
    if (parsed.protocol === 'mailto:') {
      return parsed.pathname.trim().length > 0;
    }
    return parsed.hostname.length > 0;
  } catch {
    return false;
  }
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
