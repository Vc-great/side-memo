# SideMemo Phase 1 验收报告

- **阶段**：Phase 1 — 工程初始化与技术验证
- **验收日期**：2026-12-19
- **开发分支**：`feat/phase-1-init`（基于 `main` 提交 `d634b55`，未直接合并至 `main`）
- **Pull Request**：https://github.com/Vc-great/side-memo/pull/1
- **GitHub Actions CI 运行记录**：https://github.com/Vc-great/side-memo/actions/runs/50491271150（`success`，耗时 `52s`，对应 R06–R08 提交 `8231360`，双 Artifact 均实测上传：`sidememo-chrome-mv3-build` `247,215 bytes`、`sidememo-chrome-mv3-zip` `245,938 bytes`）
- **本地验证环境**：macOS（Apple Silicon）、Node.js `v24.20.0`、pnpm `10.33.0`、Chrome for Testing（Chromium `1228`）
- **CI 验证环境**：GitHub Actions `ubuntu-latest`、Node.js `22`（`v22.24.0`）、pnpm `10.33.0`、Playwright Chromium

---

## 1. 验收标准逐项结果（A01–A16）

| 编号 | 验收项                         | 状态                     | 执行方式与可复核证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---- | ------------------------------ | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A01  | 依赖安装                       | **PASS**                 | 执行 `pnpm install`（本地）与 `pnpm install --frozen-lockfile`（CI）均成功退出（exit code 0），自动执行 `postinstall` (`wxt prepare`) 生成 `.wxt/` 类型声明并锁定 `pnpm-lock.yaml`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| A02  | 开发环境                       | **PASS**                 | 执行 `pnpm dev --port 3173`，成功输出 `Started dev server @ http://localhost:3173` 与 `Built extension in 304 ms`（生成 `.output/chrome-mv3-dev/`，含 `manifest.json`、`background.js`、`sidepanel.html`、`options.html`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| A03  | 扩展安装                       | **PASS**                 | Playwright 使用 `--load-extension=.output/chrome-mv3` 加载真实生产构建产物，在本地（macOS Chrome for Testing）与 CI（Linux Playwright Chromium）中均成功加载并分配 `chrome-extension://<id>`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| A04  | Side Panel（点击扩展图标打开） | **PASS**（人工验收通过） | **人工验收结果**：用户已在真实 Chrome 浏览器中手动加载安装扩展，实测点击扩展图标可正常打开 Chrome 原生 Side Panel 侧边栏，**A04 人工验收通过**。<br>**自动化前置证据**：① 生成的 `manifest.json` 正确包含 `"action": { "default_title": "打开 SideMemo" }` 与 `"side_panel": { "default_path": "sidepanel.html" }`；② E2E 测试在真实 Background Service Worker 上下文中调用 `chrome.sidePanel.getPanelBehavior()` 断言 `openPanelOnActionClick === true` 通过；③ E2E 加载 `chrome-extension://<id>/sidepanel.html` 在 320/400/600/900/1200/1600px 六档宽度下渲染正常、无报错、无横向溢出且单双列响应式布局切换符合预期。<br>**说明**：用户未对存储 CRUD 等功能执行人工测试，相关项（A05/A06/A08 等）以既有自动化单测与 E2E 测试结果为准。 |
| A05  | Options                        | **PASS**                 | E2E 测试断言 `manifest.json` 中 `options_ui.page === "options.html"` 且 `options_ui.open_in_tab === true`，加载 `chrome-extension://<id>/options.html` 页面验证简体中文界面（`lang="zh-CN"`）、统一字号与 32px 按钮高度、6 档宽度无横向溢出且内容最大宽度保持 `840px`，`pageerror` 为空；单元测试（`OptionsApp.test.tsx` 2 项）额外验证初始化与手动刷新读取存储失败时无未处理 Promise Rejection，且展示中文错误 Alert 提示并在恢复后自动清除。                                                                                                                                                                                                                                                                                            |
| A06  | Background                     | **PASS**                 | E2E 测试等待并获取真实 MV3 Service Worker (`background.js`)，确认其成功注册、`openPanelOnActionClick === true`，并正确响应来自 Side Panel 的 `PING_BACKGROUND` 与 `READ_STORAGE_PROBE` 消息；`runtimeBridge.ts` 已补齐纯 TypeScript 运行时类型守卫校验（未引入 Zod），并通过 `runtimeBridge.test.ts` 26 项单元测试覆盖有效、错误与畸形响应。                                                                                                                                                                                                                                                                                                                                                                                              |
| A07  | Ant Design                     | **PASS**                 | 接入 Ant Design `6.7.4` + `@ant-design/icons 6.3.4`，采用默认主题算法（`theme.defaultAlgorithm`）与 `antd/locale/zh_CN` 语言包，统一正文 `14px`、辅助文字 `13px`、卡片标题 `15–16px`、页面标题 `18px` 及按钮/输入框 `32px` 高度；Side Panel 移除 `max-width: 720px` 限制并建立 `320–479px` / `480–767px` / `768px+` 响应式断点；E2E 在 `320 / 400 / 600 / 900 / 1200 / 1600px` 下全部实测验证无横向溢出、内容区宽度随视口增长、卡片在 `768px+` 切换为双列布局，并附 8 张实测截图。                                                                                                                                                                                                                                                        |
| A08  | 本地存储                       | **PASS**                 | 单元测试覆盖 `StorageClient.clearByPrefix` 危险/非法命名空间前缀防御（`storageClient.test.ts` 13 项）与 `StorageProbeRepository` CRUD、命名空间隔离（`sidememo:phase1:probe:`）及损坏数据防御（`storageProbeRepository.test.ts` 4 项）；E2E 测试在真实扩展中完整验证 **写入 → 更新 → 关闭并重开 Side Panel 页面读取 → Options 页面跨入口读取 → CDP `ServiceWorker.stopAllWorkers` 终止并重启 SW 后读取 → 删除与命名空间清理（`键数：0`）** 全部通过（本项以自动化测试结果为准，未做人工重复操作）。                                                                                                                                                                                                                                       |
| A09  | 最小权限                       | **PASS**                 | E2E 断言并人工复核 `.output/chrome-mv3/manifest.json`：`permissions` 严格等于 `["sidePanel", "storage"]`，无 `host_permissions`、无 `content_scripts`、无 `tabs` / `scripting` / `contextMenus`、无 `action.default_popup`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| A10  | 代码质量                       | **PASS**                 | 本地与 CI 均通过 `pnpm lint`（0 errors, 0 warnings）、`pnpm format:check`（All matched files use Prettier code style!）与 `pnpm typecheck`（`wxt prepare && tsc --noEmit` 0 errors）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| A11  | 单元测试                       | **PASS**                 | `pnpm test`（Vitest `4.1.12` + `WxtVitest()` + `fakeBrowser`）执行 5 个测试文件、共 46 个用例全部通过（`storageProbeRepository.test.ts` 4、`storageClient.test.ts` 13、`runtimeBridge.test.ts` 26、`OptionsApp.test.tsx` 2、`StorageProbeCard.test.tsx` 1），已同步覆盖简体中文界面断言。                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| A12  | E2E                            | **PASS**                 | `pnpm test:e2e` 加载真实 `.output/chrome-mv3` 产物，5 个 E2E 用例全部通过（本地 `5.2s`），覆盖 MV3 Manifest 最小权限、SW 注册与行为、Side Panel 与 Options 的 R06 字号/高度断言 + R07 中文/`lang="zh-CN"` + R08 6 档视口宽度（320/400/600/900/1200/1600px）布局变化与截图，以及存储全链路持久化。                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| A13  | 生产构建                       | **PASS**                 | `pnpm build` 成功输出 `.output/chrome-mv3/`（总大小 `736.45 kB`，构建耗时 `~480–520 ms`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| A14  | 扩展打包                       | **PASS**                 | `pnpm zip` 成功生成可安装 ZIP 包 `.output/side-memo-0.1.0-chrome.zip`（大小 `246.61 kB`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| A15  | CI                             | **PASS**                 | GitHub Actions workflow `.github/workflows/ci.yml` 在 PR #1 自动触发并全绿通过（Run [#50491271150](https://github.com/Vc-great/side-memo/actions/runs/50491271150)，耗时 `52s`），覆盖依赖安装、Lint、Format、TypeCheck、Unit Tests（46 passed）、Build、ZIP、Playwright E2E（5 passed）；两个 Artifact 步骤均启用 `if-no-files-found: error` 且 API 实测确认双 Artifact 均上传成功：`sidememo-chrome-mv3-build`（`247,215 bytes`）与 `sidememo-chrome-mv3-zip`（`245,938 bytes`）。                                                                                                                                                                                                                                                      |
| A16  | 项目文档                       | **PASS**                 | 已完整交付并同步更新 `README.md`、`AGENTS.md`、`docs/architecture.md`、`docs/roadmap.md`、`LICENSE`（MIT）与本验收报告 `docs/reports/phase-1-acceptance.md`（含 Node.js `^22.18.0 \|\| >=24.0.0`、构建目录、UI 字号/中文/响应式基础规范与多宽度截图证据）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

