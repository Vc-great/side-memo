# SideMemo Phase 2A 验收报告

- **阶段**：Phase 2A — 笔记核心功能
- **验收日期**：2026-12-20
- **开发分支**：`feat/phase-2a-notes`（基于 `main` 提交 `84e4b22`，未直接合并至 `main`）
- **Pull Request**：https://github.com/Vc-great/side-memo/pull/2
- **GitHub Actions CI 运行记录**：https://github.com/Vc-great/side-memo/actions/runs/50560113495（`success`，耗时 `1m59s`，对应 R09–R11 代码、测试与文档提交 `924c4b5`，双 Artifact 实测上传：`sidememo-chrome-mv3-build` `947,215 bytes`、`sidememo-chrome-mv3-zip` `941,114 bytes`）
- **生产构建总大小**：`.output/chrome-mv3/` 共 **`2.87 MB`**，可安装 ZIP 包 `.output/side-memo-0.1.0-chrome.zip` **`945.27 kB`**（零新增依赖、零新增 Manifest 权限）
- **本地验证环境**：macOS（Apple Silicon）、Node.js `v24.20.0`、pnpm `10.33.0`、Chrome for Testing（Chromium `1228`）

---

## 0. Phase 2A Review 修复与交互体验优化（R01–R07，基于提交 `4a1daa9`）

针对 PR #2（基准提交 `4a1daa9`）的 Code Review 意见，在当前 `feat/phase-2a-notes` 分支完成了全部 7 项数据安全修复与交互体验优化（零新增依赖、零新增 Manifest 权限、保持 Milkdown 核心实现稳定）：

| 编号    | 优化 / 修复项                               | 状态     | 改动文件与可复核回归测试证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------- | ------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **R01** | **高频工具栏图标化与无障碍焦点**            | **PASS** | `src/entrypoints/sidepanel/App.tsx`、`src/features/tree/{FileTreePanel,NoteListItem,TrashPanel}.tsx` 及对应 CSS Modules：顶栏设置、返回、更多、新建笔记、新建文件夹、回收站全面采用无文字图标按钮（图标 `16px`、热区 `28–32px`），统一配置 Ant Design `Tooltip`、`aria-label` 与 `:focus-visible` 焦点环；删除确认、覆盖导入确认、异常重试等必要文字按钮保留。`sidepanelWorkspace.test.tsx` 与 E2E Test 6 实测校验按钮尺寸、图标字号与 `aria-label`。                                                                                                                                                                                                                                                                                                 |
| **R02** | **目录快捷新建（一级入口）**                | **PASS** | `src/features/tree/FileTreePanel.tsx`：每个目录行右侧直接常驻“在此目录新建笔记”图标按钮（`data-testid="folder-new-note-<id>"`），点击后无需打开更多菜单即刻在目标目录内创建笔记、自动展开目录并进入编辑态；目录更多菜单严格保持两级约束（仅“重命名”“删除目录”，无“新建子目录”）。`sidepanelWorkspace.test.tsx` 与 E2E Tests 2 / 4 / 5 / 6 全程使用一级快捷入口实测通过。                                                                                                                                                                                                                                                                                                                                                                              |
| **R03** | **一键复制完整 Markdown 正文**              | **PASS** | `src/utils/clipboard.ts`、`src/features/editor/MarkdownEditor.tsx`（暴露轻量 `editorHandleRef.getLatestMarkdown` 实时读取句柄）、`App.tsx`、`FileTreePanel.tsx`、`NoteListItem.tsx`：在文件树笔记行右侧、搜索结果右侧、编辑器顶部导航栏右侧三处提供直接可见的复制图标；严格仅复制最新完整 Markdown 正文（不追加标题），正在编辑的笔记读取最新草稿/实时编辑器内容，树与搜索复制不切换当前编辑笔记；成功显示绿色勾选与提示，失败给出清晰错误反馈。新增 `tests/unit/clipboard.test.ts`（3 项）、`sidepanelWorkspace.test.tsx` 单测及 E2E Test 4 真实 Chromium 剪贴板粘贴往返校验通过。                                                                                                                                                                   |
| **R04** | **覆盖导入先写后删与失败回滚**              | **PASS** | `src/repositories/backupRepository.ts`：彻底移除先 `clearByPrefix` 再 `setMany` 的危险顺序；改为“先持久化恢复快照 → 先 `setMany` 写入全部新记录 → 写入成功后再精确移除过时旧键 → 校验一致性后清理快照；任意阶段失败自动回滚快照并抛出结构化 `BackupImportError`”（详见第 0.1 节 R10 持久化恢复增强与存储边界说明）。新增 `tests/unit/backupRepository.test.ts` 多组顺序与故障注入回归测试。                                                                                                                                                                                                                                                                                                                                                           |
| **R05** | **跨页面导入一致性（Side Panel 持续打开）** | **PASS** | `src/services/workspaceImportSync.ts`、`src/features/autosave/autosaveCoordinator.ts`（`pause`/`resume`）、`src/stores/workspaceStore.ts`（`prepareExternalImport`/`completeExternalImport`/`abortExternalImport`/`syncGeneration`）、`src/features/backup/BackupPanel.tsx`、`src/entrypoints/sidepanel/App.tsx`：仅使用现有 `runtime` 与 `storage` 能力（零新增 Manifest 权限），导入前先同步并刷盘 Side Panel 未保存草稿（刷盘失败则中止导入防丢稿）、导入窗口冻结自动保存防止旧写入覆盖、导入成功后通过消息 + `sidememo:v1:meta:import-sync` 标记驱动所有打开的 Side Panel 自动重载最新数据。新增 `workspaceStore.test.ts`、`BackupPanel.test.tsx` 跨页面回归单测与 E2E Test 5 真实跨标签页（Side Panel 持续打开不 reload）合并/覆盖导入实测通过。 |
| **R06** | **自动保存失败时的草稿保护**                | **PASS** | `src/stores/workspaceStore.ts`、`src/features/tree/FileTreePanel.tsx`、`src/entrypoints/sidepanel/App.tsx`：修复忽略 `flushNote`/`flushAll` 返回 `false` 的隐患；新增 `UnsavedDraftError`，在删除笔记、删除目录、快速切换、新建笔记、重命名、移动、置顶前严格检查刷盘结果，失败时阻断危险操作并通过明确文字确认弹窗要求用户确认是否放弃修改或强制切换。新增 `workspaceStore.test.ts`（3 项删除笔记/删除目录/快速切换异常单测）及 `sidepanelWorkspace.test.tsx` 交互确认单测。                                                                                                                                                                                                                                                                         |
| **R07** | **紧凑工作区与窄屏合并导航栏**              | **PASS** | `FileTreePanel.tsx/.module.css`、`NoteListItem.tsx/.module.css`、`App.tsx/.module.css`：移除大面积文字按钮与“文件夹 / 根目录笔记”冗余分组标题，合并为统一紧凑文件树（带二级层级引导线、长标题省略 + Tooltip、品牌蓝选中指示条与清晰悬浮态）；`< 768px` 编辑态自动隐藏外层顶栏，将**返回、目录信息、复制与更多操作**合并至单行 `44px` 紧凑导航栏；宽屏下左右顶栏底线像素对齐；跨越 `768px` 连续缩放仍保持 `.ProseMirror` DOM 节点不重建、草稿不丢失（E2E Test 6 实测通过）。                                                                                                                                                                                                                                                                           |

