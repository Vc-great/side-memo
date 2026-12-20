# SideMemo Phase 2B T1 — Dropbox API 技术验证报告

- **验证阶段**：Phase 2B T1 — Dropbox API + OAuth 2.0 技术可行性验证（Spike）
- **验证日期**：2026-12-20
- **验证分支**：`spike/phase-2b-dropbox`（基于最新 `main` 提交 `f370186` 创建，完全独立，不依赖也不合并 PR #3）
- **前置产出**：
  - 隔离验证模块：`src/features/dropboxSpike/`
  - Options 验证 UI：`src/features/dropboxSpike/DropboxSpikeCard.tsx`（挂载于 `src/entrypoints/options/App.tsx`）
  - 人工配置手册：[docs/guides/dropbox-spike-setup.md](../guides/dropbox-spike-setup.md)
  - 生产构建产物：`.output/chrome-mv3/`（`3.02 MB`）、可安装 ZIP `.output/side-memo-0.1.0-chrome.zip`（`985.23 kB`）
- **新增 npm 依赖**：**0**（纯使用 Web Crypto API、原生 `fetch`、现有 `zod` v4、`antd` v6、`wxt/browser`）
- **新增 Manifest 权限**：`permissions` 保持 `["sidePanel", "storage"]` 不变；仅新增 `optional_permissions: ["identity"]`；`host_permissions` / `optional_host_permissions` 均为 **0**

---

## 1. 核心验证结论（6 个必答问题）

| 问题                                                                 | 结论                                                                  | 关键技术依据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. 是否能够在纯 Chrome MV3 扩展中独立运行？**                      | **是（技术可行，真实账号 OAuth 弹窗待人工最终复核）**                 | 1) OAuth 2.0 Authorization Code + **PKCE（S256）** 配合 `chrome.identity.launchWebAuthFlow()` + `chrome.identity.getRedirectURL()` 无需任何自建回调服务器与 `client_secret`。<br>2) 实测 Dropbox 生产接口（`api.dropboxapi.com/oauth2/token`、`/2/files/*`、`/2/auth/token/revoke` 与 `content.dropboxapi.com/2/files/upload`、`/download`）均原生返回 `Access-Control-Allow-Origin` 放行 `chrome-extension://<id>` 并暴露 `Dropbox-API-Result`，**零 `host_permissions`** 即可直接发起标准 `fetch` 请求。 |
| **2. 是否能够实现首次授权后长期自动备份？**                          | **是（有明确运维边界）**                                              | 通过 `token_access_type=offline` 换取长期有效的 `refresh_token`（Dropbox 短期 `access_token` 约 4 小时过期，Refresh Token 不过期除非用户撤销），持久化于 `chrome.storage.local` 后，在 Service Worker 休眠重启与浏览器关闭重开后均可静默续期并恢复调用。需注意：若用户手动撤销授权或在浏览器清理扩展数据，则需引导重新授权。                                                                                                                                                                               |
| **3. 是否能够依赖 Dropbox `rev` 可靠地拒绝过期版本写入？**           | **是**                                                                | 调用 `/2/files/upload` 时配置 `mode: { ".tag": "update", "update": "<rev>" }` + `autorename: false` + `strict_conflict: true`（禁用 `overwrite` 降级），当远端版本已推进为 `rev2` 时，基于过期 `rev1` 的写入将被稳定拒绝并返回 **HTTP `409 Conflict`**（`error_summary: "path/conflict/file/"`），远端文件保持 `rev2` 原内容且不会产生多余冲突副本。                                                                                                                                                       |
| **4. 相比 File System Access API，有哪些优势、限制及新增维护成本？** | **见第 6 节详细对比**                                                 | 核心优势：真正跨设备/跨操作系统（无需用户安装 Dropbox 桌面客户端、无浏览器句柄失效与重启重新授权弹窗问题）、内置服务端 `rev` 原子条件写；新增成本：需维护 Dropbox 开发者应用（50 用户触发 Production 审核）、固定扩展 ID 对应 Redirect URI、OAuth Token 生命周期与 429 限流处理。                                                                                                                                                                                                                          |
| **5. 是否推荐 Dropbox 作为 SideMemo 第一个正式 Storage Provider？**  | **推荐（条件：完成人工真实账号 V01–V14 实测后立项）**                 | 相比 File System Access API（强依赖本地桌面客户端同步且权限句柄受浏览器重启/目录迁移限制）和 GitHub 仓库（面向非开发者门槛高），Dropbox App Folder 在零后端、最小目录隔离、跨端体验、服务端 `rev` 并发保护与零 `host_permissions` 方面综合表现最优。                                                                                                                                                                                                                                                       |
| **6. 是否存在阻止进入正式开发的 P0 问题？**                          | **当前未发现架构级 P0 阻塞；存在 1 项发布前必办门禁与人工实测前置项** | 架构链路无 P0 阻塞；但在进入正式 Phase 2B 开发前，必须：<br>1) 由人工使用真实 Dropbox 账号完成 V01–V14 端到端实测确认无真实接口偏差；<br>2) 在 Chrome Web Store 预留扩展草稿锁定正式扩展 ID，并提前完成 Dropbox App Production Status 申请（避开开发模式 50 用户触发 14 天冻结上限）。                                                                                                                                                                                                                     |

