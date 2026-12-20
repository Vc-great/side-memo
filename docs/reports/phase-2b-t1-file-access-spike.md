# SideMemo Phase 2B — T1：iCloud Drive 文件访问技术验证报告

- **阶段**：Phase 2B — T1 技术验证（仅 PoC，不含正式备份/恢复功能）
- **验证日期**：2026-12-20
- **开发分支**：`spike/phase-2b-file-access`（基于 `main` 提交 `f370186`，未直接合并至 `main`）
- **生产构建产物**：`.output/chrome-mv3/`（`2.92 MB`）、可安装 ZIP `.output/side-memo-0.1.0-chrome.zip`（`961.21 kB`）
- **本地自动化验证环境**：macOS（Apple Silicon）、Node.js `v24.20.0`、pnpm `10.33.0`、Chrome for Testing `161.0.8219.4`（Playwright Chromium `v1260`）
- **Manifest 权限变更**：**无新增**（严格保持 `["sidePanel", "storage"]`，无 `offscreen` / `alarms` / `host_permissions`）
- **新增 npm 依赖**：**无新增**（零新增 `dependencies` / `devDependencies`）

---

## 1. 开源社区实现分析及参考链接

本次验证优先调研了两个与本场景高度相关的开源 Chrome 扩展及 Chrome 官方文档。调研严格遵守开源许可证约束，**仅分析架构思路与浏览器行为边界，未复制任何第三方源代码**。

### 1.1 参考项目对比分析

