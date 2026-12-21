# SideMemo 正式发布与版本管理指南

本指南面向项目维护者与高级用户，详细说明 SideMemo 的版本管理规则、日常 CI 与正式发布 CD 的职责边界、GitHub Release 草稿自动化流程、扩展覆盖更新方式以及 Chrome Web Store 手动提审步骤。

---

## 一、日常 CI 与正式发布 CD 的区别

SideMemo 严格区分 **PR 合并验证（CI）**、**手动试构建（`workflow_dispatch`）** 与 **正式版本发布（CD）**，三者互不混淆：

| 维度                 | 日常 CI（`.github/workflows/ci.yml`）                         | 手动构建（`release.yml` + `workflow_dispatch`）               | 正式发布 CD（`release.yml` + `vX.Y.Z` Tag）                                                             |
| -------------------- | ------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| **触发条件**         | `push` / `pull_request` 到 `main`                             | 维护者在 Actions 页面手动触发                                 | 维护者推送合法 SemVer Tag（如 `v0.2.0`）                                                                |
| **版本与历史校验**   | 无 Tag 校验                                                   | 校验 `package.json` 为合法 SemVer                             | 强制校验 Tag 格式、`package.json` 版本、双包 `manifest.version` 一致，且目标提交属于 `origin/main` 历史 |
| **质量门禁**         | Lint + Format + Typecheck + Unit + Build/ZIP + Playwright E2E | Lint + Format + Typecheck + Unit + 双正式构建校验             | Lint + Format + Typecheck + Unit + 双正式构建校验                                                       |
| **正式配置校验**     | 隔离验证构建（不要求正式配置阻断）                            | `WXT_REQUIRE_RELEASE_CONFIG=true` 严格阻断                    | `WXT_REQUIRE_RELEASE_CONFIG=true` 严格阻断                                                              |
| **产物**             | `sidememo-ci-verify-*`（仅验证，不可发布）                    | Actions Artifacts（双正式 ZIP + 解压目录 + `SHA256SUMS.txt`） | Actions Artifacts + **GitHub Release 草稿**（上传双正式 ZIP 与 `SHA256SUMS.txt`）                       |
| **自动创建 Release** | 否                                                            | **否**（默认仅产出 Artifacts）                                | **仅创建/更新草稿**，正式发布必须人工确认                                                               |
| **写权限**           | `contents: read`                                              | 仅 `release-packages` 运行（`contents: read`）                | 仅 `publish-release-draft` Job 拥有 `contents: write`                                                   |

---

## 二、标准发布流程总览

1. 功能开发、PR Review、日常 CI 全绿。
2. 合并功能 PR 至 `main`。
3. 单独创建版本 PR 更新 `package.json` 的 `version`（及 `CHANGELOG.md`），CI 通过后合并至 `main`。
4. 维护者基于 `main` 最新提交创建并推送正式版本 Tag（如 `v0.2.0`）。
5. GitHub Actions（`Release Build`）自动执行校验、正式构建、产物隔离与 `SHA256SUMS.txt` 生成。
6. 校验全部通过后，自动创建 GitHub Release **草稿**，上传 3 个发布文件并生成 Release Notes。
7. 维护者下载验收安装包，确认无误后在 GitHub 页面人工点击 **Publish release** 正式发布。
8. 维护者将 `side-memo-v{version}-cws.zip` 手动上传至 Chrome Web Store Developer Dashboard 提交审核。

---

## 三、维护者操作说明

### 1. 如何确定版本号

SideMemo 采用严格的 **Semantic Versioning 2.0.0（`MAJOR.MINOR.PATCH`）**，以根目录 `package.json` 的 `version` 字段作为唯一版本来源：

- **`PATCH`（如 `0.2.0` → `0.2.1`）**：仅包含向后兼容的问题修复、安全加固或发布打包修正。
- **`MINOR`（如 `0.1.0` → `0.2.0`）**：新增向后兼容的功能特性（例如 Phase 2B Dropbox 云端备份）。
- **`MAJOR`（如 `0.x.y` → `1.0.0`）**：正式进入 1.0 稳定期，或发生破坏性的数据/权限/配置变更。

> 正式发布 Tag 必须严格匹配 `vMAJOR.MINOR.PATCH`（例如 `v0.2.0`），不接受缺少 `v` 前缀、前导零（如 `v0.02.0`）或预发布后缀（如 `v0.2.0-rc.1`）。

