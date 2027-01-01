# SideMemo Chrome Web Store 上架文案与后台填写指南（简体中文）

> 语言：[简体中文](listing-zh-CN.md) | [English](listing-en.md)

本稿供 T14 完成发布包、真机和隐私核验后填写 Chrome Web Store 开发者后台。人工提审核对步骤详见 [Chrome Web Store 本地化上架清单](../../docs/guides/cws-localization-checklist.md)。

---

## 1. 商店基础信息（简体中文）

- **扩展名称**：`SideMemo`
- **主分类（Category）**：`Productivity`（生产力工具 / Workflow & Planning）
- **语言**：简体中文（`zh_CN`）
- **默认回退语言**：英文（`en`，与 `manifest.json` 的 `default_locale: "en"` 一致）
- **最低 Chrome 版本**：`116`（与 `manifest.json` 的 `minimum_chrome_version` 一致）

### 简短描述（Short Description，≤ 132 字符）

> 轻量级、本地优先的 Chrome 侧边栏笔记扩展。

商店从上传包的 Manifest 自动读取 `_locales/zh_CN/messages.json` 中的描述（共 25 个 Unicode 码点）。请在商店预览中核对。

### 详细产品介绍（Detailed Description）

```text
SideMemo 是一款轻量级、本地优先（Local-first）的开源 Chrome 侧边栏笔记扩展（MIT 开源协议），让你在浏览网页的同时随时记录、整理与检索 Markdown 笔记，无需切换标签页。离线使用无需账号。

【核心特性】
1. 所见即所得 Markdown 编辑器
   - 基于 Milkdown Crepe 构建，支持标题、列表、任务清单、引用、表格与 15 种常见编程语言代码块语法高亮。
   - 支持选区悬浮格式化工具栏与纯 Markdown 源码视图一键切换，保持纯 Markdown 文本原样存储。
   - 编辑时自动保存，切换笔记或编辑模式时刷盘。面板隐藏或关闭时尝试保存。面板打开期间如遇存储异常，将保留草稿供手动重试。

2. 清晰高效的二级文件树与实时搜索
   - 支持一级文件夹与笔记管理（含置顶、重命名、移动、单篇导出 .md 与一键复制 Markdown）。
   - 全局实时搜索同时匹配标题与正文内容，直接展示所属目录与正文摘要。
   - 可恢复仍在回收站的笔记。若原目录已删除，笔记将恢复到根目录。

3. 默认跟随浏览器语言的双语界面
   - 内置简体中文（zh_CN）与英文（en）界面，默认跟随浏览器 UI 语言自动切换。
   - 其他未支持语言（含繁体中文）自动回退至英文。语言选择跟随 Chrome 设置。

4. 自适应侧边栏布局
   - 实时适配窄屏（320px 起）到宽屏（768px 及以上自动切换左右双栏），拖动调整侧边栏宽度时不中断输入、不丢失草稿。

5. 本地备份与可选 Dropbox 云端备份
   - 设置页支持全量本地 JSON 备份导出，以及带结构校验与预览的「合并导入 / 覆盖导入」。
   - 本地存储基于 chrome.storage.local（默认配额约 10 MB，无跨键 ACID 事务），以明文 JSON 保存，非端到端加密。
   - 可选 Dropbox 备份通过 OAuth 2.0 与 PKCE 连接你自己的专属应用目录，只申请 files.metadata.read、files.content.read、files.content.write 三项权限。备份通过 HTTPS 直接发送到 Dropbox，单文件路径为 /sidememo-backup-v1.json，格式为 UTF-8 明文 JSON，无客户端端到端加密。快照包含目录、笔记（含回收站）、随机设备 UUID、生成时间和格式元数据。由一台主设备自动备份，其他设备可手动恢复。更新时按修订号（rev）条件写入，防止静默覆盖。
   - 连接 Dropbox 前，本地笔记功能不会发起后台网络请求。OAuth 凭据及 Dropbox 返回的账户 ID（如有）保存在本机。首次初始化且远端无备份时，OAuth 成功后会自动创建并上传快照，无额外上传确认。已有远端备份时先下载核对，初始暂停自动备份。
   - 暂停后不会启动新的自动备份任务，已经开始的任务仍可能上传或重试。手动备份和打开恢复预览仍可与 Dropbox 通信。断开时先清除本机会话，再尝试向 Dropbox 撤销令牌。本地笔记和远端备份均保留。开发者不接收凭据、账户 ID 或备份。

6. 最小权限与隐私保护
   - 默认权限为 sidePanel 与 storage。仅在你点击「连接 Dropbox」时请求可选权限 identity。
   - 零 host_permissions、零远程代码、零遥测埋点、无开发者自建云端服务器。
```

---

## 2. 中文截图索引

| 序号 | 文件路径                                                 | 规格         | 说明                                     |
| ---- | -------------------------------------------------------- | ------------ | ---------------------------------------- |
| 1    | `screenshots/zh-CN/01-markdown-editor-1280x800.png`      | `1280 × 800` | 二级文件树与所见即所得 Markdown 编辑器   |
| 2    | `screenshots/zh-CN/02-folders-and-search-1280x800.png`   | `1280 × 800` | 全局实时搜索与结果摘要                   |
| 3    | `screenshots/zh-CN/03-dropbox-cloud-backup-1280x800.png` | `1280 × 800` | 设置页：可选 Dropbox 云端备份与本地 JSON |