> **验收汇总**：16 项 **PASS**（其中 A04 已由用户在真实 Chrome 中人工确认通过，其余 15 项经本地与 CI 自动化/实测验证通过），0 项 **BLOCKED**，0 项 **FAIL**。

---

## 2. A04 人工验收记录（Chrome 原生侧边栏交互）

- **状态**：**PASS（用户人工确认通过）**
- **验收记录**：用户已在真实 Google Chrome 浏览器中手动安装 `.output/chrome-mv3` 扩展，点击工具栏扩展图标确认原生 Side Panel 侧边栏正常打开。
- **边界说明**：用户本次仅完成了真实 Chrome 安装与原生 Side Panel 打开确认（A04），未对存储 CRUD、页面重载持久化或 SW 重启读取等功能执行人工操作；上述功能继续以完整的 Vitest 单元测试与 Playwright 真实扩展 E2E 自动化测试结果为准，不虚构未执行的人工验收项。

如后续评审需复现完整 Chrome 本地手动检查，可按以下参考步骤执行：

1. 在本地分支执行 `pnpm install && pnpm build`（或从 CI Artifact 下载 `sidememo-chrome-mv3-build` / `sidememo-chrome-mv3-zip`）。
2. 打开 `chrome://extensions/`，开启 **开发者模式（Developer mode）**，点击 **加载已解压的扩展程序（Load unpacked）** 并选择 `.output/chrome-mv3`。
3. 将 **SideMemo** 固定到工具栏并点击图标，验证原生侧边栏以简体中文正常打开，拖动侧边栏宽度观察窄屏单列与宽屏双列切换效果；点击右上角 **设置** 按钮可打开独立 Options 页面。

