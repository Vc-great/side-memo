import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { chromium } from '@playwright/test';

const ROOT_DIR = process.cwd();
const SOURCE_SVG_PATH = path.resolve(ROOT_DIR, 'assets/brand/sidememo-logo.svg');
const PUBLIC_ICON_DIR = path.resolve(ROOT_DIR, 'public/icon');
const PUBLIC_FAVICON_PATH = path.resolve(ROOT_DIR, 'public/favicon.svg');
const STORE_ICON_PATH = path.resolve(ROOT_DIR, 'store/chrome-web-store/icons/store-icon-128.png');

export const BRAND_ICON_SIZES = [16, 24, 32, 48, 128];

async function generateBrandAssets() {
  if (!fs.existsSync(SOURCE_SVG_PATH)) {
    throw new Error(`Brand source SVG not found at ${SOURCE_SVG_PATH}`);
  }

  const svgContent = fs.readFileSync(SOURCE_SVG_PATH, 'utf-8').trim();
  const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgContent)}`;

  fs.mkdirSync(PUBLIC_ICON_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(STORE_ICON_PATH), { recursive: true });

  // Sync vector favicon directly from the single SVG source
  fs.writeFileSync(PUBLIC_FAVICON_PATH, `${svgContent}\n`, 'utf-8');

  const browser = await chromium.launch({ headless: true });
  try {
    for (const size of BRAND_ICON_SIZES) {
      const page = await browser.newPage({
        viewport: { width: size, height: size },
        deviceScaleFactor: 1,
      });
      await page.setContent(
        `<!doctype html>
<html>
  <head>
    <style>
      html, body {
        margin: 0;
        padding: 0;
        width: ${size}px;
        height: ${size}px;
        overflow: hidden;
        background: transparent;
      }
      img {
        display: block;
        width: ${size}px;
        height: ${size}px;
      }
    </style>
  </head>
  <body>
    <img src="${svgDataUrl}" alt="SideMemo" width="${size}" height="${size}" />
  </body>
</html>`,
        { waitUntil: 'load' },
      );

      const outPath = path.join(PUBLIC_ICON_DIR, `${size}.png`);
      await page.screenshot({
        path: outPath,
        type: 'png',
        omitBackground: true,
        clip: { x: 0, y: 0, width: size, height: size },
      });
      await page.close();
    }
  } finally {
    await browser.close();
  }

  // Sync Chrome Web Store 128x128 icon directly from the canonical generated 128px PNG
  fs.copyFileSync(path.join(PUBLIC_ICON_DIR, '128.png'), STORE_ICON_PATH);

  console.log(
    JSON.stringify(
      {
        status: 'OK',
        source: path.relative(ROOT_DIR, SOURCE_SVG_PATH),
        generatedIcons: BRAND_ICON_SIZES.map((size) => `public/icon/${size}.png`),
        favicon: path.relative(ROOT_DIR, PUBLIC_FAVICON_PATH),
        storeIcon: path.relative(ROOT_DIR, STORE_ICON_PATH),
      },
      null,
      2,
    ),
  );
}

generateBrandAssets().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
