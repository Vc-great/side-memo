# SideMemo Dropbox 云端备份开发与发布配置指南

本指南明确区分 **普通用户**、**开发者** 与 **项目维护者** 三类角色，说明 SideMemo 如何通过统一的公开 OAuth 2.0 PKCE 应用配置与固定 Chrome Extension ID 实现开箱即用的 Dropbox 云端备份。

---

## 一、三类角色职责边界

| 角色           | 需要做什么                                                                                                                                                                                                     | 不需要做什么                                                                                                                    |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **普通用户**   | 安装 SideMemo 正式扩展 → 打开设置页面 → 点击 **「连接 Dropbox」** → 在 Dropbox 官方页面完成登录与授权即可                                                                                                      | **不需要**注册 Dropbox Developer App、填写 App Key、配置 Redirect URI、创建 `.env.local`、重新构建扩展或安装 Dropbox 桌面客户端 |
| **开发者**     | 如需调试真实 Dropbox 流程，可在本地复制 `.env.example` 为 `.env.local`，通过 `WXT_DROPBOX_APP_KEY` 指定自己的独立测试应用（与正式应用隔离）                                                                    | 不得将 `.env.local`、测试 Token、App Secret 或私钥提交到 Git                                                                    |
| **项目维护者** | 维护官方 SideMemo Dropbox App（Scoped access + App folder）、维护公开配置模块 [publicAppConfig.ts](../../src/features/cloudBackup/publicAppConfig.ts) 与 GitHub Actions Repository Variables，执行正式发布构建 | 严禁在源码、构建配置或 CI 中写入 App Secret、Token 或扩展签名私钥（`.pem`）                                                     |

---

## 二、固定 Chrome Extension ID 方案（4 类分发场景）

SideMemo 采用 **Chrome 官方支持的 CWS 草稿公钥固定方案（方案 A）**，使以下 4 类分发场景共用完全一致的 32 位扩展 ID：

- **官方固定 Extension ID**：`focchnhijoccdbhdfhdngbkaheafbkjh`
- **精确 OAuth Redirect URI**（由 `chrome.identity.getRedirectURL()` 生成，含末尾斜杠）：
  ```text
  https://focchnhijoccdbhdfhdngbkaheafbkjh.chromiumapp.org/
  ```
- **公开公钥来源**：Chrome Web Store Developer Dashboard 草稿 **Package → View public key**（仅 RSA-2048 SPKI 公钥，零私钥），集中维护于 [publicAppConfig.ts](../../src/features/cloudBackup/publicAppConfig.ts) 的 `DEFAULT_EXTENSION_PUBLIC_KEY`。

| 分发场景                                                 | `WXT_DISTRIBUTION_TARGET` | `manifest.key` 处理                                                             | 扩展 ID                            |
| -------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------- | ---------------------------------- |
| 1. 本地开发构建（`pnpm dev` / `pnpm build`）             | `unpacked`（默认）        | 自动注入 `DEFAULT_EXTENSION_PUBLIC_KEY`（可用 `WXT_EXTENSION_PUBLIC_KEY` 覆盖） | `focchnhijoccdbhdfhdngbkaheafbkjh` |
| 2. GitHub Actions 解压验证构建（`ci.yml`）               | `unpacked`                | 自动注入 `DEFAULT_EXTENSION_PUBLIC_KEY`                                         | `focchnhijoccdbhdfhdngbkaheafbkjh` |
| 3. GitHub Releases 开发者模式解压包（`release.yml`）     | `unpacked`                | 自动注入并经 `verify-release-build.mjs` 校验推导 ID 一致性                      | `focchnhijoccdbhdfhdngbkaheafbkjh` |
| 4. Chrome Web Store 正式发布包（`pnpm zip:release:cws`） | `cws`                     | **自动移除 `manifest.key`**（由 CWS 托管私钥签名，满足商店审核要求）            | `focchnhijoccdbhdfhdngbkaheafbkjh` |

> **已有本地数据迁移提醒**：Chrome 按 Extension ID 隔离 `chrome.storage.local`。若此前曾以未固定 `manifest.key` 的方式加载过解压版 SideMemo，切换至固定 ID 版本前请先在旧扩展的 **设置页面 → 本地数据备份 → 导出 JSON 备份**，加载新版后再执行 **导入备份** 即可无损迁移。

---

## 三、Dropbox 官方应用配置要求（项目维护者）

