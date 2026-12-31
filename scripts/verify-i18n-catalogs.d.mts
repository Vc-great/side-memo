export interface HardcodedChineseViolation {
  file: string;
  line: number;
  snippet: string;
}

export interface LocaleCatalogVerificationResult {
  errors: string[];
  localeFiles: string[];
  keyCount: number;
}

export interface UiSourceAuditResult {
  scannedFiles: number;
  violations: HardcodedChineseViolation[];
  unsafePluralCalls: HardcodedChineseViolation[];
}

export interface StaticAssetAuditResult {
  scannedAssetFiles: number;
  violations: HardcodedChineseViolation[];
}

export interface I18nVerificationReport {
  status: 'PASS';
  localeFiles: string[];
  keyCount: number;
  scannedUiFiles: number;
  scannedAssetFiles: number;
}

export interface PlaceholderSignature {
  positionalIndices: number[];
  namedPlaceholders: string[];
}

export const ALLOWED_LOCALE_FILES: string[];
export const DEFAULT_UI_SOURCE_DIRS: string[];
export const DEFAULT_EXEMPT_UI_FILES: string[];

export function extractPlaceholderSignature(entry: {
  message?: string;
  placeholders?: Record<string, { content?: string }>;
}): PlaceholderSignature;

export function findHardcodedChineseInSource(
  source: string,
  fileName?: string,
): Array<{ line: number; snippet: string }>;

export function findUnsafePluralCallsInSource(
  source: string,
  fileName?: string,
): Array<{ line: number; snippet: string }>;

export function findHardcodedChineseInTextAsset(
  source: string,
  kind: 'html' | 'css',
): Array<{ line: number; snippet: string }>;

export function verifyLocaleCatalogs(localesDir: string): LocaleCatalogVerificationResult;

export function verifyUiSourceNoHardcodedChinese(options: {
  srcDir: string;
  uiSourceDirs?: string[];
  exemptFiles?: string[];
}): UiSourceAuditResult;

export function verifyStaticAssetsNoHardcodedChinese(options: {
  srcDir: string;
}): StaticAssetAuditResult;

export function verifyI18nCatalogs(options?: {
  rootDir?: string;
  localesDir?: string;
  srcDir?: string;
  uiSourceDirs?: string[];
  exemptFiles?: string[];
}): I18nVerificationReport;
