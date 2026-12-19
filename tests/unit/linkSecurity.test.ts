import { afterEach, describe, expect, it, vi } from 'vitest';
import { isSafeExternalUrl, openSafeExternalLink } from '@/features/editor/linkSecurity';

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
});
