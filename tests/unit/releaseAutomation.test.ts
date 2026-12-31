import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DROPBOX_APP_KEY,
  DEFAULT_EXTENSION_PUBLIC_KEY,
  OFFICIAL_EXTENSION_ID,
} from '@/features/cloudBackup/publicAppConfig';
import {
  buildReleaseNotesBody,
  generateSha256Sums,
  getCanonicalArtifactNames,
  parseReleaseTag,
  stageSingleZipArtifact,
  syncGitHubReleaseDraft,
  validateReleaseContext,
  verifySha256Sums,
} from '../../scripts/release-automation.mjs';
import { verifyBuildArtifacts } from '../../scripts/verify-release-build.mjs';
import { LOCALE_FILES, writeLocaleFiles } from './localeFixtures';

function createMinimalZipBuffer(files: Record<string, string>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const [name, text] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf-8');
    const rawBuf = Buffer.from(text, 'utf-8');
    const dataBuf = zlib.deflateRawSync(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function initTempGitRepo(): {
  repoDir: string;
  mainCommitSha: string;
  featureCommitSha: string;
  pkgPath: string;
} {
  const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidememo-release-git-'));
  const git = (args: string[]) =>
    execFileSync('git', args, {
      cwd: repoDir,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();

  git(['init', '-b', 'main']);
  git(['config', 'user.name', 'SideMemo Test']);
  git(['config', 'user.email', 'test@sidememo.local']);

  const pkgPath = path.join(repoDir, 'package.json');
  fs.writeFileSync(pkgPath, JSON.stringify({ name: 'side-memo', version: '0.2.0' }, null, 2));
  git(['add', 'package.json']);
  git(['commit', '-m', 'chore: release 0.2.0 on main']);
  const mainCommitSha = git(['rev-parse', 'HEAD']);
  git(['update-ref', 'refs/remotes/origin/main', mainCommitSha]);

  git(['checkout', '-b', 'feat/unmerged']);
  fs.writeFileSync(path.join(repoDir, 'unmerged.txt'), 'not on main');
  git(['add', 'unmerged.txt']);
  git(['commit', '-m', 'feat: unmerged commit']);
  const featureCommitSha = git(['rev-parse', 'HEAD']);

  return { repoDir, mainCommitSha, featureCommitSha, pkgPath };
}

describe('Release automation validation, isolation & GitHub Release draft lifecycle (A01–A12)', () => {
  it('validates strict SemVer tags and rejects malformed or prerelease tags (A01)', () => {
    expect(parseReleaseTag('v0.2.0')).toEqual({ tag: 'v0.2.0', version: '0.2.0' });
    expect(parseReleaseTag('v1.12.3')).toEqual({ tag: 'v1.12.3', version: '1.12.3' });

    for (const invalidTag of ['0.2.0', 'v0.2', 'v0.2.0-beta.1', 'v01.2.0', 'v0.2.0+meta', '']) {
      expect(() => parseReleaseTag(invalidTag)).toThrow(/Invalid formal release tag/);
    }
  });

  it('allows valid tag on main history, blocks version mismatch and non-main commits, and keeps workflow_dispatch artifact-only (A01, A02, A04, A12)', () => {
    const { repoDir, mainCommitSha, featureCommitSha, pkgPath } = initTempGitRepo();
    try {
      // A01: valid tag matching package.json on main history
      const validResult = validateReleaseContext({
        eventName: 'push',
        ref: 'refs/tags/v0.2.0',
        sha: mainCommitSha,
        packageJsonPath: pkgPath,
        cwd: repoDir,
      });
      expect(validResult).toEqual({
        mode: 'tag_release',
        isTagRelease: true,
        version: '0.2.0',
        tag: 'v0.2.0',
        commitSha: mainCommitSha,
      });

      // A02: tag version mismatch with package.json
      expect(() =>
        validateReleaseContext({
          eventName: 'push',
          ref: 'refs/tags/v0.2.1',
          sha: mainCommitSha,
          packageJsonPath: pkgPath,
          cwd: repoDir,
        }),
      ).toThrow(/does not match package\.json version/);

      // A04: commit not in origin/main history
      expect(() =>
        validateReleaseContext({
          eventName: 'push',
          ref: 'refs/tags/v0.2.0',
          sha: featureCommitSha,
          packageJsonPath: pkgPath,
          cwd: repoDir,
        }),
      ).toThrow(/is NOT an ancestor of "refs\/remotes\/origin\/main"/);

      // A12: workflow_dispatch builds artifacts only and never enables tag release
      const manualResult = validateReleaseContext({
        eventName: 'workflow_dispatch',
        ref: 'refs/heads/feat/unmerged',
        sha: featureCommitSha,
        packageJsonPath: pkgPath,
        cwd: repoDir,
      });
      expect(manualResult).toEqual({
        mode: 'workflow_dispatch',
        isTagRelease: false,
        version: '0.2.0',
        tag: '',
        commitSha: featureCommitSha,
      });
    } finally {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
  });

  it('blocks manifest.version mismatch against expected release version in both unpacked dir and ZIP (A03, A06)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidememo-a03-'));
    try {
      const unpackedDir = path.join(tmpDir, 'chrome-mv3');
      fs.mkdirSync(path.join(unpackedDir, 'chunks'), { recursive: true });
      fs.mkdirSync(path.join(unpackedDir, 'icon'), { recursive: true });

      const iconFiles: Record<string, Buffer> = {};
      for (const size of ['16', '24', '32', '48', '128']) {
        const buf = fs.readFileSync(path.resolve(process.cwd(), `public/icon/${size}.png`));
        iconFiles[`icon/${size}.png`] = buf;
        fs.writeFileSync(path.join(unpackedDir, `icon/${size}.png`), buf);
      }

      const manifestObj = {
        manifest_version: 3,
        name: 'SideMemo',
        default_locale: 'en',
        version: '0.1.0',
        permissions: ['sidePanel', 'storage'],
        optional_permissions: ['identity'],
        icons: {
          16: 'icon/16.png',
          24: 'icon/24.png',
          32: 'icon/32.png',
          48: 'icon/48.png',
          128: 'icon/128.png',
        },
        action: {
          default_title: '__MSG_manifest_actionTitle__',
          default_icon: {
            16: 'icon/16.png',
            24: 'icon/24.png',
            32: 'icon/32.png',
          },
        },
        key: DEFAULT_EXTENSION_PUBLIC_KEY,
      };
      const manifestStr = JSON.stringify(manifestObj);
      const bundleStr = `const APP_KEY = "${DEFAULT_DROPBOX_APP_KEY}";`;

      writeLocaleFiles(unpackedDir);
      fs.writeFileSync(path.join(unpackedDir, 'manifest.json'), manifestStr);
      fs.writeFileSync(path.join(unpackedDir, 'chunks/options.js'), bundleStr);

      const zipPath = path.join(tmpDir, 'side-memo-v0.1.0-unpacked.zip');
      fs.writeFileSync(
        zipPath,
        createMinimalZipBuffer({
          'manifest.json': manifestStr,
          'chunks/options.js': bundleStr,
          ...iconFiles,
          ...LOCALE_FILES,
        }),
      );

      // Matching version passes
      const passReport = verifyBuildArtifacts({
        outputDir: unpackedDir,
        zipPath,
        target: 'unpacked',
        requireRelease: true,
        expectedVersion: '0.1.0',
        env: {},
      });
      expect(passReport.status).toBe('PASS');
      expect(passReport.manifestVersion).toBe('0.1.0');
      expect(passReport.derivedExtensionId).toBe(OFFICIAL_EXTENSION_ID);

      // Mismatched expected version fails
      expect(() =>
        verifyBuildArtifacts({
          outputDir: unpackedDir,
          zipPath,
          target: 'unpacked',
          requireRelease: true,
          expectedVersion: '0.2.0',
          env: {},
        }),
      ).toThrow(/manifest\.version \("0\.1\.0"\) does not match expected version \("0\.2\.0"\)/);

      // ZIP with stale manifest.version fails even if unpacked dir matches
      const staleZipPath = path.join(tmpDir, 'stale.zip');
      fs.writeFileSync(
        staleZipPath,
        createMinimalZipBuffer({
          'manifest.json': JSON.stringify({ ...manifestObj, version: '0.0.9' }),
          'chunks/options.js': bundleStr,
          ...iconFiles,
          ...LOCALE_FILES,
        }),
      );
      expect(() =>
        verifyBuildArtifacts({
          outputDir: unpackedDir,
          zipPath: staleZipPath,
          target: 'unpacked',
          requireRelease: true,
          expectedVersion: '0.1.0',
          env: {},
        }),
      ).toThrow(/manifest\.version \("0\.0\.9"\) does not match expected version \("0\.1\.0"\)/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('isolates unpacked and CWS ZIP artifacts with canonical names and verifies SHA256SUMS.txt (A05, A07)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidememo-a05-a07-'));
    try {
      const outputRoot = path.join(tmpDir, '.output');
      const assetsDir = path.join(tmpDir, 'assets');
      fs.mkdirSync(outputRoot, { recursive: true });

      // Stage CWS ZIP cleanly
      fs.writeFileSync(path.join(outputRoot, 'side-memo-0.2.0-chrome.zip'), 'cws-zip-bytes');
      const stagedCws = stageSingleZipArtifact({
        outputRoot,
        stagingDir: assetsDir,
        target: 'cws',
        version: '0.2.0',
      });
      expect(stagedCws.fileName).toBe('side-memo-v0.2.0-cws.zip');

      // Dirty .output with multiple ZIPs must fail
      fs.writeFileSync(path.join(outputRoot, 'side-memo-0.1.0-chrome.zip'), 'stale-zip-bytes');
      expect(() =>
        stageSingleZipArtifact({
          outputRoot,
          stagingDir: assetsDir,
          target: 'unpacked',
          version: '0.2.0',
        }),
      ).toThrow(/Expected exactly 1 ZIP/);

      // Clean .output and stage unpacked ZIP
      fs.rmSync(outputRoot, { recursive: true, force: true });
      fs.mkdirSync(outputRoot, { recursive: true });
      fs.writeFileSync(path.join(outputRoot, 'side-memo-0.2.0-chrome.zip'), 'unpacked-zip-bytes');
      const stagedUnpacked = stageSingleZipArtifact({
        outputRoot,
        stagingDir: assetsDir,
        target: 'unpacked',
        version: '0.2.0',
      });
      expect(stagedUnpacked.fileName).toBe('side-memo-v0.2.0-unpacked.zip');

      const names = getCanonicalArtifactNames('0.2.0');
      const { checksumsPath, entries } = generateSha256Sums({
        assetsDir,
        files: [names.unpackedZip, names.cwsZip],
      });
      expect(entries).toHaveLength(2);
      expect(fs.readFileSync(checksumsPath, 'utf-8')).toMatch(
        /^[0-9a-f]{64} {2}side-memo-v0\.2\.0-unpacked\.zip\n[0-9a-f]{64} {2}side-memo-v0\.2\.0-cws\.zip\n$/,
      );

      // Tampering with an asset fails checksum verification
      fs.writeFileSync(path.join(assetsDir, names.cwsZip), 'tampered-bytes');
      expect(() =>
        verifySha256Sums({
          assetsDir,
          expectedFiles: [names.unpackedZip, names.cwsZip],
        }),
      ).toThrow(/SHA-256 mismatch/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('creates draft release on first run, updates idempotently on retry, and blocks overwriting published releases (A09, A10, A11)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidememo-a09-a11-'));
    try {
      const assetsDir = path.join(tmpDir, 'assets');
      fs.mkdirSync(assetsDir, { recursive: true });
      const names = getCanonicalArtifactNames('0.2.0');
      fs.writeFileSync(path.join(assetsDir, names.unpackedZip), 'unpacked-payload');
      fs.writeFileSync(path.join(assetsDir, names.cwsZip), 'cws-payload');
      generateSha256Sums({ assetsDir, files: [names.unpackedZip, names.cwsZip] });

      // A09: First run creates a new draft release with --draft and --verify-tag
      const createCalls: string[][] = [];
      const createResult = syncGitHubReleaseDraft({
        repo: 'Vc-great/side-memo',
        tag: 'v0.2.0',
        version: '0.2.0',
        commitSha: 'a3421b6000000000000000000000000000000000',
        assetsDir,
        runGh: (args) => {
          createCalls.push(args);
          if (args[0] === 'api' && args[1] === 'repos/Vc-great/side-memo/releases') {
            return JSON.stringify([[]]);
          }
          if (
            args[0] === 'api' &&
            args.includes('repos/Vc-great/side-memo/releases/generate-notes')
          ) {
            return JSON.stringify({ body: "## What's Changed\n* feat: Phase 2B" });
          }
          return '';
        },
      });
      expect(createResult.action).toBe('created-draft');
      expect(createResult.draft).toBe(true);
      expect(createResult.assets).toEqual([
        'side-memo-v0.2.0-unpacked.zip',
        'side-memo-v0.2.0-cws.zip',
        'SHA256SUMS.txt',
      ]);
      const createCmd = createCalls.find((c) => c[0] === 'release' && c[1] === 'create');
      expect(createCmd).toBeDefined();
      expect(createCmd).toContain('--draft');
      expect(createCmd).toContain('--verify-tag');

      // A10: Retry when draft already exists updates in place without creating a duplicate release
      const retryCalls: string[][] = [];
      const retryResult = syncGitHubReleaseDraft({
        repo: 'Vc-great/side-memo',
        tag: 'v0.2.0',
        version: '0.2.0',
        commitSha: 'a3421b6000000000000000000000000000000000',
        assetsDir,
        runGh: (args) => {
          retryCalls.push(args);
          if (args[0] === 'api' && args[1] === 'repos/Vc-great/side-memo/releases') {
            return JSON.stringify([[{ id: 101, tag_name: 'v0.2.0', draft: true }]]);
          }
          if (
            args[0] === 'api' &&
            args.includes('repos/Vc-great/side-memo/releases/generate-notes')
          ) {
            return JSON.stringify({ body: "## What's Changed\n* feat: Phase 2B" });
          }
          return '';
        },
      });
      expect(retryResult.action).toBe('updated-draft');
      expect(retryResult.existingReleaseId).toBe(101);
      expect(retryCalls.some((c) => c[0] === 'release' && c[1] === 'create')).toBe(false);
      const editCmd = retryCalls.find((c) => c[0] === 'release' && c[1] === 'edit');
      const uploadCmd = retryCalls.find((c) => c[0] === 'release' && c[1] === 'upload');
      expect(editCmd).toContain('--draft');
      expect(uploadCmd).toContain('--clobber');

      // A11: Already published release must fail hard with zero mutating gh calls
      const publishedCalls: string[][] = [];
      expect(() =>
        syncGitHubReleaseDraft({
          repo: 'Vc-great/side-memo',
          tag: 'v0.2.0',
          version: '0.2.0',
          commitSha: 'a3421b6000000000000000000000000000000000',
          assetsDir,
          runGh: (args) => {
            publishedCalls.push(args);
            if (args[0] === 'api' && args[1] === 'repos/Vc-great/side-memo/releases') {
              return JSON.stringify([
                [
                  {
                    id: 202,
                    tag_name: 'v0.2.0',
                    draft: false,
                    html_url: 'https://github.com/Vc-great/side-memo/releases/tag/v0.2.0',
                  },
                ],
              ]);
            }
            return '';
          },
        }),
      ).toThrow(/Refusing to overwrite, modify, or delete already published GitHub Release/);
      expect(publishedCalls).toHaveLength(1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('builds Chinese release notes clearly distinguishing unpacked ZIP, CWS ZIP, SHA256SUMS, and warning against Source code ZIP', () => {
    const notes = buildReleaseNotesBody({
      version: '0.2.0',
      tag: 'v0.2.0',
      generatedNotes: '### 新功能\n- Dropbox 云端备份',
    });
    expect(notes).toContain('side-memo-v0.2.0-unpacked.zip');
    expect(notes).toContain('side-memo-v0.2.0-cws.zip');
    expect(notes).toContain('SHA256SUMS.txt');
    expect(notes).toContain(OFFICIAL_EXTENSION_ID);
    expect(notes).toContain('Source code (zip)');
    expect(notes).toContain('Dropbox 云端备份');
  });

  it('enforces minimal permissions, build-before-draft gating, and no tag/version mutation in .github/workflows/release.yml (A08, A12)', () => {
    const workflow = fs.readFileSync(
      path.resolve(process.cwd(), '.github/workflows/release.yml'),
      'utf-8',
    );

    // Top-level read-only permissions; only publish-release-draft has contents: write
    expect(workflow).toMatch(/^permissions:\n\s+contents: read/m);
    const writeMatches = workflow.match(/contents:\s*write/g) ?? [];
    expect(writeMatches).toHaveLength(1);

    // Draft job depends on release-packages and only runs on validated tag push
    expect(workflow).toContain('needs: [release-packages]');
    expect(workflow).toContain(
      "if: ${{ github.event_name == 'push' && startsWith(github.ref, 'refs/tags/') && needs.release-packages.outputs.is_tag_release == 'true' }}",
    );

    // Must never auto-bump version, rewrite tags, or auto-publish
    expect(workflow).not.toMatch(/git\s+tag\b/);
    expect(workflow).not.toMatch(/git\s+push\b/);
    expect(workflow).not.toMatch(/--draft=false/);
    expect(workflow).not.toMatch(/\b(npm|pnpm)\s+version\b/);
  });
});
