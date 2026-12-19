# AGENTS.md — SideMemo 开发与协作规范

本文件定义了 SideMemo 仓库的架构边界、编码标准、Chrome Extension 安全约束与开发协作流程。所有人类贡献者与 AI Agent 在提交代码前均须遵守本规范。

---

## 1. 项目架构与模块职责

SideMemo 采用单仓库、按职责分层的 WXT + React + TypeScript 架构，源码根目录为 `src/`（对应 `wxt.config.ts` 中的 `srcDir: 'src'`，路径别名 `@/*` 与 `~/*` 指向 `src/*`）：

- `src/entrypoints/background.ts`：MV3 Background Service Worker。负责配置 `sidePanel.setPanelBehavior`、监听扩展生命周期事件与处理跨入口消息。**严禁在内存中保存需要跨休眠持久化的业务状态。**
- `src/entrypoints/sidepanel/`：侧边栏主界面入口。负责轻量、清晰且具备响应式能力的日常交互 UI，实时适配窄屏（320–479px）、常规（480–767px）到宽屏（768px 及以上，最高验证至 1600px）。
- `src/entrypoints/options/`：独立设置页面（`open_in_tab: true`）。承载配置、数据管理、诊断与后续备份导入导出能力。
- `src/components/`：跨页面复用的展示/交互组件，样式统一使用 CSS Modules（`*.module.css`）。
- `src/repositories/`：本地数据持久化边界。所有对 `chrome.storage` / `browser.storage` 的读写必须通过本层封装，禁止在 UI 组件中散落原始存储调用。
- `src/services/`：跨入口通信与浏览器能力桥接（如 `runtime.sendMessage` 封装）。
- `src/styles/`：全局 CSS reset/CSS 变量与 Ant Design `ThemeConfig` 配置。
- `src/types/`：纯 TypeScript 类型与协议定义。
- 未来按需引入（严禁预先创建空目录与空文件）：`src/features/`、`src/hooks/`、`src/stores/`、`src/schemas/`、`src/utils/`。

## 2. 代码风格与命名规范

- **TypeScript 严格模式**：保持 `strict: true`、`noUncheckedIndexedAccess: true`、`noUnusedLocals: true`、`noUnusedParameters: true`。禁止使用 `any` 绕过类型检查。
- **命名约定**：
  - React 组件与对应 CSS Module：`PascalCase`（如 `StorageProbeCard.tsx`、`StorageProbeCard.module.css`）。
  - 工具、仓储、服务、类型文件：`camelCase`（如 `storageClient.ts`、`runtimeBridge.ts`）。
  - WXT 入口目录遵循 WXT 官方约定（`background.ts`、`sidepanel/`、`options/`）。
- **UI、语言与响应式基础规范**：
  - 使用 Ant Design v6 默认主题算法（`theme.defaultAlgorithm`，不默认启用过度紧凑的 `compactAlgorithm`），统一配置于 `src/styles/theme.ts`，同时作用于 Side Panel 与 Options。
  - **统一字号与控件尺寸**：正文字体默认 `14px`、辅助文字默认 `13px`、卡片标题 `15–16px`、页面标题 `18px`，按钮与输入框默认高度 `32px`。Theme Token 与 CSS Variables / CSS Modules 保持同步，避免在局部样式中重复设置过小字号。
  - **默认简体中文界面**：所有用户可见界面默认使用简体中文，入口 HTML 声明 `lang="zh-CN"`，`ConfigProvider` 配置 `antd/locale/zh_CN`；保留 `SideMemo` 品牌名称及必要的英文技术标识（如 `Phase 1`、`Manifest V3`、`Service Worker`、`sidePanel`、`storage` 等）。Phase 1 不引入国际化框架与多语言切换设置。
  - **响应式布局基础**：使用原生 CSS Grid、Flexbox 与 Media Queries 实现实时宽度适配，不引入额外响应式框架。初始断点为 `320–479px`（窄屏）、`480–767px`（常规）、`768px` 及以上（宽屏）。Side Panel 主内容区域不设 `max-width: 720px` 限制，宽屏下自动扩展并支持多列布局；Options 独立页面保留合理内容最大宽度（`840px`）。
  - 局部样式一律使用 CSS Modules，不引入全局样式污染，确保任意 320px–1600px 宽度下不出现横向溢出。
