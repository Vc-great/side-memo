export interface ClipboardCopyResult {
  ok: boolean;
  error?: string;
}

/**
 * Writes raw Markdown text directly to the system clipboard without adding
 * titles or extra metadata, returning a structured result for UI feedback.
 */
export async function copyMarkdownToClipboard(markdown: string): Promise<ClipboardCopyResult> {
  if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') {
    return {
      ok: false,
      error: '当前环境不支持直接写入剪贴板',
    };
  }

  try {
    await navigator.clipboard.writeText(markdown);
    return { ok: true };
  } catch (error: unknown) {
    const detail = error instanceof Error && error.message.trim().length > 0 ? error.message : '';
    return {
      ok: false,
      error: detail
        ? `复制失败（${detail}），请检查剪贴板权限或手动复制`
        : '复制失败，请检查剪贴板权限或手动复制',
    };
  }
}
