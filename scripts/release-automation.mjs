import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export const RELEASE_TAG_PATTERN = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

const CHECKSUM_LINE_PATTERN = /^([0-9a-f]{64}) {2}([^/\s]+)$/;
const OFFICIAL_EXTENSION_ID = 'focchnhijoccdbhdfhdngbkaheafbkjh';

export function parseReleaseTag(tag) {
  const normalized = String(tag ?? '').trim();
  const match = normalized.match(RELEASE_TAG_PATTERN);
  if (!match) {
    throw new Error(
      `Invalid formal release tag "${normalized}". Expected strict SemVer format "vMAJOR.MINOR.PATCH" (for example, "v0.2.0").`,
    );
  }
  return {
    tag: normalized,
    version: normalized.slice(1),
  };
}

export function readPackageVersion(packageJsonPath = path.resolve(process.cwd(), 'package.json')) {
  const raw = fs.readFileSync(packageJsonPath, 'utf-8');
  const pkg = JSON.parse(raw);
  const version = typeof pkg.version === 'string' ? pkg.version.trim() : '';
  if (!SEMVER_PATTERN.test(version)) {
    throw new Error(
      `Invalid package.json version "${version}". Expected strict SemVer format "MAJOR.MINOR.PATCH" (for example, "0.2.0").`,
    );
  }
  return version;
}

export function getCanonicalArtifactNames(version) {
  if (!SEMVER_PATTERN.test(version)) {
    throw new Error(`Invalid SemVer version "${version}" for artifact naming.`);
  }
  return {
    unpackedZip: `side-memo-v${version}-unpacked.zip`,
    cwsZip: `side-memo-v${version}-cws.zip`,
    checksumsFile: 'SHA256SUMS.txt',
  };
}

