import { t } from '@/i18n';
import type { BackupPayload } from '@/schemas/notes';

const MAX_FILENAME_LENGTH = 80;
const UNSAFE_FILENAME_CHARS = /[\\/:*?"<>|]/g;
const LEADING_OR_TRAILING_DOTS_AND_SPACES = /^[.\s]+|[.\s]+$/g;
const COLLAPSE_WHITESPACE = /\s+/g;

function stripControlChars(input: string): string {
  let result = '';
  for (const char of input) {
    const code = char.codePointAt(0);
    if (code === undefined) {
      continue;
    }
    if (code <= 0x1f || code === 0x7f) {
      continue;
    }
    result += char;
  }
  return result;
}

function cleanFilenameSegment(input: string): string {
  const withoutControls = stripControlChars(input);
  const withoutUnsafe = withoutControls.replace(UNSAFE_FILENAME_CHARS, '');
  const collapsed = withoutUnsafe.replace(COLLAPSE_WHITESPACE, ' ');
  const trimmed = collapsed.replace(LEADING_OR_TRAILING_DOTS_AND_SPACES, '');
  const codePoints = Array.from(trimmed);
  const truncated =
    codePoints.length > MAX_FILENAME_LENGTH
      ? codePoints.slice(0, MAX_FILENAME_LENGTH).join('')
      : trimmed;
  return truncated.replace(LEADING_OR_TRAILING_DOTS_AND_SPACES, '');
}

/**
 * 清洗文件名中的非法路径字符与控制字符，保留中文及常规可读字符并限制最大长度。
 */
export function sanitizeFilename(name: string, fallback = 'untitled-note'): string {
  const cleaned = cleanFilenameSegment(name);
  if (cleaned.length > 0) {
    return cleaned;
  }
  const cleanedFallback = cleanFilenameSegment(fallback);
  return cleanedFallback.length > 0 ? cleanedFallback : 'untitled-note';
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * 生成 JSON 备份文件名，例如：sidememo-backup-20261219-213000.json
 */
export function buildBackupFilename(date: Date = new Date()): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const hours = pad2(date.getHours());
  const minutes = pad2(date.getMinutes());
  const seconds = pad2(date.getSeconds());
  return `sidememo-backup-${year}${month}${day}-${hours}${minutes}${seconds}.json`;
}

/**
 * 生成单篇笔记的 Markdown 导出文件名，默认回退为本地化的「无标题笔记」文件名（en: Untitled note.md）。
 */
export function buildNoteMarkdownFilename(title: string): string {
  const safeBase = sanitizeFilename(title, t('tree.untitledNote'));
  if (safeBase.toLowerCase().endsWith('.md') && safeBase.length > 3) {
    return safeBase;
  }
  return `${safeBase}.md`;
}

/**
 * 通过本地 Blob + Object URL 触发浏览器文件下载，全程零网络请求。
 */
export function triggerLocalFileDownload(
  content: string,
  filename: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';

  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * 将单篇笔记正文以纯 Markdown 文件形式导出到本地。
 */
export function exportNoteAsMarkdown(note: { title: string; content: string }): string {
  const filename = buildNoteMarkdownFilename(note.title);
  triggerLocalFileDownload(note.content, filename, 'text/markdown;charset=utf-8');
  return filename;
}

/**
 * 将备份数据对象序列化为格式化 JSON 并导出到本地。
 */
export function exportBackupAsJson(payload: BackupPayload, date?: Date): string {
  const filename = buildBackupFilename(date);
  const serialized = JSON.stringify(payload, null, 2);
  triggerLocalFileDownload(serialized, filename, 'application/json;charset=utf-8');
  return filename;
}
