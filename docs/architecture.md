# SideMemo 系统架构说明（Phase 1）

本文档说明 SideMemo 在 Phase 1 阶段建立的基础架构、扩展入口职责、本地存储访问边界、跨入口通信原则以及 Manifest V3 Service Worker 的生命周期约束。

---

## 1. 整体架构概览

SideMemo 是一个基于 **WXT + React + TypeScript** 的 Chrome Manifest V3 扩展。架构遵循单仓库、按职责分层的轻量设计，核心由三个浏览器扩展运行上下文（Side Panel、Options、Background Service Worker）和统一的本地存储边界组成：

```mermaid
flowchart TB
  subgraph Chrome["Chrome Browser (Manifest V3)"]
    Toolbar["Chrome Toolbar Action Icon"]
    SP["Side Panel UI\n(src/entrypoints/sidepanel)"]
    OPT["Options Page\n(src/entrypoints/options)"]
    BG["Background Service Worker\n(src/entrypoints/background.ts)"]
    STORAGE[("chrome.storage.local\nLocal-first Persistence")]
  end

  Toolbar -- "openPanelOnActionClick: true" --> SP
  SP -- "runtime.sendMessage (typed)" --> BG
  SP -- "StorageClient / Repository" --> STORAGE
  OPT -- "StorageClient / Repository" --> STORAGE
  BG -- "StorageClient / Repository" --> STORAGE
  SP -. "runtime.openOptionsPage()" .-> OPT
```

### 技术栈分工

- **构建与打包**：WXT 负责识别 `src/entrypoints/`、自动生成符合 MV3 规范的 `manifest.json`、生成开发构建 `.output/chrome-mv3-dev` 与生产构建 `.output/chrome-mv3`，以及打包 `.output/side-memo-<version>-chrome.zip`。
- **界面与样式**：React 19 + Ant Design v6（默认主题算法 `theme.defaultAlgorithm` + `zh_CN` 语言包，统一字号与 32px 控件高度）+ CSS Modules（CSS Grid / Flexbox / Media Queries），实时适配 `320–479px`、`480–767px`、`768px+` 断点，全宽度无横向滚动。
- **权限边界**：仅声明 `sidePanel` 与 `storage`，无 `host_permissions`、无 `content_scripts`、无 `tabs` / `scripting` / `contextMenus`。

---

## 2. 扩展入口职责划分

### 2.1 Side Panel (`src/entrypoints/sidepanel/`)

- **定位**：SideMemo 的主工作区入口，绑定到 Manifest 的 `side_panel.default_path: "sidepanel.html"`。
- **职责**：
  - 展示默认简体中文、字号清晰且可随侧边栏拖动实时适配的响应式工作区界面。
  - 主内容区移除固定 `max-width: 720px` 限制，基于 CSS Grid 与 Media Queries 在 `320–479px`（窄屏单列）、`480–767px`（常规单列）与 `768px+`（宽屏双列）间平滑切换。
  - 在 Phase 1 中负责呈现初始化状态、验证统一主题字号/组件尺寸与响应式布局、提供本地存储 CRUD 技术验证面板，并通过 `browser.runtime.openOptionsPage()` 跳转到设置页（无需 `tabs` 权限）。
  - 在 Phase 2+ 中承载笔记列表与 Markdown 编辑体验。

### 2.2 Background Service Worker (`src/entrypoints/background.ts`)

- **定位**：Manifest V3 后台事件驱动脚本（`background.service_worker: "background.js"`）。
- **职责**：
  - 初始化并维护侧边栏打开策略：`browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`。
  - 监听扩展安装/更新事件（`browser.runtime.onInstalled`）。
  - 响应来自前端入口的轻量类型化消息（Phase 1 包括 `PING_BACKGROUND` 健康检查与 `READ_STORAGE_PROBE` 持久化核验）。
- **边界**：不渲染 UI，不持有业务内存缓存，不主动发起外部网络请求。

### 2.3 Options Page (`src/entrypoints/options/`)

- **定位**：独立标签页运行的扩展设置入口（通过 `<meta name="manifest.open_in_tab" content="true" />` 生成 `options_ui.open_in_tab: true`）。
- **职责**：
  - 复用与 Side Panel 一致的 Ant Design 默认主题、字号体系与简体中文语言包（`zh_CN`、`lang="zh-CN"`），并保留适合独立标签页阅读的最大内容宽度（`max-width: 840px`）。
  - 在 Phase 1 中展示扩展运行摘要（Manifest 版本、最小权限清单）与共享 Chrome Storage 验证状态，用于证明 Side Panel 与 Options 共享同一持久化层。
  - 在 Phase 2+ 中承载偏好设置、本地数据导出/导入、备份与可选同步配置。

