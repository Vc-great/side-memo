# AGENTS.md — SideMemo 开发与协作规范

本文件定义了 SideMemo 仓库的架构边界、编码标准、Chrome Extension 安全约束与开发协作流程。所有人类贡献者与 AI Agent 在提交代码前均须遵守本规范。

---

## 1. 项目架构与模块职责

SideMemo 采用单仓库、按职责分层的 WXT + React + TypeScript 架构，源码根目录为 `src/`（对应 `wxt.config.ts` 中的 `srcDir: 'src'`，路径别名 `@/*` 与 `~/*` 指向 `src/*`）：

- `src/entrypoints/background.ts`：MV3 Background Service Worker。负责配置 `sidePanel.setPanelBehavior`、监听扩展生命周期事件与处理跨入口消息。**严禁在内存中保存需要跨休眠持久化的业务状态。**
- `src/entrypoints/sidepanel/`：侧边栏主界面入口。承载笔记工作区主壳（二级文件树 + 懒加载 WYSIWYG Markdown 编辑器 + 自动保存状态栏），实时适配窄屏（320–479px）、常规（480–767px）到宽屏（768px 及以上，最高验证至 1600px）。
- `src/entrypoints/options/`：独立设置页面（`open_in_tab: true`）。承载本地 JSON 备份导出/导入确认流、扩展运行摘要与只读存储诊断信息。
- `src/components/`：跨页面复用的通用展示/交互组件，样式统一使用 CSS Modules（`*.module.css`）。
- `src/features/`：按业务领域组织的独立功能模块，包括 `autosave/`（防抖与单笔记串行写入协调器）、`backup/`（JSON 备份恢复面板）、`cloudBackup/`（Phase 2B Dropbox OAuth PKCE、API 客户端、自动备份协调器与 Options 云端备份 UI）、`editor/`（Milkdown Crepe 编辑器集成、中文词条、精选语言与链接安全校验）、`tree/`（二级文件树、搜索、弹窗与回收站面板）。
- `src/repositories/`：本地数据持久化边界。所有对 `chrome.storage` / `browser.storage` 的读写必须通过本层封装（`storageClient`、`folderRepository`、`noteRepository`、`workspacePrefsRepository`、`backupRepository`、`cloudBackupRepository` 等），禁止在 UI 组件中散落原始存储调用。
- `src/schemas/`：Zod v4 数据契约与运行时校验（如 `src/schemas/notes.ts`、`src/schemas/cloudBackup.ts`），作为持久化实体、本地备份与云端备份信封的单一类型来源。
- `src/services/`：跨入口通信与浏览器能力桥接（如 `runtimeBridge.ts` 的运行时类型守卫、`workspaceImportSync.ts` 的 Options 与 Side Panel 跨页面导入一致性协调、`cloudBackupBridge.ts` 的云端状态监听与跨页面草稿刷盘协调）。
- `src/stores/`：Zustand v5 前端状态管理（如 `workspaceStore.ts`），统一托管活跃数据、草稿缓存、搜索过滤、保存状态与自动保存调度。
- `src/styles/`：全局 CSS reset / CSS 变量与 Ant Design `ThemeConfig` 配置。
- `src/types/`：纯 TypeScript 类型与协议定义。
- `src/utils/`：无副作用或纯浏览器文件/剪贴板辅助工具（如 `exportFile.ts` 的 `.md` / `.json` 本地下载与文件名安全化、`clipboard.ts` 的纯 Markdown 剪贴板写入与异常封装）。
- 未来按需引入（严禁预先创建空目录与空文件）：`src/hooks/`。

## 2. 代码风格与命名规范

- **TypeScript 严格模式**：保持 `strict: true`、`noUncheckedIndexedAccess: true`、`noUnusedLocals: true`、`noUnusedParameters: true`。禁止使用 `any` 绕过类型检查。
- **命名约定**：
  - React 组件与对应 CSS Module：`PascalCase`（如 `MarkdownEditor.tsx`、`MarkdownEditor.module.css`、`BackupPanel.tsx`）。
  - 工具、仓储、服务、Store、Schema、类型文件：`camelCase`（如 `storageClient.ts`、`workspaceStore.ts`、`notes.ts`、`linkSecurity.ts`）。
  - WXT 入口目录遵循 WXT 官方约定（`background.ts`、`sidepanel/`、`options/`）。
