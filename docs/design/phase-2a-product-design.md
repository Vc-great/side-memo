# SideMemo Phase 2A 产品与技术设计文档

> **文档状态**：Phase 2A 设计与落地基线（数据层、业务功能与编辑器选型均已通过 T02 专项实测确认并全量落地）  
> **适用范围**：Chrome Manifest V3 侧边栏本地笔记核心功能（二级文件树、WYSIWYG Markdown 编辑器、响应式布局、本地存储与 JSON 备份恢复）  
> **权限与隐私边界**：仅使用 `sidePanel` 与 `storage` 两项最小权限；零远程代码、零外部 CDN/字体、零未经授权的网络请求。

---

## 1. 目标与范围界定

Phase 2A 的核心目标是交付一个**轻量、可靠、本地优先（Local-first）、在窄宽侧边栏下均顺手**的日常 Markdown 笔记工作区，同时为 Phase 2B 可选多设备同步提前铺平数据模型基础。

### 1.1 本阶段交付范围（In Scope）

1. **二级文件树组织**：根目录支持一级文件夹与根目录笔记，文件夹下支持二级笔记；支持新建、重命名、移动、置顶、全局搜索、展开状态恢复与简易回收站。
2. **类 Typora 所见即所得（WYSIWYG）Markdown 编辑器**：单一 Markdown 文本持久化、选区悬浮工具栏、源码视图（收口在“更多”菜单）与严格本地安全边界。
3. **全宽度响应式工作区**：实时适配 `320–479px`、`480–767px` 与 `768px+`（验证至 `1600px`），切换宽度不丢草稿、不重建编辑器。
4. **本地数据层与备份恢复**：基于 `chrome.storage.local` + Zod 运行时校验的独立实体仓储，并在 Options 页面提供 JSON 手动导出、预览校验与合并/覆盖导入。
5. **Phase 1 探针退役**：移除侧边栏主界面中的 Phase 1 存储验证面板，将工作区完整交还给笔记功能；必要的扩展与存储诊断信息保留在 Options 页面。

### 1.2 明确不在本阶段范围内（Out of Scope）

- 多级嵌套子文件夹（3 级及以上目录）。
- 云端账号、WebDAV/GitHub 自动同步与端到端加密（留待 Phase 2B/后续阶段，仅在本阶段预留数据字段）。
- 网页一键剪藏、右键菜单与提示词管理（需额外权限评估，留待后续阶段）。
- 多语言切换框架（本阶段继续统一默认简体中文 `zh-CN`）。

---

## 2. 二级文件树与笔记管理设计

### 2.1 结构约束：严格二级模型

为了兼顾侧边栏有限宽度下的清晰层级与零心智负担，SideMemo 严格限定为**二级文件树**：

- **第一级（根目录）**：包含**一级文件夹**与**根目录散落笔记**（`folderId = null`），在同一个紧凑文件树列表中统一展示（文件夹置前、根目录笔记紧随其后），移除不必要的分组标题以提升侧边栏信息密度。
- **第二级（文件夹内）**：仅允许存放**笔记**（`folderId = <Folder.id>`），通过紧凑缩进与轻量竖向层级引导线清晰表达归属关系。
- **强约束**：**严禁多级嵌套子文件夹**。
  - 数据层：`FolderSchema` 使用 `z.strictObject` 且不包含 `parentId` 字段，任何携带 `parentId` 的数据在校验阶段即被拒绝。
  - 交互层：每个文件夹行右侧直接提供**快捷新建笔记图标（一级入口）**，点击后即刻在该目录内创建笔记、自动展开目录并进入编辑状态，无需打开更多菜单；文件夹“更多”菜单仅收口低频操作“重命名”“删除目录”，严格不提供“新建子文件夹”。

### 2.2 文件夹生命周期与状态恢复

