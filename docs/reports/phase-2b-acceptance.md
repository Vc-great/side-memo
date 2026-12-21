# SideMemo Phase 2B V1 开发验收报告：Dropbox 云端备份与恢复

- **验收阶段**：Phase 2B V1 — Dropbox 云端备份与恢复
- **开发分支**：`feat/phase-2b-dropbox-backup`（基于最新 `main` 创建，未合并 PR #3 / PR #4，零引入 File System Access API）
- **设计文档**：[Phase 2B 产品与技术设计文档](../design/phase-2b-product-design.md)
- **历史技术验证记录**：[Phase 2B T1 Dropbox 技术验证报告](phase-2b-t1-dropbox-spike.md)（原样保留）
- **新增 npm 依赖**：**0**（仅使用 Web Crypto API、原生 `fetch`、既有 `zod` v4、`antd` v6、`wxt/browser`）
- **Manifest 权限边界**：`permissions: ["sidePanel", "storage"]` 保持不变；仅保留 T1 已验证的 `optional_permissions: ["identity"]`；`host_permissions` / `optional_host_permissions` 均为 **0**
- **生产构建产物**：
  - 解压目录：`.output/chrome-mv3/`（总大小 `2.97 MB`）
  - 扩展 ZIP：`.output/side-memo-0.1.0-chrome.zip`（`969.13 kB`）

---

## 1. 测试层级清晰划分（严禁混淆）

本报告严格区分三类验证边界，对自动化环境无法覆盖的真实桌面浏览器与真实 Dropbox 账号交互均如实标记为 **待人工验收**，绝不伪造 PASS：

1. **自动化单元测试（Vitest + `fakeBrowser` + Mock `fetch`）**：验证 PKCE S256、State 校验、Zod 信封与未来版本拒绝、5 秒防抖合并、并发串行与上传中新增编辑不丢、HTTP 409 `rev` 冲突保护、Singleflight Token 刷新、断网/429/5xx 有限重试、启动指纹对账、草稿刷盘失败中止、断开连接与账号切换旧请求隔离。
2. **真实 Chrome MV3 扩展 E2E 测试（Playwright 加载 `.output/chrome-mv3` + 协议级 Dropbox API 仿真）**：在真实 Chromium MV3 扩展运行环境（含真实 `chrome.storage.local`、Service Worker、`BroadcastChannel`、跨重启持久化 `userDataDir`）验证完整工作流、Phase 2A 全量回归、320px–1600px 响应式布局与 Token 零泄露审计。
3. **真实 Dropbox 账号人工验收（真实桌面 Chrome + 真实 Dropbox 官方 OAuth/API）**：覆盖真实 `chrome.identity.launchWebAuthFlow()` 弹窗、Dropbox 官方登录授权页、真实 App Folder 文件读写及真实账号撤销。

---

## 2. 验收项覆盖矩阵（A01–A20）

