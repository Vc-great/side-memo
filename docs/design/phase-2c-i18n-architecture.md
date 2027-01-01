# Phase 2C：国际化（i18n）架构、文案审计与并行所有权矩阵

> 范围：仅支持简体中文（`zh_CN`）与英文（`en`）；默认跟随浏览器 UI 语言；未支持语言回退英文；**不做应用内手动切换语言**，不做任何第三语言占位。
> 基线：`origin/main` `572d398`，版本 `0.2.0`。本文由 T01（#12）产出，供 T02（#13）、T03（#15）、T04（#14）、T06（#16）遵循。

## 1. 技术选型与验证结论

| 项目            | 结论                                                                                                                                                                                               |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 库              | `@wxt-dev/i18n@0.2.9`（devDependency，仅构建期模块 + 约 1.5 KB 运行时 `createI18n`；运行时依赖 `@wxt-dev/browser`，由 WXT 已带入）                                                                 |
| 兼容性          | 与 `wxt@0.21.5` / React 19.2.4 / Vitest 4.1.12 / TypeScript 5.9.3 实测兼容：`wxt prepare` 生成 `#i18n` 类型，`pnpm typecheck`、`build`、`build:cws`、`test` 全部通过                               |
| 配置            | `wxt.config.ts`：`modules: ['@wxt-dev/module-react', '@wxt-dev/i18n/module']`，`manifest.default_locale: 'en'`                                                                                     |
| 语言包          | `src/locales/en.yml`、`src/locales/zh_CN.yml`；构建期生成 `.output/<target>/_locales/{en,zh_CN}/messages.json`，类型安全的 `t()` 来自 `#i18n`                                                      |
| Chrome 原生行为 | Chrome 依据浏览器 UI 语言选择 `_locales`；`zh_CN` 命中简体中文，其余（含 `zh_TW`）回退 `default_locale: en`                                                                                        |
| 体积            | 运行时 `i18n` 本身 < 2 KB（入口 chunk 增量可忽略）；`_locales` 两份 messages.json 合计约 0.6 KB（随词条增长）；`antd/locale/en_US` 新增进入 Side Panel / Options 共享 chunk 的 antd locale 约数 KB |
| 无需决策门禁    | 未触发 D1（库兼容）/ D3（权限、网络、存储、Extension ID）。Manifest 权限、`key`、CWS 剥离 `key` 逻辑均未改动                                                                                       |

表中的约 0.6 KB 是早期语言包的估算。当前每种语言编译后各有 562 条词条，`_locales/{en,zh_CN}/messages.json` 合计 122,659 字节，按未压缩的原始 JSON 文件大小统计。

### 键名转换

`t('manifest.description')` 在 `messages.json` 中的键为 `manifest_description`（`.` → `_`）。Manifest 中引用写作 `__MSG_manifest_description__`。

## 2. 语言码映射规则（`src/i18n/locale.ts`）

输入为 `browser.i18n.getUILanguage()`（缺失时回退 `navigator.language`），`-`/`_`、大小写不敏感：

| 输入                                        | `AppLocale` | HTML `lang` | AntD   | Intl    |
| ------------------------------------------- | ----------- | ----------- | ------ | ------- |
| `zh`、`zh-CN`、`zh_CN`、`zh-Hans*`、`zh-SG` | `zh_CN`     | `zh-CN`     | `zhCN` | `zh-CN` |
| `zh-TW`、`zh-HK`、`zh-MO`、`zh-Hant*`       | `en`        | `en`        | `enUS` | `en-US` |
| `en*`、`fr`、`de`、`ja`、`ro`、空/未知      | `en`        | `en`        | `enUS` | `en-US` |

繁体中文按需求“仅支持简体中文和英文，其余回退英文”回退英文。共享 API：`resolveAppLocale`、`getAppLocale`、`getHtmlLang`、`getIntlLocale`、`getAntdLocale`、`applyDocumentLocale(title)`、`formatDateTime`、`formatNumber`；`t` 由 `@/i18n` 再导出。

> 注意：`t()` 走 `browser.i18n.getMessage`，其语言由 Chrome 决定；`getAppLocale()` 仅用于 AntD/`lang`/`Intl` 等 Chrome 不处理的部分。两者对 `zh-TW` 等输入的判定一致（均落到 `en`）。

