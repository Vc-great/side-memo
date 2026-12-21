export const SEMVER_PATTERN: RegExp;
export const RELEASE_TAG_PATTERN: RegExp;

export interface ParsedReleaseTag {
  tag: string;
  version: string;
}

export interface CanonicalArtifactNames {
  unpackedZip: string;
  cwsZip: string;
  checksumsFile: string;
}

export interface GitExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type GitExecFn = (args: string[], options?: { cwd?: string }) => GitExecResult;

export interface ReleaseContextResult {
  mode: 'workflow_dispatch' | 'tag_release';
  isTagRelease: boolean;
  version: string;
  tag: string;
  commitSha: string;
}

export interface StagedZipResult {
  target: 'unpacked' | 'cws';
  sourceZipPath: string;
  stagedZipPath: string;
  fileName: string;
}

export interface ChecksumEntry {
  fileName: string;
  sha256: string;
}

export interface ReleaseDraftSyncResult {
  action: 'created-draft' | 'updated-draft' | 'dry-run-create-draft' | 'dry-run-update-draft';
  tag: string;
  version: string;
  title: string;
  draft: true;
  existingReleaseId: number | null;
  assets: string[];
}

export function parseReleaseTag(tag: string): ParsedReleaseTag;
export function readPackageVersion(packageJsonPath?: string): string;
export function getCanonicalArtifactNames(version: string): CanonicalArtifactNames;
export function verifyCommitOnMainHistory(options: {
  commitSha: string;
  mainRef?: string;
  cwd?: string;
  execGit?: GitExecFn;
}): { commitSha: string; mainRef: string; mainTipSha: string };
export function validateReleaseContext(options: {
  eventName: string;
  ref?: string;
  sha?: string;
  packageJsonPath?: string;
  mainRef?: string;
  cwd?: string;
  execGit?: GitExecFn;
}): ReleaseContextResult;
export function stageSingleZipArtifact(options: {
  outputRoot: string;
  stagingDir: string;
  target: 'unpacked' | 'cws';
  version: string;
}): StagedZipResult;
export function computeFileSha256(filePath: string): string;
export function generateSha256Sums(options: {
  assetsDir: string;
  files: string[];
  outputFileName?: string;
}): { checksumsPath: string; entries: ChecksumEntry[] };
export function verifySha256Sums(options: {
  assetsDir: string;
  checksumsFileName?: string;
  expectedFiles?: string[];
}): ChecksumEntry[];
export function buildReleaseNotesBody(options: {
  version: string;
  tag: string;
  generatedNotes?: string;
}): string;
export function syncGitHubReleaseDraft(options: {
  repo: string;
  tag: string;
  version: string;
  commitSha: string;
  assetsDir: string;
  dryRun?: boolean;
  runGh?: (args: string[]) => string;
}): ReleaseDraftSyncResult;