- **格式化与静态检查**：提交前必须确保 `pnpm lint`、`pnpm format:check`、`pnpm typecheck` 全部通过。

## 3. Chrome Extension（MV3）开发约束

- **遵守 WXT 官方规范**：通过 `src/entrypoints/` 与 `wxt.config.ts` 生成 Manifest，不手写或魔改 `.output/` 产物。
- **Service Worker 生命周期**：
  - 所有事件监听器（`onInstalled`、`onMessage` 等）必须在 `defineBackground(() => { ... })` 顶层同步注册。
  - 异步 `onMessage` 处理必须返回 `true` 并在回调中调用 `sendResponse`。
  - 假设 Service Worker 随时会被 Chrome 休眠或终止，任何状态都必须持久化到 Chrome Storage。
- **零远程代码与零遥测**：严禁加载外部脚本、严禁内置分析/埋点上报、严禁发起未经用户明确触发的外部网络请求。

## 4. 最小权限原则

- Phase 1 仅允许声明 `sidePanel` 与 `storage` 两项权限。
- 禁止声明 `tabs`、`scripting`、`contextMenus`、`<all_urls>` 或多余的 `host_permissions`。
- 任何后续阶段若确需新增 Manifest 权限，**必须先在设计说明/PR 中阐明业务必要性、影响范围与是否可使用 `optional_permissions`，获得人工确认后方可添加**。

## 5. 本地数据安全原则

- **本地优先（Local-first）**：用户数据默认仅存储在本机浏览器存储中。
- **命名空间隔离**：不同模块和测试数据必须使用明确前缀（例如 Phase 1 验证数据限定在 `sidememo:phase1:probe:`），清理逻辑只能删除自身命名空间，绝不能调用无过滤的 `storage.local.clear()` 误删用户数据。
- **防御性读取**：从持久化存储读取的数据必须做运行时结构校验（Phase 1 使用类型守卫，Phase 2 引入 Zod Schema），避免损坏数据导致 UI 崩溃。

## 6. 测试要求

- **单元测试（Vitest）**：
  - 位于 `tests/unit/`，使用 `WxtVitest()` 与 `fakeBrowser`（每次测试前执行 `fakeBrowser.reset()`）。
  - 核心存储边界、数据逻辑与关键 UI 交互必须有单元测试覆盖。
- **E2E 测试（Playwright）**：
  - 位于 `tests/e2e/`，必须加载真实生产构建产物 `.output/chrome-mv3`，禁止用普通 Web 页面 mock 冒充扩展测试。
  - 自动化测试需覆盖 Manifest 权限断言、Service Worker 注册、Side Panel 与 Options 页面渲染、响应式宽度检查以及存储持久化验证。
- **诚实报告边界**：对于自动化环境无法覆盖的 Chrome 浏览器原生交互（如点击 Chrome 原生工具栏图标打开系统级侧边栏容器），必须标记为 `BLOCKED` 并提供清晰的人工验收步骤，**严禁伪造 PASS**。

## 7. Git 与 PR 工作规范

- 所有改动必须在独立功能分支（如 `feat/...`、`fix/...`、`docs/...`）开发，**禁止直接向 `main` 分支推送或直接合并**。
- 提交信息应简洁清晰，按逻辑拆分提交（如 `chore:`、`feat:`、`test:`、`docs:`、`ci:`）。
- PR 合并前须保证 GitHub Actions CI 全绿，并经过人工 Review 确认。

## 8. 工程纪律与范围控制

- **禁止过度设计**：只为当前阶段真实存在的需求编写代码；不为假设的未来场景提前构建抽象框架、空目录或无用占位模块。
- **依赖治理**：新增任何 `dependencies` 或 `devDependencies` 前，必须说明其具体用途、与当前 WXT / React / TypeScript 版本的兼容性，并尽量选用稳定版本，通过 `pnpm-lock.yaml` 锁定。未实际使用的依赖不得提前安装。
- **严格控制任务范围**：严禁擅自扩大当前阶段的任务范围或提前实现下一阶段功能；发现超出范围的改进点应记录在文档或 Issue 中，等待后续阶段排期。