---

## 0.1 Phase 2A 最终 Review 修复（R09–R11，基于提交 `1823385`）

针对 PR #2 最终数据安全与可靠性 Review 意见，在不改动整体 UI 布局、不替换 Milkdown Crepe、不新增任何依赖或 Manifest 权限的前提下，按职责拆分提交完成了 R09–R11 全部修复与故障注入验收：

| 编号    | 修复项                             | 状态     | 对应提交 SHA                        | 核心修复逻辑                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 故障注入与回归测试证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------- | ---------------------------------- | -------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **R09** | **跨页面独占导入与统一写入隔离**   | **PASS** | `d6f054e`<br>`b9d317c`              | 1. `src/services/workspaceImportSync.ts`：引入 `runExclusiveWorkspaceImport`，结合同进程原子门闩、浏览器原生 `navigator.locks` 与持久化租约键 `sidememo:v1:meta:import-lock`（周期心跳续期 `4s`，租约 `15s`）阻止多 Options 页面并发导入；通过 `BroadcastChannel`（`PREPARE` / `PREPARE_ACK` / `PREPARE_RESULT`）与 `storage.onChanged` 发现并等待**所有打开的 Side Panel 实例**完成刷盘与锁定（任一实例刷盘失败即中止导入并广播解锁）。<br>2. `src/stores/workspaceStore.ts`：移除固定 15 秒盲目解锁定时器，改为检查 `import-lock` 活性心跳（长导入超 15s 持续保持锁定，异常崩溃超时则进入需重载锁态而非恢复旧状态）；新增 `WorkspaceWriteLockedError` 统一拦截所有 11 项数据写入与草稿修改；`completeExternalImport` 仅在重新加载全部数据成功后才清理协调器并解锁，重载失败则保持锁定并置位 `importSyncError`。<br>3. `MarkdownEditor.tsx` / `sidepanel/App.tsx` / `FileTreePanel.tsx` / `NoteListItem.tsx` / `TrashPanel.tsx` / `BackupPanel.tsx`：编辑器新增 `readOnly` 属性（WYSIWYG 调用 `crepe.setReadonly(true)` + 捕获 `beforeinput` 阻断、源码框设置 `readOnly` + `disabled`），标题输入与树/回收站写按钮同步禁用并展示导入锁定横幅；重载失败时展示 `import-reload-error-alert` 与显式“重新加载工作区”恢复按钮。 | - `tests/unit/markdownEditor.test.tsx`：验证 `readOnly` 下 `.ProseMirror` 为 `contenteditable="false"`、`beforeinput` 被阻断、源码框 `disabled` + `readonly`，解锁后恢复编辑。<br>- `tests/unit/workspaceStore.test.ts`：验证锁态下 11 项 store 写操作全部抛出 `WorkspaceWriteLockedError`；验证导入后重载失败保持只读锁定直到 `reloadAfterExternalImport()` 成功。<br>- `tests/unit/workspaceImportSync.test.ts`（5 项）：覆盖多 Side Panel 实例任一刷盘失败中止导入、多实例并发刷盘与同步重载、双 Options 同进程/跨标签并发导入拦截、**22 秒长导入（>15s）**心跳保活不误解锁、Options 崩溃心跳失效转入重载恢复锁态。<br>- `tests/unit/sidepanelWorkspace.test.tsx` & `tests/unit/BackupPanel.test.tsx`：UI 级锁定、重载失败显式恢复按钮、双 `BackupPanel` 并发提交拒绝。<br>- `tests/e2e/extension.spec.ts` **Test 7**：真实 Chromium MV3 扩展下验证双 Side Panel 同步刷盘重载、独占锁真只读与并发提示。 |
| **R10** | **覆盖导入持久化恢复与一致性校验** | **PASS** | `f693589`<br>`59bc429`<br>`b9d317c` | 1. `src/repositories/notesStorageKeys.ts` & `backupRepository.ts`：保留先写新数据、再清理旧键顺序；新增持久化恢复快照记录 `sidememo:v1:meta:replace-recovery`（仅记录受管 `folders:`/`notes:`，绝不触碰 `prefs`、`meta`、`probe` 或外部命名空间）。<br>2. 执行前检测若已存在未处理恢复快照则抛出 `PENDING_RECOVERY` 禁止再次覆盖导入；Phase 0 持久化恢复快照失败时抛出 `SNAPSHOT_FAILED` 直接禁止覆盖导入且不修改原数据；Phase 3 使用键序无关递归深度比较 `areValuesDeepEqual`（兼容真实 Chrome LevelDB 键名按字母重排特性）校验落盘一致性，确认一致后 Phase 4 才清理恢复快照。<br>3. 写入、清理、校验失败或页面异常关闭中断后，均可通过 `recoverInterruptedReplaceImport()` 从持久化快照还原并验证一致性；自动回滚失败时严禁删除恢复快照（标记 `phase: 'rollback-failed'`），并配套 `exportPendingReplaceRecoveryBackup()` 与 `BackupPanel.tsx` 恢复横幅提供“恢复覆盖导入前的数据”“导出恢复快照（JSON）”“清除恢复记录”三条明确途径。                                                                                                                                                                                                                                                                                      | - `tests/unit/backupRepository.test.ts`：覆盖完整 5 阶段执行顺序（`set:recovery:writing` → `setMany` → `set:recovery:cleaning` → `remove:obsolete` → `remove:recovery`）、恢复快照创建失败禁止导入（`SNAPSHOT_FAILED`）、写入失败（配额超限/部分写入）回滚、清理旧键失败回滚、双重回滚失败保留快照并支持导出与后续恢复、模拟页面异常中断（`writing`/`cleaning` 残留脏数据）拦截二次覆盖并完整还原、真实 Chrome 键序重排一致性校验通过，以及非笔记命名空间零影响断言。<br>- `tests/unit/BackupPanel.test.tsx` & `tests/e2e/extension.spec.ts` **Test 7**：验证 Options 恢复横幅、导出快照 JSON、一键还原原数据并自动刷新打开的 Side Panel。                                                                                                                                                                                                                                                                 |
| **R11** | **删除失败时保护草稿与重试能力**   | **PASS** | `d63ee80`                           | 1. `src/stores/workspaceStore.ts`：将 `deleteNote` 中的 `getCoordinator().cancelNote(id)` 移至 `await noteRepo.softDelete(id)` 成功之后（与 `deleteFolder` 一致），确保底层删除抛错时草稿、错误状态与自动保存协调器条目均完整保留，用户可继续正常重试保存。<br>2. `src/entrypoints/sidepanel/App.tsx` & `FileTreePanel.tsx`：为强制删除/切换确认弹窗的 `onOk` 回调补充 `try/catch` 错误提示，避免删除失败产生未捕获异常。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | - `tests/unit/workspaceStore.test.ts`（2 项新增故障注入）：注入自动保存失败且 `noteRepository.softDelete` / `folderRepository.softDelete` 也失败，断言笔记/目录、草稿内容与错误状态完整保留，存储恢复后 `retrySaveActiveNote()` 成功将草稿落盘。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

