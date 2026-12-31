import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  findHardcodedChineseInSource,
  verifyI18nCatalogs,
} from '../../scripts/verify-i18n-catalogs.mjs';

const tempDirs: string[] = [];

function createTempProject(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'sidememo-i18n-gate-'));
  tempDirs.push(root);
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = path.join(root, relPath);
    mkdirSync(path.dirname(absPath), { recursive: true });
    writeFileSync(absPath, content, 'utf8');
  }
  return root;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

const VALID_EN_YML = `manifest:
  description: 'Local-first notes extension.'
  actionTitle: 'Open SideMemo'
sidepanel:
  title: 'SideMemo'
  greeting: 'Hello $1 ($2)'
  count:
    1: '$1 note'
    n: '$1 notes'
`;

const VALID_ZH_YML = `manifest:
  description: '本地优先笔记扩展。'
  actionTitle: '打开 SideMemo'
sidepanel:
  title: 'SideMemo'
  greeting: '你好 $1（$2）'
  count:
    1: '共 $1 篇笔记'
    n: '共 $1 篇笔记'
`;

describe('verify-i18n-catalogs', () => {
  it('passes against the real repository catalogs and UI source tree', () => {
    const report = verifyI18nCatalogs();
    expect(report.status).toBe('PASS');
    expect(report.localeFiles).toEqual(['en.yml', 'zh_CN.yml']);
    expect(report.keyCount).toBeGreaterThan(200);
    expect(report.scannedUiFiles).toBeGreaterThan(10);
  });

  it('passes for a valid bilingual synthetic project with comments, console logs and exempt files', () => {
    const root = createTempProject({
      'src/locales/en.yml': VALID_EN_YML,
      'src/locales/zh_CN.yml': VALID_ZH_YML,
      'src/entrypoints/sidepanel/App.tsx': `
        // 这是中文注释，应被忽略
        /* 多行中文注释 */
        const regexWithQuote = /[\\\\/:*?"<>|]/g;
        console.warn('开发者告警：仅日志');
        export function App() {
          return <div data-re={String(regexWithQuote)}>SideMemo</div>;
        }
      `,
      'src/features/editor/crepeLocale.ts': `export const ZH = { bold: '粗体' };`,
      'src/features/editor/curatedLanguages.ts': `export const label = '纯文本';`,
    });

    const report = verifyI18nCatalogs({ rootDir: root });
    expect(report.status).toBe('PASS');
    expect(report.keyCount).toBe(5);
    expect(report.scannedUiFiles).toBe(1);
  });

  it('fails when an unauthorized locale file is present', () => {
    const root = createTempProject({
      'src/locales/en.yml': VALID_EN_YML,
      'src/locales/zh_CN.yml': VALID_ZH_YML,
      'src/locales/fr.yml': VALID_EN_YML,
    });

    expect(() => verifyI18nCatalogs({ rootDir: root })).toThrow(
      /Unauthorized locale file.*fr\.yml/,
    );
  });

  it('fails when zh_CN.yml is missing keys or has extra keys', () => {
    const root = createTempProject({
      'src/locales/en.yml': VALID_EN_YML,
      'src/locales/zh_CN.yml': `manifest:
  description: '本地优先笔记扩展。'
  actionTitle: '打开 SideMemo'
sidepanel:
  title: 'SideMemo'
  extraOnlyInZh: '多余词条'
`,
    });

    expect(() => verifyI18nCatalogs({ rootDir: root })).toThrow(
      /Missing key\(s\) in zh_CN\.yml[\s\S]*Extra key\(s\) in zh_CN\.yml/,
    );
  });

  it('fails when any message value is empty or whitespace-only', () => {
    const root = createTempProject({
      'src/locales/en.yml': `sidepanel:
  title: '   '
`,
      'src/locales/zh_CN.yml': `sidepanel:
  title: '本地优先'
`,
    });

    expect(() => verifyI18nCatalogs({ rootDir: root })).toThrow(/must not be empty/);
  });

  it('fails when placeholders mismatch between en and zh_CN', () => {
    const root = createTempProject({
      'src/locales/en.yml': `sidepanel:
  greeting: 'Hello $1 ($2)'
`,
      'src/locales/zh_CN.yml': `sidepanel:
  greeting: '你好 $1'
`,
    });

    expect(() => verifyI18nCatalogs({ rootDir: root })).toThrow(
      /Placeholder mismatch for "sidepanel\.greeting"/,
    );
  });

  it('fails when a raw translation key or unresolved __MSG_*__ token is used as a message value', () => {
    const root = createTempProject({
      'src/locales/en.yml': `sidepanel:
  newNote: 'sidepanel.newNote'
  desc: '__MSG_manifest_description__'
`,
      'src/locales/zh_CN.yml': `sidepanel:
  newNote: '新建笔记'
  desc: '描述'
`,
    });

    expect(() => verifyI18nCatalogs({ rootDir: root })).toThrow(
      /unresolved __MSG_\*__ token[\s\S]*appears to be a raw translation key/,
    );
  });

  it('fails when hardcoded Chinese UI text leaks into non-exempt UI source files', () => {
    const root = createTempProject({
      'src/locales/en.yml': VALID_EN_YML,
      'src/locales/zh_CN.yml': VALID_ZH_YML,
      'src/entrypoints/sidepanel/App.tsx': `
        export function App() {
          const title = '未翻译按钮';
          return <button>{title}</button>;
        }
      `,
    });

    expect(() => verifyI18nCatalogs({ rootDir: root })).toThrow(
      /Hardcoded Chinese UI text detected in src\/entrypoints\/sidepanel\/App\.tsx:3/,
    );
  });

  it('detects JSX text and template literal leaks while ignoring comments and console logs', () => {
    const violations = findHardcodedChineseInSource(
      `
      // 注释里的中文
      console.error('错误日志中文');
      const ok = 'English only';
      const badTpl = \`共 \${1} 项\`;
      export const View = () => <span>中文文案</span>;
    `,
      'Test.tsx',
    );
    expect(violations).toHaveLength(2);
    expect(violations[0]?.snippet).toContain('badTpl');
    expect(violations[1]?.snippet).toContain('中文文案');
  });

  it('rejects plural messages that accept multiple placeholders (pipe-splitting crash guard)', () => {
    const root = createTempProject({
      'src/locales/en.yml': `tree:
  deleteFolder:
    1: 'Folder "$1" contains $2 note'
    n: 'Folder "$1" contains $2 notes'
`,
      'src/locales/zh_CN.yml': `tree:
  deleteFolder:
    1: '目录「$1」包含 $2 篇笔记'
    n: '目录「$1」包含 $2 篇笔记'
`,
    });

    expect(() => verifyI18nCatalogs({ rootDir: root })).toThrow(
      /must accept at most one count placeholder/,
    );
  });

  it('rejects any 3-argument plural t() call including single-element arrays and variables', () => {
    const multiArgRoot = createTempProject({
      'src/locales/en.yml': VALID_EN_YML,
      'src/locales/zh_CN.yml': VALID_ZH_YML,
      'src/features/tree/TreeModals.tsx': `
        export function Demo(t: (k: string, c: number, a: string[]) => string) {
          return t('sidepanel.count', 2, ['A | B', '2']);
        }
      `,
    });
    expect(() => verifyI18nCatalogs({ rootDir: multiArgRoot })).toThrow(
      /Unsafe 3-argument plural t\(\) call/,
    );

    const singleArrayRoot = createTempProject({
      'src/locales/en.yml': VALID_EN_YML,
      'src/locales/zh_CN.yml': VALID_ZH_YML,
      'src/features/tree/SingleArray.tsx': `
        export function Demo(t: (k: string, c: number, a: string[]) => string, x: string) {
          return t('sidepanel.count', 1, [x]);
        }
      `,
    });
    expect(() => verifyI18nCatalogs({ rootDir: singleArrayRoot })).toThrow(
      /Unsafe 3-argument plural t\(\) call/,
    );

    const variableArgRoot = createTempProject({
      'src/locales/en.yml': VALID_EN_YML,
      'src/locales/zh_CN.yml': VALID_ZH_YML,
      'src/features/tree/VariableSubs.tsx': `
        export function Demo(t: (k: string, c: number, a: string[]) => string, subs: string[]) {
          return t('sidepanel.count', 1, subs);
        }
      `,
    });
    expect(() => verifyI18nCatalogs({ rootDir: variableArgRoot })).toThrow(
      /Unsafe 3-argument plural t\(\) call/,
    );
  });

  it('scans schemas and repositories for hardcoded Chinese strings', () => {
    const root = createTempProject({
      'src/locales/en.yml': VALID_EN_YML,
      'src/locales/zh_CN.yml': VALID_ZH_YML,
      'src/schemas/notes.ts': `export const msg = '必须为有效的 UUID 格式';`,
      'src/repositories/folderRepository.ts': `export const err = () => new Error('文件夹不存在');`,
    });

    expect(() => verifyI18nCatalogs({ rootDir: root })).toThrow(
      /src\/repositories\/folderRepository\.ts:1[\s\S]*src\/schemas\/notes\.ts:1/,
    );
  });

  it('scans entrypoint HTML and CSS assets for non-comment Chinese text while ignoring comments', () => {
    const cleanRoot = createTempProject({
      'src/locales/en.yml': VALID_EN_YML,
      'src/locales/zh_CN.yml': VALID_ZH_YML,
      'src/entrypoints/sidepanel/index.html': `<!-- 中文注释允许 -->\n<title>SideMemo</title>`,
      'src/entrypoints/sidepanel/App.module.css': `/* 中文样式注释允许 */\n.root { display: flex; }`,
    });
    expect(verifyI18nCatalogs({ rootDir: cleanRoot }).status).toBe('PASS');

    const leakyRoot = createTempProject({
      'src/locales/en.yml': VALID_EN_YML,
      'src/locales/zh_CN.yml': VALID_ZH_YML,
      'src/entrypoints/sidepanel/index.html': `<title>侧边栏笔记</title>`,
      'src/entrypoints/sidepanel/App.module.css': `.badge::after { content: '未翻译'; }`,
    });
    expect(() => verifyI18nCatalogs({ rootDir: leakyRoot })).toThrow(
      /src\/entrypoints\/sidepanel\/index\.html:1[\s\S]*src\/entrypoints\/sidepanel\/App\.module\.css:1/,
    );
  });
});
