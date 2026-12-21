# SideMemo Phase 2B V1 产品与技术设计文档：Dropbox 云端备份与恢复

- **文档版本**：v1.0
- **阶段范围**：Phase 2B V1（Dropbox 单主设备自动云端备份与手动恢复）
- **开发分支**：`feat/phase-2b-dropbox-backup`
- **前置依据**：Phase 2A 已合入 `main`（PR #2）；Phase 2B T1 Dropbox API + OAuth 2.0 PKCE 技术验证与真实账号验收已通过（PR #4，`spike/phase-2b-dropbox`）

---

## 1. 产品定位与设计原则

Phase 2B V1 为 SideMemo 提供轻量、可靠、本地优先（Local-first）的 **Dropbox 云端备份与恢复** 能力。

### 核心原则

1. **本地优先不变**：`chrome.storage.local` 始终是唯一实时业务主存储。云端断网、限流、授权失效、版本冲突等任何异常，均不得阻塞笔记编辑或本地自动保存。
2. **极简连接体验**：用户只需打开设置 → 点击「连接 Dropbox」→ 在 Dropbox 官方页面完成授权即可自动初始化并开启云端备份；无需选择本地目录、手动创建文件、填写文件路径、安装桌面客户端或填写任何 OAuth 开发参数。
3. **单主设备写入、其他设备手动恢复**：本期明确聚焦安全可靠的单主设备自动备份模式，不做无冲突保障的多设备双向自动同步、不做后台无限轮询、不做 CRDT 或字段级合并。
4. **最小权限与零秘密泄漏**：沿用 T1 已验证的 `permissions: ["sidePanel", "storage"]` 与 `optional_permissions: ["identity"]`，保持零 `host_permissions`、零 `client_secret`、Dropbox App Folder 最小作用域（`files.metadata.read`、`files.content.read`、`files.content.write`）。
5. **严防静默覆盖**：所有更新写入严格使用 Dropbox `WriteMode.update(expectedRev)` + `autorename: false` + `strict_conflict: true`，绝不自动降级为 `overwrite` 或自动生成冲突副本。

### 明确不在本期范围

- Google Drive、OneDrive、iCloud Drive 等其他云服务（含此前 PR #3 File System Access API 方案）。
- 多设备双向自动同步、后台常驻/无限轮询、CRDT、字段级冲突合并、历史版本管理 UI。
- 自建后端、OAuth 回调服务器、Offscreen Document、复杂 Provider 插件框架。

---

## 2. 系统架构与模块边界

### 2.1 模块划分

```text
src/
├── schemas/
│   └── cloudBackup.ts                    # 云端备份信封、状态、会话与异常的独立 Zod v4 契约
├── repositories/
│   ├── cloudBackupKeys.ts                # sidememo:v1:cloud:* 命名空间键定义（与业务备份隔离）
│   └── cloudBackupRepository.ts          # 设备 ID、OAuth 会话、备份状态与本地变更序号持久化边界
├── features/cloudBackup/
│   ├── dropboxConfig.ts                  # 构建期 App Key 与环境区分（不在 UI 暴露开发配置）
│   ├── pkce.ts                           # 复用自 T1：PKCE S256、State、Dropbox-API-Arg 编码与敏感脱敏
│   ├── dropboxApiClient.ts               # 复用自 T1：OAuth 换码、Singleflight Refresh、rev 条件读写与 429 退避
│   ├── identityBridge.ts                 # 复用自 T1：chrome.permissions + chrome.identity.launchWebAuthFlow
│   ├── snapshotUtils.ts                  # 本地业务数据规范化指纹（SHA-256）与云端信封构建/校验
│   ├── cloudBackupCoordinator.ts         # 5 秒防抖、跨页面独占锁、启动对账、冲突保护、恢复与断开协调器
│   ├── DropboxIcon.tsx                   # 内联本地 SVG 图标（零外部资源）
│   ├── CloudBackupCard.tsx               # Options 正式「云端备份」卡片（连接/恢复/冲突/接管/断开）
│   └── CloudBackupCard.module.css        # CSS Modules 响应式样式（320px–1600px）
├── services/
│   └── cloudBackupBridge.ts              # 跨页面草稿刷盘请求与云端备份状态广播（BroadcastChannel + storage.onChanged）
```

