# SideMemo 系统架构说明（Phase 2B V1）

本文档说明 SideMemo 在 Phase 2A + Phase 2B V1 阶段的系统架构、Chrome Manifest V3 入口职责、笔记工作区状态与自动保存链路、Milkdown Crepe 编辑器集成边界、本地存储与备份模型，以及 Dropbox 云端备份与恢复架构。

---

## 1. 整体架构概览

SideMemo 是基于 **WXT + React 19 + TypeScript（strict）** 构建的 Chrome Manifest V3 本地优先（Local-first）笔记扩展。系统由三个标准 MV3 运行上下文（Side Panel、Options、Background Service Worker）与统一的分层业务架构组成：

```mermaid
flowchart TB
  subgraph Chrome["Chrome Browser (Manifest V3)"]
    Toolbar["Chrome Toolbar Action Icon"]
    subgraph SP["Side Panel Workspace (src/entrypoints/sidepanel)"]
      Tree["FileTreePanel / TrashPanel\n(二级目录树与全局搜索)"]
      Editor["Lazy MarkdownEditor\n(Milkdown CrepeBuilder)"]
      Store["Zustand workspaceStore\n(状态 / 草稿 / 视图控制)"]
      Autosave["autosaveCoordinator\n(450ms 防抖 + 单笔记串行队列)"]
    end
    OPT["Options Page\n(BackupPanel + 只读存储诊断)"]
    BG["Background Service Worker\n(src/entrypoints/background.ts)"]
    subgraph DataLayer["Persistence & Validation Layer"]
      Repos["Repositories\n(folder / note / prefs / backup / probe)"]
      Schemas["Zod v4 Schemas\n(src/schemas/notes.ts)"]
      Client["StorageClient\n(严格命名空间前缀守卫)"]
    end
    STORAGE[("chrome.storage.local\nLocal-first Persistence")]
  end

  Toolbar -- "openPanelOnActionClick: true" --> SP
  Tree <--> Store
  Editor <--> Store
  Store --> Autosave
  Autosave --> Repos
  Store --> Repos
  OPT --> Repos
  BG --> Repos
  Repos --> Schemas
  Repos --> Client
  Client --> STORAGE
  SP -. "runtime.openOptionsPage()" .-> OPT
```

### 技术栈分工

- **构建与打包**：WXT 管理 `src/entrypoints/` 入口识别、自动生成 MV3 `manifest.json`，输出开发构建 `.output/chrome-mv3-dev`、生产构建 `.output/chrome-mv3` 与安装包 `.output/side-memo-<version>-chrome.zip`。
- **状态与校验**：Zustand v5（`src/stores/workspaceStore.ts`）管理工作区状态与内存草稿；Zod v4（`src/schemas/notes.ts`）作为所有持久化实体与备份信封的单一运行时校验契约。
- **界面与样式**：React 19 + Ant Design v6（默认主题算法 `theme.defaultAlgorithm` + `zh_CN` 简体中文）+ CSS Modules（原生 CSS Grid / Flexbox / Media Queries）。统一视觉规范为 UI 正文 `14px`、编辑器正文 `15–16px`（`--crepe-base-font-size: 15px`）、辅助文字 `13px`、卡片标题 `15–16px`、页面标题 `18px`、默认控件高度 `32px`。
- **权限边界**：严格保持最小权限——默认仅声明 `sidePanel` 与 `storage`，仅在用户主动连接 Dropbox 时按需申请 `optional_permissions: ["identity"]`，保持零 `host_permissions`、零 `content_scripts`、零 `tabs` / `scripting` / `contextMenus`。

---

## 2. 扩展入口职责划分

### 2.1 Side Panel 工作区 (`src/entrypoints/sidepanel/`)

- **定位**：SideMemo 的主笔记工作区（`side_panel.default_path: "sidepanel.html"`）。Phase 1 的 `StorageProbeCard` 已从侧边栏主界面彻底退役，工作区完全聚焦日常笔记流。
- **核心数据流**：
  1. `App.tsx` 启动时触发 `workspaceStore.initialize()`，从 `folderRepository`、`noteRepository`、`workspacePrefsRepository` 并行加载活跃目录、活跃笔记、回收站笔记与上次展开/选中偏好。
  2. 用户在标题输入框或 `MarkdownEditor` 中编辑时，变更先写入 `workspaceStore.drafts[noteId]`（保持即时响应），同时调度 `autosaveCoordinator.scheduleSave(noteId, snapshot)`。
  3. `autosaveCoordinator` 采用 **450ms 防抖** 与 **单笔记粒度 Promise 串行写入队列**，避免并发 I/O 乱序覆写；在切换笔记、切换源码/所见即所得视图、移动/置顶/删除笔记，以及页面触发 `visibilitychange`（隐藏）或 `pagehide` 时强制 `flush`。
  4. 若 `chrome.storage.local` 写入失败，内存草稿严格保留，底部状态栏与顶部错误提示展示具体失败原因并提供一键重试（`retrySaveActiveNote`）。