| 编号 | 测试项                           | 单元测试（Mock）                     | 真实 MV3 E2E（协议仿真）                           | 真实 Dropbox 账号人工验收 | 关键实现与断言依据                                                                                                                |
| ---- | -------------------------------- | ------------------------------------ | -------------------------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| A01  | Dropbox 授权、取消授权及连接恢复 | **PASS**                             | **PASS**（未连接 UI / 最小权限）                   | **待人工验收**            | PKCE S256 + State 校验 + `AUTH_CANCELLED` / `reauth_required` 重连路径                                                            |
| A02  | 首次连接自动初始化备份           | **PASS**                             | **PASS**                                           | **待人工验收**            | `WriteMode: 'add'` 创建 `/sidememo-backup-v1.json`，校验 `rev` 后自动开启自动备份                                                 |
| A03  | 云端已有备份时禁止直接覆盖       | **PASS**                             | **PASS**                                           | **待人工验收**            | 先读取并经 `CloudBackupEnvelopeSchema` 校验，展示预览并暂停自动写入；未来版本/损坏文件严禁覆盖                                    |
| A04  | 5 秒防抖及连续修改合并           | **PASS**                             | **PASS**                                           | **待人工验收**            | 5s 防抖窗口合并高频编辑为单次上传                                                                                                 |
| A05  | 多页面备份请求严格串行           | **PASS**                             | **PASS**                                           | **待人工验收**            | 进程内串行队列 + `navigator.locks` + `sidememo:v1:cloud:backup-lock` 租约                                                         |
| A06  | 写入期间新增修改不丢失           | **PASS**                             | **PASS**                                           | **待人工验收**            | 比较 `localMutationSeq > snapshotMutationSeq`，保留 `pendingChanges = true` 并调度补写                                            |
| A07  | 旧 rev 写入冲突保护              | **PASS**                             | **PASS**                                           | **待人工验收**            | 严格 `WriteMode.update(expectedRev)` + `autorename: false` + `strict_conflict: true`；HTTP 409 停止自动写入，禁止降级 `overwrite` |
| A08  | Token 刷新及并发刷新控制         | **PASS**                             | **PASS**                                           | **待人工验收**            | Singleflight + Web Lock 5 并发仅 1 次刷新请求；401 自动续期；`invalid_grant` 进入 `reauth_required`；零 `client_secret`           |
| A09  | 断网、限流、服务异常与恢复       | **PASS**                             | **PASS**                                           | **待人工验收**            | 断网不阻塞本地保存；HTTP 429 与 5xx 有限重试退避；恢复联网后自动/手动补做                                                         |
| A10  | Side Panel 关闭重开后补做        | **PASS**                             | **PASS**                                           | **待人工验收**            | 规范化 SHA-256 指纹对账 + `reconcileOnStartup` 自动补做待备份变更                                                                 |
| A11  | Chrome 退出重启后补做            | **PASS**                             | **PASS**（真实 `userDataDir` 关闭重启）            | **待人工验收**            | 持久化 `pendingChanges` + 重启后自动刷新过期 Token 并补齐上传                                                                     |
| A12  | 合并恢复与覆盖恢复               | **PASS**                             | **PASS**                                           | **待人工验收**            | 默认合并恢复，支持覆盖恢复二次确认；跨页面自动重载 Side Panel                                                                     |
| A13  | 恢复失败、未保存草稿与回滚保护   | **PASS**                             | **PASS**（Phase 2A + 2B 复用链路）                 | **待人工验收**            | 复用 `workspaceImportSync` 与 `backupRepository` 恢复快照与回滚，草稿刷盘失败中止恢复/备份                                        |
| A14  | 恢复期间禁止自动备份             | **PASS**                             | **PASS**                                           | **待人工验收**            | 恢复前置 `executionStatus = 'restoring'` 并暂停自动备份；恢复成功后保持暂停待人工开启                                             |
| A15  | 暂停、恢复及立即备份             | **PASS**                             | **PASS**                                           | **待人工验收**            | 暂停阻止自动备份；暂停态点击「立即备份」仅执行一次且不自动打开开关，跳过 5s 防抖                                                  |
| A16  | 断开连接不删除任何笔记与云端备份 | **PASS**                             | **PASS**                                           | **待人工验收**            | 明确确认弹窗，撤销 Token（远端失败如实提示），保留全部本地笔记与云端文件                                                          |
| A17  | 账号切换、设备接管及旧请求隔离   | **PASS**                             | **PASS**                                           | **待人工验收**            | `sessionId` + `accountId` 双重守卫隔离旧账号飞行中请求；外设备文件默认只读/可恢复，显式接管前二次校验 `rev`                       |
| A18  | Token 与敏感信息泄露检查         | **PASS**                             | **PASS**                                           | **待人工验收**            | DOM、云端备份 JSON、手动导出、`chrome.storage.sync`、诊断区均零 Access/Refresh Token 暴露，正式卡片不展示 `rev`/HTTP 状态码       |
| A19  | Phase 2A 全量功能回归            | **PASS**（17/17 既有文件，143 用例） | **PASS**（7/7 既有 E2E）                           | **待人工验收**            | 全部本地文件树、编辑器、搜索、回收站、JSON 备份恢复及并发锁定测试全绿                                                             |
| A20  | 320px 至 1600px 响应式 UI 验收   | **PASS**                             | **PASS**（320/400/600/900/1200/1600px 零横向溢出） | **待人工验收**            | Options 云端备份卡片与 Side Panel 状态栏全宽度适配正常                                                                            |