---

## 3. 依赖版本清单与治理说明

### 3.1 运行时依赖（`dependencies`）

| 包名                | 声明范围  | 锁定版本 | 用途与兼容性说明                                                             |
| ------------------- | --------- | -------- | ---------------------------------------------------------------------------- |
| `react`             | `^19.2.4` | `19.3.1` | WXT 官方 React 模板核心框架                                                  |
| `react-dom`         | `^19.2.4` | `19.3.1` | React DOM 渲染器                                                             |
| `antd`              | `^6.7.4`  | `6.7.4`  | UI 组件库（v6 原生支持 React 19 与现代 CSS 变量，无需 v5 React 19 兼容补丁） |
| `@ant-design/icons` | `^6.3.4`  | `6.3.4`  | Ant Design v6 配套图标库                                                     |

### 3.2 开发依赖（`devDependencies`）

| 包名                                                | 声明范围                            | 锁定版本                        | 用途与兼容性说明                                                         |
| --------------------------------------------------- | ----------------------------------- | ------------------------------- | ------------------------------------------------------------------------ |
| `wxt`                                               | `^0.21.5`                           | `0.21.5`                        | Chrome MV3 扩展构建框架（Node >= 22，内置 Vite 8 / Rolldown 支持）       |
| `@wxt-dev/module-react`                             | `^1.2.2`                            | `1.2.2`                         | WXT 官方 React 模块                                                      |
| `web-ext`                                           | `^10.5.0`                           | `10.10.0`                       | WXT 开发模式浏览器启动工具（官方模板自带）                               |
| `typescript`                                        | `~5.9.3`                            | `5.9.3`                         | 与 WXT 官方模板及 `typescript-eslint`（peer `<6.1.0`）完全兼容的稳定版本 |
| `vitest`                                            | `^4.1.12`                           | `4.1.12`                        | 单元测试框架，配合 `WxtVitest()` 与 `fakeBrowser`                        |
| `jsdom`                                             | `^28.1.0`                           | `28.1.0`                        | React 组件单元测试 DOM 环境（兼容 Node 22/24）                           |
| `@testing-library/react`                            | `^16.3.3`                           | `16.3.3`                        | React 19 兼容的组件测试库                                                |
| `@testing-library/jest-dom`                         | `6.9.1`                             | `6.9.1`                         | DOM 断言扩展（固定 6.9.1 规避 6.10.0 官方标记的错误发布）                |
| `@testing-library/user-event`                       | `^14.6.15`                          | `14.6.15`                       | 模拟用户交互                                                             |
| `@playwright/test`                                  | `^1.66.1`                           | `1.66.1`                        | 真实 Chrome 扩展产物 E2E 测试                                            |
| `eslint` / `@eslint/js`                             | `^10.17.0` / `^10.0.1`              | `10.17.0` / `10.0.1`            | Flat Config 静态代码检查（避免已停止维护的 ESLint 9）                    |
| `typescript-eslint`                                 | `^8.76.0`                           | `8.76.0`                        | TypeScript ESLint 规则集                                                 |
| `eslint-plugin-react-hooks`                         | `^7.1.1`                            | `7.1.1`                         | React 19 Hooks 规范检查（含 `set-state-in-effect` 保护）                 |
| `eslint-plugin-react-refresh`                       | `^0.5.8`                            | `0.5.8`                         | React Fast Refresh 导出规范                                              |
| `eslint-config-prettier`                            | `^10.2.0`                           | `10.2.0`                        | 关闭与 Prettier 冲突的格式化规则                                         |
| `prettier`                                          | `^3.10.3`                           | `3.10.3`                        | 统一代码格式化                                                           |
| `globals`                                           | `^17.15.0`                          | `17.15.0`                       | 浏览器/扩展/Node 全局变量声明                                            |
| `@types/node` / `@types/react` / `@types/react-dom` | `^22.15.0` / `^19.2.14` / `^19.2.3` | `22.20.8` / `19.3.4` / `19.3.0` | TypeScript 类型定义                                                      |

