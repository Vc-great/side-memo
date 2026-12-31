import { t } from '@/i18n';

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
      error: t('sidepanel.clipboard.unsupported'),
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
        ? t('sidepanel.clipboard.failedWithDetail', [detail])
        : t('sidepanel.clipboard.failed'),
    };
  }
}