---

## 2.4 UI 基础规范（Phase 1 收尾确立）

- **统一字体与控件尺寸**：在 `src/styles/theme.ts` 与 `src/styles/global.css` 统一维护视觉 Token——正文 `14px`、辅助文字 `13px`、卡片标题 `15–16px`、页面标题 `18px`，按钮与输入框默认高度 `32px`；避免在 CSS Module 中散落更小字号。
- **中文界面**：默认简体中文界面，配合 Ant Design `zh_CN` locale 与 HTML `lang="zh-CN"`，保留 `SideMemo` 品牌名与必要的英文技术标识，不提前引入 i18n 框架。
- **响应式断点**：`320–479px`（窄屏）、`480–767px`（常规）、`768px` 及以上（宽屏），统一通过原生 CSS Grid / Flexbox / Media Queries 实现，不引入额外响应式框架。

---

## 3. 本地存储方案

### 3.1 存储选型

Phase 1 使用 Chrome 原生 `chrome.storage.local`（经由 `wxt/browser` 的 `browser.storage.local` 封装），原因如下：

- 相比 `localStorage`，`chrome.storage.local` 异步非阻塞，且在 **Background Service Worker、Side Panel、Options 三个上下文间天然共享**。
- 数据持久化存储在本地浏览器配置文件中，不受页面关闭或 Service Worker 休眠影响。
- 无需服务端依赖，完全契合 Local-first 原则。

### 3.2 存储访问边界与命名空间

所有存储读写统一经过 `src/repositories/storageClient.ts` 定义的 `StorageClient` 接口：

- `get<T>(key)` / `set<T>(key, value)` / `remove(keys)`
- `getByPrefix(prefix)` / `clearByPrefix(prefix)`

Phase 1 技术验证使用独立隔离的仓储 `src/repositories/storageProbeRepository.ts`，键名严格限定在命名空间前缀 `sidememo:phase1:probe:` 下：

- 写入、更新、读取、删除均仅操作该前缀下的键。
- 清理操作 `clearNamespace()` 仅删除以 `sidememo:phase1:probe:` 开头的键，不会影响未来任何正式业务命名空间（例如 Phase 2 规划的 `sidememo:v1:notes:*`）。

---

## 4. 跨入口通信的设计原则

1. **存储即单一事实源（Storage as Source of Truth）**：Side Panel、Options 与 Background 通过 `chrome.storage.local` 共享持久化数据，跨页状态同步优先依赖存储与 `storage.onChanged`（后续按需接入），而非在 Background 中维护内存状态机。
2. **强类型消息协议**：所有跨入口消息定义在 `src/types/messages.ts`，前端通过 `src/services/runtimeBridge.ts` 发送请求，禁止在组件中散落未类型化的 `sendMessage` 调用。
3. **单向请求-响应语义**：Background 仅处理明确的指令并返回结构化结果（`{ ok: true, ... } | { ok: false, error }`），避免隐式全局事件广播导致的调试困难。

---

## 5. Service Worker 生命周期约束

Manifest V3 的 Background Service Worker 是**短暂、按需唤醒、随时可能休眠或终止**的执行环境。SideMemo 在 Phase 1 即确立并验证以下约束：

1. **顶层同步注册监听器**：`browser.runtime.onInstalled`、`browser.runtime.onMessage` 等监听器必须在 `defineBackground` 顶层同步挂载，绝不能放在异步回调内部，否则唤醒后的首条事件可能丢失。
2. **禁止依赖内存状态**：不能使用模块级变量缓存用户数据或状态；所有需要保留的状态必须写入 `chrome.storage.local`。在 E2E 测试中，我们通过 CDP `ServiceWorker.stopAllWorkers` 主动终止 Service Worker 后重新唤醒，验证持久化数据依然可由重启后的 SW 完整读取。
3. **显式保持异步消息通道**：在原生 Chrome MV3 `onMessage` 监听器中，处理异步逻辑必须同步返回 `true` 并在 Promise 完成后调用 `sendResponse`，同时捕获所有异常避免未处理的 Promise Rejection。
4. **避免长驻定时器和无意义保活**：禁止使用 hack 手段强制保持 Service Worker 永不休眠，严格遵守 Chrome MV3 节能模型。
