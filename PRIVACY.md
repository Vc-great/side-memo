# SideMemo 隐私政策（Privacy Policy）

> 语言：[简体中文](PRIVACY.md) | [English](PRIVACY.en.md)

**生效日期**：2026-12-21  
**适用产品**：SideMemo Chrome 扩展程序（Manifest V3）  
**开源仓库**：https://github.com/Vc-great/side-memo

SideMemo 是一款**本地优先（Local-first）**的开源 Chrome 侧边栏笔记扩展。本隐私政策严格依据 SideMemo 当前公开源码的实际行为编写，清楚说明您的笔记数据、权限使用以及可选 Dropbox 云端备份的处理方式。

---

## 1. 核心原则与实际行为声明

- **不提供开发者集中托管服务**：SideMemo 开发者不运营任何用于存储、同步或中转用户笔记的后端服务器，开发者无法访问、查看或恢复您的任何笔记内容。
- **零遥测与零广告追踪**：扩展不内置任何统计分析（Analytics）、崩溃上报、行为埋点、广告 SDK 或设备指纹采集逻辑；不收集您的浏览历史、网页内容或搜索记录。
- **零远程代码加载**：所有界面、逻辑与静态资源均随扩展包本地分发，不加载外部脚本、外部字体或 CDN 资源。
- **未连接 Dropbox 时 100% 离线**：默认未连接 Dropbox 时，扩展不会发起任何外部网络请求。如果您已连接 Dropbox 但暂停自动备份，扩展会停止后台自动上传，但您主动触发的手动操作（如立即备份、刷新检查或手动恢复）仍会与 Dropbox 通信，直至您断开连接。

---

## 2. 本地数据存储方式

SideMemo 默认仅将您的数据保存在本机浏览器的 `chrome.storage.local` 存储空间中（命名空间前缀为 `sidememo:v1:`），不会写入 `chrome.storage.sync`：

- **业务数据**：文件夹名称与排序、笔记标题与纯 Markdown 正文、置顶状态、创建/更新时间、回收站软删除记录（`sidememo:v1:folders:*`、`sidememo:v1:notes:*`）。
- **工作区偏好与元数据**：目录展开状态、上次打开的笔记 ID、Schema 版本、导入锁与覆盖导入临时恢复快照（`sidememo:v1:prefs:workspace`、`sidememo:v1:meta:*`）。
- **本地存储说明**：本地数据以明文 JSON 结构保存在 Chrome 浏览器本地存储中，依赖您的操作系统账户与本机浏览器安全机制进行保护。当前版本**未实现**应用层自定义密码加密或端到端加密（E2EE）。

---

## 3. 可选功能：Dropbox 云端备份与恢复

Dropbox 云端备份为**完全可选**功能，默认关闭。仅当您在设置页面（Options）主动点击「连接 Dropbox」后，扩展才会与 Dropbox 官方服务交互。

### 3.1 OAuth 2.0 + PKCE 授权机制

- 授权流程在用户主动触发时按需申请 Chrome 可选权限 `identity`，并调用 `chrome.identity.launchWebAuthFlow` 打开 Dropbox 官方授权页面（`https://www.dropbox.com/oauth2/authorize`）。
- 采用 **OAuth 2.0 Authorization Code + PKCE（S256）** 公开客户端流程，扩展仅使用公开的 Dropbox App Key（`client_id`），不包含任何 `client_secret`。
- 授权成功后，扩展在本机 `chrome.storage.local` 保存 Dropbox 访问令牌（`access_token`）、刷新令牌（`refresh_token`）和 Dropbox 账户 ID（`account_id`，如 Dropbox 返回）。扩展通过 HTTPS 将访问令牌随 Dropbox API 请求发送给 Dropbox，并向 Dropbox 的 OAuth 端点发送刷新令牌以更新访问令牌。这些信息不会发送给开发者，也不会写入 `chrome.storage.sync`、本地 JSON 导出或云端备份，界面和存储诊断也不会明文展示这些信息。

### 3.2 Dropbox App Folder 最小访问范围

