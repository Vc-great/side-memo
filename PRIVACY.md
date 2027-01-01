# SideMemo 隐私政策（Privacy Policy）

> 语言：[简体中文](PRIVACY.md) | [English](PRIVACY.en.md)

- **最近更新及生效日期**：2027-01-01
- **适用产品**：SideMemo Chrome 扩展程序（Manifest V3）
- **开源仓库**：https://github.com/Vc-great/side-memo

SideMemo 是一款**本地优先（Local-first）**的开源 Chrome 侧边栏笔记扩展。本隐私政策严格依据 SideMemo 当前公开源码的实际行为编写，清楚说明您的笔记数据、权限使用以及可选 Dropbox 云端备份的处理方式。

---

## 1. 核心原则与实际行为声明

- **不提供开发者集中托管服务**：SideMemo 开发者不运营任何用于存储、同步或中转用户笔记的后端服务器，开发者无法访问、查看或恢复您的任何笔记内容。
- **零遥测与零广告追踪**：扩展不内置任何统计分析（Analytics）、崩溃上报、行为埋点、广告 SDK 或设备指纹采集逻辑；不收集您的浏览历史、网页内容或搜索记录。
- **零远程代码加载**：所有界面、逻辑与静态资源均随扩展包本地分发，不加载外部脚本、外部字体或 CDN 资源。
- **本地笔记可离线使用**：未连接 Dropbox 时，本地笔记功能不会发起后台网络请求。主动打开笔记外链或隐私政策链接会访问对应网站。

---

## 2. 本地数据存储方式

SideMemo 默认仅将您的数据保存在本机浏览器的 `chrome.storage.local` 存储空间中（命名空间前缀为 `sidememo:v1:`），不会写入 `chrome.storage.sync`：

- **业务数据**：文件夹名称与排序、笔记标题与纯 Markdown 正文、置顶状态、创建/更新时间、回收站软删除记录（`sidememo:v1:folders:*`、`sidememo:v1:notes:*`）。
- **工作区偏好与元数据**：目录展开状态、上次打开的笔记 ID、Schema 版本、导入锁与覆盖导入临时恢复快照（`sidememo:v1:prefs:workspace`、`sidememo:v1:meta:*`）。
- **本地 Chrome Profile**：笔记、目录、回收站、临时恢复快照和可选的 Dropbox 会话均以可读的 JSON 结构保存在本机，依赖操作系统账户与 Chrome Profile 的安全机制。SideMemo 不提供应用层加密。您主动导出的本地 JSON 文件也为明文。
- **存储限制**：`chrome.storage.local` 默认配额约为 **10 MB**，无跨键 ACID 事务。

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
  - `files.content.read`：连接时检查已有远端备份，或在您手动打开恢复预览时下载备份文件。
  - `files.content.write`：向专属应用目录上传备份文件（使用 `rev` 条件写入，防止静默覆盖）。
- Dropbox 将授权范围限制在 SideMemo 的专属应用目录，扩展在该目录中只使用 `/sidememo-backup-v1.json` 这一备份路径。

### 3.3 连接与暂停自动备份

- **首次初始化且远端无备份**：OAuth 成功后，SideMemo 自动创建并上传首份快照，无额外上传确认。
- **已有远端备份**：SideMemo 先下载并核对备份，初始暂停自动备份。如果同一账户中原有的备份后来缺失，SideMemo 会暂停自动备份并等待您决定如何处理。
- **暂停自动备份后**：不会启动新的自动备份任务，已经开始的任务仍可能上传或重试。您手动发起备份或打开恢复预览时，SideMemo 仍可与 Dropbox 通信。

### 3.4 云端备份的数据内容、传输与存储