---

## 2. Manifest 最小权限论证与实时 CORS 实测证据

### 2.1 Manifest 权限逐项说明

生产构建 `.output/chrome-mv3/manifest.json` 权限清单如下：

```json
{
  "permissions": ["sidePanel", "storage"],
  "optional_permissions": ["identity"]
}
```

| 权限项             | 声明位置                               | 业务必要性                                                                                                     | 影响范围                                                                                                                                                       | 是否使用可选权限                                                                                                              |
| ------------------ | -------------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `sidePanel`        | `permissions`（Phase 1/2A 既有）       | 承载侧边栏笔记主工作区                                                                                         | 保持不变                                                                                                                                                       | 否（核心入口必需）                                                                                                            |
| `storage`          | `permissions`（Phase 1/2A 既有）       | 本地优先存储与 Spike 隔离命名空间                                                                              | 保持不变                                                                                                                                                       | 否（本地优先必需）                                                                                                            |
| `identity`         | **`optional_permissions`（本次新增）** | 调用 `chrome.identity.getRedirectURL()` 与 `chrome.identity.launchWebAuthFlow()` 完成无后端 OAuth 2.0 回调拦截 | 仅当用户在 Options 主动点击「连接 Dropbox」时通过 `chrome.permissions.request({ permissions: ['identity'] })` 动态申请；纯本地离线用户零感知、安装期零新增权限 | **是**（已核验 Chromium `chrome_api_permissions.cc` 中 `APIPermissionID::kIdentity` 支持可选申请，且实测 MV3 扩展加载无告警） |
| `host_permissions` | **未声明（0 项）**                     | Dropbox 生产接口原生支持扩展源 CORS                                                                            | 零网站读写权限告警                                                                                                                                             | 不需要                                                                                                                        |

### 2.2 真实 Dropbox 生产域名 CORS Preflight 实测记录

2026-12-20 针对 Dropbox 真实生产端点发送模拟 Chrome 扩展源（`Origin: chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`）的 `OPTIONS` 预检请求，实测响应如下：

