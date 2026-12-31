# SideMemo Chrome Web Store Listing Guide (English)

> Language: [简体中文](listing-zh-CN.md) | [English](listing-en.md)

This document provides the English Chrome Web Store listing copy and disclosure guide, written strictly according to the actual behavior of SideMemo's public source code. For step-by-step manual submission checks, see the [Chrome Web Store Localization Checklist](../../docs/guides/cws-localization-checklist.md).

---

## 1. Basic Store Information (English)

- **Extension Name**: `SideMemo`
- **Primary Category**: `Productivity` (Workflow & Planning)
- **Listing Language**: English (`en`, matching `manifest.json` `default_locale: "en"`)
- **Minimum Chrome Version**: `116` (matching `manifest.json` `minimum_chrome_version`)

### Short Description (≤ 132 characters)

> Local-first Chrome side panel Markdown notes with folders, search, JSON export/import, and optional Dropbox backup.

(115 characters, well below the 132-character limit.)

### Detailed Description

```text
SideMemo is a lightweight, local-first, open-source (MIT) Chrome side panel notes extension that lets you capture, organize, and search Markdown notes right alongside your browsing—no tab switching and no required account.

[Core Features]
1. WYSIWYG Markdown Editor
   - Built on Milkdown Crepe with support for headings, lists, task checklists, blockquotes, tables, and syntax highlighting for 15 curated programming languages.
   - Includes a floating selection toolbar and one-click toggle to plain Markdown source view while preserving plain Markdown as the sole persistence format.
   - Debounced autosave with per-note serial write protection; flushes on note switch, mode switch, or panel close, and retains drafts with manual retry if storage errors occur.

2. Clean Two-Level File Tree & Real-Time Search
   - Top-level folders and notes with pin, rename, move, single-note .md export, and one-click pure Markdown copy.
   - Global real-time search matches both note titles and bodies, showing folder badges and body excerpts.
   - Built-in Trash with safe restore (automatically falls back to root if the original folder was deleted).

3. Bilingual UI Following Browser Language
   - Supports English (en) and Simplified Chinese (zh_CN), automatically following your browser UI language.
   - Unsupported languages (including Traditional Chinese) fall back to English. An in-app language switcher is not included in this phase.

4. Responsive Side Panel Layout
   - Adapts continuously from narrow widths (320px+) to wide split-pane view (768px+) without unmounting the editor or losing drafts when resizing.

5. Local JSON Backup & Optional Dropbox Cloud Backup
   - Export full local JSON backups and import with strict schema validation, summary preview, and explicit Merge / Replace confirmation.
   - Local data is stored as plain JSON in chrome.storage.local (approx. 10 MB default quota, no cross-key ACID transactions), not end-to-end encrypted.
   - Optional Dropbox backup uses OAuth 2.0 + PKCE to connect your own Dropbox App Folder (minimal 3 scopes: files.metadata.read, files.content.read, files.content.write), reading/writing only /sidememo-backup-v1.json (plain UTF-8 JSON, not end-to-end encrypted).
   - Uses a single primary device automatic backup + manual restore on other devices model (not real-time two-way sync).
   - 100% offline with zero external network requests when Dropbox is not connected.

6. Least Privilege & Privacy
   - Default permissions are strictly limited to sidePanel and storage; optional permission identity is requested only when you click Connect Dropbox.
   - Zero host_permissions, zero remote code, zero telemetry, and no developer-hosted backend servers.
```

---

## 2. English Screenshot Index

| #   | File Path                                             | Size         | Description                                                              |
| --- | ----------------------------------------------------- | ------------ | ------------------------------------------------------------------------ |
| 1   | `screenshots/en/01-markdown-editor-1280x800.png`      | `1280 × 800` | Two-level folder tree & WYSIWYG Markdown editor (synthetic sample data)  |
| 2   | `screenshots/en/02-folders-and-search-1280x800.png`   | `1280 × 800` | Global real-time search with folder badges & excerpts (synthetic data)   |
| 3   | `screenshots/en/03-dropbox-cloud-backup-1280x800.png` | `1280 × 800` | Settings page: optional Dropbox cloud backup & local JSON backup/restore |

---

## 3. Single Purpose Description

For Chrome Web Store Dashboard **Privacy practices → Single purpose**:

> SideMemo's single purpose is to provide local-first Markdown note taking, organization, search, and backup/restore inside the Chrome side panel (supporting local JSON export/import and optional backup to the user's own Dropbox App Folder).

---

## 4. Permission Justifications

For Chrome Web Store Dashboard **Privacy practices → Permission justifications**:

- **`sidePanel`**: Displays the SideMemo notes workspace (file tree and Markdown editor) inside Chrome's side panel so users can take and reference notes without leaving the current tab.
- **`storage`**: Persists folders, note contents, trash records, workspace preferences, and optional Dropbox cloud backup state in local `chrome.storage.local` for offline access and browser restart persistence.
- **`identity` (`optional_permissions`, requested on demand)**: Requested only when the user clicks **Connect Dropbox** on the Settings page to execute `chrome.identity.launchWebAuthFlow` for Dropbox OAuth 2.0 + PKCE authorization. Users who do not enable cloud backup are never prompted for this permission.
- **Remote code**: Select **No, I am not using remote code**. All scripts, styles, icons, and assets are bundled locally inside the extension package.

---

## 5. Privacy Policy & Data Usage Disclosures

### 5.1 Privacy Policy URL

```text
https://github.com/Vc-great/side-memo/blob/main/PRIVACY.en.md
```

(Simplified Chinese version: `https://github.com/Vc-great/side-memo/blob/main/PRIVACY.md`)

### 5.2 Data Usage Disclosures

Under Chrome Web Store's definition of data collection:

- **When Dropbox is not connected (default)**: All notes and preferences stay exclusively in local `chrome.storage.local` with zero external network requests and zero data leaving the device.
- **When the user actively connects Dropbox** (even if automatic backup is paused, background uploads stop, while manual actions such as Back up now, status checks, or manual restore still communicate with Dropbox until disconnected):
  - The backup file (`/sidememo-backup-v1.json`) is uploaded over HTTPS directly from the browser to the **user's own Dropbox App Folder**. OAuth 2.0 + PKCE tokens and account ID (if returned) are stored locally in `chrome.storage.local` and never sent to the developer.
  - Disclose as applicable on the Dashboard Data Usage form:
    - **Website content / User-generated content**: Only if the user enables optional Dropbox backup, notes are backed up to the user's own Dropbox App Folder. The developer does not collect, store, or access user data.
    - **Authentication information**: Only when the user connects Dropbox, OAuth tokens are exchanged directly with Dropbox and saved locally in `chrome.storage.local`, never sent to any developer server.
    - **All other categories** (Personally identifiable information, Health, Financial, Personal communications, Location, Web history, User activity): **Unchecked** (not collected).

### 5.3 Certifications (Check all three)

1. **I do not sell or transfer user data to third parties, outside of the approved use cases** — Checked.
2. **I do not use or transfer user data for purposes that are unrelated to the item's single purpose** — Checked.
3. **I do not use or transfer user data to determine creditworthiness or for lending purposes** — Checked.

---

## 6. Support & Updates

- **Source & Issues**: `https://github.com/Vc-great/side-memo` / `https://github.com/Vc-great/side-memo/issues`
- **License**: MIT License
- **Chrome Web Store URL**: To be added by the maintainer to `README.en.md` and `README.md` only after formal approval and publication.