### 2. 如何更新版本号

**发布工作流严禁自动修改源码版本号**，版本号更新必须通过独立版本 PR 完成：

```bash
# 1. 同步最新 main
git checkout main
git pull --ff-only origin main

# 2. 创建独立版本分支（例如 release/v0.2.0）
git checkout -b release/v0.2.0

# 3. 修改 package.json 中的 "version" 为目标版本（例如 "0.2.0"）
#    同步整理 CHANGELOG.md 中对应版本的更新记录

# 4. 本地运行基础校验
pnpm lint && pnpm format:check && pnpm typecheck && pnpm test

# 5. 提交并创建 PR 合并至 main
git add package.json CHANGELOG.md
git commit -m "chore(release): bump version to 0.2.0"
git push -u origin release/v0.2.0
```

等待 PR 的 GitHub Actions CI 全绿并合并至 `main` 后，再执行下一步打 Tag。

### 3. 如何创建版本 Tag

必须确保目标提交已经合并到 `origin/main`（非 `main` 历史提交会被发布工作流直接阻断）：

```bash
# 1. 拉取已合并版本 PR 的最新 main
git checkout main
git pull --ff-only origin main

# 2. 核对 package.json 版本与当前 HEAD
node -p "require('./package.json').version"
git log -1 --oneline

# 3. 创建附注标签（Annotated Tag）并推送到远程
git tag -a v0.2.0 -m "Release v0.2.0"
git push origin v0.2.0
```

### 4. 如何检查 Actions 构建结果

推送 Tag 后，打开 GitHub 仓库的 **Actions → Release Build** 查看对应运行记录：

1. 确认 **`Build & Verify Distributable Chrome MV3 Packages`（`release-packages`）** 全绿：
   - `Validate release trigger, SemVer version & main ancestry`：确认 `isTagRelease: true`、版本与 Tag 一致、提交属于 `origin/main` 历史。
   - `Quality gates`：确认 `lint`、`format:check`、`typecheck`、`test` 全部通过。
   - `Build, isolate & verify Chrome Web Store release ZIP`：确认 `side-memo-v{version}-cws.zip` 不含 `manifest.key`、版本号一致、内嵌正式 Dropbox App Key 且零敏感信息泄露。
   - `Build, isolate & verify unpacked developer-mode release package`：确认 `side-memo-v{version}-unpacked.zip` 保留固定 `manifest.key`（Extension ID `focchnhijoccdbhdfhdngbkaheafbkjh`）、版本号一致、内嵌正式 Dropbox App Key。
   - `Generate & verify SHA256SUMS.txt`：确认校验文件生成并通过回检。
2. 确认 **`Create or Update GitHub Release Draft`（`publish-release-draft`）** 全绿：
   - 确认已成功下载 `sidememo-release-assets`、复核 `SHA256SUMS.txt`、并创建或更新对应 Tag 的 **Draft Release**。
3. Actions 页面同时保留以下 Artifacts（30 天），便于排查与验收：
   - `sidememo-release-unpacked-chrome-mv3`
   - `sidememo-release-unpacked-zip`
   - `sidememo-release-cws-zip`
   - `sidememo-release-checksums`
   - `sidememo-release-assets`

### 5. 如何验收并发布 GitHub Release 草稿

1. 打开 GitHub 仓库的 **Releases** 页面，找到状态为 **Draft** 的 `SideMemo v{version}` 草稿。
2. 核对草稿信息：
   - Tag 为预期的 `v{version}`，且目标提交与 `main` 一致；
   - 附件完整包含且仅包含以下 3 个正式文件：
     - `side-memo-v{version}-unpacked.zip`
     - `side-memo-v{version}-cws.zip`
     - `SHA256SUMS.txt`
   - Release Notes 分类清晰、文案准确，必要时可手动润色高亮重点更新。
3. 下载上述 3 个文件至本地临时目录并校验完整性：
   ```bash
   # macOS
   shasum -a 256 -c SHA256SUMS.txt

   # Linux
   sha256sum -c SHA256SUMS.txt
   ```
4. 解压 `side-memo-v{version}-unpacked.zip`，在 `chrome://extensions/` 加载验收：
   - 确认扩展版本号为 `{version}`；
   - 确认扩展 ID 为 `focchnhijoccdbhdfhdngbkaheafbkjh`；
   - 验证侧边栏打开、笔记读写保存、Options 页面与 Dropbox 连接入口正常。