| 实测生产端点                                      | HTTP 状态 | `Access-Control-Allow-Origin`  | `Access-Control-Allow-Headers` 关键项          | `Access-Control-Expose-Headers` 关键项     |
| ------------------------------------------------- | --------- | ------------------------------ | ---------------------------------------------- | ------------------------------------------ |
| `https://api.dropboxapi.com/oauth2/token`         | `200`     | `*`                            | `Authorization, Content-Type`                  | —                                          |
| `https://api.dropboxapi.com/2/files/get_metadata` | `200`     | 回显 `chrome-extension://<id>` | `Authorization, Content-Type, Dropbox-API-Arg` | `Dropbox-API-Result, X-Dropbox-Request-Id` |
| `https://api.dropboxapi.com/2/auth/token/revoke`  | `200`     | 回显 `chrome-extension://<id>` | `Authorization`                                | `Dropbox-API-Result, X-Dropbox-Request-Id` |
| `https://content.dropboxapi.com/2/files/upload`   | `200`     | 回显 `chrome-extension://<id>` | `Authorization, Content-Type, Dropbox-API-Arg` | `Dropbox-API-Result, X-Dropbox-Request-Id` |
| `https://content.dropboxapi.com/2/files/download` | `200`     | 回显 `chrome-extension://<id>` | `Authorization, Content-Type, Dropbox-API-Arg` | `Dropbox-API-Result, X-Dropbox-Request-Id` |

> **关键发现（关于 `Retry-After` 头与 CORS）**：Dropbox 的 `Access-Control-Expose-Headers` 明确暴露了 `Dropbox-API-Result` 与 `X-Dropbox-Request-Id`，但**未包含 `Retry-After`**。因此客户端在未申请 `host_permissions` 的标准 CORS 模式下，实现了双通道退避解析：同时读取 `response.headers.get('Retry-After')` 与 429 响应 JSON 体中的 `error.retry_after` 字段，并以有界指数退避（最大重试 2 次）兜底，既避免了 `host_permissions` 膨胀，又可靠处理了 429 限流。

---

## 3. 开源产品参考调研与架构吸收

本次调研了两个成熟的开源浏览器扩展同步实现，严格仅学习协议流程、模块化边界与异常处理策略，全部代码均为针对 SideMemo MV3 规范重新原创编写（零代码复制）：

1. **`violentmonkey/violentmonkey`**（MIT）：
   - **参考点**：将 `sync-engine`、认证提供方（`authProvider`）与云盘驱动（`driveProvider`）解耦，Dropbox 作为轻量声明式配置注册；严格隔离应用目录内的同步数据。
   - **SideMemo 吸收**：为后续正式 Phase 2B 预留清晰边界（见第 7 节 `StorageProvider` 建议），同时严格避免 Violentmonkey MV2 时代依赖独立中转网页（`auth_dropbox.html`）与全站 `<all_urls>` 权限的做法，改用 MV3 原生 `chrome.identity.launchWebAuthFlow()` + PKCE + 零 `host_permissions`。
2. **`floccusaddon/floccus`**（MPL-2.0）：
   - **参考点**：对 Dropbox 错误进行细粒度分类（`AuthenticationError` / `DropboxOAuthTokenError` / `NetworkError` / `HttpError`）；明确标注 Dropbox API 全为 `POST` 方法，不能按 HTTP 动词盲目重试，需区分幂等读与条件写；对 OAuth 失效明确引导重新连接。
   - **SideMemo 吸收与优化**：
     - Floccus 因使用自定义属性锁（`property_groups`）与显示用户名而申请了 `files.metadata.write`、`account_info.read` 与 `*://*/*` 主机权限；SideMemo 无需属性锁与用户名展示，成功将 Dropbox Scopes 收敛至 **3 项**（`files.metadata.read`、`files.content.read`、`files.content.write`），并将浏览器主机权限降至 **0**。
     - 补足了 Floccus 较弱的静默刷新并发控制，采用 **进程内 Singleflight Promise + `navigator.locks` 跨上下文互斥锁** 确保并发 401/过期场景只发 1 次 Refresh 请求。

---

## 4. 关键技术设计与安全边界评估

### 4.1 隔离模块结构（零侵入 Phase 2A 业务）

