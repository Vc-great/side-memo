# Phase 2C：国际化（i18n）发布候选验收报告

> **状态**：候选验收通过（待独立 Review、Draft PR 合并与人工验收清单复核）
> **基线 `origin/main`**：`572d398`（版本 `0.2.0`，本阶段不修改 `package.json` 版本号）
> **Phase 2C 集成基线（T07 起点）**：`47b4a81`（分支 `Vc-great/feat-phase-2c-i18n`）
> **验收范围**：仅支持简体中文（`zh_CN`）与英文（`en`）；默认跟随浏览器 UI 语言；未支持语言（含繁体中文）回退英文；不提供应用内手动语言切换，不引入第三语言。

---

## 1. 任务与变更汇总（Epic #11）

| 任务 / Issue | 职责范围                                                                                                                                               | 状态     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| T01 / #12    | 接入 `@wxt-dev/i18n`、建立 `src/i18n/` 与 `src/locales/{en,zh_CN}.yml`、Manifest `default_locale: "en"`、`_locales` 发布构建校验与架构设计文档         | 已集成   |
| T02 / #13    | Side Panel 主壳、二级文件树、搜索、回收站、弹窗、状态栏、Store/Autosave/Clipboard/Export 错误码与展示文案分离及单测                                    | 已集成   |
| T03 / #15    | Options 设置页、本地 JSON 备份与覆盖恢复流、Dropbox 云端备份卡片与状态展示双语化及单测                                                                 | 已集成   |
| T04 / #14    | Milkdown Crepe 编辑器双语工具栏/代码块提示、精选语言标签、安全外链拦截提示及单测                                                                       | 已集成   |
| T06 / #16    | 英文开源文档（`README.en.md`、`PRIVACY.en.md`）、CWS 英文文案（`listing-en.md`）、双语 1280×800 真实截图与 `docs/guides/cws-localization-checklist.md` | 已集成   |
| #17          | （原预留项）已取消，不在本阶段实施范围内                                                                                                               | 已取消   |
| T07 / #18    | CI 双语翻译门禁（`verify:i18n`）、跨平台真实扩展多语言 E2E 回归（`tests/e2e/i18n.spec.ts`）、窄屏溢出修复、全量双产物验证与候选验收文档                | 本次完成 |

---

## 2. CI 双语翻译门禁（`pnpm verify:i18n`）

新增 `scripts/verify-i18n-catalogs.mjs`（附 `scripts/verify-i18n-catalogs.d.mts`），复用已安装的 `@wxt-dev/i18n/build` 与 `typescript`（零新增依赖），并已接入 `package.json`（`verify:i18n`）与 `.github/workflows/ci.yml`：

1. **语言目录白名单**：严格限定 `src/locales/` 仅允许 `en.yml` 与 `zh_CN.yml`，存在任何未授权语言文件即失败。
2. **Key 集合 100% 对齐**：基于 `parseMessagesText` + `generateChromeMessages` 校验双语所有编译键完全一致（当前共 **562** 个同步词条）。
3. **非空、结构与复数安全校验**：禁止空字符串、纯空白值、复数消息空分段，并禁止任何复数型消息接收多个或非计数位置参数，同时在源码 AST 中拒绝**任何**带显式插值的 3 参复数 `t(key, count, substitutions)` 调用（防止用户输入含 `|` 触发 `@wxt-dev/i18n` 复数切分崩溃）。
4. **占位符一致性校验**：校验位置参数（`$1..$9`）与命名 `placeholders` 在 `en` / `zh_CN` 间完全一致。
5. **防原始 Key 直出**：禁止将翻译 key 本身（dotted 或 underscored）或未解析的 `__MSG_*__` 填入消息值。
6. **UI、Schema、Repository 与静态资源硬编码中文审计**：通过 TypeScript AST 扫描 `src/{entrypoints,components,features,stores,utils,services,repositories,schemas,i18n}`（共 **42** 个源码文件），自动忽略注释与 `console.*` 开发者日志，显式豁免 `src/features/editor/crepeLocale.ts` 与 `src/features/editor/curatedLanguages.ts`；并扫描 `src/entrypoints/*/index.html` 与 `src/**/*.css`（共 **12** 个静态资源文件）中的非注释中文文本，确保零硬编码中文泄漏。
7. **单元测试覆盖**：`tests/unit/verifyI18nCatalogs.test.ts` 共 **13** 个测试用例覆盖正常通过与全部失败分支（含复数多参数防崩溃、`schemas`/`repositories` 扫描与 HTML/CSS 扫描）。