function defaultExecGit(args, { cwd = process.cwd() } = {}) {
  try {
    const stdout = execFileSync('git', args, {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { exitCode: 0, stdout, stderr: '' };
  } catch (error) {
    const err =
      /** @type {NodeJS.ErrnoException & { status?: number; stdout?: string; stderr?: string }} */ (
        error
      );
    return {
      exitCode: typeof err.status === 'number' ? err.status : 1,
      stdout: typeof err.stdout === 'string' ? err.stdout : '',
      stderr: typeof err.stderr === 'string' ? err.stderr : String(err.message ?? ''),
    };
  }
}

export function verifyCommitOnMainHistory({
  commitSha,
  mainRef = 'refs/remotes/origin/main',
  cwd = process.cwd(),
  execGit = defaultExecGit,
}) {
  const sha = String(commitSha ?? '').trim();
  if (!sha) {
    throw new Error('Missing commit SHA for main branch history verification.');
  }

  const refCheck = execGit(['rev-parse', '--verify', `${mainRef}^{commit}`], { cwd });
  if (refCheck.exitCode !== 0) {
    throw new Error(
      `Cannot verify main branch history: ref "${mainRef}" not found (${refCheck.stderr.trim() || 'rev-parse failed'}). Ensure main branch history is fetched.`,
    );
  }

  const ancestorCheck = execGit(['merge-base', '--is-ancestor', sha, mainRef], { cwd });
  if (ancestorCheck.exitCode !== 0) {
    throw new Error(
      `Refusing formal release: commit "${sha}" is NOT an ancestor of "${mainRef}". Formal releases must be tagged from commits merged into main.`,
    );
  }

  return {
    commitSha: sha,
    mainRef,
    mainTipSha: refCheck.stdout.trim(),
  };
}

export function validateReleaseContext({
  eventName,
  ref = '',
  sha = '',
  packageJsonPath = path.resolve(process.cwd(), 'package.json'),
  mainRef = 'refs/remotes/origin/main',
  cwd = process.cwd(),
  execGit = defaultExecGit,
}) {
  const packageVersion = readPackageVersion(packageJsonPath);

  if (eventName === 'workflow_dispatch') {
    return {
      mode: 'workflow_dispatch',
      isTagRelease: false,
      version: packageVersion,
      tag: '',
      commitSha: String(sha ?? '').trim(),
    };
  }

  if (eventName === 'push' && ref.startsWith('refs/tags/')) {
    const tagName = ref.slice('refs/tags/'.length);
    const parsedTag = parseReleaseTag(tagName);

    if (parsedTag.version !== packageVersion) {
      throw new Error(
        `Release tag "${parsedTag.tag}" (version "${parsedTag.version}") does not match package.json version ("${packageVersion}"). Update package.json via a version PR before tagging.`,
      );
    }

    verifyCommitOnMainHistory({
      commitSha: sha,
      mainRef,
      cwd,
      execGit,
    });

    return {
      mode: 'tag_release',
      isTagRelease: true,
      version: packageVersion,
      tag: parsedTag.tag,
      commitSha: String(sha ?? '').trim(),
    };
  }

  throw new Error(
    `Unsupported release workflow trigger: event="${String(eventName ?? '')}", ref="${String(ref ?? '')}". Expected "workflow_dispatch" or tag push "refs/tags/vX.Y.Z".`,
  );
}

export function stageSingleZipArtifact({ outputRoot, stagingDir, target, version }) {
  if (target !== 'unpacked' && target !== 'cws') {
    throw new Error(`Invalid target "${target}". Expected "unpacked" or "cws".`);
  }
  if (!fs.existsSync(outputRoot)) {
    throw new Error(`Build output root does not exist: ${outputRoot}`);
  }

  const allZips = fs
    .readdirSync(outputRoot)
    .filter((name) => name.endsWith('.zip'))
    .sort();

  if (allZips.length !== 1) {
    throw new Error(
      `Expected exactly 1 ZIP in "${outputRoot}" for target "${target}", found ${allZips.length}: ${JSON.stringify(allZips)}. Clean .output before each build to avoid mixing artifacts.`,
    );
  }

  const sourceZipName = allZips[0];
  if (!sourceZipName.endsWith('-chrome.zip')) {
    throw new Error(
      `Unexpected ZIP filename "${sourceZipName}" in "${outputRoot}". Expected a WXT "*-chrome.zip" package.`,
    );
  }

  const names = getCanonicalArtifactNames(version);
  const canonicalFileName = target === 'cws' ? names.cwsZip : names.unpackedZip;
  const sourceZipPath = path.join(outputRoot, sourceZipName);
  const stagedZipPath = path.join(stagingDir, canonicalFileName);

  fs.mkdirSync(stagingDir, { recursive: true });
  fs.copyFileSync(sourceZipPath, stagedZipPath);

  return {
    target,
    sourceZipPath,
    stagedZipPath,
    fileName: canonicalFileName,
  };
}

export function computeFileSha256(filePath) {
  const data = fs.readFileSync(filePath);
  if (data.length === 0) {
    throw new Error(`Refusing to checksum empty file: ${filePath}`);
  }
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function generateSha256Sums({ assetsDir, files, outputFileName = 'SHA256SUMS.txt' }) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error('At least one file is required to generate SHA256SUMS.txt.');
  }

  const entries = files.map((fileName) => {
    if (path.basename(fileName) !== fileName) {
      throw new Error(`Expected basename only for checksum entry, got "${fileName}".`);
    }
    const fullPath = path.join(assetsDir, fileName);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Release asset missing for SHA-256 generation: ${fullPath}`);
    }
    const sha256 = computeFileSha256(fullPath);
    return { fileName, sha256 };
  });

  const content = `${entries.map((entry) => `${entry.sha256}  ${entry.fileName}`).join('\n')}\n`;
  const checksumsPath = path.join(assetsDir, outputFileName);
  fs.writeFileSync(checksumsPath, content, 'utf-8');

  verifySha256Sums({
    assetsDir,
    checksumsFileName: outputFileName,
    expectedFiles: files,
  });

  return { checksumsPath, entries };
}

export function verifySha256Sums({
  assetsDir,
  checksumsFileName = 'SHA256SUMS.txt',
  expectedFiles = [],
}) {
  const checksumsPath = path.join(assetsDir, checksumsFileName);
  if (!fs.existsSync(checksumsPath)) {
    throw new Error(`Checksum file not found: ${checksumsPath}`);
  }

  const lines = fs
    .readFileSync(checksumsPath, 'utf-8')
    .split(/\r?\n/)
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    throw new Error(`Checksum file is empty: ${checksumsPath}`);
  }

  const seenFiles = new Set();
  const verified = [];

  for (const line of lines) {
    const match = line.match(CHECKSUM_LINE_PATTERN);
    if (!match) {
      throw new Error(`Invalid SHA256SUMS.txt line format: "${line}"`);
    }
    const [, expectedHash, fileName] = match;
    if (seenFiles.has(fileName)) {
      throw new Error(`Duplicate checksum entry for "${fileName}" in ${checksumsFileName}.`);
    }
    seenFiles.add(fileName);

    const filePath = path.join(assetsDir, fileName);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Checksummed release asset not found: ${filePath}`);
    }

    const actualHash = computeFileSha256(filePath);
    if (actualHash !== expectedHash) {
      throw new Error(
        `SHA-256 mismatch for "${fileName}": expected ${expectedHash}, actual ${actualHash}.`,
      );
    }
    verified.push({ fileName, sha256: actualHash });
  }

  if (expectedFiles.length > 0) {
    for (const expectedFile of expectedFiles) {
      if (!seenFiles.has(expectedFile)) {
        throw new Error(`Missing expected entry "${expectedFile}" in ${checksumsFileName}.`);
      }
    }
    if (seenFiles.size !== expectedFiles.length) {
      throw new Error(
        `Unexpected entries in ${checksumsFileName}: expected ${JSON.stringify(expectedFiles)}, found ${JSON.stringify([...seenFiles])}.`,
      );
    }
  }

  return verified;
}