- **UI、语言与响应式基础规范**：
  - 使用 Ant Design v6 默认主题算法（`theme.defaultAlgorithm`，不默认启用过度紧凑的 `compactAlgorithm`），统一配置于 `src/styles/theme.ts`，同时作用于 Side Panel 与 Options。
  - **统一字号与控件尺寸**：UI 正文字体默认 `14px`、编辑器正文字体 `15–16px`（当前通过 `--crepe-base-font-size: 15px` 与行高 `1.7` 控制阅读写作舒适度）、辅助文字默认 `13px`、卡片标题 `15–16px`、页面标题 `18px`，按钮与输入框默认高度 `32px`。Theme Token 与 CSS Variables / CSS Modules 保持同步，避免在局部样式中重复设置过小字号。
  - **默认跟随浏览器语言的双语界面**：界面支持简体中文（`zh_CN`）与英文（`en`），默认跟随浏览器 UI 语言，未支持语言（含繁体中文）回退英文（`default_locale: "en"`）；当前阶段暂不做应用内手动切换语言设置，不引入第三语言。使用 `@wxt-dev/i18n`，词条位于 `src/locales/`，共享工具位于 `src/i18n/`；入口通过 `applyDocumentLocale` 设置 `<html lang>`（`zh-CN` / `en`）与标题，`ConfigProvider` 通过 `getAntdLocale()` 选择 `antd/locale/zh_CN` 或 `antd/locale/en_US`，编辑器悬浮工具栏与代码块提示需提供对应语言词条；错误码/分类字段保持稳定，展示文案由 UI 层本地化；保留 `SideMemo` 品牌名称及必要的英文技术标识（如 `Manifest V3`、`Service Worker`、`Markdown`、`JSON`、`sidePanel`、`storage` 等）。详见 `docs/design/phase-2c-i18n-architecture.md`。
  - **高频操作一级入口、图标化工具栏与 Tooltip 规范**：
    - Side Panel 高频工具栏与行级快捷操作（设置、返回、更多、新建笔记、新建目录、回收站、目录快捷新建、笔记一键复制）采用无文字图标按钮，统一配备 Ant Design `Tooltip`、`aria-label` 与明确的 `:focus-visible` 键盘焦点反馈。
    - 图标视觉尺寸统一控制在 `16–18px`，交互点击热区保持 `28–32px`（顶栏与工具栏图标 `32×32px`，紧凑文件树行内图标 `28×28px`）。
    - 主要高频操作必须一级直接可见（目录行右侧直接提供快捷新建笔记图标、笔记行/搜索结果右侧及编辑器顶部直接提供一键复制图标，且树/搜索复制不切换当前编辑笔记），低频操作（重命名、移动、置顶、源码切换、导出、删除）收口至“更多”菜单。
    - 文件夹与根目录笔记以统一紧凑文件树组织，不堆砌大面积文字工具按钮与冗余分组标题；删除确认、覆盖导入确认、异常重试等关键风险或恢复动作必须保留明确本地化文字按钮。
  - **响应式布局与 CSS 断点切换**：使用原生 CSS Grid、Flexbox 与 Media Queries 实现实时宽度适配，不引入额外响应式框架。断点为 `320–479px`（窄屏）、`480–767px`（常规）、`768px` 及以上（宽屏）。窄屏/常规编辑态（`< 768px`）将返回、目录信息、复制与更多操作合并至单行紧凑导航栏（隐藏外层顶栏），避免双层顶栏挤占写作空间；Side Panel 主内容区域不设 `max-width: 720px` 限制，宽屏下自动扩展为左右双栏工作区；Options 独立页面保留合理内容最大宽度（`840px`）。**严禁因视口跨越 `768px` 断点而条件卸载并重建编辑器子树**——文件树与编辑器必须保持稳定 DOM 挂载结构，仅通过 CSS 媒体查询与状态属性（如 `data-mobile-pane`）控制显隐与分栏排布，确保拖拽调整侧边栏宽度时编辑器实例不重建、草稿不丢失。
  - 局部样式一律使用 CSS Modules，不引入全局样式污染，确保任意 320px–1600px 宽度下不出现横向溢出。