---

## 3. 本地工程验收命令记录

| 命令                | 结果     | 说明                                                                                                               |
| ------------------- | -------- | ------------------------------------------------------------------------------------------------------------------ |
| `pnpm lint`         | **PASS** | 0 errors, 0 warnings                                                                                               |
| `pnpm format:check` | **PASS** | 全部文件符合 Prettier 规范                                                                                         |
| `pnpm typecheck`    | **PASS** | `wxt prepare && tsc --noEmit` 零错误                                                                               |
| `pnpm test`         | **PASS** | **21 个测试文件 / 167 个单元测试**全部通过（含 4 组 Phase 2B 新增单测共 24 用例 + 17 组 Phase 2A 回归共 143 用例） |
| `pnpm build`        | **PASS** | `.output/chrome-mv3/`（`2.97 MB`），已验证正式产物无任何 Spike 入口与测试探针                                      |
| `pnpm zip`          | **PASS** | `.output/side-memo-0.1.0-chrome.zip`（`969.13 kB`）                                                                |
| `pnpm test:e2e`     | **PASS** | **9/9** 真实 Chrome MV3 扩展 Playwright E2E 全部通过（2 项 Phase 2B 协议仿真 E2E + 7 项 Phase 2A 全量回归）        |

---

## 4. 实际 UI 截图（真实构建产物 `.output/chrome-mv3`）

### 4.1 Options 云端备份卡片 — 未连接状态（1200px）

![Options 云端备份未连接 1200px](screenshots/phase-2b/options-cloud-disconnected-1200px.png)

### 4.2 Options 云端备份卡片 — 已连接状态（1200px & 400px）

![Options 云端备份已连接 1200px](screenshots/phase-2b/options-cloud-connected-1200px.png)

![Options 云端备份已连接 400px](screenshots/phase-2b/options-cloud-connected-400px.png)

### 4.3 Options 云端备份 — 版本冲突保护与恢复确认弹窗（1200px）

![Options 云端备份版本冲突 1200px](screenshots/phase-2b/options-cloud-conflict-1200px.png)

![Options 云端备份恢复确认弹窗 1200px](screenshots/phase-2b/options-cloud-restore-modal-1200px.png)

### 4.4 Side Panel 底部状态反馈（1200px 已备份 & 400px 备份冲突）

![Side Panel 已备份状态 1200px](screenshots/phase-2b/sidepanel-cloud-backed-up-1200px.png)

![Side Panel 备份冲突状态 400px](screenshots/phase-2b/sidepanel-cloud-conflict-400px.png)

---

## 5. Phase 2B T2.1 开箱即用与发布配置验收矩阵（R01–R13）

> **诚实状态声明**：Chrome Web Store 草稿公开公钥与固定 Extension ID（`focchnhijoccdbhdfhdngbkaheafbkjh`）已完成配置与真实构建/E2E 验证；因正式 SideMemo Dropbox 应用（需确认与 T1 测试应用区分）的公开 `DROPBOX_APP_KEY` 与 Redirect URI 登记仍待人工完成，未注入真实 App Key 前严格禁止使用虚构值绕过校验，也禁止将当前 CI 构建产物标为正式可用发布包。

