import { LanguageDescription } from '@codemirror/language';
import { getAppLocale, type AppLocale } from '@/i18n';

/**
 * Localized display label for plain-text (no syntax highlighting) code blocks.
 * Programming language names in `CURATED_LANGUAGES` intentionally remain in English.
 */
export function getPlainTextLanguageLabel(locale: AppLocale = getAppLocale()): string {
  return locale === 'zh_CN' ? '纯文本' : 'Plain text';
}

/**
 * 精选 15 种常见编程语言的 CodeMirror 动态加载定义，
 * 避免引入全量 `@codemirror/language-data` 导致扩展包体积膨胀。
 */
export const CURATED_LANGUAGES: LanguageDescription[] = [
  LanguageDescription.of({
    name: 'JavaScript',
    alias: ['js', 'mjs', 'cjs', 'ecmascript', 'node'],
    extensions: ['js', 'mjs', 'cjs'],
    load: async () => (await import('@codemirror/lang-javascript')).javascript(),
  }),
  LanguageDescription.of({
    name: 'TypeScript',
    alias: ['ts', 'mts', 'cts'],
    extensions: ['ts', 'mts', 'cts'],
    load: async () =>
      (await import('@codemirror/lang-javascript')).javascript({ typescript: true }),
  }),
  LanguageDescription.of({
    name: 'JSX',
    alias: ['jsx'],
    extensions: ['jsx'],
    load: async () => (await import('@codemirror/lang-javascript')).javascript({ jsx: true }),
  }),
  LanguageDescription.of({
    name: 'TSX',
    alias: ['tsx'],
    extensions: ['tsx'],
    load: async () =>
      (await import('@codemirror/lang-javascript')).javascript({ jsx: true, typescript: true }),
  }),
  LanguageDescription.of({
    name: 'JSON',
    alias: ['json', 'jsonc'],
    extensions: ['json'],
    load: async () => (await import('@codemirror/lang-json')).json(),
  }),
  LanguageDescription.of({
    name: 'HTML',
    alias: ['html', 'htm', 'xhtml'],
    extensions: ['html', 'htm'],
    load: async () => (await import('@codemirror/lang-html')).html(),
  }),
  LanguageDescription.of({
    name: 'CSS',
    alias: ['css'],
    extensions: ['css'],
    load: async () => (await import('@codemirror/lang-css')).css(),
  }),
  LanguageDescription.of({
    name: 'Markdown',
    alias: ['md', 'markdown', 'mkd'],
    extensions: ['md', 'markdown'],
    load: async () => (await import('@codemirror/lang-markdown')).markdown(),
  }),
  LanguageDescription.of({
    name: 'Python',
    alias: ['py', 'python', 'python3'],
    extensions: ['py'],
    load: async () => (await import('@codemirror/lang-python')).python(),
  }),
  LanguageDescription.of({
    name: 'SQL',
    alias: ['sql', 'mysql', 'postgresql', 'sqlite'],
    extensions: ['sql'],
    load: async () => (await import('@codemirror/lang-sql')).sql(),
  }),
  LanguageDescription.of({
    name: 'YAML',
    alias: ['yaml', 'yml'],
    extensions: ['yaml', 'yml'],
    load: async () => (await import('@codemirror/lang-yaml')).yaml(),
  }),
  LanguageDescription.of({
    name: 'Go',
    alias: ['go', 'golang'],
    extensions: ['go'],
    load: async () => (await import('@codemirror/lang-go')).go(),
  }),
  LanguageDescription.of({
    name: 'Rust',
    alias: ['rs', 'rust'],
    extensions: ['rs'],
    load: async () => (await import('@codemirror/lang-rust')).rust(),
  }),
  LanguageDescription.of({
    name: 'Java',
    alias: ['java'],
    extensions: ['java'],
    load: async () => (await import('@codemirror/lang-java')).java(),
  }),
  LanguageDescription.of({
    name: 'C/C++',
    alias: ['c', 'cpp', 'c++', 'cc', 'cxx', 'h', 'hpp'],
    extensions: ['c', 'cpp', 'cc', 'cxx', 'h', 'hpp'],
    load: async () => (await import('@codemirror/lang-cpp')).cpp(),
  }),
];