export function buildReleaseNotesBody({ version, tag, generatedNotes = '' }) {
  const names = getCanonicalArtifactNames(version);
  const sections = [
    `## 安装包说明（${tag}）`,
    '',
    '| 文件 | 适用场景 | 说明 |',
    '| --- | --- | --- |',
    `| \`${names.unpackedZip}\` | Chrome 开发者模式解压安装 / 覆盖更新 | 保留固定 \`manifest.key\`，固定 Extension ID \`${OFFICIAL_EXTENSION_ID}\`，直接覆盖解压目录并重载扩展即可保留本地笔记数据 |`,
    `| \`${names.cwsZip}\` | Chrome Web Store 开发者后台上传 | 已自动移除 \`manifest.key\`，由 Chrome Web Store 托管签名并沿用同一官方 Extension ID |`,
    `| \`${names.checksumsFile}\` | 安装包完整性校验 | 上述两个正式 ZIP 安装包的 SHA-256 校验值 |`,
    '',
    '> **注意**：请勿下载 GitHub 自动生成的 `Source code (zip)` 或 `Source code (tar.gz)` 作为扩展安装包。',
    '',
    '### 校验安装包完整性',
    '',
    '```bash',
    '# macOS',
    'shasum -a 256 -c SHA256SUMS.txt',
    '',
    '# Linux',
    'sha256sum -c SHA256SUMS.txt',
    '```',
  ];

  const trimmedNotes = String(generatedNotes ?? '').trim();
  if (trimmedNotes) {
    sections.push('', '---', '', trimmedNotes);
  }

  return `${sections.join('\n')}\n`;
}