5. 验收全部通过后，回到 GitHub Release 草稿编辑页，人工点击 **Publish release** 正式对外发布。

### 6. 如何使用 GitHub Release 安装包更新扩展并保留本地数据

> **重要提醒**：请始终下载 Release 附件中的 **`side-memo-v{version}-unpacked.zip`**，**切勿**下载 GitHub 自动生成的 `Source code (zip)` 或 `Source code (tar.gz)`（源码包无法直接在 Chrome 中加载）。

由于 `side-memo-v{version}-unpacked.zip` 固定了官方 `manifest.key`（Extension ID 始终为 `focchnhijoccdbhdfhdngbkaheafbkjh`），Chrome 会将新旧版本识别为同一个扩展并保留 `chrome.storage.local` 中的本地笔记：

1. **更新前备份（强烈推荐）**：打开现有 SideMemo 的 **设置页面 → 本地数据备份 → 导出 JSON 备份**，保存一份本地备份文件以防万一。
2. 下载新版本的 `side-memo-v{version}-unpacked.zip`（可选同时下载 `SHA256SUMS.txt` 校验完整性）。
3. 将新 ZIP 解压并**直接覆盖**你原先加载扩展的本地目录（切勿在 `chrome://extensions/` 中先点击“移除/卸载”，卸载会清空 Chrome 本地存储）。
4. 打开 `chrome://extensions/`，在 SideMemo 卡片上点击 **刷新（Reload）** 图标。
5. 核对版本号已更新至新版本、Extension ID 保持 `focchnhijoccdbhdfhdngbkaheafbkjh`，打开侧边栏确认已有笔记完好保留。

> 若此前使用的是未固定 `manifest.key` 的早期非正式开发构建，Extension ID 会发生变化；请先在旧扩展中导出 JSON 备份，加载新版后再导入即可无损迁移。

### 7. 如何上传 CWS ZIP 至 Chrome Web Store

Chrome Web Store 上传当前采用**人工上传提审**（不接入自动化上传 API）：

1. 从已验收的 GitHub Release（或对应 Actions Run 的 `sidememo-release-cws-zip`）下载 `side-memo-v{version}-cws.zip`。
2. 核对 `SHA256SUMS.txt` 校验值无误。
3. 登录 [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)，进入 SideMemo 扩展管理页。
4. 进入 **Package → Upload new package**，上传 `side-memo-v{version}-cws.zip`（该包已自动移除 `manifest.key`，由 CWS 托管私钥签名并保持同一官方 ID `focchnhijoccdbhdfhdngbkaheafbkjh`）。
5. 核对 Store Listing、Privacy practices（声明最小权限 `sidePanel`、`storage` 与可选 `identity`）及版本说明后，点击 **Submit for review** 提交审核。

### 8. 发布失败后的安全重试与处理方式

请严格遵守以下安全规则，**严禁移动、删除或重新创建已推送的版本 Tag，也严禁覆盖已正式发布的 Release**：

- **场景 A：构建或校验阶段失败（未生成 Release 草稿）**
  - 若为偶发网络/Runner 故障：直接在 GitHub Actions 对应 Run 页面点击 **Re-run failed jobs** 安全重试。
  - 若为代码或配置缺陷：在 `main` 上通过新 PR 修复问题，然后**升级新的补丁版本号**（如 `0.2.1`）并推送新 Tag（`v0.2.1`），**不要**删除或强推复用旧 Tag。
- **场景 B：草稿已创建但上传/编辑中断（Release 仍处于 Draft 状态）**
  - 同一 Tag 重复运行 `Release Build` 具备幂等性：`publish-release-draft` 会检测到已存在的 Draft Release，原地更新标题与 Release Notes 并使用 `--clobber` 覆盖刷新 3 个附件，不会产生重复 Release，也不会自动公开发布。
- **场景 C：Release 已经人工点击 Publish 正式发布后发现问题**
  - 发布工作流会自动检测到 `draft: false` 并**硬性阻断**任何覆盖、修改或删除行为。
  - 正确处理方式：通过新 PR 修复问题、将 `package.json` 升级至下一个补丁号（例如 `0.2.1`）、合并至 `main` 后打新 Tag `v0.2.1` 发布。
