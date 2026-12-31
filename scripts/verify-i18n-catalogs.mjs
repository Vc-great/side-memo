import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateChromeMessages, parseMessagesText } from '@wxt-dev/i18n/build';
import ts from 'typescript';

export const ALLOWED_LOCALE_FILES = ['en.yml', 'zh_CN.yml'];

export const DEFAULT_UI_SOURCE_DIRS = [
  'entrypoints',
  'components',
  'features',
  'stores',
  'utils',
  'services',
  'repositories',
  'schemas',
  'i18n',
];

export const DEFAULT_EXEMPT_UI_FILES = [
  'features/editor/crepeLocale.ts',
  'features/editor/curatedLanguages.ts',
];

const HAN_CHAR_RE = /[\u4e00-\u9fff]/;
const UNRESOLVED_MSG_RE = /__MSG_[A-Za-z0-9_]+__/;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const CSS_COMMENT_RE = /\/\*[\s\S]*?\*\//g;

function normalizePosixPath(filePath) {
  return filePath.split(path.sep).join('/');
}

/**
 * Extracts all dotted key paths from the parsed message array returned by `parseMessagesText`.
 * Skips built-in Chrome `@@*` messages (`type === 'chrome'`).
 */
function collectDottedKeys(parsedMessages) {
  const result = new Map();
  if (!Array.isArray(parsedMessages)) {
    return result;
  }

  for (const item of parsedMessages) {
    if (!item || typeof item !== 'object' || item.type === 'chrome' || !Array.isArray(item.key)) {
      continue;
    }
    const dottedKey = item.key.join('.');
    result.set(dottedKey, item);
  }

  return result;
}

/**
 * Extracts normalized placeholder signature for a compiled Chrome message entry:
 * - positionalIndices: sorted unique list of positional parameter numbers ($1..$9)
 * - namedPlaceholders: sorted list of `${name}=>${content}` entries
 */
export function extractPlaceholderSignature(entry) {
  const positionalSet = new Set();
  const namedPlaceholders = [];

  const collectPositionalFromText = (text) => {
    // Strip escaped `$$` before scanning for positional `$1`..`$9`
    const unescaped = text.replace(/\$\$/g, '');
    const matches = unescaped.matchAll(/\$(\d+)/g);
    for (const match of matches) {
      const num = Number(match[1]);
      if (Number.isInteger(num) && num >= 1) {
        positionalSet.add(num);
      }
    }
  };

  if (typeof entry.message === 'string') {
    collectPositionalFromText(entry.message);
  }

  if (entry.placeholders && typeof entry.placeholders === 'object') {
    const names = Object.keys(entry.placeholders).sort();
    for (const name of names) {
      const placeholder = entry.placeholders[name];
      const content =
        placeholder && typeof placeholder.content === 'string' ? placeholder.content : '';
      namedPlaceholders.push(`${name.toLowerCase()}=>${content}`);
      collectPositionalFromText(content);
    }
  }

  return {
    positionalIndices: [...positionalSet].sort((a, b) => a - b),
    namedPlaceholders,
  };
}

const CONSOLE_LOG_METHODS = new Set(['warn', 'error', 'info', 'log', 'debug']);

function isConsoleLogCall(node) {
  if (!ts.isCallExpression(node)) {
    return false;
  }
  const expr = node.expression;
  if (!ts.isPropertyAccessExpression(expr)) {
    return false;
  }
  return (
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === 'console' &&
    CONSOLE_LOG_METHODS.has(expr.name.text)
  );
}

/**
 * Inspects a TypeScript/TSX source string via the TypeScript AST and returns all user-facing
 * string literals, template segments, and JSX text nodes containing Han characters, while
 * naturally ignoring comments and skipping `console.(warn|error|info|log|debug)(...)` arguments.
 */