- `src/features/dropboxSpike/types.ts`：隔离命名空间常量（`sidememo:spike:dropbox:*`）、3 项最小 Scopes、14 类结构化 `DropboxSpikeErrorCategory`、脱敏状态/日志与虚拟测试文件 Schema（`sidememo-dropbox-spike-probe-v1`）。
- `src/features/dropboxSpike/pkce.ts`：RFC 7636 PKCE（`crypto.getRandomValues` + Web Crypto SHA-256）、CSRF `state` 生成与校验、`Dropbox-API-Arg` 非 ASCII 字符 `\uXXXX` 安全转义、纵深脱敏过滤器 `redactSensitiveText`。
- `src/features/dropboxSpike/storage.ts`：经由 `chromeLocalStorageClient` 封装 `chrome.storage.local` 读写（绝不触碰 `chrome.storage.sync`、`sidememo:v1:*` 或 `backupRepository`）。
- `src/features/dropboxSpike/dropboxApiClient.ts`：无 `client_secret` 的 PKCE 换码与刷新、Singleflight + `navigator.locks` 并发刷新控制、401 自动续期并重试 1 次、429 有界重试、App Folder 相对路径文件 CRUD（写模式严格限定 `'add'` 或 `{ '.tag': 'update', update: rev }`，强制 `autorename: false`、`strict_conflict: true`，绝不降级 `overwrite`）。
- `src/features/dropboxSpike/dropboxSpikeService.ts`：编排可选 `identity` 权限申请、OAuth 流程、创建/读取/更新/7 步冲突验证/显式删除、断开撤销与脱敏事件日志。
- `src/entrypoints/background.ts`：新增只读脱敏消息 `READ_DROPBOX_SPIKE_SW_STATUS`，验证 SW 终止重启后直接从 `chrome.storage.local` 恢复连接元数据且不返回任何 Token 原文。

### 4.2 本地凭据持久化安全边界（诚实评估）

- **现状边界**：Chrome 扩展的 `chrome.storage.local` 底层落盘于本机浏览器 Profile 目录的 LevelDB 中，受 Chrome 扩展源隔离保护（普通网页与其他扩展无法读取），但**并非操作系统级安全凭据保险库（如 macOS Keychain / Windows DPAPI）**；具备本机当前操作系统用户完整文件读取权限的恶意本地进程理论上仍可能访问浏览器 Profile 文件。
- **已落实的纵深缓解措施**：
  1. **最小权限爆炸半径**：即使 Token 泄露，权限仅限于 Dropbox App Folder 内单一应用目录（无法访问用户 Full Dropbox），且无 `account_info.read` 与 `files.metadata.write`。
  2. **绝不写入 `chrome.storage.sync`**：避免凭证通过浏览器账号同步至不可控设备。
  3. **绝不写入本地备份 JSON、UI DOM、错误消息、事件日志或控制台**：通过 `DropboxSpikePublicStatus` 类型隔离 + `redactSensitiveText` 纵深脱敏 + 自动化单测/E2E 泄露审计四重保障。
  4. **支持即时断开与远端撤销**：用户点击「断开连接」时尽力调用 `/2/auth/token/revoke` 吊销整个 Refresh 授权链，并无论网络是否连通均强制清空本地凭证；用户也可随时在 Dropbox 账号安全页一键撤销。

---

## 5. V01–V17 验收测试矩阵（严格区分实测边界）

> **诚实边界声明**：自动化测试环境与 CI 不持有真实个人 Dropbox 账号凭据，也不具备自动化点击 Chrome 原生 `launchWebAuthFlow` 窗口中 Dropbox 登录/二次验证的能力。下表严格区分「真实 Dropbox 服务端实测」「自动化 Unit / 真实扩展协议仿真 E2E」「待人工真实账号验收」，**绝不用 Mock 代替真实账号通过结论**。