### 0.1.1 剩余限制与底层存储边界（诚实声明）

1. **`chrome.storage.local` 配额与非 ACID 边界（R10）**：
   - Chrome MV3 `chrome.storage.local`（未声明 `unlimitedStorage`）默认总配额约 `10 MB`，且不同 `set`/`remove` 调用之间不具备数据库级跨键 ACID 事务。
   - 覆盖导入期间需同时容纳“原数据 + 持久化恢复快照 + 新导入数据”（峰值约 `2×原数据 + 1×新数据`）。当剩余空间不足以创建恢复快照时，系统会立即中止导入（`SNAPSHOT_FAILED`）且不修改任何原数据，引导用户先导出本地 JSON 备份或清理旧笔记后重试。
   - 本机制显著提升了写入/清理故障、自动回滚失败及页面异常关闭中断后的可恢复性，但仍无法抵御浏览器底层 LevelDB 文件损坏或操作系统磁盘级故障；**已同步修正 `AGENTS.md`、`docs/design/phase-2a-product-design.md` 与本报告中超出实际能力的“零丢失”措辞**，并建议用户在执行覆盖导入前优先导出本地 JSON 备份。
2. **多 Side Panel 发现窗口边界（R09）**：
   - `runExclusiveWorkspaceImport` 通过 `BroadcastChannel` 广播 `WORKSPACE_IMPORT_PREPARE` 并在 `120ms` 发现窗口内收集所有实例的 `PREPARE_ACK`（同步配合 `IMPORT_LOCK_KEY` 触发 `storage.onChanged` 双重送达）。若某个处于极度后台节流或挂起状态的浏览器标签页超过发现窗口仍完全未响应，其在新打开/恢复后仍会通过 `IMPORT_LOCK_KEY` 锁检查进入只读保护态，但在极端挂起场景下可能未在导入前触发刷盘。
3. **人工桌面浏览器验收边界**：真实桌面 Chrome 工具栏点击原生侧边栏容器（A01）及物理操作系统中文输入法手感（A06）仍需人工确认（见第 7.2 节）。

---

## 1. T01–T10 任务完成总览

