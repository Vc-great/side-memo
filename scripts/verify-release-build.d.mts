export interface VerifiedIconInfo {
  path: string;
  width: number;
  height: number;
  sha256: string;
}

export interface DecodedPngInfo {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  sha256: string;
}

export interface ArtifactVerificationResult {
  manifestVersion: string;
  manifestHasKey: boolean;
  manifestKey: string | null;
  derivedExtensionId: string | null;
  redirectUri: string | null;
  bundledAppKeyVerified: boolean;
  bundledAppKeyFiles: string[];
  iconsVerified: boolean;
  verifiedIcons: Record<string, VerifiedIconInfo>;
  scannedFiles: number;
}

export interface BuildVerificationReport {
  status: 'PASS';
  target: 'unpacked' | 'cws';
  requireRelease: boolean;
  manifestVersion: string;
  manifestHasKey: boolean;
  derivedExtensionId: string | null;
  redirectUri: string | null;
  dropboxAppKeyConfigured: boolean;
  dropboxAppKeySource: 'env' | 'default' | 'unconfigured';
  bundledAppKeyVerified: boolean;
  bundledAppKeyFiles: string[];
  iconsVerified: boolean;
  verifiedIcons: Record<string, VerifiedIconInfo>;
  scannedFiles: number;
  zipVerified: boolean;
  zipFile?: string;
  zipBundledAppKeyVerified?: boolean;
  zipBundledAppKeyFiles?: string[];
  zipIconsVerified?: boolean;
  zipScannedFiles?: number;
}

export const REQUIRED_MANIFEST_ICON_SIZES: string[];
export const REQUIRED_ACTION_ICON_SIZES: string[];

export function parseAndValidatePng(buffer: Buffer, label?: string): DecodedPngInfo;
export function deriveChromeExtensionIdFromBase64PublicKey(base64PublicKey: string): string;
export function readDefaultDropboxAppKeyFromSource(configPath?: string): string;
export function readOfficialExtensionIdFromSource(configPath?: string): string;
export function readZipAllEntries(zipPath: string): {
  textEntries: Map<string, string>;
  binaryEntries: Map<string, Buffer>;
};
export function readZipTextEntries(zipPath: string): Map<string, string>;
export function findDefaultChromeZipPath(outputRoot?: string): string | null;
export function verifyArtifactEntries(options: {
  artifactLabel: string;
  entries: Map<string, string>;
  binaryEntries?: Map<string, Buffer>;
  target: 'unpacked' | 'cws';
  requireRelease: boolean;
  expectedAppKey: string;
  expectedPublicKeyOverride: string;
  officialExtensionId: string;
  expectedVersion?: string;
  canonicalIconDir?: string | null;
}): ArtifactVerificationResult;
export function verifyBuildArtifacts(options: {
  outputDir?: string;
  zipPath?: string | null;
  target?: 'unpacked' | 'cws';
  requireRelease?: boolean;
  expectedVersion?: string;
  env?: Record<string, string | undefined>;
  configPath?: string;
  canonicalIconDir?: string | null;
}): BuildVerificationReport;
