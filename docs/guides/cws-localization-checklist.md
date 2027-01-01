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

按第四节核验目标项目并上传正式包后，进入 [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) 的 SideMemo 扩展管理页，打开 **Store listing**。商店从上传包的 Manifest 读取名称，并从包内 `_locales` 自动读取简短描述。在预览中核对实际显示的文案。

### 1. 默认语言（English / `en`）

参考文案来源：[listing-en.md](../../store/chrome-web-store/listing-en.md)

- [ ] 确认扩展名称为 `SideMemo`。
- [ ] 核对英文 **Short description**，应与上传包 `_locales/en/messages.json` 中的 `manifest_description` 一致（61 个 Unicode 码点，上限为 132）。
- [ ] 填写英文 **Detailed description**，核对本地优先、MIT、双语及可选 Dropbox 备份说明。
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
- [ ] 核对简体中文 **Short description**，应与上传包 `_locales/zh_CN/messages.json` 中的 `manifest_description` 一致（25 个 Unicode 码点，上限为 132）。
- [ ] 填写简体中文 **Detailed description**。核对双语文案都列明三个完整 App Folder scope、`rev` 条件写入、首传与已有备份的处理、暂停与断开边界及无客户端 E2EE。
- [ ] 上传简体中文截图（`1280×800` PNG，位于 `store/chrome-web-store/screenshots/zh-CN/`）：
  - [ ] `01-markdown-editor-1280x800.png`
  - [ ] `02-folders-and-search-1280x800.png`
  - [ ] `03-dropbox-cloud-backup-1280x800.png`

---

## 三、Privacy Practices 核对清单

- [ ] **Single purpose**：按 `listing-en.md` / `listing-zh-CN.md` 如实填写单用途声明。
- [ ] **Permission justifications**：
  - [ ] `sidePanel`（默认权限）
  - [ ] `storage`（默认权限，说明本机笔记、目录、回收站、设置与可选 Dropbox 会话和备份状态的用途，并注明 `chrome.storage.local` 约 10 MB 默认配额及无跨键 ACID 事务限制）
  - [ ] `identity`（`optional_permissions`，仅用户主动点击连接 Dropbox 时按需请求）
  - [ ] 无 `host_permissions`、无 `optional_host_permissions`
- [ ] **Remote code**：选择 **No, I am not using remote code**。
- [ ] **Privacy policy URL**：填写 `https://github.com/Vc-great/side-memo/blob/main/PRIVACY.en.md`，并核对正文中的中英文双向链接。
- [ ] **B2 · Data Usage**。按源码证据勾选 **Personally identifiable information**（Dropbox 返回并在本机保存的可选 `account_id`）与 **Authentication information**（Dropbox OAuth 访问令牌和刷新令牌）。披露本机处理及可选上传的目录、笔记（含回收站）、随机设备 UUID、生成时间及格式元数据。T14 在实际 Dashboard 核对用户自建笔记对应类别，**Website content** 仅为候选。扩展不会主动提取访问页面、通信、位置、浏览历史或用户活动，用户可自由写入笔记内容。 [用户数据 FAQ，Q3–Q4](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) · [官方表单示例](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy#certify-your-data-use-practices)
- [ ] **B3 · 数据保护**。提审前核对 Q8–Q9 的适用范围并保留三层证据。
  - [ ] **HTTPS 传输**。核对实际 Dropbox 官方端点。传输载荷为 UTF-8 明文 JSON，SideMemo 不提供客户端端到端加密。
  - [ ] **本机 Chrome Profile**。核对笔记、目录、回收站、临时恢复快照，以及 OAuth 会话（含凭据和可选账户 ID）的实际保护。它们以可读结构保存，另行核对用户主动导出的 JSON。
  - [ ] **Dropbox 服务端静态加密**。Dropbox 说明其服务端文件使用 AES-256 静态加密。核对该措施对实际 App Folder 的适用范围。 [用户数据 FAQ，Q8–Q10](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) · [Dropbox 云存储安全说明](https://www.dropbox.com/features/cloud-storage/cloud-security)
- [ ] **Certifications**。B2、B3 核验完成后，维护者按实际后台措辞确认三项认证，分别涉及出售或未经批准的转移、与单用途无关的使用、信用评估或信贷用途。

---

## 四、正式包上传、核验与提交

### 1. 核验现有项目 ID 与 Dropbox 回调

- [ ] 在 Dashboard 确认现有 SideMemo 项目 ID 为 `focchnhijoccdbhdfhdngbkaheafbkjh`。
- [ ] 在 Dropbox 控制台核对使用该 ID 的精确 Redirect URI `https://focchnhijoccdbhdfhdngbkaheafbkjh.chromiumapp.org/`（含尾斜线）、正式包使用的公开 App Key、App Folder 模式、三项已批准 scope（`files.metadata.read`、`files.content.read`、`files.content.write`）及对非应用所有者的分发状态。项目 ID 或回调不符时暂缓上传。

### 2. 上传并校验正式包

- [ ] 核对 `SHA256SUMS.txt`、版本、Chrome 版本门槛、图标、Manifest 权限与语言，并确认 `side-memo-v{version}-cws.zip` 无 `manifest.key`。
- [ ] 在已核验的项目中通过 **Package → Upload new package** 上传正式包。用最终分发路径安装后核对实装 ID、名称、两套字典和简短描述。

### 3. 真机验证与隐私核验

- [ ] 在真实 Chrome 中验证英文、简体中文、繁体中文（回退英文）和法语（回退英文）的扩展界面、工具栏标题和 Options 页面。
- [ ] 用非应用所有者的真实 Dropbox 测试账号，在最终分发路径验证 OAuth、首次上传、已有远端备份、暂停、手动备份、恢复预览和断开撤销。核对授权前的应用内提示及明确同意动作先于数据交换与首次上传。核对商店披露与应用内提示是否一致。当前连接卡片的提示范围须纳入核验，发现缺项时暂缓提审。
- [ ] 匿名复验两份隐私政策均返回 HTTP 200、正文与双向链接正确，Options 按语言打开对应政策。完成第三节 B2、B3 核验。
- [ ] 用最终正式包重截两种语言的 Options 截图，按第二节上传素材并在 Dashboard 预览双语页面。

### 4. 维护者批准后提交审核

- [ ] 将包校验、真机结果、隐私核验与最终表单交维护者审批。真实授权不可用、隐私披露或数据保护证据不足时暂缓提审。
- [ ] 获得维护者批准后执行 **Submit for review**。
- [ ] 审核通过正式上线后，将经核实的真实 Chrome Web Store 链接补充至 `README.md` 与 `README.en.md`。
