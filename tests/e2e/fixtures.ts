import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, chromium, type BrowserContext, type Worker } from '@playwright/test';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
export const EXTENSION_PATH = path.resolve(currentDir, '../../.output/chrome-mv3');

export const test = base.extend<{
  context: BrowserContext;
  extensionId: string;
  backgroundWorker: Worker;
}>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const manifestPath = path.join(EXTENSION_PATH, 'manifest.json');
    if (!existsSync(manifestPath)) {
      throw new Error(
        `Built extension not found at ${manifestPath}. Run "pnpm build" before "pnpm test:e2e".`,
      );
    }

    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
    const context = await chromium.launchPersistentContext('', {
      ...(executablePath ? { executablePath } : { channel: 'chromium' }),
      headless: true,
      args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
    });

    try {
      await use(context);
    } finally {
      await context.close();
    }
  },

  backgroundWorker: async ({ context }, use) => {
    let [worker] = context.serviceWorkers();
    if (!worker) {
      worker = await context.waitForEvent('serviceworker');
    }
    await use(worker);
  },

  extensionId: async ({ backgroundWorker }, use) => {
    const url = new URL(backgroundWorker.url());
    await use(url.host);
  },
});

export const expect = test.expect;
