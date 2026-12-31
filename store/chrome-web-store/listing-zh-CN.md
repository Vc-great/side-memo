# SideMemo Chrome Web Store 上架文案与后台填写指南（简体中文）

> 语言：[简体中文](listing-zh-CN.md) | [English](listing-en.md)

本文档用于 Chrome Web Store 开发者后台提审，所有描述与声明均严格基于 SideMemo 当前公开源码的真实行为编写。人工提审核对步骤详见 [Chrome Web Store 本地化上架清单](../../docs/guides/cws-localization-checklist.md)。

---

## 1. 商店基础信息（简体中文）

- **扩展名称**：`SideMemo`
- **主分类（Category）**：`Productivity`（生产力工具 / Workflow & Planning）
- **语言**：简体中文（`zh_CN`）
- **默认回退语言**：英文（`en`，与 `manifest.json` 的 `default_locale: "en"` 一致）
- **最低 Chrome 版本**：`116`（与 `manifest.json` 的 `minimum_chrome_version` 一致）

### 简短描述（Short Description，≤ 132 字符）

> 轻量级、本地优先的 Chrome 侧边栏 Markdown 笔记扩展，支持二级文件夹管理、实时搜索、JSON 导入导出与可选 Dropbox 云端备份。

（共 76 个字符，远低于 132 字符上限。）

### 详细产品介绍（Detailed Description）

```text
SideMemo 是一款轻量级、本地优先（Local-first）的开源 Chrome 侧边栏笔记扩展（MIT 开源协议），让你在浏览网页的同时随时记录、整理与检索 Markdown 笔记，无需切换标签页或登录强制账号。

【核心特性】
1. 所见即所得 Markdown 编辑器
   - 基于 Milkdown Crepe 构建，支持标题、列表、任务清单、引用、表格与 15 种常见编程语言代码块语法高亮。
   - 支持选区悬浮格式化工具栏与纯 Markdown 源码视图一键切换，保持纯 Markdown 文本原样存储。
   - 防抖自动保存与单笔记串行写入保护，切笔记或关闭侧边栏前自动刷盘，存储异常时保留草稿并支持重试。

2. 清晰高效的二级文件树与实时搜索
   - 支持一级文件夹与笔记管理（含置顶、重命名、移动、单篇导出 .md 与一键复制 Markdown）。
   - 全局实时搜索同时匹配标题与正文内容，直接展示所属目录与正文摘要。
   - 内置回收站与防孤儿恢复机制，误删笔记可随时还原。

3. 默认跟随浏览器语言的双语界面
   - 内置简体中文（zh_CN）与英文（en）界面，默认跟随浏览器 UI 语言自动切换。
   - 其他未支持语言（含繁体中文）自动回退至英文；当前阶段暂不提供应用内手动切换语言。

4. 自适应侧边栏布局
   - 实时适配窄屏（320px 起）到宽屏（768px 及以上自动切换左右双栏），拖动调整侧边栏宽度时不中断输入、不丢失草稿。

5. 本地备份与可选 Dropbox 云端备份
   - 设置页支持全量本地 JSON 备份导出，以及带结构校验与预览的「合并导入 / 覆盖导入」。
   - 本地存储基于 chrome.storage.local（默认配额约 10 MB，无跨键 ACID 事务），以明文 JSON 保存，非端到端加密。
   - 可选通过 OAuth 2.0 + PKCE 连接你自己的 Dropbox 专属应用目录（App Folder，3 项最小权限），仅读写单个备份文件 /sidememo-backup-v1.json（明文 JSON 存储，非端到端加密）。采用「单主设备自动备份 + 其他设备手动恢复」模式，并非实时双向同步。
   - 不连接 Dropbox 时 100% 本地离线运行，零外部网络请求。

6. 最小权限与隐私保护
   - 默认仅申请 sidePanel 与 storage 两项权限；仅在主动连接 Dropbox 时按需申请可选权限 identity。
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

> SideMemo 的单一用途是在 Chrome 浏览器侧边栏中提供本地优先的 Markdown 笔记记录、整理、搜索与备份恢复功能（支持本地 JSON 导出导入以及用户可选的 Dropbox 专属应用目录备份）。

---

## 4. 权限使用说明（Permission Justifications）

用于 Chrome Web Store 后台 **Privacy practices → Permission justifications**：

- **`sidePanel`**：用于在 Chrome 浏览器侧边栏中展示 SideMemo 笔记工作区（文件树与 Markdown 编辑器），让用户在浏览网页时无需切换窗口即可记录与查阅笔记。
- **`storage`**：用于通过 `chrome.storage.local` 在用户本机持久化保存文件夹、笔记内容、回收站记录、工作区偏好以及可选的 Dropbox 云端备份状态，确保离线可用与浏览器重启后数据不丢失。
- **`identity`（`optional_permissions`，按需申请）**：仅在用户于设置页主动点击「连接 Dropbox」时按需请求，用于通过 `chrome.identity.launchWebAuthFlow` 完成 Dropbox OAuth 2.0 + PKCE 授权回调，获取用户自有 Dropbox App Folder 的访问令牌。未启用云端备份的用户不会被请求此权限。
- **是否使用远程代码（Remote code）**：选 **No, I am not using remote code**。所有脚本、样式、字体图标与扩展资源均完整打包在扩展本地产物中，无任何远程脚本或 CDN 加载。

---

## 5. 隐私政策与数据使用披露（Privacy Practices / Data Usage）

### 5.1 隐私政策公开地址（Privacy Policy URL）

填写以下公开可访问地址：

```text
https://github.com/Vc-great/side-memo/blob/main/PRIVACY.md
```

（英文隐私政策地址：`https://github.com/Vc-great/side-memo/blob/main/PRIVACY.en.md`）