- **格式化与静态检查**：提交前必须确保 `pnpm lint`、`pnpm format:check`、`pnpm typecheck` 全部通过。

## 3. Chrome Extension（MV3）开发约束

- **遵守 WXT 官方规范**：通过 `src/entrypoints/` 与 `wxt.config.ts` 生成 Manifest，不手写或魔改 `.output/` 产物。
- **Service Worker 生命周期**：
  - 所有事件监听器（`onInstalled`、`onMessage` 等）必须在 `defineBackground(() => { ... })` 顶层同步注册。
  - 异步 `onMessage` 处理必须返回 `true` 并在回调中调用 `sendResponse`。
  - 假设 Service Worker 随时会被 Chrome 休眠或终止，任何状态都必须持久化到 Chrome Storage。
- **零远程代码与零遥测**：严禁加载外部脚本、外部字体或 CDN 资源，严禁内置分析/埋点上报，严禁发起未经用户明确触发的外部网络请求。

## 4. 最小权限原则

- Phase 1 与 Phase 2A 默认仅声明 `sidePanel` 与 `storage` 两项权限；Phase 2B V1 沿用默认权限不变，并仅新增经过 T1 验证的 `optional_permissions: ["identity"]`（仅在用户主动连接 Dropbox 时按需申请），保持零 `host_permissions` 与零 `optional_host_permissions`。
- 禁止声明 `tabs`、`scripting`、`contextMenus`、`<all_urls>` 或多余的 `host_permissions`；Dropbox 权限严格限定于 App Folder 最小 3 项 Scope（`files.metadata.read`、`files.content.read`、`files.content.write`），严禁扩大至 Full Dropbox。
- 任何后续阶段（如 Phase 4 网页收藏）若确需新增 Manifest 权限，**必须先在设计说明/PR 中阐明业务必要性、影响范围与是否可使用 `optional_permissions`，获得人工确认后方可添加**。

## 5. 本地数据安全原则

- **本地优先（Local-first）**：用户数据默认仅存储在本机浏览器存储中，完全支持离线使用。
- **命名空间隔离与前缀白名单**：
  - 正式业务命名空间统一位于 `sidememo:v1:` 下并按实体独立分键：`sidememo:v1:folders:<uuid>`、`sidememo:v1:notes:<uuid>`、`sidememo:v1:meta:schema`、`sidememo:v1:prefs:workspace`；Phase 2B 云端备份状态与凭据隔离在 `sidememo:v1:cloud:*` 下（`device-id`、`dropbox:session`、`dropbox:state`、`backup-lock`），严禁写入 `chrome.storage.sync`、业务备份 JSON、诊断日志或界面展示。
  - Dropbox 云端更新必须使用 `WriteMode.update(expectedRev)` + `autorename: false` + `strict_conflict: true`，严禁自动降级为 `overwrite`、严禁静默覆盖已有云端文件或未来版本文件，严禁在客户端代码中出现 `client_secret`。
  - Phase 1 诊断探针隔离在 `sidememo:phase1:probe:`，与业务数据物理隔离。
  - 所有清理逻辑必须通过 `StorageClient.clearByPrefix` 的严格前缀白名单执行，绝不能调用无过滤的 `storage.local.clear()` 误删用户数据。