| 任务编号 | 任务主题                                                | 状态     | 核心交付物与落地要点                                                                                                                                                                                      |
| -------- | ------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T01      | 产品设计文档、Folder/Note Schema、Repository 与数据测试 | **DONE** | `docs/design/phase-2a-product-design.md`、`src/schemas/notes.ts`（Zod v4，严格禁 `parentId`）、`src/repositories/{notesStorageKeys,folder,note,workspacePrefs,backup}Repository.ts` 及 27 条新增数据单测  |
| T02      | Milkdown Crepe 技术验证与选型确认                       | **DONE** | 在独立隔离工作区实测 `@milkdown/crepe@7.26.0` + `CrepeBuilder` + 15 种精选懒加载语言，在真实 MV3 构建中验证零远程请求/零 `eval`/零外部字体/320px/IME/双向 Markdown，确认 PASS WITH MITIGATIONS            |
| T03      | 两级文件树及响应式工作区                                | **DONE** | `src/features/tree/FileTreePanel.tsx`、`src/entrypoints/sidepanel/App.tsx` 与 `App.module.css`：退役侧边栏 Phase 1 探针，实现 320–1600px 实时响应（纯 CSS 切栏不卸载编辑器、`< 480px` 编辑态隐藏品牌区）  |
| T04      | 目录与笔记 CRUD、移动、置顶                             | **DONE** | `src/stores/workspaceStore.ts`、`src/features/tree/{NoteListItem,TreeModals}.tsx`：目录新建/重命名/展开恢复/非空默认移回根目录删除；笔记新建/重命名/移动（UUID 不变）/置顶优先排序                        |
| T05      | 所见即所得 Markdown 编辑器集成                          | **DONE** | `src/features/editor/{MarkdownEditor,crepeLocale,curatedLanguages,linkSecurity}`：`React.lazy` 独立拆包、8 项按需特性、中文本地化工具栏与斜杠菜单、`preserveSource: true`、源码视图、IME 保护与外链白名单 |
| T06      | 自动保存、异常处理、状态恢复                            | **DONE** | `src/features/autosave/autosaveCoordinator.ts` + `workspaceStore.ts`：450ms 防抖、单笔记串行 Promise 队列、切笔记/隐藏强刷盘、保存失败保留草稿与重试按钮、展开目录与上次活跃笔记恢复                      |
| T07      | 全局搜索                                                | **DONE** | `searchNotes` 与 `FileTreePanel.tsx` 搜索视图：顶部实时检索全部活跃笔记标题与正文，结果卡片展示命中摘要与所属目录标签（文件夹名或“根目录”）                                                               |
| T08      | 回收站、JSON 备份恢复、Markdown 导出                    | **DONE** | `src/features/tree/TrashPanel.tsx`（软删除/防孤儿恢复/清空）、`src/features/backup/BackupPanel.tsx`（JSON 导出/校验预览/合并与覆盖确认）、`src/utils/exportFile.ts`（单篇 `.md` 导出）及 Options 设置页   |
| T09      | 集成测试、真实扩展 E2E、UI 验收                         | **DONE** | `tests/e2e/extension.spec.ts` 6 组完整端到端验收全部通过（覆盖 A01–A15），修复 320px 编辑态顶栏拥挤并生成核验 10 张覆盖 `320–1600px` 的 Side Panel 与 Options 实测截图                                    |
| T10      | 文档更新、验收报告及 PR 交付                            | **DONE** | 同步更新 `README.md`、`AGENTS.md`、`docs/architecture.md`、`docs/roadmap.md`（云同步提前至 Phase 2B）、`docs/design/phase-2a-product-design.md`，交付本报告并提交独立 PR 验收 CI                          |

---

## 2. T02 Milkdown Crepe 专项技术验证汇总

在正式集成前，我们对 `@milkdown/crepe@7.26.0` 在真实 Chrome MV3 扩展构建产物中进行了专项实测，确认满足轻量、离线与安全要求后正式落地：

### 2.1 打包体积与代码分割对比

| 指标 / 维度           | 落地实测结果                                                                                      | 说明                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 编辑器构建方式        | `CrepeBuilder` + 8 项按需特性 + 15 种精选按需动态加载 CodeMirror 6 语言（`CURATED_LANGUAGES`）    | 规避引入全量 `@codemirror/language-data`（百余种语言包）带来的体积膨胀                             |
| 生产构建总大小        | `.output/chrome-mv3/` 共 **`2.83 MB`**（`2,830,079 bytes`）                                       | 包含完整 React 19 + Ant Design v6 + Milkdown Crepe + 15 个按需语言动态 chunk                       |
| 扩展安装包（ZIP）大小 | `.output/side-memo-0.1.0-chrome.zip` **`934.60 kB`**（`934,595 bytes`）                           | 本地离线扩展单包 < 1 MB，无任何外部运行时依赖                                                      |
| 代码分割与页面隔离    | `MarkdownEditor` 独立懒加载 chunk（约 `1.1 MB` 未压缩），**`options.html` 零编辑器 chunk 预加载** | 核验 `.output/chrome-mv3/options.html` 仅引用 `options-*.js` / `exportFile-*.js`，打开设置页零负担 |

### 2.2 安全、离线与 Markdown 保真验证

- **MV3 CSP 与零远程资源**：真实构建产物经 Playwright 网络监控审计，加载与编辑全程**零外部网络请求**（除刻意测试点击的 `https://example.com` 外链新标签页外，无任何非 `chrome-extension://` / `data:` / `blob:` 请求）、**零 `eval` / `new Function` / 内联脚本违规**、**零外部字体/CDN 请求**（全部覆盖为本地系统字体栈）。
- **Markdown 往返与 `preserveSource: true`**：在 E2E Test 3 中实测完整往返：标题、列表、任务列表勾选（`- [x] 待办任务一`）、表格单元格编辑、代码块渲染、选区悬浮中文工具栏加粗（`**选中加粗目标**`）、撤销/重做，以及原始 HTML 注释 `<!-- keep-comment -->` 与双链语法 `[[双链保留]]` 在切换源码视图后均完整保留，源码模式修改返回 WYSIWYG 即时同步。
- **中文 IME 自动化验证**：通过 Chrome DevTools Protocol 发送 `Input.imeSetComposition("zhong")` → `Input.imeSetComposition("zhongwen")` → `Input.insertText("中文输入法测试")`，实测无拼音残留、无重复字符上屏、自动保存正常落盘；同时保留真实操作系统物理输入法的人工验收边界（详见第 3 节 A06）。

### 2.3 320px 侧边栏适配与 5 项落地缓解措施

1. **IME 组合态保护与 `compositionend` 同步**：捕获 `compositionstart` / `compositionend` 并检查 `editorView.composing`，组合态中抑制 `markdownUpdated` 外发，在 `compositionend` 后通过 `queueMicrotask` 读取最终 Markdown 同步。
2. **320px / 侧边栏 CSS 覆盖与单行工具栏**：覆盖 Crepe 默认 120px 桌面左右留白、设置 `--crepe-base-font-size: 15px`（行高 `1.7`）、约束 `.milkdown-toolbar` 单行不折行（`max-width: calc(100vw - 16px)`），为表格与代码块开启局部横向滚动；同时在 `< 480px` 编辑态下隐藏顶栏品牌 Logo/标题，确保 `← 返回列表` 与 `设置` 按钮永不拥挤换行。
3. **稳定挂载防缩放重建**：父组件仅使用 `key={activeNote.id}`，视口宽窄切换纯 CSS 驱动，拖拽跨越 `768px` 不卸载重建 `.ProseMirror`。
4. **仅 dirty 状态自动保存**：基于 `preserveSource: true` 与 `lastSyncedMarkdownRef` 比对，单纯浏览/切换笔记不触发无意义回写。
5. **安全外链协议白名单**：点击链接统一经 `linkSecurity.ts` 校验，仅允许 `http:`、`https:`、`mailto:` 并以 `noopener,noreferrer` 在新标签页打开，拦截 `javascript:` / `data:` 等危险协议。

