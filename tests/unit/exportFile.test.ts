import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockBrowserI18nLocale } from './i18nTestUtils';
import type { BackupPayload } from '@/schemas/notes';
import {
  buildBackupFilename,
  buildNoteMarkdownFilename,
  exportBackupAsJson,
  exportNoteAsMarkdown,
  sanitizeFilename,
} from '@/utils/exportFile';

async function readBlobText(blob: Blob): Promise<string> {
  if (typeof blob.text === 'function') {
    return blob.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('Blob read failed'));
    reader.readAsText(blob, 'utf-8');
  });
}

describe('exportFile utilities', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('sanitizeFilename', () => {
    it('keeps Chinese characters intact and strips filesystem-unsafe and control characters', () => {
      const raw = '  周报/计划\\2026:*?"<>|重点\u0000\u0007\u001f\u007f摘要  ';
      expect(sanitizeFilename(raw)).toBe('周报计划2026重点摘要');
    });

    it('trims leading and trailing dots and spaces while preserving inner dots', () => {
      expect(sanitizeFilename('  ...项目.方案.v2...  ')).toBe('项目.方案.v2');
    });

    it('returns fallback when input is empty or contains only invalid characters', () => {
      expect(sanitizeFilename('')).toBe('untitled-note');
      expect(sanitizeFilename('   ///:::***?   ')).toBe('untitled-note');
      expect(sanitizeFilename('...   ...', '无标题笔记')).toBe('无标题笔记');
    });

    it('truncates overly long Chinese filenames safely without exceeding 80 chars', () => {
      const longTitle = '侧边栏笔记备份测试标题'.repeat(12);
      const result = sanitizeFilename(longTitle);
      expect(Array.from(result).length).toBeLessThanOrEqual(80);
      expect(result.startsWith('侧边栏笔记备份测试标题')).toBe(true);
    });
  });

  describe('buildNoteMarkdownFilename', () => {
    it('falls back to a localized untitled name only for empty titles', () => {
      expect(buildNoteMarkdownFilename('')).toBe('无标题笔记.md');
      mockBrowserI18nLocale('en');
      expect(buildNoteMarkdownFilename('')).toBe('Untitled note.md');
      expect(buildNoteMarkdownFilename('产品设计方案')).toBe('产品设计方案.md');
    });

    it('builds sanitized markdown filenames and falls back to 无标题笔记.md', () => {
      expect(buildNoteMarkdownFilename('产品设计方案')).toBe('产品设计方案.md');
      expect(buildNoteMarkdownFilename('项目/计划:2026?')).toBe('项目计划2026.md');
      expect(buildNoteMarkdownFilename('   ')).toBe('无标题笔记.md');
      expect(buildNoteMarkdownFilename('///***')).toBe('无标题笔记.md');
      expect(buildNoteMarkdownFilename('README.md')).toBe('README.md');
    });
  });

  describe('buildBackupFilename', () => {
    it('formats timestamped JSON backup filename using local date parts', () => {
      const date = new Date(2026, 11, 19, 21, 30, 5);
      expect(buildBackupFilename(date)).toBe('sidememo-backup-20261219-213005.json');
    });
  });

  describe('local download triggers', () => {
    it('exports a note as pure Markdown file via local Blob and revokes Object URL', async () => {
      let capturedBlob: Blob | null = null;
      const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockImplementation((obj) => {
        capturedBlob = obj as Blob;
        return 'blob:local-note-md';
      });
      const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

      let clickedHref = '';
      let clickedDownload = '';
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        clickedHref = this.href;
        clickedDownload = this.download;
      });

      const filename = exportNoteAsMarkdown({
        title: '会议纪要 / 2026',
        content: '# 会议纪要\n\n- 完成备份模块\n- 本地导出验证',
      });

      expect(filename).toBe('会议纪要 2026.md');
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(clickedHref).toBe('blob:local-note-md');
      expect(clickedDownload).toBe('会议纪要 2026.md');
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:local-note-md');
      expect(document.querySelector('a[download]')).toBeNull();

      expect(capturedBlob).not.toBeNull();
      expect(capturedBlob!.type).toContain('text/markdown');
      expect(await readBlobText(capturedBlob!)).toBe(
        '# 会议纪要\n\n- 完成备份模块\n- 本地导出验证',
      );
    });

    it('exports backup payload as pretty-printed JSON and revokes Object URL', async () => {
      let capturedBlob: Blob | null = null;
      const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockImplementation((obj) => {
        capturedBlob = obj as Blob;
        return 'blob:local-backup-json';
      });
      const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

      let clickedDownload = '';
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
      ) {
        clickedDownload = this.download;
      });

      const payload: BackupPayload = {
        app: 'SideMemo',
        schemaVersion: 1,
        exportedAt: '2026-12-19T13:30:00.000Z',
        folders: [],
        notes: [],
      };
      const fixedDate = new Date(2026, 11, 19, 21, 30, 0);

      const filename = exportBackupAsJson(payload, fixedDate);

      expect(filename).toBe('sidememo-backup-20261219-213000.json');
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(clickedDownload).toBe('sidememo-backup-20261219-213000.json');
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:local-backup-json');

      expect(capturedBlob).not.toBeNull();
      expect(capturedBlob!.type).toContain('application/json');
      expect(await readBlobText(capturedBlob!)).toBe(JSON.stringify(payload, null, 2));
    });
  });
});