### 2.2 数据流概览

```mermaid
flowchart LR
  subgraph Local["本地实时主存储（Local-first）"]
    SP["Side Panel\n(workspaceStore + MarkdownEditor)"]
    Repo["folder / note / backup Repository"]
    Storage[("chrome.storage.local\nsidememo:v1:folders/notes")]
  end

  subgraph Cloud["Phase 2B Dropbox 云端备份"]
    Tracker["变更追踪 + 启动指纹对账"]
    Coord["cloudBackupCoordinator\n(5s 防抖 + WebLock/Storage 独占锁)"]
    API["DropboxApiClient\n(PKCE + Singleflight Refresh + rev 条件写)"]
    OPT["Options CloudBackupCard\n(连接 / 立即备份 / 恢复 / 冲突处理)"]
  end

  Dropbox[("Dropbox App Folder\n/sidememo-backup-v1.json")]

  SP --> Repo --> Storage
  Repo -. "非阻塞标记 pendingChanges" .-> Tracker
  Tracker --> Coord
  OPT <--> Coord
  Coord --> API
  API <--> Dropbox
  OPT -- "恢复备份（复用 workspaceImportSync 独占锁）" --> Repo
```

---

## 3. 存储键隔离与安全边界

所有云端备份状态与凭据隔离在 `sidememo:v1:cloud:` 命名空间下，与业务目录/笔记键物理隔离：

| 存储键                              | 内容                                                                                                                      | 安全边界                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `sidememo:v1:cloud:device-id`       | 本机安装实例稳定 UUID v4                                                                                                  | 仅用于标记云端备份来源设备，不含硬件指纹                               |
| `sidememo:v1:cloud:dropbox:session` | Access Token、Refresh Token、有效期、Scope、`accountId`、`clientId`、`sessionId`                                          | 仅限可信扩展上下文访问；不写入 `storage.sync`、业务备份、诊断日志或 UI |
| `sidememo:v1:cloud:dropbox:state`   | 多维度云端备份状态（连接态、自动备份开关、执行态、待备份标记、变更序号、指纹、最近备份时间、`remoteRev`、归属设备与异常） | 覆盖导入不会清理该键                                                   |
| `sidememo:v1:cloud:backup-lock`     | 跨页面云端备份写入租约锁                                                                                                  | 配合 `navigator.locks` 保证多页面严格串行                              |

---

## 4. 云端备份文件格式

- **固定路径**：`/sidememo-backup-v1.json`（位于 Dropbox 专属应用目录下，即 `Dropbox/Apps/<AppName>/sidememo-backup-v1.json`，不复用 T1 测试路径 `/spike/sidememo-probe.json`）。
- **独立 Zod 严格契约（`CloudBackupEnvelopeSchema`）**：

```json
{
  "formatVersion": 1,
  "app": "SideMemo",
  "sourceDeviceId": "<uuid-v4>",
  "generatedAt": "2026-12-20T14:00:00.000Z",
  "payload": {
    "app": "SideMemo",
    "schemaVersion": 1,
    "exportedAt": "2026-12-20T14:00:00.000Z",
    "folders": [],
    "notes": []
  }
}
```

- **隐私边界声明**：文件采用明文 JSON 存储在用户自有 Dropbox 应用目录中，不包含任何 Token、OAuth 配置、未保存草稿或设备凭据；Options 页面与恢复弹窗均向用户清晰说明该边界。
- **版本分离**：Dropbox `rev` 仅从 API 响应元数据获取并用于条件写入防覆盖，不写入也不充当业务数据版本号；若检测到高于本扩展支持的 `formatVersion`，进入只读异常态并禁止覆盖。

---

## 5. 核心状态机与交互流程

### 5.1 多维度状态模型