### 5.2 数据收集勾选（Data Usage Disclosures）

依据 Chrome Web Store 官方「收集（Collection）」定义（数据是否离开用户设备传输至开发者或第三方服务器）：

- **未连接 Dropbox 时（默认状态）**：所有笔记与配置均仅保存在用户本机 `chrome.storage.local`，100% 离线、零外部网络请求、不产生任何外部传输。
- **用户主动连接 Dropbox 后**（即使暂停自动备份，后台自动上传停止，但用户主动点击立即备份、刷新检查或手动恢复仍会与 Dropbox 通信，直至断开连接）：
  - 用户笔记与文件夹备份文件（`/sidememo-backup-v1.json`）仅在用户主动授权后，由浏览器通过 HTTPS 直接上传至**用户本人的 Dropbox App Folder**；授权过程使用 Dropbox OAuth 2.0 + PKCE 获取用户的 Dropbox 令牌与账户 ID（仅存本机，不传给开发者）。
  - 在 CWS 后台 Data Usage 表单中，请如实评估并勾选：
    - **Website content / User-generated content**（如后台按「用户主动触发向第三方云存储写入笔记内容」要求披露）：说明仅在用户主动开启可选 Dropbox 备份时，将用户笔记备份至用户自有 Dropbox App Folder；开发者不收集、不存储、不访问用户数据。
    - **Authentication information**：仅在用户主动连接 Dropbox 时，由浏览器与 Dropbox 官方 OAuth 端点直接交换令牌并保存在本机 `chrome.storage.local`，不发送至开发者服务器。
    - **其余所有类别**（Personally identifiable information、Health、Financial、Personal communications、Location、Web history、User activity）：**不勾选**（均不收集）。

### 5.3 三项合规认证（Certifications，全部勾选）

1. **I do not sell or transfer user data to third parties, outside of the approved use cases** — 勾选。
2. **I do not use or transfer user data for purposes that are unrelated to the item's single purpose** — 勾选。
3. **I do not use or transfer user data to determine creditworthiness or for lending purposes** — 勾选。

---

## 6. 上架前待维护者人工确认项

1. 确认 `PRIVACY.md` 与 `PRIVACY.en.md` 在合并至 `main` 后均可匿名公开访问（HTTP 200）。
2. 在 Chrome Web Store 开发者后台上传 `side-memo-v{version}-cws.zip`（由 `release.yml` 或 `pnpm zip:release:cws` 生成，确保不含 `manifest.key`）。
3. 在对应语言 Tab 上传 `icons/store-icon-128.png`、`promo/small-promo-440x280.png` 及 `screenshots/zh-CN/` 与 `screenshots/en/` 下各自 3 张 `1280×800` 截图。
4. 填写中英文简短描述、详细描述、单用途声明、权限说明与隐私政策链接。
5. 审核通过正式上线后，再将真实 Chrome Web Store 链接补充至仓库根目录 `README.md` 与 `README.en.md`。