### 入口初始化

`sidepanel/main.tsx` 与 `options/main.tsx` 在 `createRoot` 前调用 `applyDocumentLocale(t('document.*Title'))`，`ConfigProvider locale={getAntdLocale()}`；两个 `index.html` 静态默认值为 `lang="en"` 与英文 `<title>`，运行时覆盖。

### 静态 AntD `message` vs `App.useApp()`

- 组件内一律使用 `App.useApp()` 的 `message` / `modal` / `notification`（继承 `ConfigProvider` locale）。当前代码已遵循，新增代码**禁止**使用静态 `message.xxx()`/`Modal.confirm()`。
- 非组件模块（store、repository、coordinator）**不得**直接弹 UI 提示，也不得拼装面向用户的文案；返回结构化结果/错误码，由组件调用 `t()`。

## 3. Key 命名、插值、复数

- 顶层命名空间 = 模块，二级起为语义名，camelCase：`sidepanel.toolbar.newNote`、`tree.modal.deleteFolder.title`、`options.backup.exportButton`、`cloudBackup.status.failed`、`editor.toolbar.bold`、`errors.*`、`common.*`、`manifest.*`、`document.*`。
- 命名空间划分：`manifest`/`document`/`common`/`errors`（T01）；`sidepanel`、`tree`（T02）；`options`、`backup`、`cloudBackup`（T03）；`editor`（T04）。
- 插值：使用 `@wxt-dev/i18n` 的位置替换 `t('key', [a, b])`，yml 中写 `$1`、`$2`（参数用 `placeholders` 说明时按官方 YAML 语法）；禁止拼接字符串（`'共' + n + '条'`）。
- 复数：`t('key', count)`，英文写 `one | other`（或三段 `zero | one | other`），中文可只写单一形式（无 `|` 即不分复数）。
- 日期/数字：必须通过 `formatDateTime`/`formatNumber`，禁止硬编码 `toLocaleString('zh-CN')`。
- 同一英文和中文 yml 必须保持相同 key 集合（`tests/unit/i18n.test.ts` 校验顶层结构）。中文 yml 保留 `SideMemo`、`Markdown`、`JSON`、`Dropbox` 等必要英文技术名词。

## 4. 错误码与展示文案分离

现状：`WorkspaceWriteLockedError(code='WORKSPACE_WRITE_LOCKED')`、`UnsavedDraftError(code='UNSAVED_DRAFT_FLUSH_FAILED')`、`BackupValidationError`/`BackupImportError`（`code`）、`CloudBackupError`（`category`）构造时均携带中文 `message`。

规范（T02/T03 实施）：

1. `code` / `category` / `reason` / `operation` 等机器字段**保持不变**，是跨入口消息、存储错误分类与测试断言的稳定契约，**严禁翻译或重命名**。
2. UI 展示文案由组件在展示点依据 `code`（或 `category`）映射到 `t('errors.xxx')`；`Error.message` 降级为英文开发者诊断信息，不直接给用户展示（保留向后兼容的回退：未知 code 时展示 `t('errors.unknown')`）。
3. 跨入口消息（`src/types/messages.ts`、`runtimeBridge`）中 `error` 字符串字段不得作为分类依据；需要分类的必须使用 code 字段。
4. 存储中持久化的文本（如 `CloudBackupState.lastError`）若存在，应改存 code/category，展示时再本地化；该变更若涉及存储 schema，须按 D3 门禁上报，**不得自行迁移**。
5. `console.warn` 等开发者日志统一英文或保持现状，不属于 UI 文案，不要求本地化。

## 5. 现有用户可见文案审计清单

统计口径：含汉字的源码行数（`src/`，基线）。T01 不修改业务组件内硬编码文案。

