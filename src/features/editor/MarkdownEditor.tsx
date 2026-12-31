import { CopyOutlined, EyeOutlined } from '@ant-design/icons';
import { CrepeBuilder } from '@milkdown/crepe/builder';
import { blockEdit } from '@milkdown/crepe/feature/block-edit';
import { codeMirror } from '@milkdown/crepe/feature/code-mirror';
import { cursor } from '@milkdown/crepe/feature/cursor';
import { linkTooltip } from '@milkdown/crepe/feature/link-tooltip';
import { listItem } from '@milkdown/crepe/feature/list-item';
import { placeholder } from '@milkdown/crepe/feature/placeholder';
import { table } from '@milkdown/crepe/feature/table';
import { toolbar } from '@milkdown/crepe/feature/toolbar';
import '@milkdown/crepe/theme/common/prosemirror.css';
import '@milkdown/crepe/theme/common/reset.css';
import '@milkdown/crepe/theme/common/block-edit.css';
import '@milkdown/crepe/theme/common/code-mirror.css';
import '@milkdown/crepe/theme/common/cursor.css';
import '@milkdown/crepe/theme/common/link-tooltip.css';
import '@milkdown/crepe/theme/common/list-item.css';
import '@milkdown/crepe/theme/common/placeholder.css';
import '@milkdown/crepe/theme/common/toolbar.css';
import '@milkdown/crepe/theme/common/table.css';
import '@milkdown/crepe/theme/frame.css';
import { Button } from 'antd';
import { useEffect, useRef, type RefObject } from 'react';
import { t } from '@/i18n';
import { getCrepeLocaleConfig } from './crepeLocale';
import { CURATED_LANGUAGES } from './curatedLanguages';
import { openSafeExternalLink } from './linkSecurity';
import styles from './MarkdownEditor.module.css';

export interface MarkdownEditorHandle {
  getLatestMarkdown: () => string;
}

export interface MarkdownEditorProps {
  noteId: string;
  value: string;
  sourceMode: boolean;
  readOnly?: boolean;
  onChange: (markdown: string) => void;
  onExitSourceMode?: () => void;
  onCopyMarkdown?: () => void;
  editorHandleRef?: RefObject<MarkdownEditorHandle | null>;
}

type CrepeListenerApi = Parameters<Parameters<CrepeBuilder['on']>[0]>[0];
type MarkdownUpdatedCtx = Parameters<Parameters<CrepeListenerApi['markdownUpdated']>[0]>[0];

function isEditorViewComposing(ctx: MarkdownUpdatedCtx): boolean {
  if (!ctx.isInjected('editorView')) {
    return false;
  }
  const view = ctx.get<{ composing?: boolean } | null, 'editorView'>('editorView');
  return Boolean(view?.composing);
}