---

## 3. 回归中发现并修复的真实缺陷

- **Options 设置页英文 320px 窄屏横向溢出**
  - **现象**：运行 `tests/e2e/i18n.spec.ts` 实测英文界面 `320px` 视口下，Options 页面触发横向溢出（`scrollWidth = 392 > clientWidth = 305`）。
  - **根因**：`src/entrypoints/options/App.tsx` 中两处 `<Descriptions>` 内联设置了 `styles.label = { whiteSpace: 'nowrap' }`，英文长标签（如 `Optional permissions (on demand)`）在 `320px` 窄屏下将表格撑宽至 `362px`。
  - **最小修复**：移除两处内联 `whiteSpace: 'nowrap'`，在 `src/entrypoints/options/App.module.css` 中新增 `.descriptions` 样式规则——`320–479px` 窄屏下启用 `table-layout: fixed; width: 100%` 并允许标签自然折行（`white-space: normal; word-break: break-word`），`>= 480px` 保持 `table-layout: auto` 与单行标签。
  - **复测结果**：重新构建并运行全量 E2E，Options 与 Side Panel 在 `320 / 480 / 768 / 1600px` 及 320px 导入确认弹窗下全部满足 `scrollWidth <= clientWidth`。
- **独立 Codex Review 终审发现并修复的缺陷（1 High + 4 Medium + 2 Low）**：
  1. **[HIGH] 文件夹名包含 `|` 触发 `@wxt-dev/i18n` 复数解析崩溃**：将 `tree.modal.deleteFolder.withNotes` 拆分为非复数独立 key（`withNotesOne` / `withNotesOther`），在 `TreeModals.tsx` 按 `childNoteCount === 1` 选择 key 并仅传数组插值；在 `scripts/verify-i18n-catalogs.mjs` 新增复数多参数与三参复数调用防回归门禁；在 `sidepanelWorkspace.test.tsx` 与 `tests/e2e/i18n.spec.ts` 新增中英文 `A | B` 目录删除弹窗回归测试。
  2. **[MEDIUM] Zod / Repository / 恢复快照跨语言错误泄漏**：将 `src/schemas/notes.ts` 的 Zod v4 自定义校验消息改为延迟函数 `() => t(...)`，并新增共享 `formatZodIssue` 将 Zod 内置校验错误码（`invalid_type`、`too_small`、`too_big`、`invalid_format`、`invalid_value`、`unrecognized_keys` 等）在 `backupRepository.ts` 与 `snapshotUtils.ts` 中统一双语化，本地化 `folderRepository.ts` 与 `noteRepository.ts` 的报错（严格保持 Schema 规则、存储键与错误码不变）；`BackupPanel.tsx` 对持久化恢复快照非空 `lastError` 在中英文下统一展示本地化摘要，杜绝跨语言残留字符串泄漏；补充双语单测与 E2E 回归断言。
  3. **[MEDIUM] 扩大 `verify:i18n` 扫描范围**：将 `repositories`、`schemas` 纳入 `DEFAULT_UI_SOURCE_DIRS`，并新增 `src/entrypoints/*/index.html` 与 `src/**/*.css` 非注释中文扫描以及复数安全规则校验，补齐单测。
  4. **[MEDIUM] 隐私文案精确区分“未连接”与“已连接但暂停自动备份”**：同步润色 `PRIVACY.md`、`PRIVACY.en.md`、`store/chrome-web-store/listing-zh-CN.md`、`store/chrome-web-store/listing-en.md`，明确未连接 Dropbox 时 100% 离线零外网请求，而已连接但暂停自动备份时仅停止后台自动上传、主动触发的手动操作仍会与 Dropbox 通信。
  5. **[MEDIUM] 强化 Ubuntu CI 四语言 E2E 稳健性**：`tests/e2e/fixtures.ts` Linux 分支改为精确单值 `LANGUAGE` 并输出 `requestedLocale` / `uiLanguage` 诊断日志；`.github/workflows/ci.yml` 增加 `locales`（`en_US.UTF-8`、`zh_CN.UTF-8`、`fr_FR.UTF-8`、`zh_TW.UTF-8`）与 `fonts-noto-cjk` 准备步骤。
  6. **[LOW] Options 英文隐私政策链接、E2E 上下文网络审计与断连竞态修复**：`src/entrypoints/options/App.tsx` 按 `getAppLocale()` 分别链接 `PRIVACY.md`（中文）与 `PRIVACY.en.md`（英文/回退英文），更新 `OptionsApp.test.tsx`；`tests/e2e/i18n.spec.ts` 的 `attachSafetyMonitors` 扩展至同时监听 `context.on('request')`；`tests/e2e/cloud-backup.spec.ts` 使用 `expect.poll(() => cloudState.revokeCount).toBe(1)` 消除异步撤销请求的竞态。