- **实时响应式架构（320–1600px）**：
  - 断点划分：`320–479px`（窄屏单栏切换）、`480–767px`（常规单栏切换）、`768px+`（宽屏左右双栏，主内容区无 `max-width: 720px` 限制，实测扩展至 `1600px`）。
  - **禁止跨断点卸载编辑器**：文件树面板（`sidebarPane`）与编辑器面板（`editorPane`）始终位于稳定的 DOM 树中，通过 CSS Media Queries 与 `data-mobile-pane` 属性控制单双栏切换；`< 480px` 进入编辑态时隐藏顶栏品牌 Logo，仅保留 `← 返回列表` 与 `设置` 按钮，避免窄屏顶栏拥挤。

### 2.2 Options 独立设置页 (`src/entrypoints/options/`)

- **定位**：独立标签页运行的设置与数据管理中心（`options_ui.open_in_tab: true`，保留 `max-width: 840px` 居中阅读宽度）。
- **核心职责**：
  - **本地数据备份与恢复（`BackupPanel`）**：调用 `backupRepository.exportBackup()` 生成带时间戳的本地 JSON 备份下载；导入时经由 `parseAndValidateBackup` 做严格 Zod v4 校验、重复 ID 检查与孤儿 `folderId` 归一化，向用户展示活跃目录/活跃笔记/回收站笔记预览计数后，再由用户显式确认执行“合并导入（默认）”或“覆盖导入（需二次确认）”。
  - **扩展运行摘要与只读存储诊断**：展示 Manifest 版本、最小权限清单、本地隐私声明、`SCHEMA_VERSION`、业务数据计数（活跃目录/活跃笔记/回收站笔记）以及隔离的 Phase 1 探针命名空间只读状态。
  - **零编辑器预加载**：通过 `React.lazy` 隔离编辑器依赖，`options.html` 产物不预加载任何 Milkdown/CodeMirror chunk。

### 2.3 Background Service Worker (`src/entrypoints/background.ts`)

- **定位**：Manifest V3 后台事件驱动脚本（`background.service_worker: "background.js"`）。
- **职责**：
  - 启动与 `onInstalled` 时配置 `browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`。
  - 响应强类型轻量消息（`PING_BACKGROUND` 与 `READ_STORAGE_PROBE`）。
- **生命周期约束**：所有监听器在 `defineBackground` 顶层同步注册；异步消息处理器同步返回 `true` 并通过 `sendResponse` 回调返回；严禁持有需要跨休眠持久化的内存业务状态，不采用任何 hack 保活。

---

## 3. 二级文件树与严格 Schema 边界

SideMemo 采用**严格二级文件树模型**，兼顾窄侧边栏可读性与清晰的信息层级：

- **第一级（根目录）**：包含一级文件夹（`Folder`）与根目录平铺笔记（`Note.folderId === null`）。
- **第二级（文件夹内）**：仅允许存放笔记（`Note.folderId === Folder.id`）。
- **强 Schema 边界（无 `parentId`）**：
  - `FolderSchema` 使用 Zod `z.strictObject`，**明确不含 `parentId` 字段**；任何携带 `parentId` 或未声明字段的记录在校验与备份导入阶段即被拒绝。
  - 文件夹操作菜单仅提供“在此目录新建笔记”“重命名”“删除目录”，交互层与数据层双重禁止三级及以上嵌套。
- **关键数据一致性策略**：
  - **非空目录删除**：默认策略为 `move-to-root`——软删除目录的同时，将其下所有活跃子笔记批量回迁至根目录（`folderId = null`，保持各笔记 UUID 不变、递增 `revision`）；也支持用户显式选择 `move-to-trash` 将目录内笔记一并移入回收站。
  - **回收站防孤儿恢复**：恢复软删除笔记时若原所属目录已删除或不存在，`noteRepository.restore` 自动将 `folderId` 回退为 `null`（根目录），杜绝不可见孤儿记录。
  - **全局实时搜索**：`FileTreePanel` 实时过滤全部活跃笔记，同时匹配 `title` 与 `content`，结果列表明确标注所属目录名（根目录或具体文件夹名）并展示正文命中摘要。

