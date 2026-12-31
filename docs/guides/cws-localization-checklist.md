# Chrome Web Store 本地化上架清单（中英文）

本指南用于维护者在 **Phase 2C 正式发布**时，在 Chrome Web Store Developer Dashboard 人工配置中英文商店页面并核对提交。**自动化 Agent 不直接登录或提交 CWS 后台。**

---

## 一、提审前置检查

- [ ] Phase 2C 相关 PR 已全部合并至 `main`，GitHub Actions CI 全绿。
- [ ] 已按 [正式发布与版本管理指南](release-guide.md) 升级版本号、打附注 Tag（`vX.Y.Z`）并生成经过校验的正式包：
  - `side-memo-v{version}-cws.zip`（确认**不含** `manifest.key`）
  - `SHA256SUMS.txt`（已核对校验值一致）
- [ ] 校验扩展包内包含 `_locales/en/messages.json` 与 `_locales/zh_CN/messages.json`，且 `manifest.json` 中 `default_locale: "en"`。
- [ ] 确认以下公开 URL 在 `main` 分支合并后均可匿名访问（HTTP 200）：
  - `https://github.com/Vc-great/side-memo/blob/main/PRIVACY.md`
  - `https://github.com/Vc-great/side-memo/blob/main/PRIVACY.en.md`
- [ ] 确认尚未核实正式上线前，仓库文档中未写入任何虚构的 Chrome Web Store 链接。

---

## 二、Store Listing 多语言配置步骤

登录 [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)，进入 SideMemo 扩展管理页 → **Store listing**：

### 1. 默认语言（English / `en`）

参考文案来源：[listing-en.md](../../store/chrome-web-store/listing-en.md)

- [ ] 确认扩展名称为 `SideMemo`。
- [ ] 填写英文 **Short description**（≤ 132 字符，来自 `listing-en.md`）。
- [ ] 填写英文 **Detailed description**（确认包含 Local-first、MIT、仅支持 `en`/`zh_CN`、Dropbox 可选与 App Folder 3 项最小权限、非端到端加密、单主设备自动备份说明）。
- [ ] 上传全局共享品牌素材：
  - `store/chrome-web-store/icons/store-icon-128.png`（`128×128` PNG）
  - `store/chrome-web-store/promo/small-promo-440x280.png`（`440×280` PNG）
- [ ] 上传英文截图（`1280×800` PNG，位于 `store/chrome-web-store/screenshots/en/`）：
  - [ ] `01-markdown-editor-1280x800.png`
  - [ ] `02-folders-and-search-1280x800.png`
  - [ ] `03-dropbox-cloud-backup-1280x800.png`

### 2. 简体中文本地化（Simplified Chinese / `zh-CN`）

参考文案来源：[listing-zh-CN.md](../../store/chrome-web-store/listing-zh-CN.md)

- [ ] 在 Store listing 语言选择器中添加或切换至 **Chinese (China)**（`zh-CN`）。
- [ ] 填写简体中文 **Short description**（≤ 132 字符，来自 `listing-zh-CN.md`）。
- [ ] 填写简体中文 **Detailed description**。
- [ ] 上传简体中文截图（`1280×800` PNG，位于 `store/chrome-web-store/screenshots/zh-CN/`）：
  - [ ] `01-markdown-editor-1280x800.png`
  - [ ] `02-folders-and-search-1280x800.png`
  - [ ] `03-dropbox-cloud-backup-1280x800.png`

---

## 三、Privacy Practices 核对清单

- [ ] **Single purpose**：按 `listing-en.md` / `listing-zh-CN.md` 如实填写单用途声明。
- [ ] **Permission justifications**：
  - [ ] `sidePanel`（默认权限）
  - [ ] `storage`（默认权限，注明 `chrome.storage.local` 约 10 MB 默认配额及无跨键 ACID 事务限制）
  - [ ] `identity`（`optional_permissions`，仅用户主动点击连接 Dropbox 时按需请求）
  - [ ] 无 `host_permissions`、无 `optional_host_permissions`
- [ ] **Remote code**：选择 **No, I am not using remote code**。
- [ ] **Privacy policy URL**：填写 `https://github.com/Vc-great/side-memo/blob/main/PRIVACY.en.md`（或根据主受众填写 `PRIVACY.md`，正文已提供中英文双向链接）。
- [ ] **Data usage disclosures**：如实披露可选 Dropbox App Folder 备份路径（`/sidememo-backup-v1.json`、明文 JSON、非端到端加密、用户自有账户）与 OAuth 令牌本机存储；不勾选未收集的敏感信息类别。
- [ ] **Certifications**：勾选全部 3 项合规认证。

---

## 四、审核与上线后收尾

- [ ] 上传 `side-memo-v{version}-cws.zip` 至 **Package → Upload new package** 并提交审核（**Submit for review**）。
- [ ] 在真实 Chrome 浏览器中分别以 `en`、`zh-CN`、`zh-TW`（回退英文）与 `fr`（回退英文）手动验证安装后扩展 UI、右键菜单标题与 Options 页语言表现。
- [ ] 审核通过正式上线后，将经核实的真实 Chrome Web Store 链接补充至 `README.md` 与 `README.en.md`。