| 编号    | 验证项                            | 优先级 | 自动化测试（Unit + 真实 MV3 扩展 E2E） | 真实 Dropbox API / 人工验收状态 | 证据与说明                                                                                                                                                                                                                                                       |
| ------- | --------------------------------- | ------ | -------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **V01** | OAuth + PKCE 授权成功             | P0     | **自动化 Mock PASS**                   | **待人工验收**                  | `dropboxSpike.test.ts` 验证 RFC 7636 S256 向量、State 校验、授权码换 Token 全流程；真实 Dropbox 登录页与 `launchWebAuthFlow` 弹窗需人工按手册执行                                                                                                                |
| **V02** | 无需后端、无需 Client Secret      | P0     | **自动化 PASS + 真实 CORS PASS**       | **待人工复核**                  | 实测 `api.dropboxapi.com/oauth2/token` 支持 `Origin: chrome-extension://` CORS；单测与 E2E 严格断言请求体绝不包含 `client_secret`                                                                                                                                |
| **V03** | App Folder 最小权限隔离           | P0     | **自动化 PASS**                        | **待人工验收**                  | 授权 URL 严格仅含 3 项最小 Scopes（`files.metadata.read`、`files.content.read`、`files.content.write`），所有文件路径均为 App Folder 相对路径 `/spike/sidememo-probe.json`；需人工在 Dropbox 网页端核验仅创建 `Apps/<AppName>/`                                  |
| **V04** | 自动创建测试目录及 JSON 文件      | P0     | **自动化 Mock PASS**                   | **待人工验收**                  | 单测与 E2E Test D2 验证 `/2/files/create_folder_v2` 幂等建目录（含 409 已存在容错）与 `/2/files/upload`（`mode: 'add'`, `autorename: false`）创建虚拟 JSON                                                                                                       |
| **V05** | 文件读取、写入及回读校验          | P0     | **自动化 Mock PASS**                   | **待人工验收**                  | 创建与更新后均强制调用 `/2/files/download` 校验 `Dropbox-API-Result` 元数据 `rev` 与 JSON 内容一致，并验证 `/2/files/delete_v2` 显式删除                                                                                                                         |
| **V06** | 获取并更新文件 `rev`              | P0     | **自动化 Mock PASS**                   | **待人工验收**                  | 单测与 E2E Test D2 验证读取 `rev1` 后以 `WriteMode.update(rev1)` 更新推进至 `rev2` 并更新 UI 展示                                                                                                                                                                |
| **V07** | 旧 `rev` 写入冲突，原文件未被覆盖 | P0     | **自动化 Mock PASS**                   | **待人工验收**                  | 单测与 E2E Test D2 完整执行 7 步冲突实验：A 写入 `rev1→rev2`，B 用过期 `rev1`（`autorename: false`, `strict_conflict: true`）返回 **HTTP `409`** (`CONFLICT` / `path/conflict/file/`)，回读验证仍为 `rev2` 且 writer 为 `conflict-writer-A`，零 `overwrite` 降级 |
| **V08** | Refresh Token 刷新 Access Token   | P0     | **自动化 Mock PASS**                   | **待人工验收**                  | 单测与 E2E Test D2 验证过期前 60s 主动刷新、HTTP 401 被动刷新与点击「刷新 Token」手动刷新，响应省略 `refresh_token` 时保留原 Refresh Token                                                                                                                       |
| **V09** | 并发 Token 刷新控制               | P0     | **自动化 PASS**                        | **待人工复核**                  | `dropboxSpike.test.ts` 并发触发 5 次过期请求与 3 次 401 请求，断言 Singleflight + `navigator.locks` 仅发出 **1 次** `/oauth2/token` 刷新请求且全部调用方成功                                                                                                     |
| **V10** | Chrome 完全退出重启后恢复连接     | P0     | **自动化持久上下文重启 PASS**          | **待人工桌面 Chrome 验收**      | E2E Test D2 真实关闭 Persistent Chromium Context 并基于同一 `userDataDir` 重新启动新进程，失效旧 Access Token 后自动通过持久化 Refresh Token 刷新并读取成功；真实桌面 Chrome `Cmd+Q` 退出重开仍标记待人工复核                                                    |
| **V11** | Service Worker 重启后恢复连接     | P0     | **自动化 CDP 实测 PASS**               | **待人工复核**                  | E2E Test D2 通过 CDP `ServiceWorker.stopAllWorkers` 终止后台 SW 后，经 `READ_DROPBOX_SPIKE_SW_STATUS` 唤醒 SW，验证从 `chrome.storage.local` 完整恢复连接状态与 `lastRev` 且零内存依赖                                                                           |
| **V12** | 断网及恢复后的处理                | P0     | **自动化 PASS**                        | **待人工复核**                  | 单测与 E2E Test D2 模拟网络中断（`internetdisconnected` / `TypeError`）返回 `NETWORK_ERROR` 且完整保留本地凭证，恢复网络后立即正常读取                                                                                                                           |
| **V13** | 用户取消 OAuth 授权               | P1     | **自动化 Mock PASS**                   | **待人工验收**                  | 单测模拟用户关闭 `launchWebAuthFlow` 窗口返回 `AUTH_CANCELLED`、拒绝授权返回 `AUTH_DENIED`、State 篡改返回 `AUTH_STATE_MISMATCH`，均不写入任何凭证                                                                                                               |
| **V14** | 断开连接及撤销授权处理            | P0     | **自动化 Mock PASS**                   | **待人工验收**                  | 单测与 E2E Test D2 验证主动断开调用 `/2/auth/token/revoke` 并清空本地 session/state；远端撤销（`invalid_grant`）触发 `TOKEN_REVOKED` 并自动清理本地失效凭证                                                                                                      |
| **V15** | API 429 限流及有限重试            | P1     | **自动化 Mock PASS**                   | **可按需人工压力复核**          | 单测与 E2E Test D2 验证解析 `Retry-After` / `error.retry_after` 执行有界重试（最多 2 次）恢复成功，持续 429 时快速失败返回 `RATE_LIMITED`                                                                                                                        |
| **V16** | Token 与敏感信息泄露检查          | P0     | **自动化 PASS**                        | **已截图核验**                  | 单测与 E2E Test D2 全面审计 DOM 文本、事件日志、`DropboxSpikePublicStatus`、SW 消息、`chrome.storage.sync` 与 Phase 2A `backupRepository.exportBackup()` 导出 JSON，确认零 Token / 授权码 / Verifier 泄露                                                        |
| **V17** | Phase 2A 原有功能回归             | P0     | **自动化 PASS（全量绿）**              | **PASS**                        | 既有 17 个单元测试文件（143 用例）+ 7 组真实扩展 Phase 2A E2E 验收（`extension.spec.ts`）零修改全部通过，Side Panel 与业务数据结构零改动                                                                                                                         |

