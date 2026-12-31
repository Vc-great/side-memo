<p align="left">
  <img src="assets/brand/sidememo-logo.svg" width="48" height="48" alt="SideMemo Logo" />
</p>

# SideMemo

> Language: [简体中文](README.md) | [English](README.en.md)

SideMemo is a lightweight, **local-first**, open-source Chrome side panel notes extension built with Manifest V3 and WXT.

> **Current Status: Phase 2C Bilingual Localization in Development (Candidate, Not Yet Formally Released)**
> Building on Phase 2B V1 (optional Dropbox App Folder cloud backup and restore), this branch integrates Simplified Chinese (`zh_CN`) and English (`en`) localization. The UI follows your browser UI language automatically and falls back to English for all unsupported languages (including Traditional Chinese). An in-app language switcher is not included in this phase. When Dropbox is not connected, SideMemo operates 100% offline with zero external network requests.

## Core Features (Phase 2A + Phase 2B V1 + Phase 2C)

- **Strict Two-Level File Tree**: Top-level folders and root notes only (no nested subfolders). Supports creating, renaming, and deleting folders (non-empty folders move child notes back to root by default), creating/pinning/moving notes, and restoring expanded state and last opened note.
- **WYSIWYG Markdown Editor**: Powered by Milkdown Crepe (`CrepeBuilder`), supporting CommonMark + GFM (headings, lists, task lists, blockquotes, tables, and 15 curated CodeMirror 6 languages), a floating selection toolbar, bilingual labels, and a Markdown source toggle. Plain Markdown is the sole persistence format (`preserveSource: true`).
- **Reliable Autosave**: Debounced persistence with a per-note serial write queue and forced flush on note switch, mode switch, or page hide. Storage errors keep in-memory drafts intact and provide manual retry.
- **Global Real-Time Search**: Matches both titles and note bodies, showing the parent folder name and body excerpt for quick jump-to-edit.
- **Trash and Safe Restore**: Deleted notes move to Trash via soft delete and can be restored (automatically falling back to root if the original folder was deleted), permanently deleted, or emptied.
- **Local Backup and Export**: Export individual `.md` files from the side panel. The Options page provides full local JSON backup export, strict schema validation with summary preview before import, and explicit **Merge / Replace** confirmation modes.
- **Optional Dropbox Cloud Backup and Restore (Phase 2B V1)**: Connect your own Dropbox **App Folder** (`/sidememo-backup-v1.json`, stored as **plain UTF-8 JSON**, **not** end-to-end encrypted) via OAuth 2.0 + PKCE (S256). Uses a **single primary device automatic backup** model (5s debounce + cross-page serialization + startup consistency check), manual backup, `WriteMode.update(expectedRev)` conflict protection, **manual restore on other devices** (not real-time two-way sync), explicit primary device takeover, and concise status feedback in the Side Panel footer. Disconnecting never deletes local notes or the cloud backup file.
- **Bilingual UI, Responsive Layout, and Least Privilege**: Supports Simplified Chinese (`zh_CN`) and English (`en`) following the browser UI language (unsupported locales fall back to English). Adapts across `320–479px` (narrow single pane), `480–767px` (regular single pane), and `768–1600px` (wide split view) without unmounting the editor or losing drafts. Declares only `sidePanel` and `storage` as default permissions, requests `optional_permissions: ["identity"]` only on user action, with zero `host_permissions`, zero remote code, and zero telemetry.

## Tech Stack

- **Extension Framework**: WXT (React + TypeScript template)
- **Extension Standard**: Chrome Manifest V3 (default: `sidePanel` + `storage`; optional: `identity`; zero `host_permissions`)
- **Frontend**: React 19 + TypeScript (`strict` mode)
- **State & Validation**: Zustand v5 + Zod v4
- **Markdown Editor**: Milkdown Crepe (`@milkdown/crepe` `CrepeBuilder` with 8 core features + 15 lazy-loaded CodeMirror 6 languages)
- **UI & Styling**: Ant Design v6 (default theme algorithm + `@wxt-dev/i18n` for `zh_CN` / `en_US`) + CSS Modules (native CSS Grid / Flexbox / Media Queries)
- **Local Storage**: Chrome Storage API (`chrome.storage.local`, default quota approx. **10 MB**, no cross-key ACID transactions; accessed via Repository boundaries and strict namespace prefixes)
- **Package Manager**: pnpm (`pnpm-lock.yaml`, pinned via `packageManager` to `pnpm@10.33.0`)
- **Code Quality**: ESLint + Prettier
- **Testing**: Vitest (unit tests + `@webext-core/fake-browser`) + Playwright (E2E against real `.output/chrome-mv3` build)
- **CI**: GitHub Actions
- **License**: MIT

## Requirements

- **Node.js**: `^22.18.0 || >=24.0.0` (matching `engines.node` in `package.json`)
- **pnpm**: `>= 10.0.0` (`packageManager: pnpm@10.33.0`)
- **Browser**: Google Chrome `116+` (matching `minimum_chrome_version: "116"` in `manifest.json`)

## Quick Start (Users)

