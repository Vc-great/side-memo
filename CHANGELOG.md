# Changelog

本项目采用轻量级版本更新记录（遵循 [Semantic Versioning 2.0.0](https://semver.org/)），正式发布说明由 GitHub Release 原生生成能力（`.github/release.yml`）自动汇总并由维护者人工确认后发布。

## [Unreleased]

## [0.3.1] - 2027-01-01

### 发布与工程

- **不可变 Tag 补丁版本升级**（#25）
  - 因 `v0.3.0` Tag 误指 PR #28 合并前提交（已被发布门禁拦截且未生成任何 Release 产物），遵循不可变 Tag 规范通过独立补丁版本 `0.3.1` 正式发布 Phase 2C 全部交付内容（与 `0.3.0` 功能完全一致）。

## [0.3.0] - 2027-01-01

### 国际化（Phase 2C）

- **简体中文（`zh_CN`）与英文（`en`）双语界面**（PR #19，Epic #11，#12 / #13 / #14 / #15 / #16 / #18）
  - 基于 `@wxt-dev/i18n` 接入双语语言包（`src/locales/en.yml`、`src/locales/zh_CN.yml`，每种语言各有 562 条同步词条），Manifest 设置 `default_locale: "en"`；默认跟随 Chrome 浏览器 UI 语言，未支持语言（含繁体中文）自动回退英文，暂不提供应用内手动语言切换。
  - 完成 Manifest 描述与操作标题、Side Panel 工作区/二级文件树/搜索/回收站/弹窗、Milkdown Crepe 编辑器悬浮工具栏/代码块提示/安全外链拦截提示，以及 Options 设置页/本地 JSON 备份恢复/Dropbox 云端备份卡片与状态栏的全量双语本地化，并保持错误码与展示文案分离。
  - 严格保持原有最小权限（`sidePanel`、`storage` 与按需 `optional_permissions: ["identity"]`）、零 `host_permissions`、解压分发包的固定 Extension ID（`focchnhijoccdbhdfhdngbkaheafbkjh`）与 `sidememo:v1:*` 本地数据结构，完全向后兼容 v0.2.0 本地数据。
  - 修复 Options 设置页在 `320px` 窄屏下英文长标签因 `white-space: nowrap` 导致的横向溢出问题。
- **CI 双语翻译门禁与真实扩展多语言 E2E 回归**（#18）
  - 新增 `pnpm verify:i18n`（`scripts/verify-i18n-catalogs.mjs`）并接入 GitHub Actions CI，强校验仅允许 `en.yml` 与 `zh_CN.yml`、双语 key 集合 100% 一致、非空值、占位符一致、禁止原始 key 或未解析 `__MSG_*__` 直出，以及 UI 源码零漏译硬编码中文。
  - 增强 Playwright 真实扩展 E2E 夹具的跨平台语言切换支持，新增 `tests/e2e/i18n.spec.ts` 覆盖中/英/`fr`/`zh-TW` 回退、英文 `320–1600px` 响应式与跨 `768px` 无损缩放、v0.2.0 升级兼容与零外部网络请求审计。
- **英文开源文档与 Chrome Web Store 双语上架素材**（#16）
  - 新增英文开源文档 `README.en.md`、英文隐私政策 `PRIVACY.en.md`、英文商店文案 `store/chrome-web-store/listing-en.md`、双语 1280×800 真实截图及 `docs/guides/cws-localization-checklist.md`。
  - 完成桌面 Chrome 真机验收（T08，#20，Windows 中文输入法延期）与 Dropbox 已连接态网络隐私验收（T09，#22），并对齐双语隐私政策、商店文案及应用内授权提示（T13，#26）。

## [0.2.0] - 2026-12-21

### 新功能

- **Phase 2B V1：Dropbox 云端备份与恢复**（PR #5）
  - 新增可选的 Dropbox App Folder 云端备份与恢复（OAuth 2.0 + PKCE、Singleflight Token 自动刷新、5 秒防抖自动备份与启动指纹对账）。
  - 支持基于 Dropbox `rev` 的条件更新（`WriteMode.update`）防静默覆盖冲突保护、多设备备份读取/恢复与显式主设备接管。
  - 仅按需申请 `optional_permissions: ["identity"]`，未连接 Dropbox 时保持 100% 本地离线与零网络请求。
  - 通过 CWS 草稿公钥方案固定正式 Extension ID（`focchnhijoccdbhdfhdngbkaheafbkjh`），支持解压分发包与 Chrome Web Store 包双构建目标。

### 品牌图标、隐私合规与上架准备

- **品牌图标统一、构建门禁与 Chrome Web Store 准备**（PR #8）
  - 建立唯一 SVG 品牌源文件 `assets/brand/sidememo-logo.svg` 与 `pnpm icons:generate` 生成脚本，统一衍生 16/24/32/48/128px PNG 图标、`public/favicon.svg` 与商店 128px 图标。
  - 显式声明 `manifest.icons`、`action.default_icon`、`minimum_chrome_version: "116"` 与 Side Panel / Options 页面 Favicon。
  - 扩展 `scripts/verify-release-build.mjs`，在解压目录与 ZIP 中强制校验 PNG 解码、CRC、尺寸与规范品牌资源一致性。
  - 新增公开隐私政策 `PRIVACY.md`（在 README 与 Options 设置页提供入口），并在 `store/chrome-web-store/` 备齐上架图标、宣传图、1280×800 真实截图与提审指南。

### 发布与工程

- **GitHub Release 自动化发布工程**（PR #6）
  - 完善 `.github/workflows/release.yml` 为双 Job 最小权限发布流水线：构建校验（`contents: read`）与 Release 草稿创建（`contents: write`）职责分离。
  - 新增 `scripts/release-automation.mjs`，强制校验合法 SemVer Tag、`package.json` 版本、双包 Manifest 版本及 `main` 分支祖先提交关系。
  - 严格隔离并标准化命名正式产物：`side-memo-v{version}-unpacked.zip`、`side-memo-v{version}-cws.zip` 与 `SHA256SUMS.txt`。
  - 支持同一 Tag 重复执行的幂等草稿更新，并禁止覆盖已正式发布的 Release 或移动已有 Tag。
  - 新增 `.github/release.yml` 原生 Release Notes 分类配置与完整发布操作指南 [docs/guides/release-guide.md](docs/guides/release-guide.md)。

## [0.1.0] - Phase 1 & Phase 2A 基线

### 新功能

- **Phase 1：Chrome MV3 扩展基础骨架**（PR #1）
  - 基于 WXT + React 19 + TypeScript + Ant Design v6 搭建 Side Panel、Options 与 Service Worker 架构，仅声明 `sidePanel` 与 `storage` 最小权限。
  - 建立 ESLint、Prettier、Vitest 与 Playwright 真实扩展构建产物 E2E 测试及 GitHub Actions CI。
- **Phase 2A：本地离线笔记核心工作区**（PR #2）
  - 实现严格二级文件树、Milkdown Crepe WYSIWYG Markdown 编辑器（含源码模式、15 种代码高亮语言与安全外链白名单）。
  - 实现防竞态自动保存、全局实时搜索、简易回收站与防孤儿恢复、单篇 `.md` 导出以及 Options 全量 JSON 备份与跨页面锁定恢复。
  - 实时适配 `320–1600px` 宽度的原生 CSS 响应式布局，跨断点不卸载编辑器、不丢失草稿。