---

## 3. 验收标准逐项结果（A01–A17）

| 编号 | 验收项                                                                             | 状态                                                | 执行方式与可复核证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---- | ---------------------------------------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A01  | Chrome 扩展正常构建、加载及运行                                                    | **自动化 PASS / 原生点击待人工验收**                | **自动化实测**：`pnpm build`（`.output/chrome-mv3` `2.83 MB`）与 `pnpm zip`（`934.60 kB`）成功；Playwright 加载真实 `.output/chrome-mv3` 产物，E2E Test 1 验证 `manifest_version === 3`、SW 注册与 `openPanelOnActionClick === true`，Side Panel 与 Options 页面正常渲染且零 `pageerror`/`console.error`。<br>**边界说明**：点击真实桌面 Chrome 原生工具栏图标打开系统级侧边栏容器属于浏览器原生壳层交互，自动化无法替代，标记为 **待人工验收**（见第 7.2 节步骤）。                                                                                |
| A02  | 支持目录与根目录笔记组成的两级文件树                                               | **PASS**                                            | `folderRepository.test.ts`、`workspaceStore.test.ts`、`sidepanelWorkspace.test.tsx` 与 E2E Test 2 验证一级节点支持文件夹与根目录散落笔记（`folderId: null`），二级节点为文件夹内笔记，支持折叠/展开与状态恢复。                                                                                                                                                                                                                                                                                                                                     |
| A03  | 禁止创建嵌套子目录                                                                 | **PASS**                                            | `notesSchemas.test.ts`（7 项）与 `folderRepository.test.ts`（6 项）验证 `FolderSchema` 采用 `z.strictObject` 且无 `parentId`，运行时直接拒绝任何带 `parentId` 的数据；E2E Test 2 断言文件夹菜单仅包含“在此目录新建笔记”“重命名”“删除目录”，严格不存在“新建子目录”入口。                                                                                                                                                                                                                                                                             |
| A04  | 目录和笔记 CRUD、移动、置顶正常                                                    | **PASS**                                            | `folderRepository.test.ts`、`noteRepository.test.ts`、`workspaceStore.test.ts` 与 E2E Test 2 验证目录新建/重命名/删除（重命名 UUID 不变），笔记新建/重命名/编辑/跨目录与根目录移动（UUID 不变、`revision` 递增）以及置顶/取消置顶排序正常。                                                                                                                                                                                                                                                                                                         |
| A05  | Markdown 所见即所得编辑功能正常                                                    | **PASS**                                            | `markdownEditor.test.tsx`（4 项）与 E2E Test 3 验证 Milkdown Crepe 即时渲染编辑、选区悬浮中文工具栏（粗体/斜体/删除线/行内代码/链接）、撤销/重做、复制/粘贴、更多菜单切换“查看 Markdown 源码”双向同步，以及 `preserveSource: true` 保护未修改原始语法（HTML 注释、`[[双链]]` 等）。                                                                                                                                                                                                                                                                 |
| A06  | 中文输入、代码块、表格及基础 Markdown 格式正常                                     | **代码块/表格/格式 PASS；物理中文输入法待人工验收** | **自动化实测 PASS**：E2E Test 3 完整验证标题/加粗/斜体/删除线/有序无序列表/GFM 任务清单勾选（`- [x]`）/链接/引用/分割线、CodeMirror `ts` 代码块语法高亮 Token、GFM 表格单元格编辑持久化；同时通过 CDP `Input.imeSetComposition` + `Input.insertText` 实测提交“中文输入法测试”无重复字与拼音残留，`markdownEditor.test.tsx` 验证组合输入期间抑制冗余保存。<br>**诚实边界声明**：CDP 组合事件不能等同于真实操作系统物理中文输入法（候选窗定位、按 `Esc` 取消、中英文标点连打手感），该项真实交互明确标记为 **待人工验收**。                           |
| A07  | 自动保存可靠，不因连续编辑、快速切换笔记出现旧数据覆盖                             | **PASS**                                            | `autosaveCoordinator.test.ts`（5 项）验证 450ms 防抖合并、单笔记串行 Promise 写队列、`editSeq`/`savedSeq` 校验、失败保留草稿与重试恢复；E2E Test 4 验证连续快速编辑 Note A 后不等防抖立即切至 Note B 编辑再切回 Note A，两条笔记内容均完整落盘且零旧快照覆写。                                                                                                                                                                                                                                                                                      |
| A08  | 关闭并重新打开扩展后，已保存数据保持完整                                           | **PASS**                                            | E2E Test 4 验证保存后关闭并重新打开 `sidepanel.html`，已保存目录、笔记标题与 Markdown 正文、文件夹展开状态及上次活跃笔记均完整恢复。                                                                                                                                                                                                                                                                                                                                                                                                                |
| A09  | Service Worker 休眠、重启不影响已保存数据                                          | **PASS**                                            | Background Service Worker 严格无内存业务状态；E2E Test 4 通过 CDP `ServiceWorker.stopAllWorkers` 主动终止后台 SW 后重新打开扩展，SW 干净唤醒（`PING_BACKGROUND` 返回 `swActive: true`、`openPanelOnActionClick: true`）且本地所有目录与笔记数据 100% 完整。                                                                                                                                                                                                                                                                                         |
| A10  | 全局搜索能够定位目录下的笔记正文和标题                                             | **PASS**                                            | `workspaceStore.test.ts`、`sidepanelWorkspace.test.tsx` 与 E2E Test 4 验证顶部全局搜索同时匹配标题与正文关键字，结果列表展示命中摘要并明确标注所属目录（如 `技术文档` 或 `根目录`），点击结果可直接定位并打开笔记。                                                                                                                                                                                                                                                                                                                                 |
| A11  | 删除、恢复及非空目录处理符合产品规则                                               | **PASS**                                            | `folderRepository.test.ts`、`noteRepository.test.ts` 与 E2E Test 2 验证：删除非空目录明确提示子笔记数量并默认将子笔记移至根目录（防止误删，同时支持可选移入回收站）；删除笔记进入回收站并支持恢复（原目录已删时自动回退至根目录防孤儿）、彻底删除与清空回收站。                                                                                                                                                                                                                                                                                     |
| A12  | JSON 导入、导出及 Markdown 导出正常                                                | **PASS**                                            | `exportFile.test.ts`（8 项）、`backupRepository.test.ts`（14 项，含 R04/R10 持久化恢复快照、一致性校验与多组故障注入）、`BackupPanel.test.tsx`（8 项，含 R05/R09/R10 跨页面独占导入、并发拦截与中断恢复）、`workspaceImportSync.test.ts`（5 项）、`OptionsApp.test.tsx`（3 项）与 E2E Tests 5 / 7 验证：侧边栏导出单篇 `.md` 文件；Options 导出完整 JSON 备份信封、拦截非法 JSON 与 Schema 违规、导入前展示统计预览与显式确认弹窗、覆盖导入持久化恢复快照与安全回滚，以及多 Side Panel 独占隔离刷新。                                               |
| A13  | 320、400、600、900、1200、1600px 宽度响应式布局正常，包括连续拖动宽度              | **PASS**                                            | E2E Test 6 在 `320 / 400 / 600 / 900 / 1200 / 1600px` 及连续缩放序列 `[320, 400, 600, 900, 1200, 1600, 400, 900]` 实测：全宽度零横向溢出、`lang="zh-CN"`、统一字号（正文 `14px`、编辑器 `15px`、页面标题 `18px`、搜索框 `32px`、图标按钮 `28–32px` 与 `16px` 图标）、`< 768px` 编辑态合并单行紧凑导航栏、`768px+` 左右分栏且编辑区突破 `720px` 随视口自适应扩展；Options 保持 `840px` 上限并附前后对比实测截图。                                                                                                                                    |
| A14  | 布局切换不会丢失当前笔记内容                                                       | **PASS**                                            | E2E Test 6 在编辑器输入活跃内容后锁定 `.ProseMirror` DOM 引用，连续跨越 `768px` 断点来回缩放视口（`320 → 1600 → 400 → 900px`），断言每个宽度下 `.ProseMirror` DOM 节点引用完全一致（零卸载重建），当前笔记内容零丢失。                                                                                                                                                                                                                                                                                                                              |
| A15  | 无未授权网络请求、无新增 Manifest 权限                                             | **PASS**                                            | `linkSecurity.test.ts`（6 项）、`storageClient.test.ts`（14 项）与 E2E Tests 1–7 全程监控确认：Manifest 权限严格仅为 `["sidePanel", "storage"]`；零外部字体/CDN/遥测/未授权网络请求；点击 `https://example.com` 在安全新标签页打开且不跳离扩展页，`javascript:` 危险链接被拦截。                                                                                                                                                                                                                                                                    |
| A16  | 全部 Lint、Format、TypeCheck、Unit Test、Build、ZIP、E2E 和 GitHub Actions CI 通过 | **PASS**                                            | **本地与远端 CI 全部通过**：`pnpm lint`（0 errors, 0 warnings）、`pnpm format:check`（通过）、`pnpm typecheck`（0 errors）、`pnpm test`（17 文件 / 143 用例全绿）、`pnpm build`（`2.87 MB`）、`pnpm zip`（`945.27 kB`）、`pnpm test:e2e`（7/7 通过，含 R01–R11 全量真实扩展验收）。GitHub Actions Run [#50560113495](https://github.com/Vc-great/side-memo/actions/runs/50560113495) 全绿通过（耗时 `1m59s`），GitHub API 核验双 Artifact 上传成功：`sidememo-chrome-mv3-build`（`947,215 bytes`）与 `sidememo-chrome-mv3-zip`（`941,114 bytes`）。 |
| A17  | 项目文档、产品设计及验收报告完整                                                   | **PASS**                                            | 已完整更新 `README.md`、`AGENTS.md`、`docs/architecture.md`、`docs/roadmap.md`（将云同步提前至 Phase 2B 并优先评估 GitHub 私有数据仓库）、`docs/design/phase-2a-product-design.md` 及本验收报告 `docs/reports/phase-2a-acceptance.md`。                                                                                                                                                                                                                                                                                                             |

> **验收汇总**：
>
> - **自动化已全绿通过**：A02–A05、A07–A17 全部 **PASS**；A01 自动化构建/加载/SW/页面渲染 **PASS**；A06 代码块/表格/基础格式及 CDP 组合输入 **PASS**。
> - **明确待人工确认项**（诚实标明边界，不伪造 PASS）：① A01 真实桌面 Chrome 点击工具栏图标打开原生侧边栏容器；② A06 真实操作系统物理中文输入法打字手感与候选窗定位。

### 单元测试覆盖明细（`pnpm test`：17 文件，143 用例全绿）

- `tests/unit/runtimeBridge.test.ts`（26 tests）
- `tests/unit/storageClient.test.ts`（14 tests）
- `tests/unit/backupRepository.test.ts`（14 tests，含 R04/R10 持久化恢复快照、一致性校验、Chrome 键序重排与多组故障注入）
- `tests/unit/workspaceStore.test.ts`（14 tests，含 R05/R09 跨页面写入锁与重载恢复、R06 草稿保护、R11 删除失败故障注入）
- `tests/unit/exportFile.test.ts`（8 tests）
- `tests/unit/BackupPanel.test.tsx`（8 tests，含 R05/R09 跨页面与双 Options 并发导入拦截、R10 恢复横幅与快照导出）
- `tests/unit/sidepanelWorkspace.test.tsx`（8 tests，含 R01/R02/R03 一键复制、R06 删除确认弹窗、R09 真只读锁定与重载恢复）
- `tests/unit/noteRepository.test.ts`（7 tests）
- `tests/unit/notesSchemas.test.ts`（7 tests）
- `tests/unit/folderRepository.test.ts`（6 tests）
- `tests/unit/linkSecurity.test.ts`（6 tests）
- `tests/unit/autosaveCoordinator.test.ts`（5 tests）
- `tests/unit/markdownEditor.test.tsx`（5 tests，含 R09 WYSIWYG 与源码模式真只读锁定）
- `tests/unit/workspaceImportSync.test.ts`（5 tests，R09 多 Side Panel 实例、双 Options 并发、>15s 心跳保活与崩溃恢复）
- `tests/unit/storageProbeRepository.test.ts`（4 tests）
- `tests/unit/clipboard.test.ts`（3 tests，R03 剪贴板成功与异常封装）
- `tests/unit/OptionsApp.test.tsx`（3 tests）

---

## 4. 新增依赖治理清单（Phase 2A）

Phase 2A 仅按需引入以下 16 个运行时依赖（均通过 `pnpm-lock.yaml` 锁定版本，零闲置依赖）：

| 包名                          | 声明范围  | 锁定版本 | 用途与兼容性说明                                                                       |
| ----------------------------- | --------- | -------- | -------------------------------------------------------------------------------------- |
| `zod`                         | `^4.6.7`  | `4.6.7`  | 持久化实体（Folder/Note/Prefs/Meta）与 JSON 备份信封的运行时严格 Schema 校验与类型推导 |
| `zustand`                     | `^5.1.0`  | `5.1.0`  | Side Panel 工作区轻量状态管理（目录树、活跃笔记、内存草稿、搜索与自动保存状态）        |
| `@milkdown/crepe`             | `^7.26.0` | `7.26.0` | 类 Typora 所见即所得 Markdown 编辑器，经 `CrepeBuilder` 按需组合 8 项核心特性          |
| `@codemirror/language`        | `^6.13.1` | `6.13.1` | 提供 `LanguageDescription` 以注册 15 种精选动态懒加载语言，替代全量 `language-data`    |
| `@codemirror/lang-javascript` | `^6.2.5`  | `6.2.5`  | 精选代码块高亮：JavaScript / TypeScript / JSX / TSX（按需动态加载）                    |
| `@codemirror/lang-json`       | `^6.0.2`  | `6.0.2`  | 精选代码块高亮：JSON / JSONC（按需动态加载）                                           |
| `@codemirror/lang-html`       | `^6.4.12` | `6.4.12` | 精选代码块高亮：HTML（按需动态加载）                                                   |
| `@codemirror/lang-css`        | `^6.3.1`  | `6.3.1`  | 精选代码块高亮：CSS（按需动态加载）                                                    |
| `@codemirror/lang-markdown`   | `^6.5.3`  | `6.5.3`  | 精选代码块高亮：Markdown（按需动态加载）                                               |
| `@codemirror/lang-python`     | `^6.2.1`  | `6.2.1`  | 精选代码块高亮：Python（按需动态加载）                                                 |
| `@codemirror/lang-sql`        | `^6.10.0` | `6.10.0` | 精选代码块高亮：SQL（按需动态加载）                                                    |
| `@codemirror/lang-yaml`       | `^6.1.4`  | `6.1.4`  | 精选代码块高亮：YAML（按需动态加载）                                                   |
| `@codemirror/lang-go`         | `^6.0.1`  | `6.0.1`  | 精选代码块高亮：Go（按需动态加载）                                                     |
| `@codemirror/lang-rust`       | `^6.0.2`  | `6.0.2`  | 精选代码块高亮：Rust（按需动态加载）                                                   |
| `@codemirror/lang-java`       | `^6.0.3`  | `6.0.3`  | 精选代码块高亮：Java（按需动态加载）                                                   |
| `@codemirror/lang-cpp`        | `^6.0.3`  | `6.0.3`  | 精选代码块高亮：C / C++（按需动态加载）                                                |

---

## 5. Manifest V3 与安全隐私审计

### 5.1 最终构建 Manifest（`.output/chrome-mv3/manifest.json`）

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

### 5.2 安全与隐私核验结论

- **最小权限零扩张**：Phase 2A 与 Phase 1 完全一致，仅声明 `sidePanel` 与 `storage` 两项权限；无 `host_permissions`、无 `<all_urls>`、无 `content_scripts`、无 `tabs` / `scripting` / `contextMenus`。
- **零外部网络请求 / 零 `eval` / 零外部字体与 CDN**：E2E Tests 1–6 全程挂载 `page.on('request')` 监控，确认除用户主动点击安全 `https://` 外链打开的新标签页外，没有任何非 `chrome-extension://`、`data:`、`blob:` 的网络请求；全部 CSS 与图标本地打包，编辑器字体使用系统字体栈。
- **危险链接协议拦截**：`linkSecurity.ts` 与 `MarkdownEditor.tsx` 拦截并阻断 `javascript:`、`data:`、`vbscript:`、`file:` 等危险协议；E2E Test 3 实测点击注入的 `javascript:alert("xss")` 链接无弹窗、无跳转、无新开页。
- **本地命名空间与隔离清理**：所有清理操作均受 `StorageClient.clearByPrefix` 严格前缀校验保护；覆盖导入仅清理 `sidememo:v1:folders:` 与 `sidememo:v1:notes:`，绝不误删偏好或诊断命名空间。

---

## 6. 多宽度修改前后对比实测截图（Playwright 加载 `.output/chrome-mv3`）

全部截图均在真实 Chrome MV3 扩展上下文中采集，以下展示 Review 优化前后（基准提交 `4a1daa9` vs 本次 R01–R07 修复）典型宽度的直观对比，以及全宽度（`320 / 400 / 600 / 900 / 1200 / 1600px`）实测结果。

### 6.1 典型宽度修改前后对比（320px 文件树 / 320px 编辑态 / 900px 双栏 / 1200px 双栏）

| 场景与宽度                                    | 优化前（基准 `4a1daa9`）                                                       | 优化后（R01 / R02 / R03 / R07）                                        |
| --------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| **320px 窄屏 · 文件树**                       | ![Before 320px Tree](screenshots/phase-2a/before/sidepanel-320px-tree.png)     | ![After 320px Tree](screenshots/phase-2a/sidepanel-320px-tree.png)     |
| **320px 窄屏 · 编辑态**（合并单行紧凑导航栏） | ![Before 320px Editor](screenshots/phase-2a/before/sidepanel-320px-editor.png) | ![After 320px Editor](screenshots/phase-2a/sidepanel-320px-editor.png) |
| **900px 宽屏 · 左右双栏**                     | ![Before 900px](screenshots/phase-2a/before/sidepanel-900px.png)               | ![After 900px](screenshots/phase-2a/sidepanel-900px.png)               |
| **1200px 宽屏 · 左右双栏**                    | ![Before 1200px](screenshots/phase-2a/before/sidepanel-1200px.png)             | ![After 1200px](screenshots/phase-2a/sidepanel-1200px.png)             |

### 6.2 其余宽度最新实测截图（400px / 600px / 1600px 与 Options 独立设置页）

- 400px 文件树视图（优化前 vs 优化后）：
  - 优化前：![Before 400px Tree](screenshots/phase-2a/before/sidepanel-400px-tree.png)
  - 优化后：![Side Panel 400px 文件树](screenshots/phase-2a/sidepanel-400px-tree.png)
- 400px 编辑器视图（合并紧凑导航栏）：![Side Panel 400px 编辑器](screenshots/phase-2a/sidepanel-400px-editor.png)
- 600px 常规编辑器视图（合并紧凑导航栏）：![Side Panel 600px 编辑器](screenshots/phase-2a/sidepanel-600px-editor.png)
- 1600px 超宽双栏工作区：![Side Panel 1600px](screenshots/phase-2a/sidepanel-1600px.png)
- Options 独立设置页（400px / 1200px，最大宽度 `840px`）：
  - 400px 窄屏：![Options 400px](screenshots/phase-2a/options-400px.png)
  - 1200px 宽屏：![Options 1200px](screenshots/phase-2a/options-1200px.png)

---

## 7. 已知问题、遗留风险与人工验收清单

### 7.1 已知非阻断提示

1. **构建日志中 `MarkdownEditor` Chunk 超过 500 kB 提示**：`wxt build`（Vite / Rolldown）对单 chunk 超过 `500 kB` 输出常规体积告警（`MarkdownEditor-*.js` 未压缩约 `1.1 MB`，完整扩展 ZIP 仅 `934.60 kB`）。由于 Chrome 扩展静态资源从本机磁盘直接加载、无公网传输耗时，且 `MarkdownEditor` 已通过 `React.lazy` 独立拆包（`options.html` 零预加载、15 种 CodeMirror 语言全部按需动态加载），属于可接受的本地扩展体积范围。
2. **React Testing Library `act(...)` 测试日志提示**：部分组件单测在 Ant Design 弹窗/下拉动效（`CSSMotion`）异步收敛期间会产生控制台 `act(...)` warning，但不影响断言准确性与运行时行为；后续可在 Phase 3 测试基础设施优化时统一收敛动效 mock。

### 7.2 人工验收清单（需在真实桌面 Google Chrome 中逐项确认）

在合并 PR 前，建议由人工在真实桌面 Chrome 浏览器完成以下 4 项无法由无头/CDP 自动化完全替代的验收：

1. **真实工具栏点击打开原生 Side Panel（A01）**
   - 执行 `pnpm build`，在 `chrome://extensions/` 开启开发者模式并加载 `.output/chrome-mv3`。
   - 将 **SideMemo** 固定到 Chrome 工具栏并点击图标，确认系统级侧边栏正常展开且呈现全新 Phase 2A 笔记工作区（无 Phase 1 存储探针卡片）。
2. **原生侧边栏边缘拖动缩放手感（A13 / A14）**
   - 在一篇包含标题、代码块、表格和未落盘文字的笔记中，持续拖动 Chrome 侧边栏左边缘在窄屏（~360px）与宽屏（> 800px）间来回缩放，确认单双栏平滑切换、光标与草稿内容零闪烁零丢失、无横向滚动条。
3. **真实操作系统物理中文输入法体验（A06）**
   - 使用系统物理中文输入法（如 macOS 原生拼音 / 搜狗 / 微信输入法）在正文段落、标题、列表、任务列表与表格单元格中连续输入中文句子、中英文标点混合、候选词选择、按 `Esc` 取消组合与连续退格，确认候选窗位置自然、无重复上屏、无吞字或光标错位。
4. **真实浏览器本地文件下载与回导体验（A12）**
   - 在侧边栏编辑器右上角“更多”菜单点击“导出 Markdown（.md）”，确认 Chrome 正常下载带中文安全文件名的 `.md` 文件且内容与源码一致。
   - 点击顶栏“设置”打开 Options 独立标签页，执行“导出 JSON 备份”，再使用该文件测试“合并导入”与“覆盖导入”二次确认弹窗与结果刷新。

### 7.3 后续阶段衔接

- **Phase 2B（多设备云同步，下一阶段）**：本次 Phase 2A 已在数据层完整预留 `UUID`、`deletedAt` 软删除墓碑、`revision` 单调修订号与独立分键结构；Phase 2B 将优先评估 **GitHub 私有数据仓库（GitHub Private Repository）** 作为用户自主掌控的可选云同步方案，继续坚持默认本地优先与最小权限评审原则。