| 模块 / 文件                                                                                                                 |    汉字行数 | 内容与风险点                                                                                                                                                                                                     | 归属     |
| --------------------------------------------------------------------------------------------------------------------------- | ----------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `wxt.config.ts`（Manifest `description` / `action.default_title`）                                                          |           — | 已改为 `__MSG_manifest_description__` / `__MSG_manifest_actionTitle__`；`name`/`short_name` 保持 `SideMemo` 不翻译                                                                                               | T01      |
| `sidepanel/index.html`、`options/index.html`                                                                                |           — | `lang`、`<title>`；已改为默认 `en` + 运行时 `applyDocumentLocale`                                                                                                                                                | T01      |
| `entrypoints/sidepanel/App.tsx`                                                                                             |          66 | 顶栏/工具栏 `aria-label`+Tooltip、云端状态文案、保存状态栏、空状态、错误 `message.error`（含 `error.message` 直出）、未保存草稿确认弹窗、导入锁定横幅                                                            | T02      |
| `features/tree/FileTreePanel.tsx`                                                                                           |          65 | 搜索占位、目录/笔记行 Tooltip、复制成功/失败、`新建笔记失败` 等；含 `error.message` 直出风险；动态插值（数量、目录名）                                                                                           | T02      |
| `features/tree/NoteListItem.tsx`                                                                                            |          12 | 默认标题回退 `无标题笔记`、置顶/更多菜单项、ARIA                                                                                                                                                                 | T02      |
| `features/tree/TrashPanel.tsx`                                                                                              |          18 | 回收站标题、恢复/彻底删除/清空确认、空状态；`无标题笔记`                                                                                                                                                         | T02      |
| `features/tree/TreeModals.tsx`                                                                                              |          29 | 新建/重命名文件夹、移动笔记、删除目录（含「移回根目录」选项）确认文案；插值笔记标题                                                                                                                              | T02      |
| `features/autosave/autosaveCoordinator.ts`                                                                                  |           3 | 保存失败回退消息（应改为 code，展示文案在组件）                                                                                                                                                                  | T02      |
| `stores/workspaceStore.ts`                                                                                                  |          21 | `UnsavedDraftError`/`WorkspaceWriteLockedError` 的中文 message、状态栏文案来源                                                                                                                                   | T02      |
| `utils/clipboard.ts`、`utils/exportFile.ts`                                                                                 |       3 / 7 | 复制失败文案；导出文件名回退 `无标题笔记.md`（**文件名语言需定：建议随 locale，且保持 sanitize 逻辑**）                                                                                                          | T02      |
| `entrypoints/options/App.tsx`                                                                                               |          38 | 页面标题、扩展运行摘要、隐私说明、存储诊断（`Manifest V3` 等技术名保留）、`<title>` 已由 T01 处理                                                                                                                | T03      |
| `features/backup/BackupPanel.tsx`                                                                                           |          75 | 导出/导入流程、校验预览、合并/覆盖确认（风险提示必须保留明确文字按钮）、恢复快照提示                                                                                                                             | T03      |
| `repositories/backupRepository.ts`                                                                                          |          25 | `BackupValidationError`/`BackupImportError` 中文 message、校验 issues 文本（用户可见于预览）                                                                                                                     | T03      |
| `features/cloudBackup/CloudBackupCard.tsx`                                                                                  |         125 | 连接/断开/备份/恢复/覆盖确认、隐私边界说明、状态标签、重试；动态插值（时间、设备）→ 使用 `formatDateTime`                                                                                                        | T03      |
| `features/cloudBackup/cloudBackupCoordinator.ts`、`dropboxApiClient.ts`、`identityBridge.ts`、`pkce.ts`、`snapshotUtils.ts` | 39/32/4/6/5 | `CloudBackupError` message（category 不变）；OAuth/PKCE 安全边界不得因翻译被削弱；API 错误摘要 `dropboxErrorSummary` 不展示原始 Dropbox 技术参数                                                                 | T03      |
| `schemas/cloudBackup.ts`                                                                                                    |          13 | `SidePanelCloudStatusDisplay.label` 等展示字符串（应改 `kind` → 组件 `t()`）                                                                                                                                     | T03      |
| `services/workspaceImportSync.ts`、`services/cloudBackupBridge.ts`                                                          |       9 / 1 | 导入同步失败消息；跨页面消息字段保持 code                                                                                                                                                                        | T03      |
| `features/editor/crepeLocale.ts`                                                                                            |          57 | Milkdown Crepe 悬浮工具栏/代码块/表格/占位符词条（`ZH_CN_CREPE_LOCALE`）；需补英文并按 locale 选择                                                                                                               | T04      |
| `features/editor/MarkdownEditor.tsx`、`curatedLanguages.ts`、`linkSecurity.ts`                                              |   6 / 2 / 3 | 编辑器占位/源码切换文案、语言名称、外链拦截提示；`linkSecurity` 协议白名单逻辑不得改变                                                                                                                           | T04      |
| `repositories/{note,folder,workspacePrefs,cloudBackup}Repository.ts`、`schemas/notes.ts`                                    |  9/7/2/2/12 | 主要为 `console.warn` 与 Zod 校验 message（开发者向，保持英文/不展示）；若有展示路径按 §4 处理                                                                                                                   | 随调用方 |
| `components/BrandMark.tsx`                                                                                                  |           1 | `alt="SideMemo 图标"` → 可本地化 alt（品牌名不翻译）                                                                                                                                                             | T02      |
| `tests/e2e/*`                                                                                                               |           — | 现有 E2E 断言中文 UI，且假设 `lang=zh-CN`、`SideMemo 设置`；Chromium 默认 `en-US`，T06 必须在 fixture 中明确指定浏览器语言（`--lang`）并增加 en 场景                                                             | T06      |
| `tests/unit/*`                                                                                                              |           — | `OptionsApp`/`BackupPanel`/`CloudBackupCard`/`sidepanel*`/`markdownEditor` 等断言中文；`fakeBrowser.i18n.getMessage` 默认行为需在 `tests/unit/setup.ts` 统一（见 §7）                                            | T06      |
| `scripts/verify-release-build.mjs`                                                                                          |           — | 已新增 `_locales` 与 `default_locale` 校验（§6）                                                                                                                                                                 | T01      |
| 其他需关注项                                                                                                                |           — | 默认新建笔记/目录标题（当前为空标题/`无标题笔记` 展示回退，**存储中不应写入本地化默认标题**以保持跨语言数据一致）；ARIA/Tooltip 需与可见文案同步；`README.md`、`PRIVACY.md`、`store/` 商店文案不在本阶段代码范围 | —        |

