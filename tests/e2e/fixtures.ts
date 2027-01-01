import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, chromium, type BrowserContext, type Worker } from '@playwright/test';
import { OFFICIAL_EXTENSION_ID } from '../../src/features/cloudBackup/publicAppConfig';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
export const EXTENSION_PATH = path.resolve(currentDir, '../../.output/chrome-mv3');

export type E2eLocale = 'en' | 'zh-CN' | 'fr' | 'zh-TW';

interface LocaleLaunchSpec {
  appleLanguage: string;
  chromeLang: string;
  posixLang: string;
  language: string;
}

const LOCALE_LAUNCH_SPECS: Record<E2eLocale, LocaleLaunchSpec> = {
  en: {
    appleLanguage: 'en',
    chromeLang: 'en-US',
    posixLang: 'en_US.UTF-8',
    language: 'en_US',
  },
  'zh-CN': {
    appleLanguage: 'zh-Hans',
    chromeLang: 'zh-CN',
    posixLang: 'zh_CN.UTF-8',
    language: 'zh_CN',
  },
  fr: {
    appleLanguage: 'fr',
    chromeLang: 'fr-FR',
    posixLang: 'fr_FR.UTF-8',
    language: 'fr_FR',
  },
  'zh-TW': {
    appleLanguage: 'zh-Hant',
    chromeLang: 'zh-TW',
    posixLang: 'zh_TW.UTF-8',
    language: 'zh_TW',
  },
};

export interface LaunchedExtensionContext {
  context: BrowserContext;
  backgroundWorker: Worker;
  extensionId: string;
  requestedLocale: E2eLocale;
  uiLanguage: string;
  close: () => Promise<void>;
}

function assertExtensionBuilt(): void {
  const manifestPath = path.join(EXTENSION_PATH, 'manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(
      `Built extension not found at ${manifestPath}. Run "pnpm build" before "pnpm test:e2e".`,
    );
  }
}

async function waitForSideMemoWorker(context: BrowserContext): Promise<Worker> {
  const isSideMemoWorker = (worker: Worker): boolean => {
    const url = worker.url();
    return (
      url.startsWith(`chrome-extension://${OFFICIAL_EXTENSION_ID}/`) ||
      (url.startsWith('chrome-extension://') && url.endsWith('/background.js'))
    );
  };

  const existing =
    context
      .serviceWorkers()
      .find((w) => w.url().startsWith(`chrome-extension://${OFFICIAL_EXTENSION_ID}/`)) ??
    context.serviceWorkers().find(isSideMemoWorker);
  if (existing) {
    return existing;
  }

  return await context.waitForEvent('serviceworker', {
    predicate: isSideMemoWorker,
    timeout: 15_000,
  });
}

async function readWorkerUiLanguage(worker: Worker): Promise<string> {
  return await worker.evaluate(() => {
    const chromeGlobal = globalThis as unknown as {
      chrome: { i18n: { getUILanguage: () => string } };
    };
    return chromeGlobal.chrome.i18n.getUILanguage();
  });
}

