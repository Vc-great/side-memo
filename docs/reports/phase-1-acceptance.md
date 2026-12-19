# SideMemo Phase 1 验收报告

- **阶段**：Phase 1 — 工程初始化与技术验证
- **验收日期**：2026-12-19
- **开发分支**：`feat/phase-1-init`（基于 `main` 提交 `d634b55`，未直接合并至 `main`）
- **Pull Request**：https://github.com/Vc-great/side-memo/pull/1
- **GitHub Actions CI 运行记录**：https://github.com/Vc-great/side-memo/actions/runs/50488207932（`success`，耗时 `1m4s`，对应修复提交 `015f6f2`，双 Artifact 均实测上传）
- **本地验证环境**：macOS（Apple Silicon）、Node.js `v24.20.0`、pnpm `10.33.0`、Chrome for Testing（Chromium `1228`）
- **CI 验证环境**：GitHub Actions `ubuntu-latest`、Node.js `22`（`v22.24.0`）、pnpm `10.33.0`、Playwright Chromium

---

## 1. 验收标准逐项结果（A01–A16）

| 编号 | 验收项                         | 状态        | 执行方式与可复核证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---- | ------------------------------ | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A01  | 依赖安装                       | **PASS**    | 执行 `pnpm install`（本地）与 `pnpm install --frozen-lockfile`（CI）均成功退出（exit code 0），自动执行 `postinstall` (`wxt prepare`) 生成 `.wxt/` 类型声明并锁定 `pnpm-lock.yaml`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| A02  | 开发环境                       | **PASS**    | 执行 `pnpm dev --port 3173`，成功输出 `Started dev server @ http://localhost:3173` 与 `Built extension in 304 ms`（生成 `.output/chrome-mv3-dev/`，含 `manifest.json`、`background.js`、`sidepanel.html`、`options.html`）。                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| A03  | 扩展安装                       | **PASS**    | Playwright 使用 `--load-extension=.output/chrome-mv3` 加载真实生产构建产物，在本地（macOS Chrome for Testing）与 CI（Linux Playwright Chromium）中均成功加载并分配 `chrome-extension://<id>`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| A04  | Side Panel（点击扩展图标打开） | **BLOCKED** | **阻塞原因**：Playwright 等自动化测试框架无法操作 Chrome 浏览器原生工具栏（Browser Chrome UI）的扩展图标，也无法直接断言操作系统/浏览器级原生侧边栏容器的弹出状态。<br>**已完成的自动化前置证据**：① 生成的 `manifest.json` 正确包含 `"action": { "default_title": "Open SideMemo" }` 与 `"side_panel": { "default_path": "sidepanel.html" }`；② E2E 测试在真实 Background Service Worker 上下文中调用 `chrome.sidePanel.getPanelBehavior()` 断言 `openPanelOnActionClick === true` 通过；③ 直接访问 `chrome-extension://<id>/sidepanel.html` 渲染正常、无报错、320px/400px/600px 视口均无横向溢出。<br>**人工验收步骤**：见下文《第 2 节：A04 人工验收步骤》。 |
| A05  | Options                        | **PASS**    | E2E 测试断言 `manifest.json` 中 `options_ui.page === "options.html"` 且 `options_ui.open_in_tab === true`，加载 `chrome-extension://<id>/options.html` 页面渲染正常、展示运行时摘要与共享存储探针状态，且 `pageerror` 为空；单元测试（`OptionsApp.test.tsx` 2 项）额外验证初始化与手动刷新读取存储失败时无未处理 Promise Rejection，且展示错误 Alert 提示并在恢复后自动清除。                                                                                                                                                                                                                                                                                   |
| A06  | Background                     | **PASS**    | E2E 测试等待并获取真实 MV3 Service Worker (`background.js`)，确认其成功注册、`openPanelOnActionClick === true`，并正确响应来自 Side Panel 的 `PING_BACKGROUND` 与 `READ_STORAGE_PROBE` 消息；`runtimeBridge.ts` 已补齐纯 TypeScript 运行时类型守卫校验（未引入 Zod），并通过 `runtimeBridge.test.ts` 26 项单元测试覆盖有效、错误与畸形响应。                                                                                                                                                                                                                                                                                                                    |
| A07  | Ant Design                     | **PASS**    | 接入 Ant Design `6.7.4` + `@ant-design/icons 6.3.4`，使用 `theme.compactAlgorithm` 紧凑主题；单元测试与 E2E 测试验证 `Card`、`Button`、`Input`、`Tag`、`Badge`、`Descriptions`、`Alert`、`Typography` 均正常渲染；320px / 400px / 600px 视口 `scrollWidth <= clientWidth`，视觉截图核验无截断与溢出。                                                                                                                                                                                                                                                                                                                                                           |
| A08  | 本地存储                       | **PASS**    | 单元测试覆盖 `StorageClient.clearByPrefix` 危险/非法命名空间前缀防御（`storageClient.test.ts` 13 项）与 `StorageProbeRepository` CRUD、命名空间隔离（`sidememo:phase1:probe:`）及损坏数据防御（`storageProbeRepository.test.ts` 4 项）；E2E 测试在真实扩展中完整验证 **Create → Update → 关闭并重开 Side Panel 页面读取 → Options 页面跨入口读取 → CDP `ServiceWorker.stopAllWorkers` 终止并重启 SW 后读取 → Delete 与命名空间清理（`Keys: 0`）** 全部通过。                                                                                                                                                                                                    |
| A09  | 最小权限                       | **PASS**    | E2E 断言并人工复核 `.output/chrome-mv3/manifest.json`：`permissions` 严格等于 `["sidePanel", "storage"]`，无 `host_permissions`、无 `content_scripts`、无 `tabs` / `scripting` / `contextMenus`、无 `action.default_popup`。                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| A10  | 代码质量                       | **PASS**    | 本地与 CI 均通过 `pnpm lint`（0 errors, 0 warnings）、`pnpm format:check`（All matched files use Prettier code style!）与 `pnpm typecheck`（`wxt prepare && tsc --noEmit` 0 errors）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| A11  | 单元测试                       | **PASS**    | `pnpm test`（Vitest `4.1.12` + `WxtVitest()` + `fakeBrowser`）执行 5 个测试文件、共 46 个用例全部通过（`storageProbeRepository.test.ts` 4、`storageClient.test.ts` 13、`runtimeBridge.test.ts` 26、`OptionsApp.test.tsx` 2、`StorageProbeCard.test.tsx` 1）。                                                                                                                                                                                                                                                                                                                                                                                                   |
| A12  | E2E                            | **PASS**    | `pnpm test:e2e` 加载真实 `.output/chrome-mv3` 产物，5 个 E2E 用例在本地（`5.2s`）与 GitHub Actions Linux（CI 绿色通过）中均全部通过。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| A13  | 生产构建                       | **PASS**    | `pnpm build` 成功输出 `.output/chrome-mv3/`（总大小 `728.64 kB`，构建耗时 `~360–520 ms`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| A14  | 扩展打包                       | **PASS**    | `pnpm zip` 成功生成可安装 ZIP 包 `.output/side-memo-0.1.0-chrome.zip`（大小 `242.83 kB`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| A15  | CI                             | **PASS**    | GitHub Actions workflow `.github/workflows/ci.yml` 在 PR #1 自动触发并全绿通过（Run [#50488207932](https://github.com/Vc-great/side-memo/actions/runs/50488207932)），覆盖依赖安装、Lint、Format、TypeCheck、Unit Tests（46 passed）、Build、ZIP、Playwright E2E（5 passed）；两个 Artifact 步骤均启用 `if-no-files-found: error` 且 API 实测确认双 Artifact 存在：`sidememo-chrome-mv3-build`（`243,431 bytes`）与 `sidememo-chrome-mv3-zip`（`242,150 bytes`）。                                                                                                                                                                                              |
| A16  | 项目文档                       | **PASS**    | 已完整交付并同步修订 `README.md`（统一 Node.js `^22.18.0                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |     | >=24.0.0` 与开发/生产构建目录说明）、`AGENTS.md`、`docs/architecture.md`、`docs/roadmap.md`、`LICENSE`（MIT）与本验收报告 `docs/reports/phase-1-acceptance.md`。 |