export function findHardcodedChineseInSource(source, fileName = 'file.tsx') {
  const scriptKind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const rawLines = source.split('\n');
  const violations = [];
  const reportedLines = new Set();

  const recordViolation = (node) => {
    const start = node.getStart(sourceFile);
    const { line } = sourceFile.getLineAndCharacterOfPosition(start);
    const lineNumber = line + 1;
    if (reportedLines.has(lineNumber)) {
      return;
    }
    reportedLines.add(lineNumber);
    violations.push({
      line: lineNumber,
      snippet: (rawLines[line] ?? '').trim(),
    });
  };

  const visit = (node) => {
    if (isConsoleLogCall(node)) {
      return;
    }

    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      ts.isJsxText(node)
    ) {
      if (HAN_CHAR_RE.test(node.text)) {
        recordViolation(node);
      }
      return;
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return violations;
}

function isTranslationCall(node) {
  if (!ts.isCallExpression(node)) {
    return false;
  }
  const expr = node.expression;
  if (ts.isIdentifier(expr) && expr.text === 't') {
    return true;
  }
  return ts.isPropertyAccessExpression(expr) && expr.name.text === 't';
}

/**
 * Detects unsafe 3-argument plural `t(key, count, [...])` calls that pass more than one
 * substitution value. `@wxt-dev/i18n` interpolates substitutions before splitting plural segments
 * on ` | `, so passing user-controlled strings alongside a count can crash rendering.
 */
export function findUnsafePluralCallsInSource(source, fileName = 'file.tsx') {
  const scriptKind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const rawLines = source.split('\n');
  const violations = [];

  const visit = (node) => {
    if (isTranslationCall(node) && node.arguments.length >= 3) {
      const substitutionsArg = node.arguments[2];
      const hasMultipleSubstitutions =
        ts.isArrayLiteralExpression(substitutionsArg) && substitutionsArg.elements.length > 1;
      if (hasMultipleSubstitutions) {
        const start = node.getStart(sourceFile);
        const { line } = sourceFile.getLineAndCharacterOfPosition(start);
        violations.push({
          line: line + 1,
          snippet: (rawLines[line] ?? '').trim(),
        });
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return violations;
}

function stripCommentsPreservingLines(content, commentPattern) {
  return content.replace(commentPattern, (match) => match.replace(/[^\n]/g, ' '));
}

/**
 * Scans HTML or CSS text for Han characters outside comments, preserving original 1-based lines.
 */
export function findHardcodedChineseInTextAsset(source, kind) {
  const commentPattern = kind === 'html' ? HTML_COMMENT_RE : CSS_COMMENT_RE;
  const stripped = stripCommentsPreservingLines(source, commentPattern);
  const rawLines = source.split('\n');
  const strippedLines = stripped.split('\n');
  const violations = [];

  for (let index = 0; index < strippedLines.length; index += 1) {
    if (HAN_CHAR_RE.test(strippedLines[index] ?? '')) {
      violations.push({
        line: index + 1,
        snippet: (rawLines[index] ?? '').trim(),
      });
    }
  }

  return violations;
}

function walkCssFiles(dirPath, collected = []) {
  if (!existsSync(dirPath)) {
    return collected;
  }
  const entries = readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      walkCssFiles(fullPath, collected);
    } else if (entry.isFile() && entry.name.endsWith('.css')) {
      collected.push(fullPath);
    }
  }
  return collected;
}

function collectEntrypointHtmlFiles(srcDir) {
  const entrypointsDir = path.join(srcDir, 'entrypoints');
  if (!existsSync(entrypointsDir) || !statSync(entrypointsDir).isDirectory()) {
    return [];
  }
  const htmlFiles = [];
  const entries = readdirSync(entrypointsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const candidate = path.join(entrypointsDir, entry.name, 'index.html');
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      htmlFiles.push(candidate);
    }
  }
  return htmlFiles.sort();
}

export function verifyStaticAssetsNoHardcodedChinese(options) {
  const { srcDir } = options;
  const violations = [];
  let scannedAssetFiles = 0;

  const htmlFiles = collectEntrypointHtmlFiles(srcDir);
  for (const filePath of htmlFiles) {
    const relPath = normalizePosixPath(path.relative(srcDir, filePath));
    scannedAssetFiles += 1;
    const raw = readFileSync(filePath, 'utf8');
    for (const violation of findHardcodedChineseInTextAsset(raw, 'html')) {
      violations.push({
        file: relPath,
        line: violation.line,
        snippet: violation.snippet,
      });
    }
  }

  const cssFiles = walkCssFiles(srcDir).sort();
  for (const filePath of cssFiles) {
    const relPath = normalizePosixPath(path.relative(srcDir, filePath));
    scannedAssetFiles += 1;
    const raw = readFileSync(filePath, 'utf8');
    for (const violation of findHardcodedChineseInTextAsset(raw, 'css')) {
      violations.push({
        file: relPath,
        line: violation.line,
        snippet: violation.snippet,
      });
    }
  }

  return {
    scannedAssetFiles,
    violations,
  };
}

function walkTsFiles(dirPath, collected = []) {
  if (!existsSync(dirPath)) {
    return collected;
  }
  const entries = readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      walkTsFiles(fullPath, collected);
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      collected.push(fullPath);
    }
  }
  return collected;
}