| 能力                       | 交互与业务规则                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 新建文件夹                 | 校验非空且去首尾空格（1–100 字符）；生成稳定 UUID；自动分配递增 `sortOrder`；初始化存储元信息。                                                                                                                                                                                                                                                                                                                         |
| 重命名文件夹               | 校验合法名称后仅更新 `name` 与 `updatedAt`，**严格保持 `id` 不变**，不影响其下任何笔记归属。                                                                                                                                                                                                                                                                                                                            |
| 展开/折叠状态恢复          | 每次展开/收起文件夹同步更新 `WorkspacePrefs.expandedFolderIds`（去重存储），下次打开侧边栏自动恢复上次展开状态；同时记录 `lastActiveNoteId` 恢复上次编辑的笔记。                                                                                                                                                                                                                                                        |
| 删除非空文件夹（默认策略） | **默认策略为“保留笔记并移回根目录”**（`noteAction: 'move-to-root'`）：将文件夹标记软删除（`deletedAt = now`），同时将其下全部活跃子笔记批量设为 `folderId = null`（保持各笔记 UUID 不变、递增 `revision` 与 `updatedAt`），通过单次 `chrome.storage.local` 批量写入（`setMany`）落盘。确认弹窗同时可提供可选的“连同文件夹内笔记移入回收站”（`noteAction: 'move-to-trash'`）选项，默认不勾选，最大限度防止误删用户内容。 |

### 2.3 笔记管理、一键复制、排序与搜索

- **基础操作**：支持在根目录或指定文件夹下新建笔记、修改标题/正文、在“根目录 ↔ 任意活跃文件夹”之间移动（移动时保持 UUID 不变、递增 `revision`）、置顶/取消置顶。
- **一键复制完整 Markdown 正文（一级入口）**：
  - **三处直接可见入口**：文件树每篇笔记行右侧、搜索结果每条卡片右侧、当前编辑器顶部导航栏右侧均提供直接可见的复制图标按钮（`CopyOutlined`），复制成功后短暂切换为绿色 `CheckOutlined` 勾选反馈并提示成功，失败时给出明确错误反馈。
  - **严格正文语义**：默认仅复制完整 Markdown 正文（`content`），**不追加标题、时间戳或其他额外信息**；正在编辑的笔记优先读取实时编辑器/最新草稿内容。
  - **零干扰交互**：在文件树或搜索结果中点击一键复制不会切换当前正在编辑的笔记。
- **默认排序规则**：
  - 文件夹按 `sortOrder` 升序，次序相同按 `createdAt` 升序。
  - 笔记（同一作用域或全局列表）按 `pinned` 降序（置顶优先），其次按 `updatedAt` 倒序排列。
- **全局实时搜索**：
  - 顶部搜索框支持实时过滤全部活跃笔记，**同时匹配标题（`title`）与 Markdown 正文（`content`）**（忽略大小写）。
  - 搜索结果列表采用扁平清晰卡片展示：包含标题（长标题省略 + Tooltip）、正文命中摘要片段、**所属文件夹名称**（根目录笔记标注“根目录”）以及右侧直接可用的**快捷复制图标**。

### 2.4 简易回收站与孤儿防护

- **软删除**：删除笔记仅设置 `deletedAt = now`（保留原始 `folderId` 与 `pinned` 状态），移出正常文件树并进入“回收站”视图。
- **恢复与防孤儿机制**：恢复笔记时清空 `deletedAt`。若该笔记原本归属的文件夹已被删除或不存在，仓储层**自动将 `folderId` 回退为 `null`（根目录）**，确保恢复后的笔记始终可见、绝不成为孤儿记录。
- **彻底删除与清空回收站**：支持单条永久删除（`hardDelete`）与一键清空回收站（`emptyTrash`）；清空操作仅删除 `deletedAt !== null` 的笔记与文件夹记录，绝不影响活跃数据或其他命名空间。

---

## 3. 所见即所得（WYSIWYG）Markdown 编辑器架构

### 3.1 编辑体验定位

SideMemo 面向高频随手记录，采用**类 Typora 的即时渲染（WYSIWYG）编辑体验**：