async function waitForCdpEndpoint(proc: ChildProcess): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for Chromium DevTools endpoint. stderr:\n${stderr}`));
    }, 15_000);

    const onData = (chunk: Buffer) => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match?.[1]) {
        clearTimeout(timer);
        proc.stderr?.off('data', onData);
        resolve(match[1]);
      }
    };

    proc.stderr?.on('data', onData);
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(
        new Error(`Chromium exited prematurely with code ${String(code)}. stderr:\n${stderr}`),
      );
    });
  });
}

async function terminateProcess(proc: ChildProcess): Promise<void> {
  if (proc.exitCode !== null || proc.killed) {
    return;
  }
  const exited = new Promise<void>((resolve) => {
    proc.once('exit', () => resolve());
  });
  proc.kill('SIGTERM');
  const forceTimer = setTimeout(() => {
    if (proc.exitCode === null) {
      proc.kill('SIGKILL');
    }
  }, 5_000);
  await exited;
  clearTimeout(forceTimer);
}

/**
 * Launches a real Chromium instance with `.output/chrome-mv3` loaded under the requested browser UI
 * locale:
 * - On macOS (`darwin`), Chromium reads UI language from NSUserDefaults (`-AppleLanguages (...)`),
 *   which Playwright's `launchPersistentContext` rejects as a positional argument. We spawn
 *   Playwright's bundled Chromium with `-AppleLanguages` + `--lang` and connect over CDP so every
 *   locale (`en`, `zh-CN`, `fr`, `zh-TW`) genuinely resolves through Chrome's native `_locales`.
 * - On Linux (including GitHub Actions `ubuntu-latest`) and Windows, we use
 *   `launchPersistentContext` with `--lang` and `LANG` / `LC_ALL` / `LANGUAGE`.
 */
export async function launchExtensionContext(options?: {
  locale?: E2eLocale;
  userDataDir?: string;
}): Promise<LaunchedExtensionContext> {
  assertExtensionBuilt();

  const locale = options?.locale ?? 'zh-CN';
  const spec = LOCALE_LAUNCH_SPECS[locale];
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

  if (process.platform === 'darwin') {
    const ownedUserDataDir = !options?.userDataDir;
    const userDataDir =
      options?.userDataDir ?? mkdtempSync(path.join(tmpdir(), `sidememo-e2e-${locale}-`));
    const chromeBin = executablePath || chromium.executablePath();

    const proc = spawn(
      chromeBin,
      [
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        '--headless=new',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-component-extensions-with-background-pages',
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`,
        '-AppleLanguages',
        `(${spec.appleLanguage})`,
        `--lang=${spec.chromeLang}`,
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );

    try {
      const wsUrl = await waitForCdpEndpoint(proc);
      const browser = await chromium.connectOverCDP(wsUrl);
      const context = browser.contexts()[0];
      if (!context) {
        await browser.close();
        throw new Error('Failed to acquire default BrowserContext from CDP Chromium instance.');
      }

      const backgroundWorker = await waitForSideMemoWorker(context);
      const extensionId = new URL(backgroundWorker.url()).host;
      const uiLanguage = await readWorkerUiLanguage(backgroundWorker);
      console.info(
        `[SideMemo E2E] launched Chromium (platform=${process.platform}, requestedLocale=${locale}, uiLanguage=${uiLanguage}, extensionId=${extensionId})`,
      );

      return {
        context,
        backgroundWorker,
        extensionId,
        requestedLocale: locale,
        uiLanguage,
        close: async () => {
          await browser.close();
          await terminateProcess(proc);
          if (ownedUserDataDir) {
            rmSync(userDataDir, { recursive: true, force: true });
          }
        },
      };
    } catch (error) {
      await terminateProcess(proc);
      if (ownedUserDataDir) {
        rmSync(userDataDir, { recursive: true, force: true });
      }
      throw error;
    }
  }

  const context = await chromium.launchPersistentContext(options?.userDataDir ?? '', {
    ...(executablePath ? { executablePath } : { channel: 'chromium' }),
    headless: true,
    locale: spec.chromeLang,
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      `--lang=${spec.chromeLang}`,
    ],
    env: {
      ...process.env,
      LANG: spec.posixLang,
      LC_ALL: spec.posixLang,
      LANGUAGE: spec.language,
    },
  });

  try {
    const backgroundWorker = await waitForSideMemoWorker(context);
    const extensionId = new URL(backgroundWorker.url()).host;
    const uiLanguage = await readWorkerUiLanguage(backgroundWorker);
    console.info(
      `[SideMemo E2E] launched Chromium (platform=${process.platform}, requestedLocale=${locale}, uiLanguage=${uiLanguage}, extensionId=${extensionId})`,
    );

    return {
      context,
      backgroundWorker,
      extensionId,
      requestedLocale: locale,
      uiLanguage,
      close: async () => {
        await context.close();
      },
    };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export const test = base.extend<{
  extensionLocale: E2eLocale;
  launchedExtension: LaunchedExtensionContext;
  context: BrowserContext;
  extensionId: string;
  backgroundWorker: Worker;
  uiLanguage: string;
}>({
  extensionLocale: ['zh-CN', { option: true }],

  launchedExtension: async ({ extensionLocale }, use) => {
    const launched = await launchExtensionContext({ locale: extensionLocale });
    try {
      await use(launched);
    } finally {
      await launched.close();
    }
  },

  context: async ({ launchedExtension }, use) => {
    await use(launchedExtension.context);
  },

  backgroundWorker: async ({ launchedExtension }, use) => {
    await use(launchedExtension.backgroundWorker);
  },

  extensionId: async ({ launchedExtension }, use) => {
    await use(launchedExtension.extensionId);
  },

  uiLanguage: async ({ launchedExtension }, use) => {
    await use(launchedExtension.uiLanguage);
  },
});

export const expect = test.expect;