function defaultRunGh(args) {
  return execFileSync('gh', args, {
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function parseSlurpedReleasesJson(rawJson) {
  const trimmed = String(rawJson ?? '').trim();
  if (!trimmed) {
    return [];
  }
  const parsed = JSON.parse(trimmed);
  if (!Array.isArray(parsed)) {
    throw new Error('Unexpected GitHub Releases API response: expected JSON array.');
  }
  if (parsed.length === 0) {
    return [];
  }
  // `gh api --paginate --slurp` returns an array of page arrays: [[...], [...]]
  if (Array.isArray(parsed[0])) {
    return parsed.flat();
  }
  return parsed;
}

export function syncGitHubReleaseDraft({
  repo,
  tag,
  version,
  commitSha,
  assetsDir,
  dryRun = false,
  runGh = defaultRunGh,
}) {
  const parsedTag = parseReleaseTag(tag);
  if (parsedTag.version !== version) {
    throw new Error(`Tag "${parsedTag.tag}" does not match expected release version "${version}".`);
  }
  if (!repo || !/^[^/\s]+\/[^/\s]+$/.test(repo)) {
    throw new Error(
      `Invalid repository identifier "${String(repo ?? '')}". Expected "owner/repo".`,
    );
  }
  if (!commitSha || !String(commitSha).trim()) {
    throw new Error('Missing commitSha for GitHub Release draft.');
  }

  const names = getCanonicalArtifactNames(version);
  const expectedFiles = [names.unpackedZip, names.cwsZip];
  verifySha256Sums({
    assetsDir,
    checksumsFileName: names.checksumsFile,
    expectedFiles,
  });

  const assetPaths = [
    path.join(assetsDir, names.unpackedZip),
    path.join(assetsDir, names.cwsZip),
    path.join(assetsDir, names.checksumsFile),
  ];

  const rawReleases = runGh(['api', `repos/${repo}/releases`, '--paginate', '--slurp']);
  const releases = parseSlurpedReleasesJson(rawReleases);
  const matchingReleases = releases.filter(
    (release) => release && release.tag_name === parsedTag.tag,
  );

  const publishedRelease = matchingReleases.find((release) => release.draft === false);
  if (publishedRelease) {
    throw new Error(
      `Refusing to overwrite, modify, or delete already published GitHub Release for tag "${parsedTag.tag}" (${publishedRelease.html_url ?? publishedRelease.id}). Bump package.json and create a new patch tag instead.`,
    );
  }

  if (matchingReleases.length > 1) {
    throw new Error(
      `Found ${matchingReleases.length} duplicate draft releases for tag "${parsedTag.tag}". Please clean up duplicates manually before retrying.`,
    );
  }

  const rawGeneratedNotes = runGh([
    'api',
    '--method',
    'POST',
    `repos/${repo}/releases/generate-notes`,
    '-f',
    `tag_name=${parsedTag.tag}`,
    '-f',
    `target_commitish=${commitSha}`,
  ]);
  const generatedNotesObj = JSON.parse(rawGeneratedNotes || '{}');
  const generatedNotes = typeof generatedNotesObj.body === 'string' ? generatedNotesObj.body : '';

  const title = `SideMemo ${parsedTag.tag}`;
  const body = buildReleaseNotesBody({
    version,
    tag: parsedTag.tag,
    generatedNotes,
  });

  const existingDraft = matchingReleases[0] ?? null;
  if (dryRun) {
    return {
      action: existingDraft ? 'dry-run-update-draft' : 'dry-run-create-draft',
      tag: parsedTag.tag,
      version,
      title,
      draft: true,
      existingReleaseId: existingDraft?.id ?? null,
      assets: assetPaths.map((filePath) => path.basename(filePath)),
    };
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sidememo-release-notes-'));
  const notesFile = path.join(tempDir, 'release-notes.md');
  try {
    fs.writeFileSync(notesFile, body, 'utf-8');

    if (existingDraft) {
      // Update existing draft in place (explicitly keeping draft=true) and clobber assets idempotently.
      runGh([
        'release',
        'edit',
        parsedTag.tag,
        '--repo',
        repo,
        '--draft',
        '--title',
        title,
        '--notes-file',
        notesFile,
      ]);
      runGh(['release', 'upload', parsedTag.tag, ...assetPaths, '--repo', repo, '--clobber']);

      return {
        action: 'updated-draft',
        tag: parsedTag.tag,
        version,
        title,
        draft: true,
        existingReleaseId: existingDraft.id ?? null,
        assets: assetPaths.map((filePath) => path.basename(filePath)),
      };
    }

    runGh([
      'release',
      'create',
      parsedTag.tag,
      ...assetPaths,
      '--repo',
      repo,
      '--draft',
      '--verify-tag',
      '--target',
      commitSha,
      '--title',
      title,
      '--notes-file',
      notesFile,
    ]);

    return {
      action: 'created-draft',
      tag: parsedTag.tag,
      version,
      title,
      draft: true,
      existingReleaseId: null,
      assets: assetPaths.map((filePath) => path.basename(filePath)),
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function writeGitHubOutputs(outputs) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) {
    return;
  }
  const lines = Object.entries(outputs).map(([key, value]) => `${key}=${String(value)}`);
  fs.appendFileSync(outputPath, `${lines.join('\n')}\n`, 'utf-8');
}

function parseCliFlags(argv) {
  const flags = {};
  for (const arg of argv) {
    if (arg.startsWith('--')) {
      const eqIndex = arg.indexOf('=');
      if (eqIndex === -1) {
        flags[arg.slice(2)] = 'true';
      } else {
        flags[arg.slice(2, eqIndex)] = arg.slice(eqIndex + 1);
      }
    }
  }
  return flags;
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  const flags = parseCliFlags(rest);

  if (command === 'validate-context') {
    const result = validateReleaseContext({
      eventName: flags['event-name'] ?? process.env.GITHUB_EVENT_NAME ?? '',
      ref: flags.ref ?? process.env.GITHUB_REF ?? '',
      sha: flags.sha ?? process.env.GITHUB_SHA ?? '',
      mainRef: flags['main-ref'] ?? 'refs/remotes/origin/main',
    });
    writeGitHubOutputs({
      mode: result.mode,
      is_tag_release: result.isTagRelease ? 'true' : 'false',
      version: result.version,
      tag: result.tag,
      commit_sha: result.commitSha,
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'stage-zip') {
    const result = stageSingleZipArtifact({
      outputRoot: path.resolve(process.cwd(), flags['output-root'] ?? '.output'),
      stagingDir: path.resolve(process.cwd(), flags['staging-dir'] ?? 'release-artifacts/assets'),
      target: flags.target ?? '',
      version: flags.version ?? readPackageVersion(),
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'generate-checksums') {
    const version = flags.version ?? readPackageVersion();
    const names = getCanonicalArtifactNames(version);
    const result = generateSha256Sums({
      assetsDir: path.resolve(process.cwd(), flags['assets-dir'] ?? 'release-artifacts/assets'),
      files: [names.unpackedZip, names.cwsZip],
      outputFileName: names.checksumsFile,
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'verify-checksums') {
    const version = flags.version ?? readPackageVersion();
    const names = getCanonicalArtifactNames(version);
    const result = verifySha256Sums({
      assetsDir: path.resolve(process.cwd(), flags['assets-dir'] ?? 'release-artifacts/assets'),
      checksumsFileName: names.checksumsFile,
      expectedFiles: [names.unpackedZip, names.cwsZip],
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'publish-draft') {
    const result = syncGitHubReleaseDraft({
      repo: flags.repo ?? process.env.GITHUB_REPOSITORY ?? '',
      tag: flags.tag ?? '',
      version: flags.version ?? '',
      commitSha: flags.sha ?? process.env.GITHUB_SHA ?? '',
      assetsDir: path.resolve(process.cwd(), flags['assets-dir'] ?? 'release-artifacts/assets'),
      dryRun: flags['dry-run'] === 'true',
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  throw new Error(
    `Unknown command "${String(command ?? '')}". Expected one of: validate-context, stage-zip, generate-checksums, verify-checksums, publish-draft.`,
  );
}

const isDirectExecution =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  main();
}