| 项目                 | 仓库与许可证                                                                                                                      | 目录/文件句柄方案                                                                                                                                                        | 权限恢复与运行上下文架构                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 对 SideMemo Phase 2B 的启示                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Web Notes**        | [lhh-pi/web-notes](https://github.com/lhh-pi/web-notes)（`MIT` 协议，`minimum_chrome_version: "122"`）                            | 在 IndexedDB（`shared/db.ts`）中持久化单个同步文件的 `FileSystemFileHandle`（`web-notes.json`），避免直接用会清空内容的 `showSaveFilePicker` 覆盖已有文件。              | 1. 申请了 `offscreen`、`alarms` 等权限；通过常驻 **Offscreen Document**（`src/offscreen/offscreen.ts`）持有句柄并执行 `READ_FILE` / `WRITE_FILE` / `CHECK_PERMISSION` / `RELOAD_HANDLE`，严格进行消息分区避免多监听器响应竞态。<br>2. 设立独立可见页面（`src/permissions/file_access.ts`）用于权限恢复：**先预加载 IndexedDB 句柄再启用按钮，点击回调内同步启动 `requestPermission`**，防止在异步读取 IndexedDB 时耗尽 Chrome 的瞬态用户激活（transient user activation）。 | 1. **必须借鉴**：点击「重新授权」前预加载句柄并同步调用 `requestPermission`；消息类型严格分区（Background 与 Side Panel 各自只响应专属消息，避免竞态）；文件写入前做归属校验与防抖串行。<br>2. **差异评估**：Web Notes 需要支持任意网页 Content Script 标注 + 60 秒后台轮询双向同步（即使侧边栏关闭也持续读写），因此引入了 Offscreen Document；而 SideMemo Phase 2B V1 为「Mac 侧边栏单向自动备份 + 手动恢复」，无需后台轮询与 Content Script，不需要为 V1 提前引入 `offscreen` 权限。 |
| **Markdown Clipper** | [ismaels/markdown-clipper](https://github.com/ismaels/markdown-clipper)（**仓库未声明明确开源许可证**，仅作思路参考，零代码复用） | 通过 `showDirectoryPicker()` 获取 `FileSystemDirectoryHandle`（如本地目录或 Obsidian Vault），保存在独立 IndexedDB（`MarkdownClipperDB` / `handles` / `folderHandle`）。 | **未申请 `offscreen` 权限**。在 Popup 选目录授权，在 Background Service Worker 中尝试直接读取 IndexedDB 句柄并执行 `queryPermission({ mode: 'readwrite' })` → `getFileHandle` → `createWritable()`；当重启后权限失效或写入失败时，提示用户在 Popup 重新授权，并在后台回退到 `chrome.downloads` API。                                                                                                                                                                        | 验证了 **无 Offscreen Document 仅靠 IndexedDB + `FileSystemDirectoryHandle`** 的轻量路线可行性；同时也说明若在 Service Worker 直接写入，必须始终假设权限可能已回落为 `prompt` 并具备可见 UI 引导重新授权与失败保底机制。                                                                                                                                                                                                                                                                |

### 1.2 官方技术参考文档

- Chrome for Developers — [The File System Access API](https://developer.chrome.com/docs/capabilities/web-apis/file-system-access)
- Chrome for Developers — [Persistent permissions for the File System Access API (Chrome 122+)](https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api)
- Chrome for Developers — [Chrome Extensions Offscreen Documents (`chrome.offscreen`)](https://developer.chrome.com/docs/extensions/reference/api/offscreen)
- Chrome for Developers — [Manifest V3 Service Worker Lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)
- MDN Web Docs — [FileSystemDirectoryHandle](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemDirectoryHandle) & [IndexedDB API](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API)

---

## 2. 目录句柄持久化验证结果（T1.1 / T1.2 / T1.3）

### 2.1 最小持久化与归属保护实现

本次在完全隔离的 `src/features/fileAccessSpike/` 目录中落地了最小验证模块，**未修改现有笔记数据结构、正式仓储与业务流程**：

- **最小 IndexedDB 模块**（`src/features/fileAccessSpike/handleStore.ts`）：独立数据库 `sidememo-file-access-spike-v1`（对象库 `handles`，键 `probe-directory-handle`），每次事务完成/失败后主动 `db.close()`，避免阻塞跨入口并发访问。
- **句柄存在性与权限状态严格解耦**（`src/features/fileAccessSpike/probeFileService.ts`）：
  - `hasHandle` 与 `directoryName` 仅表示 IndexedDB 中存在结构化克隆后的 `FileSystemDirectoryHandle`；
  - `readPermission` / `readWritePermission` 每次必须通过 `handle.queryPermission({ mode })` 实时查询；
  - 当权限为 `granted` 时，再通过只读迭代 `handle.values()` 探测目录是否仍存在于磁盘（用于及时识别目录被移动、重命名或删除导致的 `NotFoundError`）；
  - 仅当 `hasHandle && readWritePermission === 'granted' && directoryAccessible !== false` 时 `canOperate` 才为 `true`，绝不将“读出句柄”等同于“拥有永久访问权限”。
- **专用测试文件与归属安全门禁**（`sidememo-probe.json`）：
  - 载荷仅包含测试签名（`magic: "sidememo-file-access-spike-v1"`、`app: "SideMemo"`、`purpose: "phase-2b-t1-file-access-spike"`）、随机 `probeId`、ISO `timestamp`、递增 `version`、示例文本与写入上下文标识，**严禁接触任何真实笔记数据**；
  - 写入、更新、删除前均先检查目录内是否已存在 `sidememo-probe.json` 并验证归属签名：若发现非 SideMemo 签名或非法 JSON 的同名文件，**立即停止操作并抛出 `UNOWNED_FILE_CONFLICT`**，保护用户已有文件；
  - 每次 `createWritable()` 写入并 `close()` 后，立即回读文件内容并逐字段校验一致，校验不一致抛出 `VERIFICATION_FAILED`；
  - 读取时与 `chrome.storage.local` 隔离命名空间 `sidememo:phase2b:spike:last-write` 对比，识别外部程序修改（`externallyModified: true`）。

### 2.2 持久化验证结果汇总

| 验证场景                                                       | 状态                                                   | 验证方式与说明                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 选择目录、请求读写权限、取消选择、拒绝授权、重选目录、解除绑定 | **单元测试 PASS / 真机选择器待人工验收**               | `fileAccessSpikeService.test.ts` 与 `FileAccessSpikeCard.test.tsx` 完整覆盖正常授权、`AbortError` 保留原句柄、`denied` 态展示与 `unbindDirectory` 仅清理 `sidememo:phase2b:spike:` 命名空间；无任何硬编码 iCloud 路径。真实 macOS 系统目录选择弹窗需人工执行 M01。 |
| 页面刷新后从 IndexedDB 恢复目录句柄                            | **自动化 PASS（Chromium 实测） / 真机 M03 待人工验收** | E2E Test 2 在真实 Chromium `161.0.8219.4` 中将原生 `FileSystemDirectoryHandle` 写入 `sidememo-file-access-spike-v1` IndexedDB，刷新 `options.html` 后成功恢复句柄与目录名。                                                                                        |
| 关闭并重新打开 Options 后恢复目录句柄                          | **自动化 PASS（Chromium 实测）**                       | E2E Test 2 关闭 `options.html` 后重新打开新标签页，成功恢复句柄并自动补做待执行写入任务。                                                                                                                                                                          |
| 关闭并重新打开 Side Panel 后复用目录句柄                       | **自动化 PASS（Chromium 实测） / 真机 M04 待人工验收** | E2E Test 2 关闭并重新打开 `sidepanel.html` 后，通过 `FILE_ACCESS_SPIKE_SIDEPANEL_PROBE` 验证 Side Panel 可重新从 IndexedDB 恢复句柄并完成读写。                                                                                                                    |
| Chrome 完全退出并重启后句柄与权限状态                          | **待人工验收（M05 / 自动化 BLOCKED）**                 | 无头 Playwright 无法复现真实 macOS Chrome 账号配置下的「每次访问均允许 / 仅本次允许」持久化授权弹窗及应用完全退出重启动作，须在真实 MacBook 上执行 M05 验证。                                                                                                      |
| macOS 重启后句柄与权限状态                                     | **待人工验收（M06 / 自动化 BLOCKED）**                 | 操作系统重启与 iCloud Drive 文件提供程序（FileProvider）重新挂载行为只能由真实 MacBook 执行 M06 验证。                                                                                                                                                             |

---

## 3. 不同运行上下文的能力对比（T1.4）

以下结果结合 Chrome MV3 规范与 **真实 Chromium `161.0.8219.4` 加载 `.output/chrome-mv3` 实测（E2E Test 2）** 得出：

| 运行上下文                                       | `indexedDB`     | `showDirectoryPicker`                    | `requestPermission`（弹窗授权）                        | 读取持久化句柄 + `queryPermission`                                          | 已授权状态文件读写（`createWritable`）                                                                        | 实测限制与工程说明                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------ | --------------- | ---------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Options 页面** (`options.html`)                | ✅ 支持（实测） | ✅ 支持（实测）                          | ✅ 支持（需用户点击触发）                              | ✅ 支持（实测）                                                             | ✅ 支持（实测）                                                                                               | 独立标签页空间充裕，最适合承担「首次选目录、重新选择、重新授权、解除绑定与手动恢复」。                                                                                                                                                                                                                  |
| **Side Panel** (`sidepanel.html`)                | ✅ 支持（实测） | ✅ API 存在（实测）                      | ✅ 支持（需用户点击触发）                              | ✅ 支持（实测，关闭重开仍可复用）                                           | ✅ 支持（实测，写入 v3 并校验通过）                                                                           | 与 Options 同属 `chrome-extension://<id>` 源，共享 IndexedDB 与权限状态。窄侧边栏内弹出系统目录选择器体验不如独立标签页，但**复用已授权句柄执行静默写入或点击内联“重新授权”按钮非常顺畅**。本次 PoC 未在 Side Panel 渲染任何临时 UI，仅在 `sidepanel/main.tsx` 注册非可视化探测监听器供 T1.4/M04 验证。 |
| **Background Service Worker** (`background.js`)  | ✅ 支持（实测） | ❌ 不支持（实测 `false`，无 Window/DOM） | ❌ 不支持（无可见窗口与用户激活，触发必抛错/不可弹窗） | ✅ 支持（实测，且在 `ServiceWorker.stopAllWorkers` 终止重启后仍可重新读取） | ✅ **条件支持**（仅当权限已为 `granted` 时实测成功写入 v4/v5；若权限回落至 `prompt`/`denied` 则无法自行恢复） | 1. 不能替代 UI 完成首次选目录或权限弹窗；<br>2. 休眠/终止后会丢失内存中的防抖定时器（~30s 闲置休眠），因此不适合作为 5 秒防抖定时器唯一宿主；<br>3. 若用户仅授予「仅本次允许」且所有扩展页面均已关闭，磁盘目录权限可能回落为 `prompt`，SW 无交互写入将失败并需回落到可见 UI 提示重新授权。              |
| **Offscreen Document**（仅架构评估，未申请权限） | ✅ 支持（规范） | ❌ 不支持（隐藏文档无用户交互/不可弹窗） | ❌ 不支持（无可见 UI 与用户激活）                      | ✅ 支持（规范）                                                             | ✅ 条件支持（仅当权限已为 `granted`）                                                                         | 需新增 Manifest `offscreen` 权限；同样无法解决 `prompt` 态下的用户授权问题。详细评估见第 6 节。                                                                                                                                                                                                         |

> **诚实边界说明**：自动化 E2E 在无头 Chromium 中通过同源原生 `FileSystemDirectoryHandle`（OPFS 子目录句柄）验证了真实的 IndexedDB 结构化克隆序列化、跨上下文句柄共享、Service Worker 终止恢复与 `createWritable()` 写入链路；真实磁盘目录（特别是 iCloud Drive 目录）在无可见扩展页时 Background SW 的 `queryPermission` 是否保持 `granted`，还需在真实 macOS Chrome 中通过 Options 卡片上的「Background Service Worker → 检查句柄与权限 / 无交互写入测试」结合 M05/M06 进一步确认。

---

## 4. 授权生命周期及重新授权条件

### 4.1 Chrome 122+ 持久化权限机制

自 Chrome 122 起，File System Access API 针对持久化句柄引入三选一授权提示：

1. **每次访问均允许（Allow on every visit）**：授权持久化绑定至扩展源 `chrome-extension://<extension-id>` 与目标目录，理论可跨标签页关闭与浏览器重启保持有效，直至用户主动撤销。
2. **仅本次允许（Allow this time）**：会话级授权；一旦该扩展源下所有可见页面/会话关闭或浏览器重启，`queryPermission({ mode: 'readwrite' })` 将回落为 `prompt`。
3. **不允许（Don't allow）**：返回 `denied`。

> **关键注意事项**：不同版本的桌面 Chrome 对 `chrome-extension://` 源展示「每次访问均允许」的策略曾存在差异（部分场景或版本下浏览器重启后仍可能回落为 `prompt`）。因此，**Phase 2B 架构设计必须将“权限可能回落至 `prompt`”视为常态一等公民**，绝不假设一次授权永久有效。

### 4.2 触发重新授权或重选目录的完整条件

| 触发条件                                           | 句柄状态 (`hasHandle`) | `queryPermission('readwrite')`                   | 系统行为与恢复路径                                                                                                                                                          |
| -------------------------------------------------- | ---------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 用户选择「仅本次允许」后关闭扩展会话 / 重启 Chrome | `true`（句柄仍在 IDB） | `prompt`                                         | 不丢失绑定目录名；UI 明确展示 `prompt（待重新授权）` 与「重新授权」按钮，用户点击一次即在同步点击栈内调用 `preloadedHandle.requestPermission({ mode: 'readwrite' })` 恢复。 |
| 用户在 Chrome 站点设置撤销文件权限或弹窗拒绝       | `true`                 | `denied` / `prompt`                              | 明确报错 `PERMISSION_DENIED`，提示用户点击「重新授权」或「重新选择目录」，绝不阻断本地 Chrome Storage 笔记编辑。                                                            |
| 绑定的目录被移动、重命名或删除                     | `true`                 | 可能仍为 `granted`，但目录探测抛 `NotFoundError` | 通过 `values()` 目录探测捕获 `DIRECTORY_UNAVAILABLE`，标记「目录不可访问」，引导用户「重新选择目录」。                                                                      |
| 扩展被卸载重装（非原地更新）                       | `false`                | `unavailable`                                    | IndexedDB 与源权限随卸载清空，需重新选择目录（原有本地备份文件仍安全留在 iCloud Drive 目录中）。                                                                            |

---

## 5. 自动写入的可行性（T1.5）

本次实现了独立的 `createSpikeAutoWriteCoordinator`（`src/features/fileAccessSpike/autoWriteCoordinator.ts`），针对测试载荷完整验证了自动备份核心链路：

1. **5 秒防抖合并**：连续多次触发（如 2 秒内连续点击多次「模拟自动写入」）重置 5 秒计时器并累加 `triggerCount`，最终合并为一次文件写入，避免高频编辑造成磁盘与 iCloud Drive 频繁冲突上传。
2. **严格串行写入队列**：若新触发到达时上一次 `createWritable()` 尚未结束，协调器不会并发开启第二个写流，而是标记 `hasQueuedFollowUp = true`，等待当前写入与回读校验完成后串行执行下一次写入（单元测试 `fileAccessSpikeAutoWrite.test.ts` 验证最大并发恒为 `1`）。
3. **写入后强制回读校验**：每次写入闭环均重新读取 `sidememo-probe.json` 并比对 `probeId`、`timestamp`、`version`、`sampleText`，确认本地磁盘落盘完整。
4. **失败反馈与任务保留**：若写入因权限撤销、目录消失、归属冲突或磁盘 I/O 失败，待执行任务保留为 `status: 'failed'` 并记录具体中文错误信息，不静默吞错。
5. **页面关闭后重开自动补做**：触发防抖的瞬间即将 `PendingAutoWriteTask` 持久化至 `chrome.storage.local`（`sidememo:phase2b:spike:pending-auto-write`）；若用户在 5 秒防抖结束前关闭页面（`dispose()` 刻意不清理该持久化任务），下次重新打开页面时自动检测未完成任务——权限有效则立即串行补写并校验，权限失效则保留任务提示重新授权后补做（**E2E Test 2 真实关闭重开实测 PASS**）。

### Service Worker 生命周期对后台写入的影响

- MV3 Background Service Worker 在闲置约 30 秒后会被 Chrome 主动终止，任何内存中的 `setTimeout(5000)` 均可能在中途被回收；
- 即使借助 `chrome.alarms`，MV3 最小周期限制为 30 秒且不保证毫秒级精确；
- **关键结论**：对于 SideMemo 的使用场景，**所有笔记编辑都发生在打开的 Side Panel 中**。将 5 秒防抖与串行写入主循环放在 Side Panel 中执行，同时把“待备份脏标记（`pendingBackup`）”持久化到 `chrome.storage.local`：
  - 正常编辑并停留 >5 秒：Side Panel 内直接完成防抖串行备份；
  - 编辑后不足 5 秒即关闭 Side Panel：由 `pagehide` 尝试触发一次快速刷新，或由 Background SW 尝试一次尽力而为（best-effort）写入；即便 SW 未执行或权限受限，**下次打开 Side Panel / Options 时依据持久化脏标记立即自动补做**，同时主数据 100% 安全保存在 `chrome.storage.local` 中。

---

## 6. 是否需要 Offscreen Document？

**明确结论：Phase 2B V1（单向自动备份 + 手动恢复）不需要 Offscreen Document，也不建议申请 `offscreen` 权限。**

| 评估维度                          | 引入 Offscreen Document（如 Web Notes）                                                                             | **推荐方案：无 Offscreen（Side Panel + Options + 持久化脏标记）**                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Manifest 权限影响**             | 需新增 `offscreen` 权限（违反当前最小权限原则，需额外安全评审与用户说明）。                                         | **零新增 Manifest 权限**（继续严格保持 `["sidePanel", "storage"]`）。                                                               |
| **能否解决权限过期 / 首次授权？** | ❌ **不能**。Offscreen Document 是隐藏页面，无用户激活，无法调用 `showDirectoryPicker` 或弹出 `requestPermission`。 | 统一在 Options / Side Panel 可见界面由用户点击触发，语义清晰。                                                                      |
| **与 SideMemo V1 需求匹配度**     | 过度设计。SideMemo V1 无 Content Script、无后台 60s 轮询、无双向同步；所有写入均源于用户打开 Side Panel 编辑笔记。  | 完全匹配单向自动备份需求：Side Panel 内 5s 防抖串行写入 + `chrome.storage.local` 脏标记重开补做 +（已授权时）可选 SW 尽力而为写入。 |
| **复杂度与资源开销**              | 需维护常驻隐藏文档生命周期、消息路由防竞态与额外内存占用。                                                          | 架构极简、零常驻后台页面、符合 `AGENTS.md` 禁止过度设计原则。                                                                       |

**未来重新评估 `offscreen` 的唯一前置条件**：若真实 Mac 人工验收（M05/M06）发现用户勾选「每次访问均允许」后，关闭侧边栏仍会导致频繁丢权且产品明确要求“侧边栏完全关闭后依然在后台静默延迟备份”，届时再提交独立权限变更提案，经人工确认后方考虑引入 `offscreen`。**本次 T1 严格未添加 `offscreen` 权限。**

---

## 7. 新增依赖及权限评估

- **新增 npm 依赖**：`0` 项（复用现有 React 19、Ant Design v6、WXT、`chromeLocalStorageClient` 及浏览器原生 File System Access API / IndexedDB）。
- **新增 Manifest 权限**：`0` 项。实测构建产物 `.output/chrome-mv3/manifest.json` 权限字段严格为 `["sidePanel", "storage"]`，无 `optional_permissions`、无 `host_permissions`、无 `content_scripts`。
- **包体积与隔离影响**：
  - `.output/chrome-mv3/` 总大小 `2.92 MB`（相对 Phase 2A `2.87 MB` 增加约 `+50 KB`）；
  - `.output/side-memo-0.1.0-chrome.zip` 大小 `961.21 kB`（相对 Phase 2A `945.27 kB` 增加约 `+16 KB`）；
  - `.output/chrome-mv3/options.html` 核验仍**零预加载 `MarkdownEditor` chunk**；
  - T1 所有代码均隔离在 `src/features/fileAccessSpike/`，待 Phase 2B 正式方案确认后可平滑演进或一键清理。

---

## 8. 自动化测试结果与运行截图

### 8.1 全量工程质量检查结果

| 检查项                  | 命令                | 结果     | 实测详情                                                                                                           |
| ----------------------- | ------------------- | -------- | ------------------------------------------------------------------------------------------------------------------ |
| ESLint 静态检查         | `pnpm lint`         | **PASS** | 0 errors, 0 warnings                                                                                               |
| Prettier 格式检查       | `pnpm format:check` | **PASS** | 全部文件符合格式规范                                                                                               |
| TypeScript 严格类型检查 | `pnpm typecheck`    | **PASS** | `wxt prepare && tsc --noEmit` 0 errors                                                                             |
| Vitest 单元测试         | `pnpm test`         | **PASS** | **20 个测试文件 / 155 条用例全绿**（含 Phase 2A 17 文件 143 用例零回归 + 新增 3 文件 12 条 T1 用例覆盖 T1.1–T1.6） |
| 生产构建                | `pnpm build`        | **PASS** | `.output/chrome-mv3/` `2.92 MB`                                                                                    |
| 扩展打包 ZIP            | `pnpm zip`          | **PASS** | `.output/side-memo-0.1.0-chrome.zip` `961.21 kB`                                                                   |
| Playwright 真实扩展 E2E | `pnpm test:e2e`     | **PASS** | **9/9 通过**（Phase 2A 7 组完整回归 + Phase 2B T1 2 组实测，零 `pageerror`、零 `console.error`、零未授权外部请求） |

### 8.2 新增 T1 自动化测试覆盖明细

- `tests/unit/fileAccessSpikeService.test.ts`（6 条）：目录授权与句柄/权限解耦、取消选择不破坏原句柄与拒绝授权处理、`sidememo-probe.json` 完整 CRUD 与命名空间隔离（不碰正式笔记）、同名未归属文件写入/删除拦截（`UNOWNED_FILE_CONFLICT`）、外部修改检测 / 目录移动删除（`DIRECTORY_UNAVAILABLE`）/ iCloud 仅云端不可读（`CLOUD_FILE_UNAVAILABLE`）/ 写流失败 `abort()` / 回读校验失败（`VERIFICATION_FAILED`）、跨上下文 `runContextProbe`。
- `tests/unit/fileAccessSpikeAutoWrite.test.ts`（4 条）：5 秒防抖多次触发合并、写入中触发严格串行不重叠、页面关闭前持久化任务重开自动补做、写入失败与权限回落保留任务并反馈错误。
- `tests/unit/FileAccessSpikeCard.test.tsx`（2 条）：Options 验证面板全流程交互、`prompt` 态展示「重新授权」按钮与跨上下文探测展示。
- `tests/e2e/file-access-spike.spec.ts`（2 组）：
  - Test 1：Manifest 最小权限断言、Options 400px/1200px 零横向溢出、Side Panel 零 PoC UI 且正式笔记新建与自动保存正常；
  - Test 2：真实 Chromium `161.0.8219.4` 下验证 Options / Side Panel / Background SW 能力矩阵、IndexedDB 句柄持久化与刷新恢复、测试文件创建/读取/更新/删除、Side Panel 关闭重开复用、Background SW 无交互写入及 `ServiceWorker.stopAllWorkers` 终止重启恢复、5 秒防抖触发后关闭重开 Options 自动补做、同名外部文件归属冲突拦截。

### 8.3 实际运行截图（Options 临时验证区域）

- **宽屏 1200px（已绑定目录、跨上下文探测与校验通过载荷预览）**：

![Options T1 文件访问技术验证卡片 1200px](screenshots/phase-2b-t1/options-spike-card-1200px.png)

- **窄屏 400px（零横向溢出自适应排版）**：

![Options T1 文件访问技术验证卡片 400px](screenshots/phase-2b-t1/options-spike-card-400px.png)

---

## 9. 真实 Mac 环境人工验收清单（M01–M10）

> **重要诚实声明**：自动化测试无法替代真实 macOS、系统级 Chrome 权限弹窗与 iCloud Drive（FileProvider）同步链路。以下 **M01–M10 当前均标记为 `待人工验收`**，请按步骤在真实 MacBook 上执行并记录实测结果。**另请注意：扩展界面显示的写入成功仅代表本地磁盘文件写入并回读校验成功，不代表 iCloud 云端同步已完成。**

### 验收前准备

1. 在本地仓库执行 `pnpm build`（或解压本 PR 附带的 `side-memo-0.1.0-chrome.zip`）。
2. 在真实桌面 Chrome 打开 `chrome://extensions/`，开启「开发者模式」，点击「加载已解压的扩展程序」加载 `.output/chrome-mv3`。
3. 在 macOS Finder 中打开 **iCloud Drive**，新建一个**全新的空测试目录**（例如 `iCloud Drive/SideMemo-T1-Test`，**切勿选择包含个人重要文件的目录**）。
4. 在 `chrome://extensions/` 点击 SideMemo → **扩展程序选项**，滚动至「文件访问技术验证（Phase 2B T1 PoC）」卡片。

### 逐项人工验收步骤

| 编号    | 操作步骤                                                                                                                                                                                                 | 预期结果                                                                                                                                                                                                                                                                                                                 | 当前状态       | 人工实测记录（填写实际观察）               |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------- | ------------------------------------------ |
| **M01** | 在 Options 验证区点击「选择目录」，在系统弹窗中选择 `iCloud Drive/SideMemo-T1-Test`，同意 Chrome 的目录读写权限提示（如有「每次访问均允许 / Allow on every visit」选项请记录具体文案并优先记录其选择）。 | 当前目录显示 `SideMemo-T1-Test` + `句柄已持久化`，当前读写权限显示 `granted（已授权读写）`；尝试取消选择一次应提示已取消且不破坏已绑定状态。                                                                                                                                                                             | **待人工验收** | _（待填：记录 Chrome 版本与弹窗按钮文案）_ |
| **M02** | 点击「写入测试文件」，随后点击「读取测试文件」；再点击一次「写入测试文件」并在 Finder / TextEdit 中打开 `sidememo-probe.json` 核对内容。                                                                 | 首次创建 `version: 1`、二次更新 `version: 2`，扩展回读校验一致；Finder 中可见 `sidememo-probe.json` 且 JSON 内容与页面预览完全一致。额外验证：用 TextEdit 修改 `sampleText` 后在扩展点「读取测试文件」，应提示“检测到外部修改”；将文件改为非测试 JSON 后点「写入/清理」，应停止操作并提示归属冲突。                      | **待人工验收** | _（待填）_                                 |
| **M03** | 按 `⌘R` 刷新 Options 页面，观察「当前目录」与「当前读写权限」，并点击「检查权限」。                                                                                                                      | 刷新后自动恢复目录句柄（显示 `SideMemo-T1-Test`）；记录此时权限为 `granted` 还是 `prompt`。若为 `granted`，点击「读取测试文件」应直接成功。                                                                                                                                                                              | **待人工验收** | _（待填）_                                 |
| **M04** | 点击 Chrome 工具栏 SideMemo 图标打开侧边栏；回到 Options 点击「Side Panel（复用授权）→ 检查句柄与权限 / 读写测试文件」。随后**关闭侧边栏并重新打开**，再次在 Options 点击上述两个按钮。                  | 侧边栏正式笔记界面**不含任何技术验证 UI**；关闭重开侧边栏后，Options 探测 Side Panel 仍能复用持久化句柄并读写 `sidememo-probe.json`（`updatedByContext: "sidepanel"`）。同时顺便点击「Background Service Worker → 检查句柄与权限 / 无交互写入测试」记录 SW 实测结果。                                                    | **待人工验收** | _（待填）_                                 |
| **M05** | **完全退出 Chrome**（`⌘Q`，确认 Dock 图标下无运行圆点）后重新启动 Chrome，打开 SideMemo Options 页面，观察「当前目录」「当前读写权限」并点击「检查权限」。                                               | 句柄必须仍能从 IndexedDB 恢复（显示目录名）；**重点记录**：此时权限是自动保持 `granted`（若此前选了每次允许），还是回落为 `prompt` 需要点击「重新授权」一次。                                                                                                                                                            | **待人工验收** | _（待填：是否需要重新授权）_               |
| **M06** | **重启 macOS** 后打开 Chrome 与 SideMemo Options 页面，观察句柄与权限状态，并尝试「检查权限」与「读取测试文件」。                                                                                        | 确认系统重启后 IndexedDB 句柄是否仍完整，以及读写权限是否保持或需单次「重新授权」。                                                                                                                                                                                                                                      | **待人工验收** | _（待填）_                                 |
| **M07** | 断开 Mac 网络（关闭 Wi-Fi / 拔掉网线），在 Options 点击「写入测试文件」与「模拟自动写入（5s 防抖）」（等待 5 秒或关闭重开 Options）。                                                                    | 本地 `sidememo-probe.json` 应仍可正常写入并回读校验通过，Finder 中该文件应出现 iCloud 待上传图标；扩展提示仅说明本地写入成功，不声称已云端同步。如测试目录中存在仅云端未下载（`.icloud` 占位 / 点击 Finder「移除下载项」）的测试文件，点击「读取测试文件」记录浏览器是自动触发系统下载还是返回 `NotReadableError` 提示。 | **待人工验收** | _（待填）_                                 |
| **M08** | 恢复 Mac 网络，等待数秒至数分钟，在 Finder 查看 `iCloud Drive/SideMemo-T1-Test/sidememo-probe.json` 的云朵同步状态，并在另一台登录同一 Apple ID 的 Mac / iPhone / iCloud.com 核对文件。                  | 系统 iCloud Drive 自动将本地变更同步至云端，另一端可见最新 `version` 与 `probeId`。                                                                                                                                                                                                                                      | **待人工验收** | _（待填）_                                 |
| **M09** | 打开 Chrome 站点设置（`chrome://settings/content/filesystem`）撤销 SideMemo 扩展对该目录的访问权限（或移除授权条目），回到 Options 点击「检查权限」与「写入测试文件」。                                  | 权限状态立即变为 `prompt` 或 `denied`，写入被拦截并明确提示用户点击「重新授权」或「重新选择目录」；点击「重新授权」确认后可恢复正常写入。                                                                                                                                                                                | **待人工验收** | _（待填）_                                 |
| **M10** | 在整个验证过程中及验证后，打开 SideMemo 侧边栏创建目录、编辑 Markdown 笔记、全局搜索、使用回收站，并在 Options 使用正式「本地数据备份与恢复」功能。                                                      | 正式笔记工作区与本地 JSON 备份功能完全正常、零异常报错，且测试目录中绝未出现任何真实笔记内容。最后可在验证区点击「清理测试文件」与「解除绑定」恢复干净环境。                                                                                                                                                             | **待人工验收** | _（待填）_                                 |

---

## 10. Phase 2B 后续架构推荐及已知限制

### 10.1 推荐的 Phase 2B V1 架构（待 M01–M10 人工验收确认后进入 T2）

1. **存储边界不变（Local-First）**：
   - `chrome.storage.local` 继续作为唯一实时主存储，笔记编辑与自动保存 100% 离线可靠，永不被文件权限或 iCloud 状态阻塞。
2. **目录授权与备份文件格式**：
   - 在 Options 提供「iCloud Drive / 本地目录自动备份」配置区，通过 `showDirectoryPicker` 选择用户指定目录，使用独立 IndexedDB 持久化 `FileSystemDirectoryHandle`；
   - 备份文件采用固定单文件快照（例如 `sidememo-backup-v1.json`，复用现有 `BackupPayloadSchema` 并附加归属标识），写入前先核验同名文件归属，写入后立即回读校验。
3. **无 Offscreen 的轻量自动备份触发流**：
   - 每次本地笔记/目录变更落盘成功后，在 Side Panel 内触发 **5 秒防抖 + 串行写入队列**，同时在 `chrome.storage.local` 写入持久化脏标记（含最新修订号/时间戳）；
   - 若权限为 `granted`，直接将最新全量快照写入绑定目录并清除脏标记；
   - 若用户在 5 秒防抖期间关闭侧边栏，下次打开侧边栏或 Options 时自动检测脏标记并立即补做；
   - 若权限回落为 `prompt` / `denied` 或目录不可访问，**仅在 UI 呈现轻量非阻塞状态提示**（如「本地已保存 · 目录备份待重新授权」），用户点击一次（基于预加载句柄同步调用 `requestPermission`）即可恢复并自动补做积压备份。
4. **手动恢复流程**：
   - 直接复用 Phase 2A 已完成 R09/R10 加固的 `backupRepository` 与 `workspaceImportSync`（预览统计 + 合并/覆盖确认 + 持久化恢复快照 + 跨页面只读锁定），仅增加「从已绑定目录读取备份文件」的入口。

### 10.2 已知限制与诚实边界

1. **仅确认本地落盘，不感知 iCloud 云端状态**：浏览器 File System Access API 仅与本地文件系统交互，无法查询 macOS `NSFileProvider` / `brctl` 的云端上传队列与冲突状态，因此 UI 必须始终诚实表述为「已写入本地备份目录（由 iCloud Drive 负责云端同步）」。
2. **Chrome 重启后权限策略差异风险**：若 M05/M06 实测表明桌面 Chrome 对扩展源的持久化权限在完全重启后仍可能回落为 `prompt`，V1 交互需将「打开侧边栏/设置页一键恢复备份授权」设计为极低摩擦体验（单次点击、无需重选目录）。
3. **仅云端未下载（Dataless / `.icloud`）文件**：若 macOS 开启「优化 Mac 储存空间」导致备份文件被回收为仅云端占位，读取时可能触发延迟下载或 `NotReadableError`；正式恢复流程需提供清晰的中文提示（引导用户在 Finder 中点击云朵图标下载到本地后重试）。
4. **单向自动备份边界**：V1 不实现多设备双向同步、实时远端拉取与字段级冲突合并；若用户在两台 Mac 上同时开启指向同一 iCloud 目录的自动备份，存在后写覆盖先写风险，T2 产品说明与设置页需明确提示“单向备份适用单主设备或手动恢复场景”。