云端备份状态明确拆分为 7 个正交维度，禁止以单个布尔值表达：

1. **连接状态**（`connectionStatus`）：`disconnected` | `connected` | `reauth_required`
2. **自动备份开关**（`autoBackupEnabled` + `autoBackupPauseReason`）
3. **当前执行状态**（`executionStatus`）：`idle` | `backing_up` | `restoring`
4. **待备份数据状态**（`pendingChanges`、`localMutationSeq`、`lastBackedUpMutationSeq`、`lastBackedUpFingerprint`）
5. **最近成功备份时间**（`lastBackupAt`）
6. **云端文件版本与归属**（`remoteRev`、`remoteServerModified`、`remoteOwnerDeviceId`、`knownRemoteExisted`）
7. **冲突与异常状态**（`issue`：`conflict` | `reauth_required` | `network_error` | `rate_limited` | `server_error` | `corrupted_remote` | `missing_remote` | `foreign_device` | `account_mismatch` | `unknown_error`）

### 5.2 Side Panel 底部状态映射

- 未连接 Dropbox（`connectionStatus === 'disconnected'`）时：**不展示任何云端状态**，完整维持 Phase 2A 底部状态栏。
- 已配置/连接后，将本地保存态（`本地已保存` / `正在保存...` 等）与云端备份态清晰区分，右侧以紧凑状态标签展示以下 7 种标准文案之一：
  - `待连接`（`reauth_required`）
  - `备份冲突`（`issue.kind === 'conflict'`）
  - `备份中`（`executionStatus === 'backing_up'`）
  - `备份失败`（网络/限流/服务端/文件损坏/文件缺失等错误）
  - `已暂停`（自动备份关闭，含恢复后暂停、其他设备归属暂停、用户手动暂停）
  - `待备份`（存在未备份的本地变更）
  - `已备份`（连接正常、已开启自动备份且已与最新本地快照同步）
- 权限失效、备份失败、冲突与暂停状态均提供一键跳转设置页的处理入口，不弹模态窗打断写作。

### 5.3 首次连接与设备接管

1. OAuth PKCE 授权成功并保存会话后，立即调用 `getMetadata('/sidememo-backup-v1.json')`。
2. **远端不存在**（且未记录该账号此前存在云端备份）：使用 `WriteMode: 'add'` 安全创建首次备份，验证返回的 `rev` 后自动开启 `autoBackupEnabled = true`。
3. **远端已存在**：禁止覆盖。先下载并经 `CloudBackupEnvelopeSchema` + `BackupPayloadSchema` 严格校验：
   - 若远端损坏或为未来版本：暂停自动备份并进入 `corrupted_remote`，禁止覆盖。
   - 若远端有效：保持自动备份暂停，展示云端备份时间、目录/笔记/回收站统计与来源设备提示，引导用户选择「恢复云端备份」或「取消初始化 / 保持暂停」。
   - 若来源设备与本机不同（`sourceDeviceId !== localDeviceId`）：进入 `foreign_device` 只读/可恢复态；仅当用户显式确认原设备已停止写入并点击「将当前设备设为备份主设备」后，再次核验云端 `rev` 并以 `WriteMode.update(expectedRev)` 执行接管写入。

### 5.4 自动备份、对账与并发控制

