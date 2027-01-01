import { CrepeBuilder } from '@milkdown/crepe/builder';
import { blockEdit } from '@milkdown/crepe/feature/block-edit';
import { codeMirror } from '@milkdown/crepe/feature/code-mirror';
import { cursor } from '@milkdown/crepe/feature/cursor';
import { linkTooltip } from '@milkdown/crepe/feature/link-tooltip';
import { listItem } from '@milkdown/crepe/feature/list-item';
import { placeholder } from '@milkdown/crepe/feature/placeholder';
import { table } from '@milkdown/crepe/feature/table';
import { toolbar } from '@milkdown/crepe/feature/toolbar';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EN_CREPE_LOCALE,
  getCodeCopyDoneLabel,
  getCrepeLocaleConfig,
  ZH_CN_CREPE_LOCALE,
} from '@/features/editor/crepeLocale';
import { CURATED_LANGUAGES, getPlainTextLanguageLabel } from '@/features/editor/curatedLanguages';
import { MarkdownEditor } from '@/features/editor/MarkdownEditor';
import { mockBrowserI18nLocale } from './i18nTestUtils';

function ControlledEditorHarness({
  initialValue,
  initialSourceMode = false,
  onChangeSpy,
  onCopySpy,
}: {
  initialValue: string;
  initialSourceMode?: boolean;
  onChangeSpy?: (markdown: string) => void;
  onCopySpy?: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  const [sourceMode, setSourceMode] = useState(initialSourceMode);

  return (
    <div>
      <button
        type="button"
        data-testid="toggle-source-btn"
        onClick={() => setSourceMode((prev) => !prev)}
      >
        切换模式
      </button>
      <MarkdownEditor
        noteId="note-test-1"
        value={value}
        sourceMode={sourceMode}
        onChange={(next) => {
          setValue(next);
          onChangeSpy?.(next);
        }}
        onExitSourceMode={() => setSourceMode(false)}
        onCopyMarkdown={onCopySpy}
      />
    </div>
  );
}

describe('MarkdownEditor (Milkdown Crepe)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('mounts cleanly under React 19 StrictMode without duplicate instances or spurious onChange', async () => {
    const onChange = vi.fn();

    render(
      <StrictMode>
        <MarkdownEditor
          noteId="strict-note"
          value={'# 标题\n\n**加粗内容**与普通段落'}
          sourceMode={false}
          onChange={onChange}
        />
      </StrictMode>,
    );

    const host = screen.getByTestId('wysiwyg-editor-host');

    await waitFor(
      () => {
        const editors = host.querySelectorAll('.ProseMirror');
        expect(editors).toHaveLength(1);
        expect(editors[0]?.textContent).toContain('标题');
        expect(editors[0]?.textContent).toContain('加粗内容');
      },
      { timeout: 5000 },
    );

    expect(host.querySelector('h1')).toHaveTextContent('标题');
    expect(host.querySelector('strong')).toHaveTextContent('加粗内容');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('preserves rich GFM structures and raw Markdown syntax roundtrip with preserveSource: true', async () => {
    const richMarkdown = [
      '# 一级标题',
      '',
      '包含 **粗体**、*斜体*、`行内代码` 和 [[wikilink]] 语法。',
      '',
      '- 无序列表项',
      '',
      '- [ ] 未完成任务',
      '- [x] 已完成任务',
      '',
      '```ts',
      'const greeting: string = "hello";',
      '```',
      '',
      '| 名称 | 状态 |',
      '| --- | --- |',
      '| SideMemo | 离线优先 |',
      '',
      '<!-- keep-raw-comment -->',
      '',
      '<details><summary>展开详情</summary>隐藏内容</details>',
    ].join('\n');

    const root = document.createElement('div');
    document.body.appendChild(root);

    const crepe = new CrepeBuilder({
      root,
      defaultValue: richMarkdown,
      preserveSource: true,
      locale: ZH_CN_CREPE_LOCALE,
    })
      .addFeature(cursor)
      .addFeature(listItem)
      .addFeature(linkTooltip)
      .addFeature(blockEdit)
      .addFeature(placeholder)
      .addFeature(toolbar)
      .addFeature(codeMirror, { languages: CURATED_LANGUAGES })
      .addFeature(table);

    try {
      await crepe.create();

      const proseMirror = root.querySelector('.ProseMirror');
      expect(proseMirror).not.toBeNull();
      expect(proseMirror?.querySelector('h1')).toHaveTextContent('一级标题');
      expect(proseMirror?.querySelector('strong')).toHaveTextContent('粗体');
      expect(proseMirror?.querySelector('table')).not.toBeNull();
      expect(root.querySelector('.milkdown-code-block')).not.toBeNull();

      const roundtrip = crepe.getMarkdown();
      expect(roundtrip).toContain('# 一级标题');
      expect(roundtrip).toContain('**粗体**');
      expect(roundtrip).toContain('[[wikilink]]');
      expect(roundtrip).toContain('- [ ] 未完成任务');
      expect(roundtrip).toContain('- [x] 已完成任务');
      expect(roundtrip).toContain('```ts');
      expect(roundtrip).toContain('| 名称 | 状态 |');
      expect(roundtrip).toContain('<!-- keep-raw-comment -->');
      expect(roundtrip).toContain('<details><summary>展开详情</summary>隐藏内容</details>');
    } finally {
      await crepe.destroy();
      root.remove();
    }
  });

  it('switches to sourceMode, edits markdown, copies source, and syncs back to WYSIWYG without update loops', async () => {
    const user = userEvent.setup();
    const onChangeSpy = vi.fn();
    const onCopySpy = vi.fn();

    render(
      <ControlledEditorHarness
        initialValue={'# 原始标题\n\n原始正文'}
        onChangeSpy={onChangeSpy}
        onCopySpy={onCopySpy}
      />,
    );

    const host = screen.getByTestId('wysiwyg-editor-host');

    await waitFor(
      () => {
        expect(host.querySelector('h1')).toHaveTextContent('原始标题');
      },
      { timeout: 5000 },
    );

    // Enter source mode.
    await user.click(screen.getByTestId('toggle-source-btn'));

    expect(screen.getByTestId('source-mode-header')).toHaveTextContent('Markdown 源码模式');
    const textarea = screen.getByTestId('markdown-source-textarea');
    expect(textarea).toHaveValue('# 原始标题\n\n原始正文');

    // Click copy source button.
    await user.click(screen.getByTestId('copy-source-btn'));
    expect(onCopySpy).toHaveBeenCalledTimes(1);

    // Edit markdown in source textarea.
    fireEvent.change(textarea, {
      target: { value: '# 源码更新后的标题\n\n来自源码模式的新段落' },
    });
    expect(textarea).toHaveValue('# 源码更新后的标题\n\n来自源码模式的新段落');

    const callsBeforeExit = onChangeSpy.mock.calls.length;
    expect(callsBeforeExit).toBeGreaterThan(0);

    // Exit source mode via header button.
    await user.click(screen.getByTestId('exit-source-mode-btn'));

    expect(screen.queryByTestId('markdown-source-textarea')).not.toBeInTheDocument();

    // Verify WYSIWYG reflects the source edits via setMarkdown(..., { addToHistory: false }).
    await waitFor(
      () => {
        expect(host.querySelector('h1')).toHaveTextContent('源码更新后的标题');
        expect(host.querySelector('.ProseMirror')?.textContent).toContain('来自源码模式的新段落');
      },
      { timeout: 3000 },
    );

    // Returning to WYSIWYG must not trigger a feedback loop of extra onChange calls.
    expect(onChangeSpy.mock.calls.length).toBe(callsBeforeExit);
  });

  it('intercepts anchor clicks in WYSIWYG host and only opens safe external protocols', async () => {
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);

    render(
      <MarkdownEditor
        noteId="link-note"
        value={'访问 [安全外链](https://example.com/docs) 测试'}
        sourceMode={false}
        onChange={() => {}}
      />,
    );

    const host = screen.getByTestId('wysiwyg-editor-host');

    const safeAnchor = await waitFor(
      () => {
        const link = host.querySelector('a[href="https://example.com/docs"]');
        expect(link).not.toBeNull();
        return link!;
      },
      { timeout: 5000 },
    );

    fireEvent.click(safeAnchor);
    expect(openSpy).toHaveBeenCalledWith(
      'https://example.com/docs',
      '_blank',
      'noopener,noreferrer',
    );

    // Inject an unsafe link node inside the mounted editor container to verify runtime guard.
    openSpy.mockClear();
    const mountChild = host.firstElementChild;
    expect(mountChild).not.toBeNull();
    const unsafeAnchor = document.createElement('a');
    unsafeAnchor.setAttribute('href', 'javascript:alert(1)');
    unsafeAnchor.textContent = '危险链接';
    mountChild?.appendChild(unsafeAnchor);

    fireEvent.click(unsafeAnchor);
    expect(openSpy).not.toHaveBeenCalled();
  });

  it('R09: enforces true readOnly mode across WYSIWYG and Markdown source editor and restores editing on unlock', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <MarkdownEditor
        noteId="readonly-note"
        value={'# 锁定测试\n\n导入期间只读正文'}
        sourceMode={false}
        readOnly
        onChange={onChange}
      />,
    );

    const host = screen.getByTestId('wysiwyg-editor-host');
    const proseMirror = await waitFor(
      () => {
        const el = host.querySelector('.ProseMirror');
        expect(el).not.toBeNull();
        expect(el).toHaveAttribute('contenteditable', 'false');
        return el!;
      },
      { timeout: 5000 },
    );

    expect(host).toHaveAttribute('data-readonly', 'true');
    expect(host).toHaveAttribute('aria-readonly', 'true');

    // Attempt beforeinput inside WYSIWYG while readOnly -> prevented and no onChange.
    const beforeInputEvent = new Event('beforeinput', { bubbles: true, cancelable: true });
    proseMirror.dispatchEvent(beforeInputEvent);
    expect(beforeInputEvent.defaultPrevented).toBe(true);
    expect(onChange).not.toHaveBeenCalled();

    // Switch to source mode while still readOnly -> textarea must be disabled & readOnly.
    rerender(
      <MarkdownEditor
        noteId="readonly-note"
        value={'# 锁定测试\n\n导入期间只读正文'}
        sourceMode
        readOnly
        onChange={onChange}
      />,
    );

    const textarea = screen.getByTestId('markdown-source-textarea');
    expect(textarea).toBeDisabled();
    expect(textarea).toHaveAttribute('readonly');
    fireEvent.change(textarea, { target: { value: '不应触发修改' } });
    expect(onChange).not.toHaveBeenCalled();

    // Unlock readOnly -> both source mode and WYSIWYG become editable again.
    rerender(
      <MarkdownEditor
        noteId="readonly-note"
        value={'# 锁定测试\n\n导入期间只读正文'}
        sourceMode
        readOnly={false}
        onChange={onChange}
      />,
    );

    expect(textarea).not.toBeDisabled();
    expect(textarea).not.toHaveAttribute('readonly');
    fireEvent.change(textarea, { target: { value: '解锁后可正常编辑' } });
    expect(onChange).toHaveBeenCalledWith('解锁后可正常编辑');

    rerender(
      <MarkdownEditor
        noteId="readonly-note"
        value={'解锁后可正常编辑'}
        sourceMode={false}
        readOnly={false}
        onChange={onChange}
      />,
    );
    await waitFor(() => {
      expect(host.querySelector('.ProseMirror')).toHaveAttribute('contenteditable', 'true');
    });
  });

  describe('i18n (zh_CN / en / fallback)', () => {
    it('keeps identical Crepe locale key sets across zh_CN and en with no Chinese leakage in en', () => {
      const zhKeys = Object.keys(ZH_CN_CREPE_LOCALE).sort();
      const enKeys = Object.keys(EN_CREPE_LOCALE).sort();

      expect(enKeys).toEqual(zhKeys);
      expect(enKeys).toHaveLength(49);

      for (const key of enKeys as Array<keyof typeof EN_CREPE_LOCALE>) {
        expect(ZH_CN_CREPE_LOCALE[key]?.trim().length).toBeGreaterThan(0);
        expect(EN_CREPE_LOCALE[key]?.trim().length).toBeGreaterThan(0);
        expect(EN_CREPE_LOCALE[key]).not.toMatch(/[\u4e00-\u9fff]/);
      }

      expect(ZH_CN_CREPE_LOCALE['code.noLanguage']).toBe('纯文本');
      expect(EN_CREPE_LOCALE['code.noLanguage']).toBe('Plain text');
      expect(CURATED_LANGUAGES).toHaveLength(15);
      for (const lang of CURATED_LANGUAGES) {
        expect(lang.name).not.toMatch(/[\u4e00-\u9fff]/);
      }
    });

    it('resolves Crepe locale, copy-done label, and plain-text label per browser language with English fallback', () => {
      mockBrowserI18nLocale('zh-CN');
      expect(getCrepeLocaleConfig()).toBe(ZH_CN_CREPE_LOCALE);
      expect(getCodeCopyDoneLabel()).toBe('已复制');
      expect(getPlainTextLanguageLabel()).toBe('纯文本');

      mockBrowserI18nLocale('en');
      expect(getCrepeLocaleConfig()).toBe(EN_CREPE_LOCALE);
      expect(getCodeCopyDoneLabel()).toBe('Copied');
      expect(getPlainTextLanguageLabel()).toBe('Plain text');

      mockBrowserI18nLocale('ja');
      expect(getCrepeLocaleConfig()).toBe(EN_CREPE_LOCALE);
      expect(getCodeCopyDoneLabel()).toBe('Copied');
      expect(getPlainTextLanguageLabel()).toBe('Plain text');

      mockBrowserI18nLocale('zh-TW');
      expect(getCrepeLocaleConfig()).toBe(EN_CREPE_LOCALE);
      expect(getCodeCopyDoneLabel()).toBe('Copied');
      expect(getPlainTextLanguageLabel()).toBe('Plain text');

      // Explicit locale parameter overrides browser UI language
      expect(getCrepeLocaleConfig('zh_CN')).toBe(ZH_CN_CREPE_LOCALE);
      expect(getCrepeLocaleConfig('en')).toBe(EN_CREPE_LOCALE);
    });

    it('renders localized ARIA labels and source mode controls in zh-CN', async () => {
      mockBrowserI18nLocale('zh-CN');

      render(
        <MarkdownEditor
          noteId="i18n-zh-note"
          value={'# 中文笔记'}
          sourceMode
          onChange={() => {}}
          onExitSourceMode={() => {}}
        />,
      );

      const host = screen.getByTestId('wysiwyg-editor-host');
      await waitFor(
        () => {
          expect(host.querySelector('.ProseMirror')).toHaveAttribute(
            'aria-label',
            '笔记正文编辑器',
          );
        },
        { timeout: 5000 },
      );

      expect(screen.getByTestId('source-mode-header')).toHaveTextContent('Markdown 源码模式');
      expect(screen.getByTestId('copy-source-btn')).toHaveTextContent('复制源码');
      expect(screen.getByTestId('exit-source-mode-btn')).toHaveTextContent('返回所见即所得');
      const textarea = screen.getByTestId('markdown-source-textarea');
      expect(textarea).toHaveAttribute('aria-label', 'Markdown 源码编辑器');
      expect(textarea).toHaveAttribute('placeholder', '在此编辑原始 Markdown 源码...');
    });

    it.each(['en', 'zh-TW', 'ja'])(
      'renders English ARIA labels and source mode controls for %s locale',
      async (uiLocale) => {
        mockBrowserI18nLocale(uiLocale);

        render(
          <MarkdownEditor
            noteId={`i18n-${uiLocale}-note`}
            value={'# English note'}
            sourceMode
            onChange={() => {}}
            onExitSourceMode={() => {}}
          />,
        );

        const host = screen.getByTestId('wysiwyg-editor-host');
        await waitFor(
          () => {
            expect(host.querySelector('.ProseMirror')).toHaveAttribute(
              'aria-label',
              'Note body editor',
            );
          },
          { timeout: 5000 },
        );

        expect(screen.getByTestId('source-mode-header')).toHaveTextContent('Markdown source mode');
        expect(screen.getByTestId('copy-source-btn')).toHaveTextContent('Copy source');
        expect(screen.getByTestId('exit-source-mode-btn')).toHaveTextContent('Back to WYSIWYG');
        const textarea = screen.getByTestId('markdown-source-textarea');
        expect(textarea).toHaveAttribute('aria-label', 'Markdown source editor');
        expect(textarea).toHaveAttribute('placeholder', 'Edit raw Markdown source here...');
        expect(screen.getByTestId('source-mode-container').textContent).not.toMatch(
          /[\u4e00-\u9fff]/,
        );
      },
    );
  });
});