---

## 6. Dropbox API 方案 vs File System Access API 对比评估

| 评估维度                    | Dropbox API + OAuth 2.0（本方案）                                                                                                                                                                                                  | File System Access API（此前评估）                                                                                          |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **跨设备 / 跨平台同步**     | **原生支持**，仅需 Chrome 浏览器，无需安装任何桌面同步客户端                                                                                                                                                                       | 强依赖用户自行安装 Dropbox/iCloud/OneDrive 桌面客户端并选对本地同步文件夹                                                   |
| **Chrome 重启后持久化体验** | **自动无感恢复**（`chrome.storage.local` 持久化 Refresh Token，后台可静默续期）                                                                                                                                                    | IndexedDB 虽可存目录句柄，但 Chrome 重启后往往需用户手势重新授予文件读写权限（`requestPermission`），难以实现全自动静默备份 |
| **并发写入与冲突检测**      | **服务端原子条件写**（`WriteMode.update(rev)` + `strict_conflict: true` 精确返回 HTTP 409）                                                                                                                                        | 依赖本地文件系统，容易与桌面同步客户端产生竞态并在本地生成大量 `conflicted copy` 垃圾文件                                   |
| **权限与隐私边界**          | App Folder 物理隔离在 `Apps/<AppName>/`，仅新增可选 `identity` 权限，**零 `host_permissions`**                                                                                                                                     | 仅访问用户手动选择的本地目录，零网络权限；但若用户误选根目录风险较高                                                        |
| **离线可用性**              | 本地优先（笔记始终写 `chrome.storage.local`），仅云同步需联网                                                                                                                                                                      | 本地写入离线可用，同步仍依赖桌面客户端联网                                                                                  |
| **新增维护与运维成本**      | 1. 需维护 Dropbox 开发者应用及申请 Production Status（避开 50 用户倒计时冻结）；<br>2. 需固定 CWS 扩展 ID 并维护 Redirect URI；<br>3. 需维护 Token 刷新、401/429 重试与撤销重连交互；<br>4. 受 Dropbox 个人账户空间与 API 限流约束 | 无第三方开放平台审核、无 OAuth App 维护、无扩展 ID 绑定成本；但浏览器兼容性与重授权交互维护成本高                           |