### 3.3 推迟安装的业务依赖

- `zustand`、`zod`：Phase 1 无正式业务状态树与业务实体 Schema，按任务要求推迟至 Phase 2 安装，保持零冗余依赖。

---

## 4. 生成的 Manifest V3 与最小权限审查

最终构建产物 `.output/chrome-mv3/manifest.json` 完整内容：

```json
{
  "manifest_version": 3,
  "name": "SideMemo",
  "description": "轻量级、本地优先的 Chrome 侧边栏笔记扩展。",
  "version": "0.1.0",
  "short_name": "SideMemo",
  "icons": {
    "16": "icon/16.png",
    "32": "icon/32.png",
    "48": "icon/48.png",
    "128": "icon/128.png"
  },
  "action": {
    "default_title": "打开 SideMemo"
  },
  "permissions": ["sidePanel", "storage"],
  "background": {
    "service_worker": "background.js"
  },
  "options_ui": {
    "open_in_tab": true,
    "page": "options.html"
  },
  "side_panel": {
    "default_path": "sidepanel.html"
  }
}
```

权限核验结论：

- 仅申请 `sidePanel` 与 `storage` 两项必要权限。
- 无 `host_permissions`、无 `<all_urls>`、无 `tabs` / `scripting` / `contextMenus`。
- 无 Popup、无 Content Script、无外部脚本加载或遥测请求。

---

## 5. 关键技术决策与代码 Review 检查

### 5.1 关键技术决策