1. 打开 [Dropbox App Console](https://www.dropbox.com/developers/apps) → **Create app**（**必须独立于 Phase 2B T1 Spike 测试应用**）。
2. **Choose an API**：`Scoped access`。
3. **Choose the type of access you need**：`App folder`（仅访问 `Dropbox/Apps/<App Name>/`，**严禁选择 Full Dropbox**）。
4. **Permissions** 标签页仅勾选最小 3 项 Scopes 并点击 **Submit**：
   - `files.metadata.read`
   - `files.content.read`
   - `files.content.write`
5. **Settings** 标签页：
   - **OAuth 2 → Redirect URIs**：精确添加（保留末尾 `/`）：
     ```text
     https://focchnhijoccdbhdfhdngbkaheafbkjh.chromiumapp.org/
     ```
   - **OAuth 2 → Allow public clients (Implicit Grant & PKCE)**：保持 **Allow**。
   - 仅复制公开 **App key**，**严禁使用、复制或提交 App secret**。
6. 将确认后的公开 **App key** 写入 [publicAppConfig.ts](../../src/features/cloudBackup/publicAppConfig.ts) 的 `DEFAULT_DROPBOX_APP_KEY`，或在 GitHub 仓库 **Settings → Secrets and variables → Actions → Variables** 中配置 `WXT_DROPBOX_APP_KEY`。

### Dropbox Development 模式与 Production Status 政策说明

| 阶段                        | 授权用户限制                                                                                                                                                                                   | 适用场景                                                              | 是否当前强制前置条件                                                                      |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Development（开发模式）** | 默认仅限应用所有者；开启 **Enable additional users** 后最多支持 **500** 个独立账号；累计满 **50** 个独立账号后触发 **14 天倒计时**，到期未获批 Production 将冻结新增授权（已授权账号不受影响） | 个人自用、小范围测试、早期内测                                        | **否**（个人自用与早期验证阶段可直接启用）                                                |
| **Production Status**       | 无开发用户上限                                                                                                                                                                                 | 面向公众大规模公开发布（Chrome Web Store / GitHub Releases 公开推广） | 免费申请（App Console → **Apply for production**，通常 1–3 个工作日）；公开推广前申请即可 |

---

## 四、默认 App Key 优先级与本地开发覆盖（开发者）

[dropboxConfig.ts](../../src/features/cloudBackup/dropboxConfig.ts) 按以下严格优先级解析公开 App Key：

1. **环境变量显式覆盖**：`WXT_DROPBOX_APP_KEY`（开发者本地 `.env.local` 或 CI Repository Variables）。
2. **内置官方默认公开 App Key**：[publicAppConfig.ts](../../src/features/cloudBackup/publicAppConfig.ts) 中的 `DEFAULT_DROPBOX_APP_KEY`。

- 默认构建无需 `.env.local` 即可读取内置官方公开 App Key；
- 严禁使用虚构/占位 App Key 绕过配置检查；
- 本地测试独立 Dropbox 应用时，复制 `.env.example` 为 `.env.local` 并填写测试应用的 `WXT_DROPBOX_APP_KEY`（及可选 `WXT_EXTENSION_PUBLIC_KEY`）即可。

---

## 五、CI 验证构建 vs 正式发布构建

| 工作流 / 命令                                                                           | 定位                                                                                                                                                            | 缺少 Dropbox App Key 时的行为                                                                                                                     | 产物                                                                                                                          |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `.github/workflows/ci.yml`（`pnpm build` / `pnpm zip`）                                 | 普通 CI 质量验证与隔离 E2E 测试（不访问真实 Dropbox 数据）                                                                                                      | 允许完成本地隔离测试与 Manifest/ID 校验，产物明确标记为 `sidememo-ci-verify-*`，不作为正式发布包                                                  | `sidememo-ci-verify-chrome-mv3-unpacked`、`sidememo-ci-verify-chrome-mv3-zip`                                                 |
| `.github/workflows/release.yml`（`pnpm zip:release:unpacked` & `pnpm zip:release:cws`） | 可分发正式发布构建（`workflow_dispatch` 仅构建 Artifacts；合法 `vX.Y.Z` Tag 推送自动创建 GitHub Release 草稿，详见 [正式发布与版本管理指南](release-guide.md)） | **立即失败阻断构建**（`WXT_REQUIRE_RELEASE_CONFIG=true` + `scripts/verify-release-build.mjs --require-release`），严禁产出 Dropbox 被禁用的发布包 | `sidememo-release-unpacked-chrome-mv3`、`side-memo-v{version}-unpacked.zip`、`side-memo-v{version}-cws.zip`、`SHA256SUMS.txt` |
