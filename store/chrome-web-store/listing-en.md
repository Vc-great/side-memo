# SideMemo Chrome Web Store Listing Guide (English)

> Language: [简体中文](listing-zh-CN.md) | [English](listing-en.md)

Use this draft after completing the package, device, and privacy checks for T14. For step-by-step manual submission checks, see the [Chrome Web Store Localization Checklist](../../docs/guides/cws-localization-checklist.md).

---

## 1. Basic Store Information (English)

- **Extension Name**: `SideMemo`
- **Primary Category**: `Productivity` (Workflow & Planning)
- **Listing Language**: English (`en`, matching `manifest.json` `default_locale: "en"`)
- **Minimum Chrome Version**: `116` (matching `manifest.json` `minimum_chrome_version`)

### Short Description (≤ 132 characters)

> A lightweight, local-first Chrome side panel notes extension.

The store reads this description automatically from `manifest.json` via `_locales/en/messages.json` in the uploaded package (61 Unicode code points). Verify it in the listing preview.

### Detailed Description

```text
SideMemo is a lightweight, local-first, open-source (MIT) Chrome side panel notes extension that lets you capture, organize, and search Markdown notes right alongside your browsing. You can use it offline without an account.

[Core Features]
1. WYSIWYG Markdown Editor
   - Built on Milkdown Crepe with support for headings, lists, task checklists, blockquotes, tables, and syntax highlighting for 15 curated programming languages.
   - Includes a floating selection toolbar and one-click toggle to plain Markdown source view while preserving plain Markdown as the sole persistence format.
   - Autosaves while you edit and flushes pending edits on note or mode switch. SideMemo attempts to save when the panel is hidden or closed. If storage errors occur while the panel is open, it keeps drafts available for manual retry.

2. Clean Two-Level File Tree & Real-Time Search
   - Top-level folders and notes with pin, rename, move, single-note .md export, and one-click pure Markdown copy.
   - Global real-time search matches both note titles and bodies, showing folder badges and body excerpts.
   - Restore notes that are still in the Trash. If the original folder was deleted, the note is restored to the root.

3. Bilingual UI Following Browser Language
   - Supports English (en) and Simplified Chinese (zh_CN), automatically following your browser UI language.
   - Unsupported languages (including Traditional Chinese) fall back to English. Language selection follows Chrome settings.

4. Responsive Side Panel Layout
   - Adapts continuously from narrow widths (320px+) to wide split-pane view (768px+) without unmounting the editor or losing drafts when resizing.

5. Local JSON Backup & Optional Dropbox Cloud Backup
   - Export full local JSON backups and import with strict schema validation, summary preview, and explicit Merge / Replace confirmation.
   - Local data is stored as plain JSON in chrome.storage.local (approx. 10 MB default quota, no cross-key ACID transactions), not end-to-end encrypted.
   - Optional Dropbox backup connects to your own App Folder with OAuth 2.0 and PKCE using three scopes (files.metadata.read, files.content.read, files.content.write). SideMemo transfers one file, /sidememo-backup-v1.json, directly over HTTPS. The file is plain UTF-8 JSON without client-side end-to-end encryption. It contains folders, notes (including Trash), a random device UUID, the generation time, and format metadata. SideMemo uses conditional revision (rev) writes to protect against silent overwrites.
   - Uses a single primary device automatic backup + manual restore on other devices model (not real-time two-way sync).
   - The local note workflow makes no background network requests before you connect Dropbox. SideMemo stores OAuth credentials and the Dropbox account ID, if returned, locally. On first setup with no remote backup, SideMemo automatically creates and uploads the first snapshot after OAuth succeeds, without a separate upload confirmation. If a backup exists, SideMemo downloads and checks it first, with automatic backup initially paused.
   - Pausing stops new automatic backup jobs. A job already started may still upload or retry. Manual backup and opening a restore preview can still contact Dropbox. Disconnecting clears the local session first, then attempts to revoke the token with Dropbox. Local notes and the remote backup are retained. The developer receives no credentials, account ID, or backup.

6. Least Privilege & Privacy
   - Default permissions are limited to sidePanel and storage. SideMemo requests the optional identity permission only when you click Connect Dropbox.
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

> Take, organize, find, and back up local-first Markdown notes in the Chrome side panel, with local JSON export and restore and optional backup to the user’s own Dropbox App Folder.

---

## 4. Permission Justifications

For Chrome Web Store Dashboard **Privacy practices → Permission justifications**:

- **`sidePanel`**: Displays the SideMemo notes workspace (file tree and Markdown editor) inside Chrome's side panel so users can take and reference notes without leaving the current tab.
- **`storage`**: Keeps notes, folders, Trash, settings, and the optional Dropbox session and backup state in `chrome.storage.local` for offline use. The default quota is about 10 MB, and storage provides no cross-key ACID transactions.
- **`identity` (`optional_permissions`, requested on demand)**: Requested only when the user clicks **Connect Dropbox** on the Settings page to execute `chrome.identity.launchWebAuthFlow` for Dropbox OAuth 2.0 + PKCE authorization.
- **Remote code**: Select **No, I am not using remote code**. All scripts, styles, icons, and assets are bundled locally inside the extension package.

---

## 5. Privacy Policy & Data Usage Disclosures

### 5.1 Privacy Policy URL

```text
https://github.com/Vc-great/side-memo/blob/main/PRIVACY.en.md
```

(Simplified Chinese version: `https://github.com/Vc-great/side-memo/blob/main/PRIVACY.md`)