1. **采用 Ant Design v6 搭配默认主题算法与 `zh_CN` 语言包**：WXT 官方 React 模板默认使用 React 19；Ant Design v6 原生支持 React 19 与 CSS 变量，避免额外引入 `@ant-design/v5-patch-for-react-19` 兼容补丁。收尾阶段移除过度紧凑的 `theme.compactAlgorithm`，采用 `theme.defaultAlgorithm` 配合统一字号（正文 14px、辅助 13px、卡片标题 15–16px、页面标题 18px）与 `32px` 控件高度，并默认启用 `zh_CN` 简体中文与原生 CSS Grid / Flexbox / Media Queries 响应式布局。
2. **TypeScript 锁定 `~5.9.3`**：npm 最新已发布 TypeScript 7.x，但 `typescript-eslint@8.76.0` 的 peer 依赖上限为 `<6.1.0`；沿用 WXT 官方模板推荐的 `5.9.3` 保持全工具链零冲突。
3. **存储访问边界最小化**：仅实现 `StorageClient`（5 个基础方法）与隔离命名空间 `sidememo:phase1:probe:` 的 `StorageProbeRepository`，不为尚未出现的 Phase 2 笔记模型提前设计复杂仓储抽象。
4. **MV3 Service Worker 严格无状态**：`background.ts` 顶层同步注册 `onInstalled` 与 `onMessage` 监听器，异步消息通过 `return true` + `sendResponse` 响应，所有读取直接命中 `chrome.storage.local`；通过 Playwright CDP `ServiceWorker.stopAllWorkers` 实测重启后数据不丢失。
5. **不创建空目录占位**：遵循 T04 约束，仅保留 Phase 1 实际使用的目录（`entrypoints/`、`components/`、`repositories/`、`services/`、`styles/`、`types/`），未来按需在 Phase 2+ 引入 `features/`、`stores/`、`schemas/`、`hooks/`、`utils/`。

### 5.2 代码 Review 核查结论

- **技术选型符合约定**：通过。
- **是否存在不必要依赖**：无（Zustand/Zod 已推迟，无闲置包）。
- **是否存在过度设计**：无（无空目录、无业务抽象占位）。
- **是否有多余 Manifest 权限**：无（自动化测试强制锁定权限集）。
- **是否存在 Service Worker 生命周期隐患**：无（同步顶层注册 + 无内存状态 + CDP 终止重启实测通过）。
- **是否满足真实浏览器运行要求**：通过（E2E 直接加载 `.output/chrome-mv3`，A04 已由用户在真实 Chrome 中人工确认通过，未对未执行的人工项做虚构记录）。
- **是否超出 Phase 1 范围**：无（未提前实现笔记 CRUD、Markdown 编辑器、搜索/标签、提示词管理或同步功能）。

---

## 6. 已知问题与后续建议

1. **生产构建主共享 Chunk 超过 500 kB 提示**：`wxt build` 中 Ant Design 共享 chunk 压缩前约 `665 kB`（ZIP 整体仅 `242 kB`），属于本地加载扩展的正常体积；Phase 2 引入 Markdown 编辑器时建议按需引入或使用动态 `import()` 进行代码分割，控制侧边栏首次打开渲染延迟。
2. **本地 Playwright 浏览器下载网络波动**：部分本地网络下载 `cdn.playwright.dev` 浏览器镜像较慢；已在 `tests/e2e/fixtures.ts` 支持可选环境变量 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 复用本机已缓存的 Chrome for Testing 二进制，同时 CI 环境使用标准 `playwright install --with-deps chromium` 稳定运行。
3. **Phase 2 启动前建议**：
   - 审阅最终多宽度运行截图并确认合并 PR #1。
   - 在 Phase 2 开始时按需引入 `zustand` 与 `zod`，并移除或收起 Phase 1 的 `StorageProbeCard`（或迁移至 Options 诊断区块），避免与正式笔记 UI 混杂。

---

## 7. Git 提交记录与 Pull Request