- **防御性读取与严格 Schema 校验**：所有业务实体与导入备份均使用 Zod v4（`src/schemas/notes.ts`）做运行时结构校验（含严格禁止文件夹 `parentId` 嵌套）；读取单条损坏记录时记录告警并安全跳过，避免破坏整个工作区渲染。
- **语法保真与仅脏保存**：编辑器以纯 Markdown 文本作为唯一持久化源并开启 `preserveSource: true`；仅在用户实际修改产生 dirty 状态时触发防抖与串行落盘，单纯浏览或切换笔记绝不无意义回写覆盖原始内容与修订号。
- **覆盖导入持久化恢复快照与回滚边界**：`backupRepository.importBackup` 执行覆盖导入（`replace`）时**严禁先清空原数据再写入新数据**；必须先将当前受管目录/笔记持久化写入恢复快照（`sidememo:v1:meta:replace-recovery`，快照创建失败时禁止执行覆盖导入），再先写新记录、再清理过时旧键，并通过键序无关的深度一致性校验后才清理恢复快照。写入、清理或页面异常中断后支持通过持久化恢复快照自动/手动还原或导出原数据快照 JSON；自动回滚失败时严禁删除恢复快照。须如实声明 `chrome.storage.local` 无跨键 ACID 事务且默认配额约 10 MB 的底层限制，不得作出超出实际保障能力的“绝对零丢失”承诺，建议用户覆盖导入前先导出本地 JSON 备份。
- **跨页面独占导入与统一写入隔离**：Options 执行导入或快照恢复时，必须通过 `workspaceImportSync.runExclusiveWorkspaceImport` 获取跨页面独占锁（`navigator.locks` + `sidememo:v1:meta:import-lock` 租约心跳），阻止多 Options 页面并发导入；通过 `BroadcastChannel` 与 `storage.onChanged` 等待**所有已打开的 Side Panel 实例**完成草稿刷盘与锁定（任一实例刷盘失败即中止导入）。导入期间在 `workspaceStore` 层通过 `WorkspaceWriteLockedError` 统一拦截所有数据写入，并真正将 Markdown WYSIWYG（`crepe.setReadonly(true)`）、源码模式与标题输入置为只读；严禁仅因固定 15 秒超时而提前解锁仍在运行中的导入任务；导入完成后须成功重新加载最新数据方可解锁，重载失败时保持只读锁定并提供显式“重新加载工作区”恢复操作，全程零新增 Manifest 权限。
- **草稿保护与删除失败保底**：`workspaceStore` 在执行删除笔记、删除目录、快速切换、重命名、移动、置顶等操作前必须检查 `flushNote` / `flushActiveNote` 返回值；自动保存失败时抛出 `UnsavedDraftError` 阻止静默丢弃草稿，并要求用户通过明确文字确认弹窗选择保留或放弃修改。`deleteNote` / `deleteFolder` 必须在底层存储删除成功后才清理对应草稿与自动保存协调器状态，删除失败时须完整保留草稿与重试保存能力。
- **安全外链白名单**：点击笔记内链接必须经过 `src/features/editor/linkSecurity.ts` 校验，仅允许 `http:`、`https:`、`mailto:` 协议并以 `noopener,noreferrer` 在新标签页打开，拦截 `javascript:`、`data:`、`vbscript:`、`file:` 等危险协议。

## 6. 测试要求

- **单元测试（Vitest）**：
  - 位于 `tests/unit/`，使用 `WxtVitest()` 与 `fakeBrowser`（每次测试前执行 `fakeBrowser.reset()`）。
  - 核心存储边界、Schema 校验、自动保存协调器、状态管理、安全工具与关键 UI 交互必须有单元测试覆盖。
- **E2E 测试（Playwright）**：
  - 位于 `tests/e2e/`，必须加载真实生产构建产物 `.output/chrome-mv3`，禁止用普通 Web 页面 mock 冒充扩展测试。
  - 自动化测试需覆盖 Manifest 权限断言、Service Worker 注册、二级文件树与编辑器核心流程、自动保存与跨重载/SW 重启持久化、备份导出导入、响应式宽度与连续拖拽缩放检查、零外部网络请求审计。
- **浏览器验证与工具选择**：
  - 根据变更影响范围、验证目标及当前环境，自主选择可靠的验证方式；涉及 Chrome 原生工具栏、系统级侧边栏、扩展权限或操作系统原生交互的变更，应考虑与风险相匹配的真实环境验收，不以页面级验证替代原生交互验证。
  - 可重复的功能验证优先复用既有 Playwright E2E 用例；页面调试、Console、Network 与性能诊断可优先考虑 Chrome DevTools MCP，原生界面交互可考虑 Computer Use。上述工具仅为推荐选项，允许自主选择、组合或替换同等能力的工具，不得绕过权限或审批边界。
  - 验收报告应区分静态检查、自动化测试、真实桌面实测与未验证事项，并提供相应的测试记录或其他可核验的证据。
- **诚实报告边界**：对于自动化环境无法覆盖的真实桌面浏览器或操作系统原生交互（如点击 Chrome 原生工具栏图标打开系统级侧边栏容器、真实操作系统物理中文输入法候选窗与打字手感），必须如实标记为 `BLOCKED` 或 `待人工验收` 并提供清晰的人工验收步骤，**严禁伪造 PASS**。