- **触发源**：笔记新建/编辑保存/移动/置顶/删除/恢复/彻底删除/清空回收站、目录新建/重命名/删除/恢复、以及本地导入完成。
- **变更标记与写入防丢**：本地写入成功后原子递增 `localMutationSeq` 并持久化 `pendingChanges = true`；备份执行前记录 `snapshotMutationSeq`，仅当上传成功且 `latest.localMutationSeq === snapshotMutationSeq` 时才将 `pendingChanges` 置为 `false`；若上传期间产生新编辑，则保留 `pendingChanges = true` 并继续调度下一轮 5 秒防抖。
- **启动一致性对账**：由于 `chrome.storage.local` 不具备跨键 ACID 事务，每次打开 Side Panel 或 Options 时均对当前业务数据计算规范化 SHA-256 指纹并与 `lastBackedUpFingerprint` 比对；若不一致自动补标 `pendingChanges = true`，并在条件满足时自动触发补做备份（覆盖侧边栏关闭重开、Chrome 退出重启、SW 休眠重启场景）。
- **严格串行**：通过进程内队列 + `navigator.locks` + `sidememo:v1:cloud:backup-lock` 租约确保多页面绝不并发上传；同时在外部导入锁活跃或 `executionStatus === 'restoring'` 时禁止自动备份。
- **旧账号请求隔离**：每次新授权生成独立 `sessionId`；备份上传与结果回写前后均校验 `sessionId` 与 `accountId`，断开连接或切换账号后，旧请求绝不会写入新账号或污染新状态。

### 5.5 立即备份与云端恢复

- **立即备份**：先通过跨页面消息请求已打开的 Side Panel 刷盘草稿（若有未保存草稿刷盘失败则中止并提示，防止静默遗漏）；复用同一串行协调器跳过 5 秒防抖，但保留全部权限、归属与 `rev` 校验；自动备份暂停时允许单次手动备份且不自动打开开关。
- **云端恢复**：下载并校验后展示备份时间与数据统计，默认选择「合并恢复」，可选「覆盖恢复」并二次确认；恢复期间暂停全部自动备份并复用 `workspaceImportSync.runExclusiveWorkspaceImport` 与 `backupRepository`（草稿刷盘、跨页面只读锁、覆盖恢复快照与失败回滚机制完全不降级）；恢复成功后**保持自动备份暂停**，等待用户确认后恢复自动备份。

---

## 6. 应用配置区分与发布配置（Phase 2B T2.1）

- **集中公开应用配置（`src/features/cloudBackup/publicAppConfig.ts`）**：
  - 统一维护官方默认 Dropbox 公开 App Key（`DEFAULT_DROPBOX_APP_KEY`，严禁含 `client_secret` 或虚构占位值）与 Chrome Web Store 草稿公开公钥（`DEFAULT_EXTENSION_PUBLIC_KEY`，对应固定 Extension ID `focchnhijoccdbhdfhdngbkaheafbkjh` 与精确 Redirect URI `https://focchnhijoccdbhdfhdngbkaheafbkjh.chromiumapp.org/`）。
  - `dropboxConfig.ts` 按严格优先级解析公开 App Key：`WXT_DROPBOX_APP_KEY`（开发者/CI 覆盖） > `DEFAULT_DROPBOX_APP_KEY`（官方默认）。
- **四类分发场景的 Extension ID 一致性**：
  - 本地开发、CI 验证构建、GitHub Releases 解压分发包（`WXT_DISTRIBUTION_TARGET=unpacked`，默认）均自动注入 `manifest.key`，保证解压加载 ID 与商店版完全一致；
  - Chrome Web Store 上传包（`WXT_DISTRIBUTION_TARGET=cws`）自动剔除 `manifest.key`，由 CWS 托管密钥签名并保持同一 ID。
- **CI 与正式发布门禁分离**：
  - 普通 CI（`.github/workflows/ci.yml`）使用隔离测试配置完成质量验证与 E2E，不访问真实 Dropbox 数据；
  - 正式发布工作流（`.github/workflows/release.yml`）开启 `WXT_REQUIRE_RELEASE_CONFIG=true` 并运行 `scripts/verify-release-build.mjs --require-release`，缺少真实 Dropbox 公开 App Key 或不满足分发 Manifest 规范时直接失败阻断发布，严禁生成 Dropbox 被禁用的发布包。
- **UI 洁净边界**：Options 正式「云端备份」卡片绝不向普通用户暴露 App Key、Redirect URI 或开发者配置操作说明；开发构建缺失配置时的提示仅在未配置状态显示，正式发布构建通过构建门禁确保该提示不会出现。
- 详见三角色操作说明：[Dropbox 开发与发布配置指南](../guides/dropbox-release-setup.md)。
