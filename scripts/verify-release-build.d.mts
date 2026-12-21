export interface ArtifactVerificationResult {
  manifestVersion: string;
  manifestHasKey: boolean;
  manifestKey: string | null;
  derivedExtensionId: string | null;
  redirectUri: string | null;
  bundledAppKeyVerified: boolean;
  bundledAppKeyFiles: string[];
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
  scannedFiles: number;
  zipVerified: boolean;
  zipFile?: string;
  zipBundledAppKeyVerified?: boolean;
  zipBundledAppKeyFiles?: string[];
  zipScannedFiles?: number;
}

export function deriveChromeExtensionIdFromBase64PublicKey(base64PublicKey: string): string;
export function readDefaultDropboxAppKeyFromSource(configPath?: string): string;
export function readOfficialExtensionIdFromSource(configPath?: string): string;
export function readZipTextEntries(zipPath: string): Map<string, string>;
export function findDefaultChromeZipPath(outputRoot?: string): string | null;
export function verifyArtifactEntries(options: {
  artifactLabel: string;
  entries: Map<string, string>;
  target: 'unpacked' | 'cws';
  requireRelease: boolean;
  expectedAppKey: string;
  expectedPublicKeyOverride: string;
  officialExtensionId: string;
  expectedVersion?: string;
}): ArtifactVerificationResult;
export function verifyBuildArtifacts(options: {
  outputDir?: string;
  zipPath?: string | null;
  target?: 'unpacked' | 'cws';
  requireRelease?: boolean;
  expectedVersion?: string;
  env?: Record<string, string | undefined>;
  configPath?: string;
}): BuildVerificationReport;