## 6. Manifest 与发布门禁

- `manifest.json`：`default_locale: "en"`；`description`、`action.default_title` 使用 `__MSG_*__`；`name`/`short_name` 固定 `SideMemo`；权限、`optional_permissions`、`key`（CWS 剥离）、`minimum_chrome_version` 不变。
- `scripts/verify-release-build.mjs` 新增 `verifyManifestLocales`：要求 `default_locale === 'en'`、`_locales/en/messages.json` 与 `_locales/zh_CN/messages.json` 存在且为合法 JSON，且 manifest 中每个 `__MSG_x__` 在两种语言包中均有定义。unpacked 目录与 ZIP 两条路径均执行。其余所有校验未削弱。
- 单测夹具：`tests/unit/localeFixtures.ts`（`LOCALE_FILES`/`writeLocaleFiles`）；新增 4 个 locale 门禁用例。

## 7. 测试约定（供 T06）

- `t()` 在 Vitest 中走 `fakeBrowser.i18n.getMessage`（WxtVitest），默认不返回真实词条；业务组件单测需要真实文案时，T06 在共享 `tests/unit/setup.ts` 中**统一**加载 yml；T02/T03/T04 在各自测试文件内用局部 mock。T01 未改 `setup.ts`。
- locale 解析与 `getUILanguage` 通过 `vi.spyOn(browser.i18n, 'getUILanguage')` 模拟。

## 8. 并行写入域与共享文件所有权矩阵

原则：`@wxt-dev/i18n` 模块每种语言只读取 `src/locales/<locale>.yml` 一个**平铺**文件（不扫描子目录，实测源码 `glob("*.{json,json5,jsonc,yml,yaml,toml}")`），因此不能用片段文件。采用“**单文件、按命名空间预留区块**”策略：`en.yml`/`zh_CN.yml` 中已用注释标出 T02/T03/T04 三个区块（`# ==== T0x ... region ====`），每位 worker **只在自己区块内追加自己命名空间的词条，禁止改动其他区块与 T01 的 `manifest`/`document`/`common`/`errors` 区块，禁止调整区块顺序与分隔注释**。顶层命名空间互不重叠，Coordinator 按顺序合并分支时冲突仅可能出现在相邻区块的注释边界，由 Coordinator 串行解决；每个 worker 在 `en.yml` 与 `zh_CN.yml` 中必须同步添加相同 key 集合。