- 单一画布内输入 `# `、`> `、`- `、` ``` `、`- [ ] ` 等标准 Markdown 语法即时渲染为清晰排版。
- 避免常驻厚重的传统富文本顶部工具栏，释放侧边栏宝贵的纵向空间。
- 选中文本时弹出轻量的**选区悬浮格式化工具栏**（粗体、斜体、删除线、行内代码、链接等），鼠标与键盘操作均低干扰。
- **Markdown 源码视图**收口至编辑器右上角“更多（More）”菜单（与“置顶 / 移动到文件夹 / 删除笔记”并列），便于高级用户查看原始语法、批量粘贴纯文本或排查格式问题。

### 3.2 选型落地结果（已通过 T02 实测确认并落地）

- **最终选型**：**Milkdown Crepe（`@milkdown/crepe@7.26.0`）**，已通过 **T02 专项实测验证**并完成正式落地集成。
- **核心集成配置**：
  - 使用 `@milkdown/crepe/builder`（`CrepeBuilder`）精确按需装配 **8 项核心特性**：`cursor`、`listItem`、`linkTooltip`、`blockEdit`、`placeholder`、`toolbar`、`codeMirror`、`table`。
  - 仅注册 **15 种精选按需动态加载的 CodeMirror 6 语言**（`src/features/editor/curatedLanguages.ts`：JS/TS/JSX/TSX/JSON/HTML/CSS/Markdown/Python/SQL/YAML/Go/Rust/Java/C/C++），避免引入全量 `@codemirror/language-data`。
  - 开启 `preserveSource: true` 保持原始 Markdown 语法保真，配套 `ZH_CN_CREPE_LOCALE`（`src/features/editor/crepeLocale.ts`）提供简体中文工具栏与交互提示。
- **实测产物与性能指标**：
  - 生产构建目录 `.output/chrome-mv3` 总大小 **`2.83 MB`**（`2,830,079 bytes`），可安装 ZIP 包 `.output/side-memo-0.1.0-chrome.zip` **`934.60 kB`**（`934,595 bytes`）。
  - 通过 `React.lazy(() => import('@/features/editor/MarkdownEditor'))` 独立拆包，**Options 页面（`options.html`）零编辑器 chunk 预加载**，Side Panel 主入口按需加载编辑器。
  - MV3 真实扩展构建验证通过：**零 `eval` / `new Function` / 内联脚本、零外部字体/CDN、零未授权网络请求**。
- **已落地的 5 项工程缓解措施**：
  1. **中文 IME 组合态保护**：在编辑器独立挂载节点捕获 `compositionstart` / `compositionend` 并结合 `editorView.composing` 检测，组合输入期间跳过 `markdownUpdated` 外发，在 `compositionend` 后的 `queueMicrotask` 中同步最终上屏内容。
  2. **320px / 侧边栏 CSS 覆盖与单行紧凑工具栏**：覆盖 Crepe 默认 120px 桌面左右边距，统一 `--crepe-base-font-size: 15px`（行高 `1.7`）与本地系统字体栈，约束悬浮选区工具栏保持单行不折行，表格与代码块内置容器级横向滚动防止撑破页面。
  3. **稳定实例挂载防缩放重建**：仅以 `key={activeNote.id}` 标识编辑器组件，严禁因视口跨断点而卸载重建编辑器 DOM，连续拖拽缩放期间保持同一 `.ProseMirror` 实例且草稿不丢失。
  4. **仅 dirty 状态自动保存**：结合 `preserveSource: true` 与 `lastSyncedMarkdownRef` 差异比对，单纯加载/浏览/切换笔记绝不触发无意义回写。
  5. **安全外链协议白名单**：通过 `src/features/editor/linkSecurity.ts` 拦截所有锚点点击，仅允许 `http:`、`https:`、`mailto:` 并以 `noopener,noreferrer` 新标签页打开，严格拦截 `javascript:` / `data:` 等危险协议。

### 3.3 单一持久化格式与语法保真策略

- **纯 Markdown 字符串为唯一真相源**：`Note.content` 始终存储标准 UTF-8 Markdown 字符串，不持久化 ProseMirror JSON 或渲染后 HTML，确保备份文件长期可读、可跨工具迁移。
- **支持语法集合**：CommonMark 基础语法 + 常用 GFM 扩展（标题 H1–H6、段落、加粗/斜体/删除线、行内代码、围栏代码块、引用块、有序/无序列表、任务列表 `- [ ]`、表格、分割线、链接）。
- **防无意义重写策略**：
  - 仅加载、浏览或切换笔记时，若用户未实际产生内容变更（未进入 dirty 状态），绝不将编辑器重新序列化的字符串写回存储，保护原始 Markdown 格式与 `updatedAt` / `revision` 不被误污染。
  - 在源码视图与 WYSIWYG 视图之间切换时，优先刷盘当前视图内容并保持内容一致。

### 3.4 编辑器安全与离线边界

1. **零远程资源**：禁止编辑器主题自动请求外部字体、表情 CDN 或远程脚本；图片功能在 Phase 2A 不发起任何外链抓取或远程图床上传。
2. **外链安全打开**：点击笔记内链接时仅允许安全协议（`http:`、`https:`、`mailto:`），拦截 `javascript:` / `data:` 等危险协议；打开外部链接使用新标签页且附带 `noopener,noreferrer`。
3. **粘贴安全消毒**：外部网页粘贴内容经过编辑器 Schema 白名单过滤，剥离 `<script>`、内联事件属性与危险标签，仅保留受支持的安全 Markdown 结构或降级为纯文本。

---

## 4. 响应式 UI 布局与视觉规范

遵循 `AGENTS.md` 与 `src/styles/theme.ts` 确立的统一视觉体系，采用 Ant Design v6 默认主题算法（`theme.defaultAlgorithm` + `zh_CN`）与原生 CSS Grid / Flexbox / Media Queries。

### 4.1 统一字号、图标化工具栏与控件规范

| 视觉元素          | 规范值                          | 说明                                                                                                                                                |
| ----------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 界面正文字号      | `14px`                          | 列表项、菜单、按钮、弹窗正文                                                                                                                        |
| 编辑器正文字号    | `15–16px`                       | 提升长时间阅读与写作舒适度，行高 `1.65–1.75`                                                                                                        |
| 辅助信息字号      | `13px`                          | 时间戳、文件夹徽标、保存状态提示、空状态说明                                                                                                        |
| 卡片 / 区块标题   | `15–16px`                       | Options 设置区块标题、空状态标题                                                                                                                    |
| 页面 / 笔记主标题 | `18px`                          | 侧边栏顶栏标题、编辑器标题输入区、Options 页标题                                                                                                    |
| 默认控件高度      | `32px`                          | 搜索框、输入框、选择器与工具栏图标统一标准高度                                                                                                      |
| 图标化操作按钮    | 图标 `16–18px` / 热区 `28–32px` | 高频操作采用无文字图标按钮（顶栏/工具栏 `32×32px`，行内快捷操作 `28×28px`），统一配置 Ant Design `Tooltip`、`aria-label` 与 `:focus-visible` 焦点环 |

- **高频操作一级可见与低频收口原则**：
  - Side Panel 顶栏设置、工具栏新建笔记/新建目录/回收站、目录行快捷新建笔记、笔记行/搜索结果/编辑器顶部一键复制、窄屏与回收站返回、更多触发器全部采用无文字图标按钮，确保高频操作无需进入二级菜单。
  - 侧边栏工具栏将搜索框与新建笔记、新建目录、回收站图标整合至紧凑单行（与右侧编辑器导航栏底线对齐），移除大面积文字按钮及冗余分组标题。
  - 删除确认、覆盖导入确认、自动保存失败重试、空状态引导等关键确认/恢复动作保留清晰中文文字按钮。
  - 长目录名与长笔记标题统一单行省略并配合 Ant Design `Tooltip`，笔记选中态采用左侧品牌蓝指示条 + 浅蓝底，行级悬浮态与焦点态高亮右侧快捷操作图标。

### 4.2 三档宽度断点与交互行为

| 视口宽度区间                      | 布局形态                                    | 交互细节                                                                                                                                                                                              |
| --------------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `320–479px`（窄屏）               | **单栏视图切换**（文件树视图 ↔ 编辑器视图） | 文件树态展示顶栏（品牌 + 设置图标）与单行搜索图标工具栏；进入编辑态时自动隐藏外层顶栏，将**返回、目录信息、一键复制与更多操作**合并至单行紧凑导航栏（`44px`），最大化写作区可视面积且严格零横向滚动。 |
| `480–767px`（常规）               | **单栏视图切换**                            | 与窄屏共用合并紧凑导航栏与清晰的单栏切换心智，提供更充裕的阅读留白与点击热区，避免在中等宽度强行塞入过窄的双栏。                                                                                      |
| `768px+`（宽屏，验证至 `1600px`） | **左右分栏工作区**（左文件树 + 右编辑器）   | 左侧紧凑文件树（`clamp(272px, 27vw, 310px)`），右侧编辑器主区域自动扩展（不设 `max-width: 720px` 硬限制），左右工具栏与编辑器导航栏保持统一高度对齐。                                                 |

### 4.3 实时缩放不丢状态架构要求

当用户拖动 Chrome 侧边栏边缘跨越 `768px` 断点时：

- **单一编辑器挂载树**：禁止使用 `if (isWide) return <DesktopLayout><Editor/></DesktopLayout> else return <MobileLayout><Editor/></MobileLayout>` 这类会导致 React 卸载并重建编辑器子树的条件渲染。
- 正确实现方式：文件树面板与编辑器面板始终位于稳定的 DOM 层级，通过 CSS 媒体查询与 `data-pane-view` 状态类控制显隐与双栏 Grid 排布；当前编辑内容、未保存草稿、活跃笔记 ID 与保存状态全部托管在 Zustand Store 中，确保宽度变化零闪烁、零丢字。

### 4.4 Options 页面定位与 Phase 1 探针退役

- **Side Panel**：完全聚焦笔记工作区（文件树、搜索、回收站、编辑器、自动保存状态），移除 Phase 1 的 `StorageProbeCard`，顶栏保留快捷入口调用 `browser.runtime.openOptionsPage()` 打开设置页。
- **Options 页面**（独立标签页，保留 `max-width: 840px` 居中阅读宽度）：
  - **数据备份与恢复**：一键导出 JSON 备份文件；选择本地 JSON 文件进行校验解析、展示预览统计，并确认执行“合并导入”或“覆盖导入”。
  - **存储与运行诊断**：展示当前 Schema 版本、本地文件夹/活跃笔记/回收站数量统计、存储占用估算与最小权限清单。

---

## 5. 数据模型与本地存储架构

### 5.1 实体 Schema（`src/schemas/notes.ts`，Zod 运行时校验）

所有读写均通过 Zod Schema 严格校验（`SCHEMA_VERSION = 1`）：

1. **`Folder`（一级文件夹）**
   - `id`: UUID 字符串（主键，重命名永不变更）
   - `name`: 非空去空格字符串（1–100 字符）
   - `sortOrder`: 非负整数（`>= 0`）
   - `createdAt`: ISO 8601 时间字符串
   - `updatedAt`: ISO 8601 时间字符串
   - `deletedAt`: ISO 8601 时间字符串或 `null`（软删除墓碑）
   - _严格禁止 `parentId` 字段_。

2. **`Note`（笔记）**
   - `id`: UUID 字符串（主键，编辑/移动/恢复永不变更）
   - `folderId`: UUID 字符串或 `null`（`null` 表示根目录）
   - `title`: 字符串（0–200 字符，允许空串由 UI 展示“无标题笔记”）
   - `content`: 字符串（纯 Markdown 文本）
   - `pinned`: 布尔值
   - `createdAt`: ISO 8601 时间字符串
   - `updatedAt`: ISO 8601 时间字符串
   - `revision`: 正整数（`>= 1`，每次变更单调递增）
   - `deletedAt`: ISO 8601 时间字符串或 `null`（软删除墓碑）

3. **`WorkspacePrefs`（工作区偏好）**
   - `expandedFolderIds`: `string[]`（当前展开的文件夹 ID 集合）
   - `lastActiveNoteId`: `string | null`（上次打开的笔记 ID）
   - `updatedAt`: ISO 8601 时间字符串

4. **`StorageMeta`（存储元信息）**
   - `schemaVersion`: 正整数（当前为 `1`）
   - `updatedAt`: ISO 8601 时间字符串

5. **`BackupPayload`（备份信封格式）**
   - `app`: 字面量 `'SideMemo'`
   - `schemaVersion`: 字面量 `1`
   - `exportedAt`: ISO 8601 时间字符串
   - `folders`: `Folder[]`（包含活跃与软删除文件夹，完整保留状态）
   - `notes`: `Note[]`（包含活跃与软删除笔记，完整保留状态）

### 5.2 Chrome Storage 命名空间与键划分

全部正式业务键统一位于 `sidememo:v1:` 命名空间下，且按实体独立分键存储：

| 键 / 前缀                           | 对应仓储 / 服务            | 设计目的                                                               |
| ----------------------------------- | -------------------------- | ---------------------------------------------------------------------- |
| `sidememo:v1:folders:<uuid>`        | `folderRepository`         | 单文件夹独立存储，增改单个文件夹无需覆写全量列表。                     |
| `sidememo:v1:notes:<uuid>`          | `noteRepository`           | 单笔记独立存储，自动保存时仅写入当前笔记键，避免写放大与覆盖其他笔记。 |
| `sidememo:v1:meta:schema`           | `workspacePrefsRepository` | 记录当前 `schemaVersion`，为后续版本迁移提供依据。                     |
| `sidememo:v1:meta:import-lock`      | `workspaceImportSync`      | 跨页面导入独占锁与心跳租约，防止并发导入并维持长导入写入隔离。         |
| `sidememo:v1:meta:import-sync`      | `workspaceImportSync`      | 跨页面导入完成同步标记，确保多个打开的 Side Panel 可靠刷新数据。       |
| `sidememo:v1:meta:replace-recovery` | `backupRepository`         | 覆盖导入持久化恢复快照与阶段状态，支持中断或回滚失败后的恢复与导出。   |
| `sidememo:v1:prefs:workspace`       | `workspacePrefsRepository` | 持久化展开目录与上次打开笔记，损坏时安全回退默认值。                   |
| `sidememo:phase1:probe:`            | `storageProbeRepository`   | Phase 1 历史验证命名空间，严格与 `sidememo:v1:` 物理隔离。             |

> **隔离承诺**：仓储层所有清理操作均受 `StorageClient.clearByPrefix` 的严格前缀白名单约束，绝不调用无过滤的 `browser.storage.local.clear()`。

### 5.3 面向 Phase 2B 多设备同步的前置设计

本阶段虽完全离线运行，但数据结构已天然满足多设备增量同步与冲突处理前提：

- **全局唯一稳定主键（UUID v4）**：文件夹重命名、笔记移动或恢复均不改变 `id`，跨设备合并不会产生主键碰撞。
- **软删除墓碑（`deletedAt`）**：删除操作默认保留墓碑时间戳，便于后续同步将删除事件传播至其他设备，防止已删笔记“复活”。
- **单调修订号（`revision`）+ UTC 时间戳（`updatedAt`）**：支持变更检测、乐观版本保护与 Last-Write-Wins / 冲突副本策略。
- **独立实体分键**：单条记录同步拉取与落盘粒度与本地存储键一一对应。

---

## 6. 自动保存与数据安全机制

### 6.1 自动保存链路设计

```mermaid
flowchart LR
  Input["用户编辑标题/正文"] --> Draft["Zustand 内存草稿<br/>(isDirty = true)"]
  Draft --> Debounce["防抖调度 (450ms)"]
  Debounce --> Queue["单笔记串行写入队列<br/>(Per-note Promise Chain)"]
  Queue --> Repo["noteRepository.updateContent<br/>(revision + 1)"]
  Repo --> Storage[("chrome.storage.local<br/>sidememo:v1:notes:<id>")]
  Repo -- "写入成功" --> Saved["状态: 已保存"]
  Repo -- "写入失败" --> Retain["保留内存草稿 + 显式错误提示 + 重试按钮"]
