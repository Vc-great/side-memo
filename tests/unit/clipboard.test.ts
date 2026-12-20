import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyMarkdownToClipboard } from '@/utils/clipboard';

describe('copyMarkdownToClipboard', () => {
  const originalClipboard = navigator.clipboard;

  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: originalClipboard,
    });
    vi.restoreAllMocks();
  });

  it('writes exact Markdown body without appending titles or metadata', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const markdown = '# 标题\n\n- [x] 任务项\n\n```ts\nconst a = 1;\n```';
    const result = await copyMarkdownToClipboard(markdown);

    expect(result).toEqual({ ok: true });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(markdown);
  });

  it('returns clear error when clipboard API is unavailable', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });

    const result = await copyMarkdownToClipboard('hello');

    expect(result.ok).toBe(false);
    expect(result.error).toContain('不支持直接写入剪贴板');
  });

  it('returns clear error when clipboard writeText rejects', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('Permission denied'));
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const result = await copyMarkdownToClipboard('hello');

    expect(result.ok).toBe(false);
    expect(result.error).toContain('复制失败');
    expect(result.error).toContain('Permission denied');
  });
});