| 编号 | 验证内容                                   | 当前状态                                     | 验证依据 / 阻塞说明                                                                                                                                                                     |
| ---- | ------------------------------------------ | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R01  | 默认构建无需手动填写 App Key               | **BLOCKED（待注入正式 App Key）**            | 已完成 `DEFAULT_DROPBOX_APP_KEY` 集中配置机制与单测验证；待填入正式公开 App Key 后即可在默认构建自动生效                                                                                |
| R02  | 默认构建「连接 Dropbox」按钮可用           | **BLOCKED（待注入正式 App Key）**            | 配置注入后 `CloudBackupCard` 自动启用「连接 Dropbox」并隐藏未配置提示；当前未填正式 Key 时按钮按预期保持禁用                                                                            |
| R03  | 环境变量可覆盖默认 App Key                 | **PASS**                                     | `tests/unit/dropboxDistributionConfig.test.ts` 验证 `WXT_DROPBOX_APP_KEY` 优先级高于 `DEFAULT_DROPBOX_APP_KEY`                                                                          |
| R04  | 解压分发构建的 Extension ID 稳定           | **PASS**                                     | `manifest.key` 固定为 CWS 草稿 RSA-2048 SPKI 公钥，`verify:unpacked` 与真实 Chrome MV3 E2E 均实测加载 ID 为 `focchnhijoccdbhdfhdngbkaheafbkjh`；`build:cws` 验证自动剔除 `manifest.key` |
| R05  | OAuth 回调地址与 Dropbox 注册配置精确匹配  | **部分 PASS / 待控制台登记**                 | 代码与 E2E 已锁定精确回调 `https://focchnhijoccdbhdfhdngbkaheafbkjh.chromiumapp.org/`（含末尾 `/`）；待在正式 Dropbox App Console 完成登记                                              |
| R06  | 全新 Chrome Profile 安装后直接授权成功     | **BLOCKED（待人工验收）**                    | 依赖正式 `DROPBOX_APP_KEY` 注入与 Dropbox Console 登记回调后的真实 Chrome Profile 人工授权与截图                                                                                        |
| R07  | 用户无需进入 Dropbox Developer Console     | **BLOCKED（待注入正式 App Key）**            | Options 卡片已验证零 App Key / Redirect URI 输入框；待注入正式 App Key 后随 R06 一并完成端到端人工验收                                                                                  |
| R08  | 不同 Dropbox 用户使用同一 App Key 独立授权 | **待人工验收**                               | 需第二个独立 Dropbox 账号（且在开发模式开启 Development users）完成真实多账号授权验证                                                                                                   |
| R09  | Chrome 重启后 Token 自动恢复               | **PASS（协议仿真 E2E）/ 待真实账号人工验收** | `tests/e2e/cloud-backup.spec.ts` 已在真实 `userDataDir` 退出重启中验证持久化与自动补做；真实 Dropbox Token 恢复待随 R06 人工验证                                                        |
| R10  | 正式发布配置缺失时阻止发布构建             | **PASS**                                     | 实测 `pnpm build:release:unpacked` / `pnpm build:release:cws` 在缺少 App Key 时直接以非零状态码失败阻断                                                                                 |
| R11  | App Secret、Token、签名私钥零泄露          | **PASS**                                     | `wxt.config.ts` 拒绝构建期 App Secret，`verify-release-build.mjs` 全量扫描构建产物零私钥/Secret，单测与 E2E 零 Token 泄露                                                               |
| R12  | 已有笔记及本地数据不丢失                   | **PASS（本地备份已核验）**                   | 人工已确认切换固定 ID 前完成本地 JSON 备份（1 个活跃目录、2 篇活跃笔记，Schema 校验通过）；覆盖/合并恢复与本地存储隔离已全量回归                                                        |
| R13  | Phase 2A、Phase 2B 全量功能回归            | **PASS**                                     | 全量 `lint`、`format:check`、`typecheck`、单元测试与真实 Chrome MV3 E2E 全部通过                                                                                                        |

---

## 6. 正式发布前人工配置清单（当前仅余正式 Dropbox App Key）