## 7. Git、PR 与正式发布规范

- 所有改动必须在独立功能分支（如 `feat/...`、`fix/...`、`docs/...`、`release/...`）开发，**禁止直接向 `main` 分支推送或直接合并**。
- 提交信息应简洁清晰，按逻辑拆分提交（如 `chore:`、`feat:`、`test:`、`docs:`、`ci:`）。
- PR 合并前须保证 GitHub Actions CI（`.github/workflows/ci.yml`）全绿，并经过人工 Review 确认。
- **版本管理与正式发布（CD）**：
  - 采用严格 SemVer（`MAJOR.MINOR.PATCH`），以 `package.json` 的 `version` 为唯一版本来源；严禁发布工作流自动修改源码版本号，版本升级必须通过独立版本 PR 合并至 `main` 后再由维护者打附注 Tag（`vX.Y.Z`）。
  - 严格区分日常 CI（`ci.yml`）、手动构建（`release.yml` + `workflow_dispatch`，仅生成 Artifacts 不创建 Release）与正式发布 CD（`release.yml` + 合法 `vX.Y.Z` Tag）。
  - 正式发布必须验证 Tag 格式、`package.json` 版本、unpacked/CWS 双产物 `manifest.version` 完全一致，且目标提交属于 `origin/main` 历史；两种 ZIP（`side-memo-v{version}-unpacked.zip` 与 `side-memo-v{version}-cws.zip`）必须独立清理构建并生成校验 `SHA256SUMS.txt`。
  - `.github/workflows/release.yml` 遵循最小权限原则，仅在所有质量门禁与构建校验通过后的 `publish-release-draft` Job 授予 `contents: write`，且**仅自动创建/幂等更新 GitHub Release 草稿**，正式对外发布与 Chrome Web Store 提审均由维护者人工确认执行；严禁覆盖已发布的 Release，严禁自动移动、删除或重建已有版本 Tag。完整步骤见 `docs/guides/release-guide.md`。
- **统一品牌资源与上架素材规范**：
  - `assets/brand/sidememo-logo.svg` 是 SideMemo 唯一的品牌 Logo 设计源文件。更新品牌图标时仅修改该 SVG 并执行 `pnpm icons:generate`，统一衍生 `public/icon/{16,24,32,48,128}.png`、`public/favicon.svg` 与 `store/chrome-web-store/icons/store-icon-128.png`；`BrandMark.tsx` 与 `README.md` 直接引用该 SVG，严禁独立手改派生 PNG。
  - `wxt.config.ts` 必须同时显式声明 `manifest.icons`（`16/24/32/48/128`）、`action.default_icon`（`16/24/32`）与 `minimum_chrome_version`，且 `sidepanel/index.html` 与 `options/index.html` 必须显式声明 Favicon；发布构建门禁（`scripts/verify-release-build.mjs`）会自动校验解压产物与 ZIP 中的图标存在性、PNG CRC/IDAT 可解码性、实际像素尺寸及与规范品牌资源的一致性，失败即阻断构建。
  - Chrome Web Store 上架素材统一存放在 `store/chrome-web-store/`，与 `docs/reports/screenshots/` 中的开发阶段验收截图保持物理分离；所有隐私声明（`PRIVACY.md`、`store/chrome-web-store/listing-zh-CN.md`、Options 入口）必须严格忠于真实代码行为，严禁虚构未实现的加密或商店链接。

## 8. 工程纪律与范围控制

- **禁止过度设计**：只为当前阶段真实存在的需求编写代码；不为假设的未来场景提前构建抽象框架、空目录或无用占位模块。
- **依赖治理**：新增任何 `dependencies` 或 `devDependencies` 前，必须说明其具体用途、与当前 WXT / React / TypeScript 版本的兼容性，并尽量选用稳定版本，通过 `pnpm-lock.yaml` 锁定。未实际使用的依赖不得提前安装。
- **严格控制任务范围**：严禁擅自扩大当前阶段的任务范围或提前实现下一阶段功能；发现超出范围的改进点应记录在文档或 Issue 中，等待后续阶段排期。