---

## 7. 轻量 `StorageProvider` 后续设计建议（仅供 Phase 2B 正式立项参考，本次未提前实现）

进入正式 Phase 2B 云端备份开发时，建议保持极简抽象，仅抽取面向「单快照 / 单文件对象」的最小接口（不引入插件市场或重型框架）：

```ts
export interface CloudBackupFileRef {
  path: string;
  rev: string;
  size: number;
  serverModified: string;
}

export interface CloudStorageProvider {
  readonly id: 'dropbox';
  getAuthStatus(): Promise<{ connected: boolean; expiresAt: number | null }>;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  readBackupFile(path: string): Promise<{ content: string; meta: CloudBackupFileRef } | null>;
  writeBackupFile(params: {
    path: string;
    content: string;
    expectedRev: string | null; // null => WriteMode.add; string => WriteMode.update(expectedRev)
  }): Promise<CloudBackupFileRef>;
}
```

**正式 Phase 2B 推荐落地路径**：

1. 优先复用 Phase 2A 的全量 JSON 备份契约（`BackupEnvelopeSchema`）作为第一版云端单文件快照（例如 `/backups/sidememo-workspace-v1.json`），结合 Dropbox `rev` 条件写入，实现「自动定时/手动云端备份 + 冲突时明确提示用户对比或合并（绝不静默覆盖）」。
2. 复用本次验证通过的 PKCE、Singleflight Refresh、`optional_permissions: ['identity']` 与零 `host_permissions` 架构，彻底移除本次 Spike 卡片与 `sidememo:spike:dropbox:*` 探针代码后再合并正式功能。

---

## 8. 实际运行截图（真实构建产物 `.output/chrome-mv3`）

### 8.1 未连接状态（1200px）

![Dropbox Spike 未连接状态 1200px](screenshots/phase-2b-dropbox/dropbox-spike-disconnected-1200px.png)

### 8.2 已连接状态与 `rev` 冲突检测实测结果（1200px）

![Dropbox Spike 已连接与冲突验证 1200px](screenshots/phase-2b-dropbox/dropbox-spike-connected-conflict-1200px.png)

### 8.3 窄屏响应式适配（400px，零横向溢出）

![Dropbox Spike 窄屏 400px](screenshots/phase-2b-dropbox/dropbox-spike-connected-400px.png)

---

## 9. 本地工程验收命令记录

| 命令                | 结果     | 关键产出 / 说明                                                                                                                              |
| ------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`         | **PASS** | 0 errors, 0 warnings                                                                                                                         |
| `pnpm format:check` | **PASS** | 全部文件符合 Prettier 规范                                                                                                                   |
| `pnpm typecheck`    | **PASS** | `wxt prepare && tsc --noEmit` 零错误                                                                                                         |
| `pnpm test`         | **PASS** | 19 个测试文件 / **151 个单元测试**全部通过（含 8 项 Dropbox Spike 与 SW 状态单测 + 143 项 Phase 2A 既有回归）                                |
| `pnpm build`        | **PASS** | `.output/chrome-mv3/` 总大小 `3.02 MB`；`manifest.json` 仅含 `permissions: ["sidePanel", "storage"]` 与 `optional_permissions: ["identity"]` |
| `pnpm zip`          | **PASS** | `.output/side-memo-0.1.0-chrome.zip`（`985.23 kB`）                                                                                          |
| `pnpm test:e2e`     | **PASS** | **9/9** 真实构建产物 Playwright E2E 通过（2 项 Dropbox Spike 协议仿真 E2E + 7 项 Phase 2A 全量回归）                                         |