- SideMemo 仅申请 Dropbox **App Folder（专属应用目录）** 模式的最小 3 项权限：
  - `files.metadata.read`：读取备份文件元数据与版本修订号（`rev`），用于冲突保护。
  - `files.content.read`：在您主动触发恢复或对账时下载备份文件。
  - `files.content.write`：向专属应用目录上传备份文件（使用 `rev` 条件写入，防止静默覆盖）。
- Dropbox 将授权范围限制在 SideMemo 的专属应用目录，扩展在该目录中只使用 `/sidememo-backup-v1.json` 这一备份路径。

### 3.3 云端备份的数据内容、传输与存储

- **备份文件内容**：`/sidememo-backup-v1.json` 包含备份格式版本（`formatVersion`）、应用标识（`SideMemo`）、本机随机生成的匿名 UUID（`sourceDeviceId`，仅用于多设备覆盖保护）、生成时间戳（`generatedAt`），以及您的目录与笔记数据（含回收站笔记）。不包含 OAuth Token 或浏览器凭据。
- **传输方式**：数据由您的 Chrome 浏览器通过 HTTPS/TLS 直接与 Dropbox 官方 API（`https://api.dropboxapi.com`、`https://content.dropboxapi.com`）通信，不经过任何开发者或第三方中转服务器。
- **存储方式**：备份文件以 UTF-8 JSON 格式保存在您本人的 Dropbox 账户中，其静态存储与访问安全受 [Dropbox 隐私政策](https://www.dropbox.com/privacy) 与您的 Dropbox 账户安全设置约束。当前版本**未提供**额外的客户端内容加密。

---

## 4. Chrome 扩展权限说明

SideMemo 严格遵循最小权限原则，零 `host_permissions`、零 `optional_host_permissions`：

| 权限        | 类型         | 用途说明                                                                             |
| ----------- | ------------ | ------------------------------------------------------------------------------------ |
| `sidePanel` | 默认权限     | 在 Chrome 侧边栏中打开并展示 SideMemo 笔记工作区。                                   |
| `storage`   | 默认权限     | 在本机 `chrome.storage.local` 持久化笔记、目录、工作区偏好及可选云端备份状态。       |
| `identity`  | 按需可选权限 | 仅在用户主动点击「连接 Dropbox」时申请，用于执行 Dropbox OAuth 2.0 + PKCE 授权回调。 |

---

## 5. 断开连接、撤销授权与数据删除

您始终对自己的本地与云端数据拥有完全控制权：

- **断开 Dropbox 连接**：在 SideMemo 设置页点击「断开连接」，扩展会立即清除本机保存的 Dropbox OAuth 会话（`access_token` / `refresh_token`）并停止自动备份。该操作**不会删除**您的本地笔记，也**不会删除** Dropbox 中已保存的 `/sidememo-backup-v1.json`。
- **撤销 Dropbox 授权**：您可随时访问 Dropbox 网页端「设置 → 已连接的应用（Connected apps）」撤销 SideMemo 的访问权限。
- **删除本地数据**：您可以在 SideMemo 内删除笔记并清空回收站，或在 `chrome://extensions/` 卸载 SideMemo 扩展（Chrome 将清除扩展关联的本地存储）。
- **删除云端备份**：您可直接登录 Dropbox，在 Dropbox 为 SideMemo 分配的专属应用目录（当前配置名称为 `side-memo`）中手动删除 `sidememo-backup-v1.json`。

---

## 6. 数据共享与合规承诺

SideMemo 严格遵守 [Chrome Web Store 用户数据政策](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)（包括有限使用要求）：

- 不会出售或出租用户数据。用户主动授权可选云端备份后，数据按第 3 节所述直接传输给 Dropbox，用于授权、备份与恢复。
- 不会将用户数据用于个性化广告、信用评估或与笔记管理无关的用途。
- 除您主动授权连接您自己的 Dropbox 账户外，不向任何外部服务传输用户数据。

---

## 7. 政策更新与联系方式

如后续版本引入新的权限或数据处理方式，本隐私政策将同步更新并标明最新生效日期。

如对本隐私政策或数据安全有任何疑问，请通过 GitHub 仓库提交 Issue：  
https://github.com/Vc-great/side-memo/issues
