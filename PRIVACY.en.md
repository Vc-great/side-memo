# SideMemo Privacy Policy

> Language: [简体中文](PRIVACY.md) | [English](PRIVACY.en.md)

**Effective Date**: 2026-12-21  
**Product**: SideMemo Chrome Extension (Manifest V3)  
**Source Repository**: https://github.com/Vc-great/side-memo

SideMemo is a **local-first**, open-source Chrome side panel notes extension. This privacy policy is written strictly according to the actual behavior of SideMemo's public source code and clearly explains how your notes, extension permissions, and optional Dropbox cloud backups are handled.

---

## 1. Core Principles and Actual Behavior

- **No Developer-Hosted Backend**: The SideMemo developer does not operate any backend server to store, sync, or relay user notes. The developer cannot access, view, or recover any of your note content.
- **Zero Telemetry and Zero Tracking**: The extension contains no analytics, crash reporting, behavioral tracking, advertising SDKs, or device fingerprinting. It does not collect your browsing history, webpage content, or search queries.
- **Zero Remote Code**: All UI, logic, and static assets are bundled locally inside the extension package. No external scripts, external fonts, or CDN resources are loaded.
- **100% Offline When Dropbox Is Not Connected**: By default, when Dropbox is not connected, the extension makes zero external network requests. If you connect Dropbox and later pause automatic backup, automatic background uploads stop, while manual actions you trigger (such as Back up now, status checks, or manual restore) still communicate with Dropbox until you disconnect.

---

## 2. Local Data Storage

By default, SideMemo stores your data solely inside your browser's `chrome.storage.local` storage area under the `sidememo:v1:` namespace prefix. It never writes to `chrome.storage.sync`:

- **User Data**: Folder names and sort order, note titles and plain Markdown content, pin state, creation/update timestamps, and soft-deleted trash records (`sidememo:v1:folders:*`, `sidememo:v1:notes:*`).
- **Workspace Preferences and Metadata**: Expanded folder state, last opened note ID, schema version, import lock, and temporary recovery snapshot for replace imports (`sidememo:v1:prefs:workspace`, `sidememo:v1:meta:*`).
- **Storage Characteristics and Limitations**:
  - Local data is stored as **plain JSON** in Chrome's local storage and relies on your operating system account and browser profile security. The current version does **not** implement application-layer password encryption or end-to-end encryption (E2EE).
  - `chrome.storage.local` has a default quota of approximately **10 MB** and does not provide cross-key ACID transactions.

---

## 3. Optional Feature: Dropbox Cloud Backup and Restore

Dropbox cloud backup is **completely optional** and disabled by default. SideMemo only communicates with Dropbox official services after you actively click **Connect Dropbox** on the Settings (Options) page.

### 3.1 OAuth 2.0 + PKCE Authorization

- When initiated by the user, the extension requests the optional Chrome permission `identity` and calls `chrome.identity.launchWebAuthFlow` to open Dropbox's official authorization page (`https://www.dropbox.com/oauth2/authorize`).
- It uses the **OAuth 2.0 Authorization Code + PKCE (S256)** public client flow with only a public Dropbox App Key (`client_id`). No `client_secret` is embedded or used.
- After successful authorization, the extension stores the Dropbox access token (`access_token`), refresh token (`refresh_token`), and Dropbox account ID (`account_id`, if returned) locally in `chrome.storage.local`. Tokens are sent over HTTPS directly to Dropbox API / OAuth endpoints only. They are never sent to the developer, never written to `chrome.storage.sync`, local JSON exports, or cloud backups, and never displayed in plain text in the UI or storage diagnostics.

### 3.2 Dropbox App Folder Minimal Scopes

SideMemo only requests the minimal 3 **App Folder** scopes from Dropbox:

- `files.metadata.read`: Read backup file metadata and revision identifier (`rev`) for conflict protection.
- `files.content.read`: Download the backup file when you initiate a restore or startup consistency check.
- `files.content.write`: Upload the backup file into the App Folder using conditional `rev` writes to prevent silent overwrites.

Dropbox restricts access strictly to SideMemo's dedicated App Folder, and the extension only uses the single file path `/sidememo-backup-v1.json`.

### 3.3 Backup Payload, Transfer, and Sync Model

- **Backup File Contents**: `/sidememo-backup-v1.json` contains `formatVersion`, app identifier (`SideMemo`), a randomly generated anonymous local UUID (`sourceDeviceId`, used only for multi-device overwrite protection), `generatedAt` timestamp, and your folders and notes (including trash notes). It does not include OAuth tokens or browser credentials.
- **Backup Model (Not Real-Time Two-Way Sync)**: SideMemo uses a **single primary device automatic backup + manual restore on other devices** model. It does not perform real-time bidirectional synchronization.
- **Transfer**: Data is transmitted directly between your Chrome browser and Dropbox official APIs (`https://api.dropboxapi.com`, `https://content.dropboxapi.com`) over HTTPS/TLS, with no developer or third-party relay servers.
- **Storage**: The backup file is stored as **plain UTF-8 JSON** in your own Dropbox account, governed by the [Dropbox Privacy Policy](https://www.dropbox.com/privacy) and your Dropbox account security settings. The current version does **not** provide additional client-side content encryption (not E2EE).

---

## 4. Chrome Extension Permissions

SideMemo follows the principle of least privilege, with zero `host_permissions` and zero `optional_host_permissions`:

| Permission  | Type     | Purpose                                                                                                                            |
| ----------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `sidePanel` | Default  | Opens and displays the SideMemo notes workspace inside the Chrome side panel.                                                      |
| `storage`   | Default  | Persists notes, folders, workspace preferences, and optional cloud backup state in local `chrome.storage.local`.                   |
| `identity`  | Optional | Requested only when you click **Connect Dropbox** on the Settings page to execute the Dropbox OAuth 2.0 + PKCE authorization flow. |

---

## 5. Disconnecting, Revoking Access, and Deleting Data

You remain in full control of both your local and cloud data:

- **Disconnect Dropbox**: Clicking **Disconnect** on the Settings page immediately clears the locally stored Dropbox OAuth session (`access_token` / `refresh_token`) and stops automatic backups. This action does **not** delete your local notes or the `/sidememo-backup-v1.json` file stored in Dropbox.
- **Revoke Dropbox Access**: You can revoke SideMemo's access at any time from your Dropbox account under **Settings → Connected apps**.
- **Delete Local Data**: You can delete notes and empty the trash inside SideMemo, or uninstall SideMemo at `chrome://extensions/` (Chrome removes storage associated with the extension).
- **Delete Cloud Backup**: Sign in to Dropbox and manually delete `sidememo-backup-v1.json` inside the dedicated App Folder assigned to SideMemo (currently configured as `side-memo`).

---

## 6. Data Sharing and Compliance

SideMemo complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including Limited Use requirements:

- User data is never sold or rented. When you actively authorize optional cloud backup, data is transferred directly to Dropbox solely for authorization, backup, and restore as described in Section 3.
- User data is never used for personalized advertising, creditworthiness evaluation, or any purpose unrelated to note management.
- Except when you actively connect your own Dropbox account, no user data is transmitted to any external service.

---

## 7. Policy Updates and Contact

If future versions introduce new permissions or data processing practices, this privacy policy will be updated with a new effective date.

If you have questions about this privacy policy or data security, please open an issue in the GitHub repository:  
https://github.com/Vc-great/side-memo/issues
