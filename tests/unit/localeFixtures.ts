import fs from 'node:fs';
import path from 'node:path';

const messages = JSON.stringify({
  manifest_description: { message: 'desc' },
  manifest_actionTitle: { message: 'title' },
});

/** Minimal `_locales` catalogs required by the release build gate. */
export const LOCALE_FILES: Record<string, string> = {
  '_locales/en/messages.json': messages,
  '_locales/zh_CN/messages.json': messages,
};

export function writeLocaleFiles(targetDir: string) {
  for (const [relPath, content] of Object.entries(LOCALE_FILES)) {
    const full = path.join(targetDir, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
}