export function MarkdownEditor({
  noteId,
  value,
  sourceMode,
  readOnly = false,
  onChange,
  onExitSourceMode,
  onCopyMarkdown,
  editorHandleRef,
}: MarkdownEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const crepeRef = useRef<CrepeBuilder | null>(null);
  const listenerRef = useRef<CrepeListenerApi | null>(null);

  const initialValueRef = useRef(value);
  const latestValueRef = useRef(value);
  const lastSyncedMarkdownRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const sourceModeRef = useRef(sourceMode);
  const readOnlyRef = useRef(readOnly);

  const isComposingRef = useRef(false);
  const skippedDuringCompositionRef = useRef(false);
  const prevSourceModeRef = useRef(sourceMode);

  useEffect(() => {
    latestValueRef.current = value;
  }, [value]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    sourceModeRef.current = sourceMode;
  }, [sourceMode]);

  useEffect(() => {
    readOnlyRef.current = readOnly;
    if (crepeRef.current) {
      crepeRef.current.setReadonly(readOnly);
    }
  }, [readOnly]);

  useEffect(() => {
    if (!editorHandleRef) {
      return;
    }
    editorHandleRef.current = {
      getLatestMarkdown: () => {
        if (sourceModeRef.current) {
          return latestValueRef.current;
        }
        const crepe = crepeRef.current;
        if (crepe) {
          try {
            return crepe.getMarkdown();
          } catch {
            return latestValueRef.current;
          }
        }
        return latestValueRef.current;
      },
    };
    return () => {
      editorHandleRef.current = null;
    };
  }, [editorHandleRef]);

  // Mount Milkdown Crepe once per note instance (keyed by noteId from parent).
  useEffect(() => {
    const hostEl = hostRef.current;
    if (!hostEl) {
      return;
    }

    let disposed = false;

    // Dedicated per-effect mount node guarantees React 19 StrictMode double-mount safety.
    const mountNode = document.createElement('div');
    hostEl.appendChild(mountNode);

    const crepeLocale = getCrepeLocaleConfig();
    const crepe = new CrepeBuilder({
      root: mountNode,
      defaultValue: initialValueRef.current,
      preserveSource: true,
      ariaLabel: t('editor.aria.bodyEditor'),
      locale: crepeLocale,
    })
      .addFeature(cursor)
      .addFeature(listItem)
      .addFeature(linkTooltip)
      .addFeature(blockEdit)
      .addFeature(placeholder)
      .addFeature(toolbar)
      .addFeature(codeMirror, {
        languages: CURATED_LANGUAGES,
        copyText: crepeLocale['code.copy'],
        noLanguageText: crepeLocale['code.noLanguage'],
      })
      .addFeature(table);

    crepe.on((listener) => {
      listenerRef.current = listener;

      listener.markdownUpdated((ctx, markdown) => {
        if (disposed || readOnlyRef.current) {
          return;
        }
        if (isComposingRef.current || isEditorViewComposing(ctx)) {
          skippedDuringCompositionRef.current = true;
          return;
        }
        skippedDuringCompositionRef.current = false;
        if (markdown !== lastSyncedMarkdownRef.current) {
          lastSyncedMarkdownRef.current = markdown;
          onChangeRef.current(markdown);
        }
      });

      listener.blur(() => {
        if (!disposed && !isComposingRef.current && !readOnlyRef.current) {
          listener.flush();
        }
      });
    });

    const handleBeforeInput = (event: Event) => {
      if (readOnlyRef.current) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };

    const handleCompositionStart = () => {
      isComposingRef.current = true;
    };

    const handleCompositionEnd = () => {
      isComposingRef.current = false;
      queueMicrotask(() => {
        if (
          disposed ||
          readOnlyRef.current ||
          isComposingRef.current ||
          crepeRef.current !== crepe
        ) {
          return;
        }
        const shouldSync = skippedDuringCompositionRef.current;
        skippedDuringCompositionRef.current = false;
        try {
          const currentMarkdown = crepe.getMarkdown();
          if (shouldSync || currentMarkdown !== lastSyncedMarkdownRef.current) {
            if (currentMarkdown !== lastSyncedMarkdownRef.current) {
              lastSyncedMarkdownRef.current = currentMarkdown;
              onChangeRef.current(currentMarkdown);
            }
          }
        } catch {
          // Ignore if editor was torn down between microtasks.
        }
      });
    };

    const handleHostClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const anchor = target.closest('a[href]');
      if (!(anchor instanceof HTMLAnchorElement)) {
        return;
      }
      const rawHref = anchor.getAttribute('href') ?? '';
      event.preventDefault();
      event.stopPropagation();
      openSafeExternalLink(rawHref);
    };

    mountNode.addEventListener('beforeinput', handleBeforeInput, true);
    mountNode.addEventListener('compositionstart', handleCompositionStart, true);
    mountNode.addEventListener('compositionend', handleCompositionEnd, true);
    mountNode.addEventListener('click', handleHostClick);

    if (readOnlyRef.current) {
      crepe.setReadonly(true);
    }

    const createPromise = crepe.create();

    void createPromise
      .then(() => {
        if (disposed) {
          return;
        }
        crepeRef.current = crepe;
        crepe.setReadonly(readOnlyRef.current);

        // If value changed (e.g. edited in source mode) while Crepe was still initializing, sync it now.
        if (latestValueRef.current !== lastSyncedMarkdownRef.current) {
          lastSyncedMarkdownRef.current = latestValueRef.current;
          crepe.setMarkdown(latestValueRef.current, { addToHistory: false });
        }
      })
      .catch((error: unknown) => {
        if (!disposed) {
          console.error('[SideMemo] Failed to initialize Milkdown Crepe editor:', error);
        }
      });

    return () => {
      disposed = true;
      mountNode.style.display = 'none';
      mountNode.removeEventListener('beforeinput', handleBeforeInput, true);
      mountNode.removeEventListener('compositionstart', handleCompositionStart, true);
      mountNode.removeEventListener('compositionend', handleCompositionEnd, true);
      mountNode.removeEventListener('click', handleHostClick);

      if (crepeRef.current === crepe) {
        crepeRef.current = null;
      }
      listenerRef.current = null;

      void createPromise
        .catch(() => undefined)
        .finally(() => {
          void crepe
            .destroy()
            .catch(() => undefined)
            .finally(() => {
              mountNode.remove();
            });
        });
    };
  }, []);

  // Synchronize transitions between WYSIWYG mode and Markdown source mode.
  useEffect(() => {
    const wasSourceMode = prevSourceModeRef.current;
    prevSourceModeRef.current = sourceMode;

    if (!wasSourceMode && sourceMode) {
      // Entering source mode: flush any pending debounced WYSIWYG update immediately.
      if (!isComposingRef.current) {
        listenerRef.current?.flush();
      }
      return;
    }

    if (wasSourceMode && !sourceMode) {
      // Returning from source mode: apply any edits made in textarea without firing update loops.
      const crepe = crepeRef.current;
      if (crepe && value !== lastSyncedMarkdownRef.current) {
        lastSyncedMarkdownRef.current = value;
        crepe.setMarkdown(value, { addToHistory: false });
      }
    }
  }, [sourceMode, value]);

  const handleCopySource = () => {
    if (onCopyMarkdown) {
      onCopyMarkdown();
      return;
    }
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value);
    }
  };

  return (
    <div
      className={styles.editorRoot}
      data-testid="markdown-editor"
      data-note-id={noteId}
      data-readonly={readOnly ? 'true' : 'false'}
    >
      <div
        ref={hostRef}
        className={sourceMode ? styles.wysiwygHostHidden : styles.wysiwygHost}
        data-testid="wysiwyg-editor-host"
        data-note-id={noteId}
        data-readonly={readOnly ? 'true' : 'false'}
        aria-readonly={readOnly ? 'true' : undefined}
      />

      {sourceMode && (
        <div className={styles.sourceContainer} data-testid="source-mode-container">
          <div className={styles.sourceHeader} data-testid="source-mode-header">
            <span className={styles.sourceTitle}>{t('editor.source.title')}</span>
            <div className={styles.sourceActions}>
              <Button
                size="small"
                icon={<CopyOutlined />}
                onClick={handleCopySource}
                data-testid="copy-source-btn"
              >
                {t('editor.source.copy')}
              </Button>
              {onExitSourceMode && (
                <Button
                  type="primary"
                  size="small"
                  icon={<EyeOutlined />}
                  onClick={onExitSourceMode}
                  data-testid="exit-source-mode-btn"
                >
                  {t('editor.source.exit')}
                </Button>
              )}
            </div>
          </div>

          <textarea
            className={styles.sourceTextarea}
            data-testid="markdown-source-textarea"
            aria-label={t('editor.aria.sourceEditor')}
            aria-readonly={readOnly ? 'true' : undefined}
            readOnly={readOnly}
            disabled={readOnly}
            value={value}
            placeholder={t('editor.source.placeholder')}
            onChange={(event) => {
              if (!readOnly) {
                onChange(event.target.value);
              }
            }}
          />
        </div>
      )}
    </div>
  );
}

export default MarkdownEditor;