---

## 4. 全量自动化门禁与构建/产物验收结果

所有命令均在本工作区串行真实执行，退出码全部为 `0`：

| 门禁项                         | 执行命令                                                                    | 结果     | 关键指标                                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------- |
| ESLint 静态检查                | `pnpm lint`                                                                 | **PASS** | 0 errors, 0 warnings                                                                                           |
| Prettier 格式校验              | `pnpm format:check`                                                         | **PASS** | 全部匹配文件通过                                                                                               |
| TypeScript 严格类型检查        | `pnpm typecheck`                                                            | **PASS** | `wxt prepare && tsc --noEmit` 0 errors                                                                         |
| CI 双语翻译门禁                | `pnpm verify:i18n`                                                          | **PASS** | `en.yml` / `zh_CN.yml`，562 keys，42 源码文件 + 12 静态资源零泄漏，复数安全校验通过                            |
| 全量单元测试（Vitest）         | `pnpm test`                                                                 | **PASS** | **26** 个测试文件，**305 / 305** 用例全部通过                                                                  |
| CWS 产物构建与校验             | `pnpm build:cws && pnpm verify:cws`                                         | **PASS** | `manifestHasKey: false`，`_locales/{en,zh_CN}` 与图标全部校验通过                                              |
| Unpacked 产物构建与校验        | `pnpm build && pnpm verify:unpacked`                                        | **PASS** | `manifestHasKey: true`，Extension ID 固定 `focchnhijoccdbhdfhdngbkaheafbkjh`                                   |
| Unpacked ZIP 打包与校验        | `pnpm zip && node scripts/verify-release-build.mjs --target=unpacked --zip` | **PASS** | `side-memo-0.2.0-chrome.zip`，`zipIconsVerified: true`，`zipBundledAppKeyVerified: true`                       |
| 全量真实扩展 E2E（Playwright） | `pnpm test:e2e`                                                             | **PASS** | **16 / 16** 用例全部通过（1.1m），涵盖 `cloud-backup.spec.ts` (2)、`extension.spec.ts` (8)、`i18n.spec.ts` (6) |

---

## 5. 真实扩展多语言、响应式与升级兼容性验证证据

### 5.1 跨平台真实 Chromium 语言切换（`tests/e2e/fixtures.ts`）

- **macOS（本机实测）**：Playwright 原生 `launchPersistentContext` 会将 `-AppleLanguages (en)` 误判为打开页面 URL 参数；`fixtures.ts` 在 `darwin` 下改为直接拉起 Playwright 附带的真实 `Google Chrome for Testing` 并传 `-AppleLanguages (<lang>)` + `--lang=<chromeLang>`，通过 CDP 连接执行测试。四组语言均 100% 命中真实 Chrome 原生 `_locales`：
  - `en` → `chrome.i18n.getUILanguage() === "en-US"`，`manifest.description` 与 Options/Side Panel 全英文渲染，DOM 零汉字、零原始 key。
  - `zh-CN` → `chrome.i18n.getUILanguage() === "zh-CN"`，`manifest.description` 与 Options/Side Panel 全简体中文渲染，零原始 key。
  - `fr` → `chrome.i18n.getUILanguage() === "fr"`，准确回退英文（`lang="en"`、`SideMemo Settings`、`Search notes...`、`manifest.description` 英文）。
  - `zh-TW` → `chrome.i18n.getUILanguage() === "zh-TW"`，按策略准确回退英文（`lang="en"`、英文界面与 Manifest 描述）。