1. Install a formally released version of SideMemo in Chrome (`116+`):
   - **Chrome Web Store**: Not yet linked here; the maintainer will add the verified Chrome Web Store URL after formal approval and publication.
   - **GitHub Releases**: Download **`side-memo-v{version}-unpacked.zip`** from [GitHub Releases](https://github.com/Vc-great/side-memo/releases), extract it, enable **Developer mode** at `chrome://extensions/`, and load the extracted folder (do **not** download GitHub's auto-generated `Source code (zip)`).
   - Review the [Privacy Policy (PRIVACY.en.md)](PRIVACY.en.md) before installing to understand local storage and optional Dropbox backup boundaries.
2. Pin **SideMemo** to the Chrome toolbar and click the icon to open the side panel and start taking notes offline.
3. To enable **optional Dropbox cloud backup**:
   - Click the **Settings** icon in the side panel header to open the Options page;
   - Click **Connect Dropbox** in the Cloud Backup card;
   - Sign in and authorize on the official Dropbox page, then return automatically to SideMemo.
   - **End users do not need** to register a Dropbox Developer App, enter an App Key, configure a Redirect URI, create `.env.local`, rebuild the extension, or install the Dropbox desktop client.
4. **Upgrading while keeping local data**: Back up your data via JSON export in Settings, download the new `side-memo-v{version}-unpacked.zip`, overwrite the existing unpacked directory, and click **Reload** on `chrome://extensions/`. The fixed Extension ID preserves local storage. See the [Release Guide](docs/guides/release-guide.md) for details.

## Local Development (Developers)

```bash
# 1. Install dependencies (automatically runs wxt prepare)
pnpm install

# 2. Start dev server (outputs to .output/chrome-mv3-dev)
pnpm dev
```

To use a separate Dropbox test app during development, copy `.env.example` to `.env.local` and set `WXT_DROPBOX_APP_KEY` (never commit `.env.local` or any App Secret). See [Dropbox Release Setup](docs/guides/dropbox-release-setup.md).

## Loading the Extension in Chrome

1. Choose a build target:
   - **Unpacked distribution build** (fixed Extension ID `focchnhijoccdbhdfhdngbkaheafbkjh`): run `pnpm build` (outputs to `.output/chrome-mv3`).
   - **Dev build** (live reload): run `pnpm dev` (outputs to `.output/chrome-mv3-dev`).
   - **Chrome Web Store package** (strips `manifest.key`): run `pnpm zip:release:cws`.
2. Open `chrome://extensions/` in Chrome.
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked** and select `.output/chrome-mv3` (production) or `.output/chrome-mv3-dev` (dev).
5. Pin **SideMemo** to the toolbar to open the side panel. Click **Settings** in the side panel header or **Extension options** in Chrome to open the Options page.

## Common Commands

| Command                     | Description                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------ |
| `pnpm dev`                  | Start WXT dev mode (outputs to `.output/chrome-mv3-dev`)                                               |
| `pnpm build`                | Build unpacked production package to `.output/chrome-mv3` (with fixed `manifest.key`)                  |
| `pnpm zip`                  | Zip unpacked distribution to `.output/side-memo-<version>-chrome.zip`                                  |
| `pnpm build:cws`            | Build Chrome Web Store variant (strips `manifest.key`)                                                 |
| `pnpm zip:release:unpacked` | Strictly verify release config and zip unpacked release package (fails if Dropbox App Key/key missing) |
| `pnpm zip:release:cws`      | Strictly verify release config and zip CWS release package (fails if Dropbox App Key missing)          |
| `pnpm verify:unpacked`      | Verify `.output/chrome-mv3` permissions, fixed Extension ID, icon integrity, and zero secret leaks     |
| `pnpm icons:generate`       | Regenerate PNG icons, favicon, and store icon from `assets/brand/sidememo-logo.svg`                    |
| `pnpm lint`                 | Run ESLint                                                                                             |
| `pnpm format`               | Format files with Prettier                                                                             |
| `pnpm format:check`         | Check Prettier formatting                                                                              |
| `pnpm typecheck`            | Run `wxt prepare && tsc --noEmit`                                                                      |
| `pnpm test`                 | Run Vitest unit tests                                                                                  |
| `pnpm test:e2e`             | Run Playwright E2E tests against `.output/chrome-mv3` (requires `pnpm build` first)                    |

> Before running Playwright E2E tests locally for the first time, install Chromium via: `pnpm exec playwright install chromium`.

## Documentation

- [中文 README（README.md）](README.md)
- [Privacy Policy (PRIVACY.en.md)](PRIVACY.en.md) | [中文隐私政策 (PRIVACY.md)](PRIVACY.md)
- [Chrome Web Store Listing — English](store/chrome-web-store/listing-en.md) | [中文上架文案](store/chrome-web-store/listing-zh-CN.md)
- [Chrome Web Store Assets Directory](store/chrome-web-store/README.md)
- [Chrome Web Store Localization Checklist](docs/guides/cws-localization-checklist.md)
- [Architecture](docs/architecture.md)
- [Roadmap](docs/roadmap.md)
- [Phase 2C i18n Architecture](docs/design/phase-2c-i18n-architecture.md)
- [Developer & Agent Guidelines (AGENTS.md)](AGENTS.md)
- [Dropbox Release Setup](docs/guides/dropbox-release-setup.md)
- [Release Guide](docs/guides/release-guide.md)
- [CHANGELOG](CHANGELOG.md)

## License

Licensed under the [MIT License](LICENSE).