- **备份文件内容**：`/sidememo-backup-v1.json` 包含备份格式版本（`formatVersion`）、应用标识（`SideMemo`）、本机随机生成的设备 UUID（`sourceDeviceId`，用于识别备份来源设备并防止多设备覆盖）、生成时间戳（`generatedAt`），以及您的目录与笔记数据（含回收站笔记）。快照不包含 OAuth 凭据、Dropbox 账户 ID 或浏览器凭据。开发者不接收凭据、账户 ID 或备份。
- **传输方式**：数据由您的 Chrome 浏览器通过 HTTPS/TLS 直接与 Dropbox 官方 API（`https://api.dropboxapi.com`、`https://content.dropboxapi.com`）通信，不经过任何开发者或第三方中转服务器。
- **Dropbox 服务端存储**：SideMemo 向您自己的 Dropbox 专属应用目录发送 UTF-8 明文 JSON，未提供客户端端到端加密（E2EE）。Dropbox 使用 AES-256 加密其服务端静态文件。该保护的范围是 Dropbox 服务端文件。本机 Chrome Profile 和 HTTPS 传输的保护如上文所述。文件访问受您的账户安全设置与 Dropbox 政策约束。 [Dropbox 云存储安全说明](https://www.dropbox.com/features/cloud-storage/cloud-security) · [Dropbox 隐私政策](https://www.dropbox.com/privacy)

---

## 4. Chrome 扩展权限说明

SideMemo 严格遵循最小权限原则，零 `host_permissions`、零 `optional_host_permissions`：

| 权限        | 类型         | 用途说明                                                                                    |
| ----------- | ------------ | ------------------------------------------------------------------------------------------- |
| `sidePanel` | 默认权限     | 在 Chrome 侧边栏中打开并展示 SideMemo 笔记工作区。                                          |
| `storage`   | 默认权限     | 在本机 `chrome.storage.local` 持久化笔记、目录、工作区偏好及可选的 Dropbox 会话和备份状态。 |
| `identity`  | 按需可选权限 | 仅在用户主动点击「连接 Dropbox」时申请，用于执行 Dropbox OAuth 2.0 + PKCE 授权回调。        |

---

## 5. 断开连接、撤销授权与数据删除

您始终对自己的本地与云端数据拥有完全控制权：

- **断开 Dropbox 连接**：在 SideMemo 设置页点击「断开连接」，扩展会停止调度新的自动备份并先清除本机 Dropbox OAuth 会话（包含令牌及可选账户 ID），再尽力向 Dropbox 发起令牌撤销请求。您的本地笔记和 Dropbox 中的 `/sidememo-backup-v1.json` 均会保留。
- **撤销 Dropbox 授权**：您可随时访问 Dropbox 网页端「设置 → 已连接的应用（Connected apps）」撤销 SideMemo 的访问权限。
- **删除本地数据**：您可以在 SideMemo 内删除笔记并清空回收站，或在 `chrome://extensions/` 卸载 SideMemo 扩展（Chrome 将清除扩展关联的本地存储）。
- **删除云端备份**：您可直接登录 Dropbox，在 Dropbox 为 SideMemo 分配的专属应用目录（当前配置名称为 `side-memo`）中手动删除 `sidememo-backup-v1.json`。

---

## 6. 数据共享与有限使用承诺

SideMemo 承诺按照 Chrome Web Store 的有限使用要求，仅为本文披露的笔记管理、备份与恢复用途处理用户数据。 [Chrome Web Store 有限使用要求](https://developer.chrome.com/docs/webstore/program-policies/limited-use)

- 不会出售或出租用户数据。用户主动授权可选云端备份后，数据按第 3 节所述直接传输给 Dropbox，用于授权、备份与恢复。
- 不会将用户数据用于个性化广告、信用评估或与笔记管理无关的用途。
- 除您主动授权连接您自己的 Dropbox 账户外，不向任何外部服务传输用户数据。

---

## 7. 政策更新与联系方式

如后续版本引入新的权限或数据处理方式，本隐私政策将同步更新并标明最新生效日期。

如对本隐私政策或数据安全有任何疑问，请通过 GitHub 仓库提交 Issue：  
https://github.com/Vc-great/side-memo/issues