详细三角色说明见 [Dropbox 开发与发布配置指南](../guides/dropbox-release-setup.md)。

1. **已完成**：
   - Chrome Web Store 草稿公钥固定方案（方案 A）已落地：固定 Extension ID `focchnhijoccdbhdfhdngbkaheafbkjh`，精确 Redirect URI `https://focchnhijoccdbhdfhdngbkaheafbkjh.chromiumapp.org/`。
   - 切换 Extension ID 前的本地笔记 JSON 备份已完成核验。
2. **待人工完成（唯一剩余阻塞）**：
   - 确认现有 Dropbox `side-memo` 应用是否为 T1 测试应用；若是，请在 [Dropbox App Console](https://www.dropbox.com/developers/apps) 新建独立的正式 **Scoped access + App folder** 应用（仅勾选 `files.metadata.read`、`files.content.read`、`files.content.write`）。
   - 在正式应用的 **Settings → OAuth 2 → Redirect URIs** 精确登记 `https://focchnhijoccdbhdfhdngbkaheafbkjh.chromiumapp.org/`（保留末尾 `/`）。
   - 提供该正式应用的公开 **App key**（严禁提供 App secret），写入 [publicAppConfig.ts](../../src/features/cloudBackup/publicAppConfig.ts) 的 `DEFAULT_DROPBOX_APP_KEY`（并可同步配置至 GitHub Actions Repository Variables `WXT_DROPBOX_APP_KEY`）。
   - **关于 Production Status**：开发模式开启 **Enable additional users** 后最多支持 500 个独立账号（满 50 账号触发 14 天倒计时），当前自用与早期验证阶段**不是**强制前置条件；面向公众大规模发布前再提交免费 Production 审核即可。

---

## 7. 真实 Chrome 环境人工验收步骤（使用独立测试应用）

1. 在 `.env.local` 配置独立测试应用 `WXT_DROPBOX_APP_KEY`，执行 `pnpm build`，在 `chrome://extensions/` 加载 `.output/chrome-mv3/`，确认 Dropbox Console 已登记精确 Redirect URI `https://<扩展ID>.chromiumapp.org/`。
2. **连接与取消授权（A01, A02）**：打开设置页 → 点击「连接 Dropbox」→ 先在 Chrome 权限弹窗允许 `identity`，在 Dropbox 授权页点击关闭/取消，验证保持「未连接」；再次点击「连接 Dropbox」完成登录授权，确认 Dropbox 网页端自动创建 `Apps/<测试应用名>/sidememo-backup-v1.json`，卡片显示「已连接 / 已备份」且自动备份已开启。
3. **自动备份与状态反馈（A04, A15）**：在侧边栏新建并编辑笔记，观察底部先显示「本地已保存 · 待备份」，约 5 秒后变为「本地已保存 · 已备份」；在设置页关闭自动备份开关，再次编辑并点击「立即备份」，验证立即更新云端且开关仍保持关闭。
4. **版本冲突保护（A07）**：在 Dropbox 网页端手工修改（或替换为略微不同的合法 JSON）`sidememo-backup-v1.json` 推进远端 `rev`，再在 SideMemo 编辑并点击「立即备份」，验证弹出「检测到云端备份版本冲突」且远端文件未被覆盖、未生成冲突副本；点击「查看并恢复云端备份」或「用当前本地数据更新云端」完成显式处理。
5. **合并/覆盖恢复与恢复后暂停（A12, A14）**：点击「恢复备份」，验证预览时间与目录/笔记统计，执行默认「合并恢复」，确认恢复后自动备份保持暂停且侧边栏实时刷新。
6. **重启补做与断开连接（A10, A11, A16）**：断网后在侧边栏修改笔记 → 完全退出并重启 Chrome → 恢复联网并打开侧边栏，确认自动补做备份；最后在设置页点击「断开连接」并确认，验证本地笔记与 Dropbox 网页端备份文件均完整保留。
