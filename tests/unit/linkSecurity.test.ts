import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getBlockedLinkMessage,
  getExternalLinkBlockReason,
  isSafeExternalUrl,
  openSafeExternalLink,
} from '@/features/editor/linkSecurity';
import { mockBrowserI18nLocale } from './i18nTestUtils';

describe('linkSecurity', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('isSafeExternalUrl', () => {
    it('allows http, https, and mailto protocols', () => {
      expect(isSafeExternalUrl('https://example.com')).toBe(true);
      expect(isSafeExternalUrl('http://localhost:3000/docs?q=1#sec')).toBe(true);
      expect(isSafeExternalUrl('https://developer.chrome.com/docs/extensions/')).toBe(true);
      expect(isSafeExternalUrl('mailto:team@sidememo.dev')).toBe(true);
      expect(isSafeExternalUrl('  https://example.com/path  ')).toBe(true);
      expect(isSafeExternalUrl('HTTPS://EXAMPLE.COM/UPPER')).toBe(true);
    });

    it('rejects dangerous protocols', () => {
      expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
      expect(isSafeExternalUrl('JAVASCRIPT:void(0)')).toBe(false);
      expect(isSafeExternalUrl('  javascript:alert(document.cookie)  ')).toBe(false);
      expect(isSafeExternalUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
      expect(isSafeExternalUrl('vbscript:msgbox(1)')).toBe(false);
      expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false);
      expect(isSafeExternalUrl('chrome://extensions')).toBe(false);
      expect(isSafeExternalUrl('chrome-extension://abcdef/options.html')).toBe(false);
      expect(isSafeExternalUrl('blob:https://example.com/123')).toBe(false);
    });

    it('rejects relative paths, empty strings, and malformed URLs', () => {
      expect(isSafeExternalUrl('')).toBe(false);
      expect(isSafeExternalUrl('   ')).toBe(false);
      expect(isSafeExternalUrl('/relative/path')).toBe(false);
      expect(isSafeExternalUrl('./local.md')).toBe(false);
      expect(isSafeExternalUrl('../parent.md')).toBe(false);
      expect(isSafeExternalUrl('//example.com/protocol-relative')).toBe(false);
      expect(isSafeExternalUrl('#heading-anchor')).toBe(false);
      expect(isSafeExternalUrl('not a valid url')).toBe(false);
      expect(isSafeExternalUrl('mailto:')).toBe(false);
      expect(isSafeExternalUrl('mailto:   ')).toBe(false);
    });
  });

  describe('openSafeExternalLink', () => {
    it('opens safe URLs in a new tab with noopener,noreferrer', () => {
      const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);

      expect(openSafeExternalLink('https://example.com/notes')).toBe(true);
      expect(openSpy).toHaveBeenCalledTimes(1);
      expect(openSpy).toHaveBeenCalledWith(
        'https://example.com/notes',
        '_blank',
        'noopener,noreferrer',
      );
    });

    it('trims safe URLs before opening', () => {
      const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);

      expect(openSafeExternalLink('  mailto:hello@example.com  ')).toBe(true);
      expect(openSpy).toHaveBeenCalledWith(
        'mailto:hello@example.com',
        '_blank',
        'noopener,noreferrer',
      );
    });

    it('blocks unsafe or malformed URLs without calling window.open', () => {
      const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);

      expect(openSafeExternalLink('javascript:alert(1)')).toBe(false);
      expect(openSafeExternalLink('data:text/html,<h1>x</h1>')).toBe(false);
      expect(openSafeExternalLink('vbscript:msgbox(1)')).toBe(false);
      expect(openSafeExternalLink('file:///etc/hosts')).toBe(false);
      expect(openSafeExternalLink('/relative/path')).toBe(false);
      expect(openSafeExternalLink('')).toBe(false);

      expect(openSpy).not.toHaveBeenCalled();
    });
  });

  describe('block reasons and localized messages', () => {
    it('returns stable block reason codes', () => {
      expect(getExternalLinkBlockReason('https://example.com')).toBeNull();
      expect(getExternalLinkBlockReason('mailto:team@sidememo.dev')).toBeNull();
      expect(getExternalLinkBlockReason('')).toBe('EMPTY');
      expect(getExternalLinkBlockReason('   ')).toBe('EMPTY');
      expect(getExternalLinkBlockReason('javascript:alert(1)')).toBe('UNSUPPORTED_PROTOCOL');
      expect(getExternalLinkBlockReason('data:text/html,x')).toBe('UNSUPPORTED_PROTOCOL');
      expect(getExternalLinkBlockReason('file:///etc/passwd')).toBe('UNSUPPORTED_PROTOCOL');
      expect(getExternalLinkBlockReason('/relative/path')).toBe('INVALID_URL');
      expect(getExternalLinkBlockReason('not a url')).toBe('INVALID_URL');
      expect(getExternalLinkBlockReason('mailto:')).toBe('INVALID_URL');
    });

    it('returns localized blocked-link messages in zh-CN, en, and unsupported fallback locales', () => {
      mockBrowserI18nLocale('zh-CN');
      expect(getBlockedLinkMessage('EMPTY')).toBe('已拦截空链接。');
      expect(getBlockedLinkMessage('INVALID_URL')).toBe('已拦截无效的链接地址。');
      expect(getBlockedLinkMessage('UNSUPPORTED_PROTOCOL')).toBe(
        '已拦截不支持的链接协议，仅允许 http、https 和 mailto 链接。',
      );

      for (const uiLocale of ['en', 'ja', 'zh-TW']) {
        mockBrowserI18nLocale(uiLocale);
        expect(getBlockedLinkMessage('EMPTY')).toBe('Blocked an empty link.');
        expect(getBlockedLinkMessage('INVALID_URL')).toBe('Blocked an invalid link URL.');
        expect(getBlockedLinkMessage('UNSUPPORTED_PROTOCOL')).toBe(
          'Blocked an unsupported link protocol. Only http, https, and mailto links are allowed.',
        );
      }
    });
  });
});