> **验收汇总**：15 项 **PASS**，1 项 **BLOCKED**（A04 Chrome 原生工具栏图标触发侧边栏交互，需人工在真实 Chrome 桌面窗口完成最后确认），0 项 **FAIL**。

---

## 2. A04 人工验收步骤（Chrome 原生侧边栏交互）

请评审人员在本地 Google Chrome（建议 116+）中执行以下步骤完成 A04 最终确认：

1. 在本地分支执行 `pnpm install && pnpm build`（或直接从 CI Artifact 下载 `sidememo-chrome-mv3-build` / `sidememo-chrome-mv3-zip` 并解压）。
2. 打开 `chrome://extensions/`，开启右上角 **开发者模式（Developer mode）**。
3. 点击 **加载已解压的扩展程序（Load unpacked）**，选择 `.output/chrome-mv3`。
4. 确认扩展卡片显示 **SideMemo 0.1.0**、图标清晰、无错误提示，且点击 **Service Worker** 可见处于运行状态。
5. 点击浏览器右上角拼图图标，将 **SideMemo** 固定（Pin）到工具栏。
6. 点击工具栏中的 **SideMemo** 图标，确认 Chrome 原生侧边栏正常滑出并显示 SideMemo Phase 1 页面，且：
   - `Background SW` 显示绿色 `Active (v0.1.0)`；
   - `Action Click` 显示 `Opens Side Panel`；
   - 拖动侧边栏边界调整宽度（窄屏约 320px 到宽屏 600px），确认无横向滚动条或元素错位；
   - 在 `Storage Verification` 中点击 **Create**，关闭侧边栏后再次点击工具栏图标重新打开，确认数据仍在；
   - 点击 **Clean** 清理测试数据；
   - 点击右上角 **Options** 按钮，确认新标签页打开独立的 SideMemo Options 页面。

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
  "description": "A lightweight, local-first Chrome side panel notes extension.",
  "version": "0.1.0",
  "short_name": "SideMemo",
  "icons": {
    "16": "icon/16.png",
    "32": "icon/32.png",
    "48": "icon/48.png",
    "128": "icon/128.png"
  },
  "action": {
    "default_title": "Open SideMemo"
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

1. **采用 Ant Design v6 替代 v5**：WXT 官方 React 模板默认使用 React 19；Ant Design v6 原生支持 React 19 与 CSS 变量，避免额外引入 `@ant-design/v5-patch-for-react-19` 兼容补丁，并启用 `theme.compactAlgorithm` 适配窄侧边栏。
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
- **是否满足真实浏览器运行要求**：通过（E2E 直接加载 `.output/chrome-mv3`，且诚实标记 A04 为 `BLOCKED`）。
- **是否超出 Phase 1 范围**：无（未提前实现笔记 CRUD、Markdown 编辑器、搜索/标签、提示词管理或同步功能）。

---

## 6. 已知问题与后续建议

1. **生产构建主共享 Chunk 超过 500 kB 提示**：`wxt build` 中 Ant Design 共享 chunk 压缩前约 `665 kB`（ZIP 整体仅 `242 kB`），属于本地加载扩展的正常体积；Phase 2 引入 Markdown 编辑器时建议按需引入或使用动态 `import()` 进行代码分割，控制侧边栏首次打开渲染延迟。
2. **本地 Playwright 浏览器下载网络波动**：部分本地网络下载 `cdn.playwright.dev` 浏览器镜像较慢；已在 `tests/e2e/fixtures.ts` 支持可选环境变量 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` 复用本机已缓存的 Chrome for Testing 二进制，同时 CI 环境使用标准 `playwright install --with-deps chromium` 稳定运行。
3. **Phase 2 启动前建议**：
   - 先完成本文第 2 节的 **A04 Chrome 原生工具栏图标人工验收** 并合并 PR #1。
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
  - 后续提交：`docs: update Phase 1 acceptance report for PR #1 review fixes`（写入本节修复验收记录）

---

## 8. PR #1 Code Review 修复记录（R01–R05）

| 编号 | 级别 | 问题描述与修复措施                                                                                                                                                                                                                                                                                                                              | 验收证据                                                                                                                                                                                                                                    |
| ---- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R01  | P1   | CI Run `50486832723` 中 `actions/upload-artifact@v4` 默认 `include-hidden-files: false` 导致通配路径 `.output/*.zip` 跳过隐藏目录 `.output`，且默认 `warn` 未阻断失败。已在 `.github/workflows/ci.yml` 为 ZIP 上传开启 `include-hidden-files: true`，并为两个 Artifact 上传步骤均设置 `if-no-files-found: error`。                              | CI Run [#50488207932](https://github.com/Vc-great/side-memo/actions/runs/50488207932) 全绿通过；GitHub API 核验双 Artifact 存在：`sidememo-chrome-mv3-build`（`243,431 bytes`）、`sidememo-chrome-mv3-zip`（`242,150 bytes`），无缺失告警。 |
| R02  | P2   | 在 `src/repositories/storageClient.ts` 为 `clearByPrefix` 增加严格命名空间前缀校验（正则 `/^sidememo:[a-z0-9_-]+(?::[a-z0-9_-]+)*:$/`），拦截空字符串、空白、无尾冒号、根前缀 `sidememo:`、空段、通配符及非 `sidememo:` 命名空间，防止误删数据。                                                                                                | 新增 `tests/unit/storageClient.test.ts`（13 个用例全部通过），断言所有危险/非法前缀均抛出错误且原有本地存储数据保持不变。                                                                                                                   |
| R03  | P2   | 在 `src/entrypoints/options/App.tsx` 为 `refreshProbe` 补齐 `catch` 分支并在初始化 `useEffect` 与手动刷新失败时写入 `probeError` 状态，在卡片内通过 Ant Design `Alert`（`data-testid="options-probe-error"`）展示错误，避免未处理的 Promise Rejection。                                                                                         | 新增 `tests/unit/OptionsApp.test.tsx`（2 个用例全部通过），覆盖初始化读取失败 + 刷新恢复清除错误、以及手动刷新失败展示错误 Alert 且无未处理 Rejection。                                                                                     |
| R04  | P2   | 在 `src/services/runtimeBridge.ts` 中移除不安全的 `as T` 强转，引入纯 TypeScript 运行时类型守卫（`isRecord`、`isRuntimeErrorResponse`、`isPingBackgroundResponse`、`isReadStorageProbeResponse`，复用 `storageProbeRepository.ts` 导出的 `isStorageProbeRecord`），不提前引入 Zod。                                                             | 新增 `tests/unit/runtimeBridge.test.ts`（26 个用例全部通过），覆盖有效响应、错误响应、空错误消息、非对象/数组/`null`/`undefined` 及各字段畸形响应。                                                                                         |
| R05  | P2   | 核查依赖树实际引擎约束（`wxt >=22`、`eslint 10 / vitest / jsdom ^22.13.0 \|\| >=24`、`hashery / hookified >=22.18.0`），将 `package.json` 的 `engines.node` 与 `README.md` 统一为 `^22.18.0 \|\| >=24.0.0`；在 `README.md` 与 `docs/architecture.md` 中明确区分开发构建目录（`.output/chrome-mv3-dev`）与生产构建目录（`.output/chrome-mv3`）。 | `pnpm install --frozen-lockfile`、`pnpm format:check` 及 CI（Node `v22.24.0`）/ 本地（Node `v24.20.0`）全部通过。                                                                                                                           |