---

## 3. 单用途声明（Single Purpose Description）

用于 Chrome Web Store 后台 **Privacy practices → Single purpose**：

> 在 Chrome 侧边栏记录、整理、查找和备份本地优先的 Markdown 笔记，支持本地 JSON 导出与恢复，以及用户可选的 Dropbox 专属应用目录备份。

---

## 4. 权限使用说明（Permission Justifications）

用于 Chrome Web Store 后台 **Privacy practices → Permission justifications**：

- **`sidePanel`**：用于在 Chrome 浏览器侧边栏中展示 SideMemo 笔记工作区（文件树与 Markdown 编辑器），让用户在浏览网页时无需切换窗口即可记录与查阅笔记。
- **`storage`**：在本机 `chrome.storage.local` 保存笔记、目录、回收站、设置及可选的 Dropbox 会话和备份状态，支持离线使用。默认配额约 10 MB，无跨键 ACID 事务。
- **`identity`（`optional_permissions`，按需申请）**：仅在用户于设置页主动点击「连接 Dropbox」时按需请求，用于通过 `chrome.identity.launchWebAuthFlow` 完成 Dropbox OAuth 2.0 + PKCE 授权回调，获取用户自有 Dropbox App Folder 的访问令牌。
- **是否使用远程代码（Remote code）**：选 **No, I am not using remote code**。所有脚本、样式、字体图标与扩展资源均完整打包在扩展本地产物中，无任何远程脚本或 CDN 加载。

---

## 5. 隐私政策与数据使用披露（Privacy Practices / Data Usage）

### 5.1 隐私政策公开地址（Privacy Policy URL）

项目级政策 URL 默认填写英文地址，正文链接至简体中文版。提审前匿名访问两份政策并核对正文。

[英文隐私政策](https://github.com/Vc-great/side-memo/blob/main/PRIVACY.en.md) · [简体中文隐私政策](https://github.com/Vc-great/side-memo/blob/main/PRIVACY.md)

### 5.2 数据使用披露（Data Usage Disclosures）

披露扩展在本机处理的数据及可选上传至 Dropbox 的数据。按下面有源码证据的类别填写，并由 T14 在实际 Dashboard 核对用户自建笔记的表单映射。

- **Personally identifiable information（个人身份识别信息）**。勾选此类别，说明 Dropbox 返回的可选 `account_id` 保存在本机，用于关联和区分账户。
- **Authentication information（认证信息）**。勾选此类别，说明 Dropbox OAuth 访问令牌和刷新令牌保存在本机，授权、刷新、API 访问或撤销时直接与 Dropbox 交换凭据。
- **用户自建笔记与目录**。披露在本机处理和可选上传的目录、笔记（含回收站）、随机设备 UUID、生成时间和格式元数据。**Website content（网站内容）** 仅作为 T14 在实际 Dashboard 核对的候选字段。扩展不会主动提取访问页面、通信、位置、浏览历史或用户活动，用户可在笔记中自由写入内容。

审核员可参考上文详细描述中的 Dropbox 数据和操作流程。T14 真机核对应用内授权前可见的说明，以及用户明确同意、数据交换与首次上传的先后顺序，并核对商店披露与应用内说明是否一致。 [Chrome Web Store 用户数据 FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq) · [披露要求](https://developer.chrome.com/docs/webstore/program-policies/disclosure-requirements)

### 5.3 数据保护与合规认证

T14 须核对 Chrome Web Store 静态数据保护要求的适用范围，并保留各层证据。

- **传输**。通过 Dropbox 官方 HTTPS 端点传输 UTF-8 明文 JSON，无客户端端到端加密。
- **本机 Chrome Profile**。笔记、目录、回收站、恢复快照和 OAuth 会话（含凭据及可选账户 ID）以可读结构保存。核验这些记录的实际保护措施，另行核对用户主动导出的 JSON。
- **用户自有 Dropbox App Folder**。Dropbox 说明其服务端文件使用 AES-256 静态加密。核对该措施对正式发布使用的账户及 App Folder 的适用范围。 [Dropbox 云存储安全说明](https://www.dropbox.com/features/cloud-storage/cloud-security)

数据类别及安全核验完成后，维护者按实际后台措辞确认三项认证，分别涉及出售或未经批准的转移、与单用途无关的使用、信用评估或信贷用途。证据不足时暂缓提审。 [Chrome Web Store 用户数据 FAQ，Q8–Q10](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)

---

## 6. 支持与上线

- 源码与问题反馈见 [GitHub 仓库](https://github.com/Vc-great/side-memo)及 [Issues](https://github.com/Vc-great/side-memo/issues)。
- 开源许可证为 MIT。
- 正式上线后，由维护者将核实的商店链接加入 `README.md` 和 `README.en.md`。