```

1. **防抖（Debounce）**：常规连续输入合并在 450ms 静默后落盘，减少高频 I/O 抖动。
2. **按笔记粒度的写入串行化**：针对同一 `noteId` 维护串行写入队列，确保前一次异步写操作完成后再执行下一次写入，彻底消除网络/存储调度乱序导致的“旧快照覆写新内容”竞态。
3. **关键边界强制 Flush**：以下时机立即取消防抖计时器并同步触发落盘：
   - 切换至另一条笔记之前；
   - 切换 WYSIWYG / Markdown 源码视图之前；
   - 执行移动、置顶、删除当前笔记之前；
   - 页面触发 `visibilitychange`（隐藏）或 `pagehide` 生命周期事件时。
4. **失败保留、草稿保护与显式确认（R06）**：
   - 若 `chrome.storage.local.set` 抛出配额不足或其他异常，UI **绝不清空或覆盖编辑器中的当前草稿**，状态栏明确展示“保存失败”原因并提供手动“立即重试”按钮。
   - `workspaceStore` 在执行删除笔记、删除目录、切换笔记、新建笔记、重命名、移动或置顶操作前**严格校验 `flushNote` / `flushActiveNote` 返回值**；当刷盘失败时抛出 `UnsavedDraftError` 阻断静默丢弃草稿的操作，UI 弹出明确文字确认框（如“放弃修改并删除”/“取消”或“仍要切换”/“留在当前笔记”），仅在用户显式确认后才继续执行。

### 6.2 防御性读取与损坏隔离

- `folderRepository.list`、`noteRepository.list` 及 `getById` 对每条记录执行 `safeParse`。
- 若个别存储项因异常写入损坏，仅记录 `console.warn` 并跳过该损坏条目，其余完好文件夹与笔记照常渲染，确保工作区永不因单条脏数据崩溃。
- `workspacePrefsRepository` 读取到损坏偏好数据时自动回退至 `{ expandedFolderIds: [], lastActiveNoteId: null }`。

### 6.3 JSON 备份导出与导入确认流

1. **导出**：通过 `backupRepository.exportBackup()` 打包全部合法文件夹与笔记（含回收站状态），生成带时间戳的本地 JSON 文件（如 `sidememo-backup-YYYYMMDD-HHmmss.json`），全程本地生成下载，无任何网络请求。
2. **导入校验与预览**：
   - 用户选择 JSON 文件后，先执行 `parseAndValidateBackup(rawJson)`：校验合法 JSON、顶层 `app === 'SideMemo'`、`schemaVersion === 1`、每条记录符合严格 Zod Schema（含拒绝 `parentId`）、无重复文件夹/笔记 ID。
   - 自动检测并归一化指向缺失或已删文件夹的孤儿 `folderId` 为 `null`，并在预览面板中明确告知用户受影响条数。
   - 向用户展示清晰预览摘要：**活跃文件夹数、活跃笔记数、回收站笔记数**。
3. **双模式显式确认与安全覆盖回滚（R04）**：
   - **合并导入（`merge`，默认推荐）**：保留所有不冲突的本地数据；对同 ID 记录按较新的 `updatedAt`（同时间戳按较高 `revision`）择优保留，不会静默清空本地笔记。
   - **覆盖导入（`replace`，持久化恢复快照 + 先写后删 + 一致性校验，R04/R10）**：严禁先清空原数据再写入。执行流程为：① 先将 `sidememo:v1:folders:` 与 `sidememo:v1:notes:` 现有记录持久化保存至 `sidememo:v1:meta:replace-recovery`（若创建恢复快照失败，立即禁止本次覆盖导入并保持原数据不变）；② **先执行 `setMany` 写入全部新记录**；③ 写入成功后更新恢复阶段为 `cleaning` 并精确移除过时旧键（`obsoleteKeys`，严格校验位于受管前缀内）；④ 回读受管命名空间并执行键序无关的深度一致性校验，确认一致后再清理 `replace-recovery` 恢复快照；⑤ 若写入、清理、一致性校验失败或页面异常关闭中断，支持自动或通过 Options 恢复横幅一键从持久化快照还原原有数据，自动回滚失败时严禁删除恢复快照，并额外提供“导出恢复快照（JSON）”兜底途径，全程不触碰 `sidememo:phase1:probe:`、`prefs` 或其他无关存储键。
     - **底层存储边界说明**：受限于 Chrome MV3 `chrome.storage.local`（无跨键 ACID 事务、默认约 10 MB 总配额），恢复快照机制可大幅提升写入/清理故障与页面中断后的可恢复性，但仍无法抵御浏览器底层 LevelDB 损坏、操作系统磁盘异常或极端配额不足导致快照无法创建的场景；覆盖导入前仍建议用户先导出本地 JSON 备份文件。
4. **跨页面独占导入与写入隔离（R05/R09，零新增权限）**：
   - 当一个或多个 Side Panel 或多个 Options 标签页同时打开时，通过 `src/services/workspaceImportSync.ts`（基于 `navigator.locks`、`BroadcastChannel` 与 `sidememo:v1:meta:import-lock` / `import-sync`，无新增 Manifest 权限）执行独占导入协议：
     1. **独占锁与防并发**：获取跨页面独占锁并写入带心跳续期的 `import-lock` 租约；若已有另一导入任务正在执行，直接拒绝并发导入且不干扰当前任务。
     2. **多实例全量准备（`WORKSPACE_IMPORT_PREPARE` / `ACK` / `RESULT`）**：向所有打开的 Side Panel 广播准备指令并等待**全部已发现实例**完成实时编辑器同步与草稿刷盘；任一实例刷盘失败即中止导入、释放锁并解锁其他实例。
     3. **统一写入保护与真只读锁定**：锁定期间，`workspaceStore` 通过 `WorkspaceWriteLockedError` 拦截所有新建/删除/重命名/移动/置顶/恢复/清空回收站及草稿更新写入；UI 同步禁用标题输入、Markdown 源码框、Milkdown WYSIWYG（`crepe.setReadonly(true)`）及树/回收站写按钮，杜绝静默丢弃用户输入；锁活性由心跳持续维持，绝不因固定 15 秒超时提前解锁仍在进行的导入任务。
     4. **重载确认解锁与失败恢复**：导入完成后，Side Panel 须成功重新加载本地数据方可解除锁定并递增 `syncGeneration`；若重载失败或检测到异常中断心跳超时，工作区保持只读锁定并展示显式“重新加载工作区”恢复操作。

---

## 7. 模块职责与验收要点

### 7.1 模块边界

- `src/schemas/notes.ts`：数据契约与 Zod Schema 定义（单一类型来源）。
- `src/repositories/notesStorageKeys.ts`：命名空间与键构造常量。
- `src/repositories/folderRepository.ts`：二级文件夹持久化与非空删除策略。
- `src/repositories/noteRepository.ts`：笔记 CRUD、移动、置顶、版本递增、回收站与恢复防孤儿逻辑。
- `src/repositories/workspacePrefsRepository.ts`：Schema 元信息初始化与工作区偏好读写。
- `src/repositories/backupRepository.ts`：JSON 备份导出、严格校验、孤儿归一化与合并/覆盖导入。
- `src/stores/workspaceStore.ts`：Zustand v5 状态管理、工作区初始化、搜索与草稿调度。
- `src/features/autosave/autosaveCoordinator.ts`：防抖调度、单笔记串行写队列、生命周期刷盘与失败重试。
- `src/features/editor/`：Milkdown Crepe `CrepeBuilder` 集成、中文词条、15 种精选语言动态加载与链接协议安全校验。
- `src/features/tree/`：二级文件树、全局搜索、目录/移动弹窗与回收站面板。
- `src/features/backup/BackupPanel.tsx` 与 `src/utils/exportFile.ts`：Options JSON 备份恢复面板与单篇 `.md` / `.json` 本地文件导出工具。

### 7.2 验收标准对照

- **数据层单元测试**：覆盖 Schema 边界（含严格拒绝 `parentId`）、文件夹 CRUD 与非空默认移回根目录、笔记全生命周期与目录已删恢复回根目录、回收站清空、损坏记录容错、备份校验与合并/覆盖命名空间隔离。
- **静态质量门禁**：`pnpm lint`、`pnpm format:check`、`pnpm typecheck`、`pnpm test` 全部通过。
- **安全与权限门禁**：`wxt.config.ts` 保持仅 `sidePanel` 与 `storage` 两项权限，无任何新增权限或外链资源。