| Worker                | 允许写入（源码）                                                                                                                                                                      | 允许写入的词条区块（`en.yml` + `zh_CN.yml`） | 禁止写入                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | --------------------------------------------- |
| T02 #13 Side Panel/树 | `src/entrypoints/sidepanel/{App.tsx,*.css}`（不含 `main.tsx`/`index.html`）、`src/features/tree/**`、`src/features/autosave/**`、`src/stores/**`、`src/utils/**`、`src/components/**` | T02 区块：`sidepanel`、`tree`                | 其他业务目录、`src/i18n/**`、T01/T03/T04 区块 |
| T03 #15 Options/备份  | `src/entrypoints/options/{App.tsx,*.css}`、`src/features/backup/**`、`src/features/cloudBackup/**`、`src/repositories/**`、`src/schemas/**`、`src/services/**`                        | T03 区块：`options`、`backup`、`cloudBackup` | 其他业务目录、`src/i18n/**`、T01/T02/T04 区块 |
| T04 #14 编辑器        | `src/features/editor/**`                                                                                                                                                              | T04 区块：`editor`                           | 其他业务目录、`src/i18n/**`、T01/T02/T03 区块 |
| T06 #16 测试/E2E/文档 | `tests/**`（含 `tests/unit/setup.ts`、`tests/e2e/**`）、`docs/**`（除本文已定义约定）、`README.md`/`PRIVACY.md`/`store/**`                                                            | —                                            | `src/**`（发现缺陷反馈对应 owner）            |
| T01 #12（已完成）     | `src/i18n/**`、`src/locales/*.yml` 的 `manifest`/`document` 区块、`wxt.config.ts`、`scripts/verify-release-build.mjs`、两个入口 `main.tsx`/`index.html`                               | T01 区块                                     | —                                             |

跨域跨越（例如 T02 需要的 `common.*`/`errors.*` 共享词条，或 `src/stores/**` 与 T03 `src/services/**` 之间的调用）：worker **不得自行写入他人区块**，而是在自己命名空间内定义所需词条（允许少量重复），由后续整合任务去重；确需新增共享 `common`/`errors` 词条时通过 Orca `ask` 向 Coordinator 申请。

以下共享文件**只能由 Coordinator 串行修改**：`package.json`/`pnpm-lock.yaml`、`wxt.config.ts`、`src/i18n/**`、`AGENTS.md`、`docs/roadmap.md`、`scripts/verify-release-build.mjs`。`tests/unit/setup.ts` 由 T06 独占（T02/T03/T04 需要在单测中读取真实词条时，使用各自测试文件内的局部 mock，不修改 setup）。

## 8.1 真实 Chrome 校验记录（T01）

在 macOS 宿主（系统语言 zh-CN）以 Playwright Chromium 加载 `.output/chrome-mv3`：`chrome.i18n.getUILanguage()` = `zh-CN`，Options 页 `<html lang>` = `zh-CN`、`document.title` = `SideMemo 设置`，`chrome.i18n.getMessage('manifest_description')` 返回简体中文词条，证明 `_locales/zh_CN` 真实加载。`--lang`、`LANG/LC_ALL/LANGUAGE` 无法覆盖 macOS 上 Chromium 的 UI 语言，因此 `en`/`fr`/`zh-TW` 回退在真实浏览器中 **BLOCKED（待人工验收）**：将 Chrome 语言设为 English / Français / 繁體中文后重新加载扩展，预期 `lang="en"`、英文标题、英文 `manifest_description`。其映射逻辑由单元测试覆盖。

## 9. 剩余风险与下游注意

1. 现有 E2E 依赖中文 UI 与 `lang=zh-CN`；Chromium 默认语言为 `en-US`，T06 必须在 Playwright fixture 指定语言并补充英文场景（T01 未触及 `tests/e2e/`）。
2. `t()` 返回 `browser.i18n.getMessage` 的结果，Chrome 无法在运行时手动切换语言（符合“不做应用内切换”）。
3. 持久化数据不得写入本地化文本（默认标题、状态文案），以保证备份跨语言可互通。
4. 新增词条的英文/中文必须同步，缺失 key 在运行时仅 `console.warn` 并返回空串，需由测试兜底。