- **PR 地址**：https://github.com/Vc-great/side-memo/pull/1（`feat/phase-1-init` → `main`，待二次 Review 与 A04 人工确认后合并）
- **核心提交记录**：
  - `0c38754` `chore: initialize WXT React TypeScript project and toolchain`
  - `47cbe23` `feat: add MV3 entrypoints, Ant Design compact UI, and Chrome Storage probe`
  - `6531711` `test: add Vitest unit tests and Playwright Chrome extension E2E suite`
  - `a49c5de` `ci: add GitHub Actions verification and artifact workflow`
  - `ec01f55` `docs: add README, AGENTS guide, architecture, and roadmap`
  - `85d10f5` `docs: add Phase 1 acceptance report`
  - `e7f3c86` `ci: fix ZIP artifact upload under .output and fail on missing files`（R01）
  - `57f9db3` `fix: harden storage prefix guard, options error UI, and runtime validation`（R02–R04）
  - `015f6f2` `docs: align Node.js engines and dev/prod build directory docs`（R05）
  - `2bd462a` `docs: update Phase 1 acceptance report for PR #1 review fixes`
  - `05fa391` `feat: unify UI typography sizing, Simplified Chinese locale, and responsive layout (R06-R08)`
  - `8231360` `test: cover Chinese UI, typography sizing, and 320px-1600px responsive layout`
  - 后续提交：`docs: update UI foundation docs, Phase 1 acceptance report, and screenshots`

---

## 8. PR #1 Code Review 修复记录（R01–R05）