---

## 4. Milkdown Crepe 编辑器集成架构

编辑器封装于 `src/features/editor/MarkdownEditor.tsx`，通过 `React.lazy(() => import('@/features/editor/MarkdownEditor'))` 在 Side Panel 中按需懒加载：

1. **按需组合 `CrepeBuilder`（8 项特性）**：
   - 使用 `@milkdown/crepe/builder` 精确启用 `cursor`、`listItem`、`linkTooltip`、`blockEdit`、`placeholder`、`toolbar`、`codeMirror`、`table` 8 项核心特性，避免无用特性冗余。
   - 配套 `src/features/editor/crepeLocale.ts`（`ZH_CN_CREPE_LOCALE`）提供全中文化的悬浮工具栏、斜杠菜单与代码块交互标签。
2. **15 种精选按需加载的 CodeMirror 6 语言**：
   - 在 `src/features/editor/curatedLanguages.ts` 中通过 `LanguageDescription.of({ load: async () => ... })` 仅注册 15 种高频语言（JavaScript、TypeScript、JSX、TSX、JSON、HTML、CSS、Markdown、Python、SQL、YAML、Go、Rust、Java、C/C++），彻底规避全量 `@codemirror/language-data` 导致的扩展包体积膨胀。
3. **纯 Markdown 单一真相源与 `preserveSource: true`**：
   - 持久化层仅存储纯 UTF-8 Markdown 字符串，开启 `preserveSource: true` 尽量保留原始 Markdown 写法（如注释、双链文本等）；仅当编辑器内容与上次同步值发生真实差异（dirty）时才触发 `onChange` 与自动保存。
   - 源码模式（`textarea`）与 WYSIWYG 模式共享同一 `MarkdownEditor` 容器，切换时先 `flush` 当前编辑器缓冲再双向同步，支持“复制源码”与侧边栏单篇 `.md` 文件导出（`src/utils/exportFile.ts`）。
4. **中文 IME 组合态保护**：
   - 在编辑器独立挂载节点上捕获 `compositionstart` / `compositionend` 事件，并结合 ProseMirror `editorView.composing` 检查：组合输入期间暂停对外触发 `markdownUpdated` 回调，在 `compositionend` 后的 `queueMicrotask` 中读取最终 Markdown 同步上屏，防止拼音组合过程中的状态回流或重复字符。
5. **零外部资源与安全外链点击拦截**：
   - CSS 全部本地打包，通过 `--crepe-font-title` / `--crepe-font-default` / `--crepe-font-code` 覆盖为本地系统字体栈，不加载任何远程字体、图标或 CDN。
   - 挂载节点拦截所有 `a[href]` 点击事件，经由 `src/features/editor/linkSecurity.ts` 仅放行 `http:`、`https:`、`mailto:` 协议并以 `window.open(url, '_blank', 'noopener,noreferrer')` 打开；严格拦截 `javascript:`、`data:`、`vbscript:`、`file:` 等危险协议。
6. **稳定实例挂载**：
   - 父组件仅以 `key={activeNote.id}` 标识编辑器实例（切换笔记才重建，调整侧边栏宽度绝不重建），且 `useEffect` 为每次挂载创建独立子 `mountNode`，确保 React 19 StrictMode 双挂载安全无残留。

---

## 5. 本地存储模型与 Phase 2B 多设备同步前置设计

### 5.1 存储访问边界与命名空间隔离

所有本地持久化读写均经由 `src/repositories/storageClient.ts`（封装 `wxt/browser` 的 `browser.storage.local`），严禁在 UI 中直接操作原始存储 API。