### 5.2 Data Usage Disclosures

Disclose local processing as well as optional transfers to Dropbox. Use the source-backed categories below and confirm the mapping for user-created notes in the actual Dashboard during T14.

- **Personally identifiable information**. Select this category for the Dropbox `account_id`, if returned. SideMemo stores it locally to associate and distinguish accounts.
- **Authentication information**. Select this category for Dropbox OAuth access and refresh tokens. SideMemo stores them locally and exchanges credentials directly with Dropbox for authorization, refresh, API access, or revocation.
- **User-created notes and folders**. Disclose local processing and optional upload of folders, notes (including Trash), the random device UUID, generation time, and format metadata. **Website content** is only a candidate for T14 to check against the actual Dashboard. SideMemo does not actively extract content from visited pages, communications, location, browsing history, or user activity. Users can put arbitrary content in their notes.

For reviewer notes, use the Dropbox data and workflow disclosure in the detailed description above. During T14, verify which information users see in the extension and when they explicitly consent before data exchange and the first upload. Confirm how the store disclosures align with the in-product disclosure. [Chrome Web Store user data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) · [Disclosure requirements](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements)

### 5.3 Data Protection and Certifications

During T14, verify how the Chrome Web Store’s at-rest requirements apply and record the evidence for each boundary.

- **In transit**. SideMemo uses official Dropbox HTTPS endpoints to transfer plain UTF-8 JSON without client-side end-to-end encryption.
- **Local Chrome profile**. Notes, folders, Trash, recovery snapshots, and the OAuth session (including credentials and any returned account ID) are stored as readable structures. Verify what protects those records and assess user-exported JSON separately.
- **Dropbox App Folder**. Dropbox documents AES-256 encryption for files at rest on its servers. Confirm the scope for the account and App Folder used in the release. [Dropbox cloud security](https://www.dropbox.com/features/cloud-storage/cloud-security)

After resolving the data category and security checks, have the maintainer verify the Dashboard’s three certifications on sale or transfer outside approved uses, use unrelated to the item’s single purpose, and creditworthiness or lending. Keep submission on hold if the evidence is incomplete. [Chrome Web Store user data FAQ, Q8–Q10](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)

---

## 6. Support & Updates

- **Source & Issues**: `https://github.com/Vc-great/side-memo` / `https://github.com/Vc-great/side-memo/issues`
- **License**: MIT License
- **Chrome Web Store URL**: To be added by the maintainer to `README.en.md` and `README.md` only after formal approval and publication.