| 编号 | 级别 | 问题描述与修复措施                                                                                                                                                                                                                                                                                                                              | 验收证据                                                                                                                                                                                                                                    |
| ---- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R01  | P1   | CI Run `50486832723` 中 `actions/upload-artifact@v4` 默认 `include-hidden-files: false` 导致通配路径 `.output/*.zip` 跳过隐藏目录 `.output`，且默认 `warn` 未阻断失败。已在 `.github/workflows/ci.yml` 为 ZIP 上传开启 `include-hidden-files: true`，并为两个 Artifact 上传步骤均设置 `if-no-files-found: error`。                              | CI Run [#50488207932](https://github.com/Vc-great/side-memo/actions/runs/50488207932) 全绿通过；GitHub API 核验双 Artifact 存在：`sidememo-chrome-mv3-build`（`243,431 bytes`）、`sidememo-chrome-mv3-zip`（`242,150 bytes`），无缺失告警。 |
| R02  | P2   | 在 `src/repositories/storageClient.ts` 为 `clearByPrefix` 增加严格命名空间前缀校验（正则 `/^sidememo:[a-z0-9_-]+(?::[a-z0-9_-]+)*:$/`），拦截空字符串、空白、无尾冒号、根前缀 `sidememo:`、空段、通配符及非 `sidememo:` 命名空间，防止误删数据。                                                                                                | 新增 `tests/unit/storageClient.test.ts`（13 个用例全部通过），断言所有危险/非法前缀均抛出错误且原有本地存储数据保持不变。                                                                                                                   |
| R03  | P2   | 在 `src/entrypoints/options/App.tsx` 为 `refreshProbe` 补齐 `catch` 分支并在初始化 `useEffect` 与手动刷新失败时写入 `probeError` 状态，在卡片内通过 Ant Design `Alert`（`data-testid="options-probe-error"`）展示错误，避免未处理的 Promise Rejection。                                                                                         | 新增 `tests/unit/OptionsApp.test.tsx`（2 个用例全部通过），覆盖初始化读取失败 + 刷新恢复清除错误、以及手动刷新失败展示错误 Alert 且无未处理 Rejection。                                                                                     |
| R04  | P2   | 在 `src/services/runtimeBridge.ts` 中移除不安全的 `as T` 强转，引入纯 TypeScript 运行时类型守卫（`isRecord`、`isRuntimeErrorResponse`、`isPingBackgroundResponse`、`isReadStorageProbeResponse`，复用 `storageProbeRepository.ts` 导出的 `isStorageProbeRecord`），不提前引入 Zod。                                                             | 新增 `tests/unit/runtimeBridge.test.ts`（26 个用例全部通过），覆盖有效响应、错误响应、空错误消息、非对象/数组/`null`/`undefined` 及各字段畸形响应。                                                                                         |
| R05  | P2   | 核查依赖树实际引擎约束（`wxt >=22`、`eslint 10 / vitest / jsdom ^22.13.0 \|\| >=24`、`hashery / hookified >=22.18.0`），将 `package.json` 的 `engines.node` 与 `README.md` 统一为 `^22.18.0 \|\| >=24.0.0`；在 `README.md` 与 `docs/architecture.md` 中明确区分开发构建目录（`.output/chrome-mv3-dev`）与生产构建目录（`.output/chrome-mv3`）。 | `pnpm install --frozen-lockfile`、`pnpm format:check` 及 CI（Node `v22.24.0`）/ 本地（Node `v24.20.0`）全部通过。                                                                                                                           |

---

## 9. Phase 1 最终收尾修复记录（R06–R08）与多宽度实测截图

| 编号 | 主题                   | 修复与实现内容                                                                                                                                                                                                                                                                                       | 验收证据                                                                                                                                                                                                          |
| ---- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R06  | 统一 UI 字体及组件尺寸 | 移除 `src/styles/theme.ts` 中的 `theme.compactAlgorithm`，切换为 `theme.defaultAlgorithm`；统一正文 `14px`、辅助文字 `13px`、卡片标题 `15–16px`、页面标题 `18px`，按钮与输入框默认高度 `32px`；同步至 `src/styles/global.css` CSS 变量并清理局部 `12px` 过小字号，同时作用于 Side Panel 与 Options。 | Playwright E2E 在真实 Chromium 扩展上下文中实测断言 `body=14px`、页面标题 `18px`、卡片标题 `15–16px`、辅助文字 `13px`、按钮与输入框高度 `32px`，Side Panel 与 Options 均全部通过。                                |
| R07  | 中文界面               | 所有用户可见界面切换为简体中文，配置 `antd/locale/zh_CN` 与入口 HTML `lang="zh-CN"`，更新 Manifest 描述与图标提示；保留 `SideMemo` 品牌名与必要英文技术标识（`Phase 1`、`Manifest V3`、`Background SW`、`Chrome Storage`、`sidePanel`、`storage` 等）；未引入国际化框架。                            | Vitest 单元测试（46 passed）与 Playwright E2E（5 passed）同步更新中文文本与 `lang="zh-CN"` 断言，全部通过。                                                                                                       |
| R08  | 建立响应式布局基础     | 移除 Side Panel 主内容区域 `max-width: 720px` 限制；采用原生 CSS Grid、Flexbox 与 Media Queries 建立 `320–479px`（窄屏单列，操作区 2 列）、`480–767px`（常规单列，操作区 3 列）、`768px+`（宽屏双列并排）三档初始断点；Options 独立页面保留合理最大宽度 `840px`；未提前实现业务布局组件。            | Playwright E2E 完整覆盖 `320 / 400 / 600 / 900 / 1200 / 1600px` 6 档宽度：断言零横向溢出、主内容区宽度随视口严格递增并突破 `720px`、768px+ 卡片实测双列并排、480px+ 按钮区切换为 3 列、Options 宽屏保持 `840px`。 |

### 多宽度实测截图（Playwright 加载 `.output/chrome-mv3` 真实构建产物）

#### Side Panel 窄屏（320px / 400px，单列卡片 + 2 列按钮）

- 320px：![Side Panel 320px](screenshots/phase-1/sidepanel-320px.png)
- 400px：![Side Panel 400px](screenshots/phase-1/sidepanel-400px.png)

#### Side Panel 常规（600px，单列卡片 + 3 列按钮）

- 600px：![Side Panel 600px](screenshots/phase-1/sidepanel-600px.png)

#### Side Panel 宽屏（900px / 1200px / 1600px，无 720px 限制 + 双列并排卡片）

- 900px：![Side Panel 900px](screenshots/phase-1/sidepanel-900px.png)
- 1200px：![Side Panel 1200px](screenshots/phase-1/sidepanel-1200px.png)
- 1600px：![Side Panel 1600px](screenshots/phase-1/sidepanel-1600px.png)

#### Options 独立设置页（400px / 1200px，保留合理最大宽度 840px）

- 400px：![Options 400px](screenshots/phase-1/options-400px.png)
- 1200px：![Options 1200px](screenshots/phase-1/options-1200px.png)