| 键 / 前缀                           | 对应仓储 / 服务            | 用途                                                                  |
| ----------------------------------- | -------------------------- | --------------------------------------------------------------------- |
| `sidememo:v1:folders:<uuid>`        | `folderRepository`         | 一级文件夹独立记录，修改单个目录不影响其他键                          |
| `sidememo:v1:notes:<uuid>`          | `noteRepository`           | 笔记独立记录，自动保存仅写单键，避免全量写放大                        |
| `sidememo:v1:meta:schema`           | `workspacePrefsRepository` | 存储结构元信息（`schemaVersion: 1`）                                  |
| `sidememo:v1:meta:import-lock`      | `workspaceImportSync`      | 跨页面导入独占锁与心跳租约记录，防止并发导入并维持长导入锁定          |
| `sidememo:v1:meta:import-sync`      | `workspaceImportSync`      | 跨页面导入完成同步标记，驱动所有打开的 Side Panel 自动重载数据        |
| `sidememo:v1:meta:replace-recovery` | `backupRepository`         | 覆盖导入持久化恢复快照与阶段状态，支持中断/回滚失败后的恢复           |
| `sidememo:v1:prefs:workspace`       | `workspacePrefsRepository` | 目录展开状态（`expandedFolderIds`）与上次打开笔记                     |
| `sidememo:v1:cloud:device-id`       | `cloudBackupRepository`    | 本机安装实例稳定 UUID，用于标识云端备份来源设备                       |
| `sidememo:v1:cloud:dropbox:session` | `cloudBackupRepository`    | Dropbox OAuth Token 与会话隔离 ID（严禁导出、同步或 UI 暴露）         |
| `sidememo:v1:cloud:dropbox:state`   | `cloudBackupRepository`    | 多维度云端备份状态（连接态、自动开关、待备份标记、指纹、`rev`、异常） |
| `sidememo:v1:cloud:backup-lock`     | `cloudBackupRepository`    | 跨页面云端备份写入租约锁（配合 `navigator.locks` 严格串行）           |
| `sidememo:phase1:probe:`            | `storageProbeRepository`   | Phase 1 历史诊断探针命名空间，与正式业务键物理隔离                    |

- **严格前缀白名单**：`StorageClient.clearByPrefix` 校验正则 `/^sidememo:[a-z0-9_-]+(?::[a-z0-9_-]+)*:$/`，拒绝根前缀、空串、通配符或非 `sidememo:` 键前缀；覆盖导入仅清理 `sidememo:v1:folders:` 与 `sidememo:v1:notes:`，绝不触碰 `prefs`、`meta` 或 `probe` 数据。
- **防御性读取**：单条记录若因外部异常损坏，`safeParse` 仅输出 `console.warn` 并跳过损坏项，保证其余数据正常加载。

### 5.2 Phase 2B V1 Dropbox 云端备份与恢复架构

Phase 2B V1 在保持本地优先不变的前提下，通过 `src/features/cloudBackup/` 落地单主设备自动云端备份与手动恢复：

- **OAuth 2.0 + PKCE（S256）与零 `host_permissions`**：复用 T1 已验证的 `chrome.identity.launchWebAuthFlow()` + `chrome.identity.getRedirectURL()` 公开客户端流程，零 `client_secret`、零自建后端；Dropbox 仅授予 App Folder 最小 Scopes（`files.metadata.read`、`files.content.read`、`files.content.write`），Singleflight + Web Lock 统一刷新短期 Access Token。
- **独立云端备份信封与 `rev` 条件写入**：固定写入 `/sidememo-backup-v1.json`（`CloudBackupEnvelopeSchema`，含 `formatVersion`、`app`、`sourceDeviceId`、`generatedAt` 与复用的 `BackupPayloadSchema`）。更新严格采用 `WriteMode.update(expectedRev)` + `autorename: false` + `strict_conflict: true`，遇 HTTP 409 立即停止自动写入并交由用户显式恢复或接管。
- **防漏同步对账与恢复隔离**：除业务写入后持久化 `localMutationSeq` 与 `pendingChanges` 外，每次打开 Side Panel / Options 均执行规范化 SHA-256 指纹对账以弥补 `chrome.storage.local` 非跨键 ACID 边界；云端恢复复用 `workspaceImportSync` 与 `backupRepository` 独占锁与恢复快照机制，恢复期间禁止自动备份，恢复成功后保持自动备份暂停等待用户确认。

---

## 6. 跨入口通信与安全约束

1. **存储即单一事实源**：Side Panel、Options 与 Background 共享同一 `chrome.storage.local`，无需在 Service Worker 中维护易丢失的内存状态机。
2. **强类型消息与运行时守卫**：跨入口消息定义在 `src/types/messages.ts`，由 `src/services/runtimeBridge.ts` 统一封装并做运行时结构守卫。
3. **零远程代码与零遥测**：构建产物中不包含任何远程脚本、外部样式/字体或静默上报请求；自动化 E2E 测试持续监控所有网络请求，拦截任何非 `chrome-extension://`、`data:`、`blob:` 的意外请求。