- **Linux / GitHub Actions（`ubuntu-latest`）**：使用 `launchPersistentContext` 搭配 `--lang=<chromeLang>` 及 `LANG` / `LC_ALL` / `LANGUAGE` 环境变量；现有中文断言套件（`extension.spec.ts`、`cloud-backup.spec.ts`）通过默认 `extensionLocale: 'zh-CN'` 显式固定语言，防止在默认英文的 Ubuntu CI 上误报失败。

### 5.2 响应式布局与跨 768px 无损缩放

- 英文界面在 `320px`、`480px`、`768px`、`1600px` 视口下，Side Panel 与 Options 页面均无横向溢出（`scrollWidth <= clientWidth`）。
- 英文 `320px` 窄屏下，Side Panel 笔记操作菜单删除流程与 Options 导入确认弹窗（`backup-import-confirm-modal`）均完整展示、按钮可操作且无横向溢出。
- 跨 `768px` 连续缩放序列（`320 → 480 → 768 → 1600 → 480 → 900`）验证 `.ProseMirror` DOM 实例标识保持不变（编辑器未卸载重建）且未保存草稿内容完整保留。

### 5.3 v0.2.0 升级兼容、最小权限与零外部网络请求

- 向 `chrome.storage.local` 注入 v0.2.0 格式的文件夹（`研发笔记`）、笔记（`架构升级方案`，含代码块/表格/链接）、回收站笔记（`待恢复草稿`）、Schema v1 元信息与工作区偏好后，分别在 `en` 与 `zh-CN` 界面下打开扩展：
  - Extension ID 保持 `focchnhijoccdbhdfhdngbkaheafbkjh`；
  - `sidememo:v1:*` 存储键命名空间与 `schemaVersion: 1` 未变更；
  - 用户文件夹名、笔记标题与 Markdown 正文原封不动，不被翻译或改写；
  - 回收站恢复与 Options JSON 备份导出内容完全一致；
  - Manifest 权限保持 `permissions: ["sidePanel", "storage"]`、`optional_permissions: ["identity"]`，零 `host_permissions` / `optional_host_permissions`；
  - 未连接 Dropbox 时所有 E2E 用例均通过网络请求监听断言，**零外部网络请求、零 `pageerror`、零 `console.error`**。

---

## 6. 待人工验收清单（自动化环境边界，诚实标记为待人工验收）

以下项目依赖真实桌面 Chrome 宿主环境、操作系统原生能力或外部账号服务，无法在自动化 Headless Chromium 中替代验证，须由维护者在正式发布前人工完成：

1. **真实 Chrome 原生侧边栏容器交互（待人工验收）**：
   - 解压 `.output/side-memo-0.2.0-chrome.zip` 在桌面 Chrome `chrome://extensions/` 加载，点击工具栏图标打开系统级 Side Panel，拖拽 Chrome 原生侧边栏分隔线跨 `768px` 验证流畅度与无闪烁。
2. **真实操作系统物理中文 IME 候选窗与打字手感（待人工验收）**：
   - 在 macOS / Windows 桌面 Chrome 中使用系统原生中文拼音输入法在 WYSIWYG 与源码视图连续输入、选词、退格、回车，确认组合态不吞字、不重复提交、不意外触发快捷键。
3. **真实桌面 Chrome 切换浏览器语言复检（待人工验收）**：
   - 将桌面 Chrome UI 语言分别切换为简体中文、English、Français、繁體中文并重启浏览器，确认扩展列表描述、工具栏悬停提示、Side Panel 与 Options 页面语言及回退行为符合预期。
4. **真实 Dropbox 账户端到端验证（待人工验收）**：
   - 在真实 Chrome 环境下点击 Options「连接 Dropbox / Connect Dropbox」，验证按需申请 `identity` 权限、OAuth 2.0 PKCE 授权、自动备份、冲突保护提示、多设备恢复与断开连接（本地与云端数据均保留）。
5. **Chrome Web Store Developer Dashboard 人工提审（待人工验收）**：
   - 按 `docs/guides/cws-localization-checklist.md` 与 `docs/guides/release-guide.md` 核对双语商店文案、1280×800 截图、隐私政策链接并手动上传 `cws` 包提审。