export function verifyLocaleCatalogs(localesDir) {
  const errors = [];

  if (!existsSync(localesDir) || !statSync(localesDir).isDirectory()) {
    return {
      errors: [`Locales directory does not exist: ${localesDir}`],
      localeFiles: [],
      keyCount: 0,
    };
  }

  const entries = readdirSync(localesDir, { withFileTypes: true })
    .map((entry) => entry.name)
    .sort();

  const allowedSet = new Set(ALLOWED_LOCALE_FILES);
  const unexpectedFiles = entries.filter((name) => !allowedSet.has(name));
  const missingFiles = ALLOWED_LOCALE_FILES.filter((name) => !entries.includes(name));

  if (unexpectedFiles.length > 0) {
    errors.push(
      `Unauthorized locale file(s) detected in ${localesDir}: ${unexpectedFiles.join(', ')}. Only ${ALLOWED_LOCALE_FILES.join(' and ')} are allowed.`,
    );
  }
  if (missingFiles.length > 0) {
    errors.push(`Missing required locale file(s) in ${localesDir}: ${missingFiles.join(', ')}.`);
  }

  if (errors.length > 0) {
    return {
      errors,
      localeFiles: entries,
      keyCount: 0,
    };
  }

  const compiled = {};
  const dottedKeysByLocale = {};

  for (const fileName of ALLOWED_LOCALE_FILES) {
    const localeCode = fileName.replace(/\.yml$/, '');
    const filePath = path.join(localesDir, fileName);
    const raw = readFileSync(filePath, 'utf8');
    try {
      const parsed = parseMessagesText(raw, 'YAML');
      compiled[localeCode] = generateChromeMessages(parsed);
      dottedKeysByLocale[localeCode] = collectDottedKeys(parsed);
    } catch (error) {
      errors.push(
        `Failed to parse locale catalog ${fileName}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (errors.length > 0) {
    return {
      errors,
      localeFiles: entries,
      keyCount: 0,
    };
  }

  const enCatalog = compiled.en;
  const zhCatalog = compiled.zh_CN;
  const enKeys = Object.keys(enCatalog).sort();
  const zhKeys = Object.keys(zhCatalog).sort();
  const enKeySet = new Set(enKeys);
  const zhKeySet = new Set(zhKeys);

  const missingInZh = enKeys.filter((key) => !zhKeySet.has(key));
  const extraInZh = zhKeys.filter((key) => !enKeySet.has(key));

  if (missingInZh.length > 0) {
    errors.push(`Missing key(s) in zh_CN.yml: ${missingInZh.join(', ')}`);
  }
  if (extraInZh.length > 0) {
    errors.push(`Extra key(s) in zh_CN.yml not present in en.yml: ${extraInZh.join(', ')}`);
  }

  const allKnownKeys = new Set([
    ...enKeys,
    ...zhKeys,
    ...dottedKeysByLocale.en.keys(),
    ...dottedKeysByLocale.zh_CN.keys(),
  ]);

  // Map underscored Chrome key back to dotted YAML key for clearer diagnostics
  const underscoreToDotted = new Map();
  for (const dottedKey of dottedKeysByLocale.en.keys()) {
    underscoreToDotted.set(dottedKey.replaceAll('.', '_'), dottedKey);
  }
  for (const dottedKey of dottedKeysByLocale.zh_CN.keys()) {
    const underscored = dottedKey.replaceAll('.', '_');
    if (!underscoreToDotted.has(underscored)) {
      underscoreToDotted.set(underscored, dottedKey);
    }
  }

  const validateSingleEntry = (localeCode, key, entry) => {
    const displayKey = underscoreToDotted.get(key) ?? key;
    if (!entry || typeof entry.message !== 'string') {
      errors.push(`[${localeCode}] Message for "${displayKey}" must be a string.`);
      return;
    }

    const trimmed = entry.message.trim();
    if (trimmed.length === 0) {
      errors.push(`[${localeCode}] Message for "${displayKey}" must not be empty.`);
      return;
    }

    // Check plural segments (separated by `|`) are not empty and never mix non-count placeholders
    if (entry.message.includes('|')) {
      const segments = entry.message.split('|');
      if (segments.some((segment) => segment.trim().length === 0)) {
        errors.push(
          `[${localeCode}] Plural message for "${displayKey}" contains an empty segment: "${entry.message}".`,
        );
      }

      const sig = extractPlaceholderSignature(entry);
      if (
        sig.positionalIndices.length > 1 ||
        sig.positionalIndices.some((index) => index > 1) ||
        sig.namedPlaceholders.length > 1
      ) {
        errors.push(
          `[${localeCode}] Plural message for "${displayKey}" must accept at most one count placeholder ($1) to prevent @wxt-dev/i18n pipe-splitting crashes when user text contains " | ". Split into separate non-plural keys instead.`,
        );
      }
    }

    if (UNRESOLVED_MSG_RE.test(trimmed)) {
      errors.push(
        `[${localeCode}] Message for "${displayKey}" contains an unresolved __MSG_*__ token: "${trimmed}".`,
      );
    }

    // Reject raw translation keys accidentally filled in as values
    if (trimmed === key || trimmed === displayKey || allKnownKeys.has(trimmed)) {
      errors.push(
        `[${localeCode}] Message for "${displayKey}" appears to be a raw translation key ("${trimmed}").`,
      );
    }
  };

  for (const key of enKeys) {
    validateSingleEntry('en', key, enCatalog[key]);
  }
  for (const key of zhKeys) {
    validateSingleEntry('zh_CN', key, zhCatalog[key]);
  }

  // Check placeholder consistency across shared keys
  const sharedKeys = enKeys.filter((key) => zhKeySet.has(key));
  for (const key of sharedKeys) {
    const displayKey = underscoreToDotted.get(key) ?? key;
    const enSig = extractPlaceholderSignature(enCatalog[key]);
    const zhSig = extractPlaceholderSignature(zhCatalog[key]);

    if (enSig.positionalIndices.join(',') !== zhSig.positionalIndices.join(',')) {
      errors.push(
        `Placeholder mismatch for "${displayKey}": en uses [$${enSig.positionalIndices.join(', $')}] while zh_CN uses [$${zhSig.positionalIndices.join(', $')}].`,
      );
    }
    if (enSig.namedPlaceholders.join(',') !== zhSig.namedPlaceholders.join(',')) {
      errors.push(
        `Named placeholder mismatch for "${displayKey}": en=[${enSig.namedPlaceholders.join(', ')}] vs zh_CN=[${zhSig.namedPlaceholders.join(', ')}].`,
      );
    }
  }

  return {
    errors,
    localeFiles: entries,
    keyCount: sharedKeys.length,
  };
}

export function verifyUiSourceNoHardcodedChinese(options) {
  const {
    srcDir,
    uiSourceDirs = DEFAULT_UI_SOURCE_DIRS,
    exemptFiles = DEFAULT_EXEMPT_UI_FILES,
  } = options;

  const exemptSet = new Set(exemptFiles.map(normalizePosixPath));
  const violations = [];
  const unsafePluralCalls = [];
  let scannedFiles = 0;

  for (const subDir of uiSourceDirs) {
    const targetDir = path.join(srcDir, subDir);
    const files = walkTsFiles(targetDir);
    for (const filePath of files) {
      const relPath = normalizePosixPath(path.relative(srcDir, filePath));
      if (exemptSet.has(relPath)) {
        continue;
      }

      scannedFiles += 1;
      const raw = readFileSync(filePath, 'utf8');
      const fileViolations = findHardcodedChineseInSource(raw, relPath);
      for (const violation of fileViolations) {
        violations.push({
          file: relPath,
          line: violation.line,
          snippet: violation.snippet,
        });
      }
      const pluralViolations = findUnsafePluralCallsInSource(raw, relPath);
      for (const violation of pluralViolations) {
        unsafePluralCalls.push({
          file: relPath,
          line: violation.line,
          snippet: violation.snippet,
        });
      }
    }
  }

  return {
    scannedFiles,
    violations,
    unsafePluralCalls,
  };
}

export function verifyI18nCatalogs(options = {}) {
  const rootDir = options.rootDir ?? process.cwd();
  const localesDir = options.localesDir ?? path.join(rootDir, 'src', 'locales');
  const srcDir = options.srcDir ?? path.join(rootDir, 'src');
  const uiSourceDirs = options.uiSourceDirs ?? DEFAULT_UI_SOURCE_DIRS;
  const exemptFiles = options.exemptFiles ?? DEFAULT_EXEMPT_UI_FILES;

  const catalogResult = verifyLocaleCatalogs(localesDir);
  const sourceResult = verifyUiSourceNoHardcodedChinese({
    srcDir,
    uiSourceDirs,
    exemptFiles,
  });
  const assetResult = verifyStaticAssetsNoHardcodedChinese({ srcDir });

  const errors = [...catalogResult.errors];
  for (const violation of sourceResult.violations) {
    errors.push(
      `Hardcoded Chinese UI text detected in src/${violation.file}:${violation.line}: ${violation.snippet}`,
    );
  }
  for (const violation of sourceResult.unsafePluralCalls) {
    errors.push(
      `Unsafe multi-argument plural t() call detected in src/${violation.file}:${violation.line}: ${violation.snippet}`,
    );
  }
  for (const violation of assetResult.violations) {
    errors.push(
      `Hardcoded Chinese text detected in static asset src/${violation.file}:${violation.line}: ${violation.snippet}`,
    );
  }

  if (errors.length > 0) {
    const error = new Error(
      `i18n verification failed with ${errors.length} error(s):\n- ${errors.join('\n- ')}`,
    );
    error.details = errors;
    throw error;
  }

  return {
    status: 'PASS',
    localeFiles: catalogResult.localeFiles,
    keyCount: catalogResult.keyCount,
    scannedUiFiles: sourceResult.scannedFiles,
    scannedAssetFiles: assetResult.scannedAssetFiles,
  };
}

const isMainModule =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  try {
    const report = verifyI18nCatalogs();
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
