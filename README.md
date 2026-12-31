<p align="left">
  <img src="assets/brand/sidememo-logo.svg" width="48" height="48" alt="SideMemo Logo" />
</p>

# SideMemo

> 语言：[简体中文](README.md) | [English](README.en.md)

SideMemo 是一个轻量级、本地优先（Local-first）的开源 Chrome 侧边栏笔记扩展，基于 Manifest V3 与 WXT 构建。

> **当前状态：Phase 2C 双语国际化开发中（候选阶段，尚未正式发版）**
> 本分支在 Phase 2B V1（可选 Dropbox 专属应用目录云端备份与恢复）基础上集成中英双语支持：默认跟随浏览器 UI 语言，仅支持**简体中文（`zh_CN`）与英文（`en`）**，未支持语言（含繁体中文）自动回退英文；当前阶段暂不做应用内手动切换语言。未连接 Dropbox 时保持 100% 本地离线与零网络请求。

## 核心功能（Phase 2A + Phase 2B V1）

- **严格二级文件树**：根目录支持一级文件夹与根目录笔记，文件夹下仅支持二级笔记（禁止多级嵌套）；支持目录新建/重命名/删除（非空目录默认将子笔记移回根目录防误删）、笔记新建/置顶/移动、展开状态与上次打开笔记自动恢复。
- **所见即所得 Markdown 编辑器**：基于 Milkdown Crepe（`CrepeBuilder`）构建，支持 CommonMark + GFM（标题、列表、任务列表、引用、表格、15 种精选语言代码块语法高亮）、选区悬浮格式化工具栏、中英双语界面标签与 Markdown 源码视图切换，并以纯 Markdown 字符串作为唯一持久化格式（`preserveSource: true`）。
- **可靠自动保存**：防抖落盘 + 单笔记串行写入队列 + 切笔记/切模式/页面隐藏强制刷盘；存储异常时完整保留内存草稿并提供手动重试。
- **全局实时搜索**：同时匹配标题与正文，结果直接展示所属目录名称与正文摘要，点击即可定位编辑。
- **简易回收站与防孤儿恢复**：删除笔记软删除进入回收站，支持恢复（若原目录已删则自动回退至根目录）、单条彻底删除与清空回收站。
- **备份恢复与导出**：支持侧边栏单篇导出 `.md` 文件；Options 页面提供全量 JSON 备份导出、导入前严格 Schema 校验与摘要预览，以及“合并导入 / 覆盖导入”双模式显式确认。
- **Dropbox 云端备份与恢复（可选，Phase 2B V1）**：通过 OAuth 2.0 + PKCE（S256）连接用户自有 Dropbox App Folder（`/sidememo-backup-v1.json`，明文 JSON 存储，非端到端加密），支持单主设备自动备份（5 秒防抖 + 跨页面串行 + 启动一致性对账）、立即备份、`WriteMode.update(expectedRev)` 版本冲突保护、其他设备手动读取/恢复（非实时双向同步）与显式主设备接管，以及 Side Panel 底部简洁云端状态反馈；断开连接绝不删除本地笔记或云端备份文件。
- **双语界面与最小权限（Phase 2C 开发中）**：支持简体中文（`zh_CN`）与英文（`en`），默认跟随浏览器语言，未支持语言（含繁体中文）回退英文，暂不提供应用内切换；实时适配 `320–479px`（窄屏单栏）、`480–767px`（常规单栏）与 `768–1600px`（宽屏左右分栏），拖动跨断点不卸载编辑器、不丢失草稿；仅声明 `sidePanel` 与 `storage` 两项默认权限，按需申请 `optional_permissions: ["identity"]`，零 `host_permissions`、零远程代码、零遥测。

## 技术栈

- **扩展框架**：WXT（官方 React + TypeScript 模板）
- **扩展规范**：Chrome Manifest V3（默认仅 `sidePanel` + `storage`，可选权限 `identity`，零 `host_permissions`）
- **前端框架**：React 19 + TypeScript（`strict` 模式）
- **状态管理与数据校验**：Zustand v5 + Zod v4
- **Markdown 编辑器**：Milkdown Crepe（`@milkdown/crepe` `CrepeBuilder` 按需组合 8 项核心特性 + 15 种精选按需加载 CodeMirror 6 语言包）
- **UI 与样式**：Ant Design v6（默认主题算法 + `@wxt-dev/i18n` 双语 `zh_CN` / `en_US`，统一 14px UI 正文 / 15–16px 编辑器正文 / 13px 辅助 / 15–16px 卡片标题 / 18px 页面标题 / 32px 控件高度）+ CSS Modules（原生 CSS Grid / Flexbox / Media Queries，断点 `320–479px` / `480–767px` / `768px+`）
- **本地存储**：Chrome Storage API（`chrome.storage.local`，默认配额约 10 MB，无跨键 ACID 事务；经由 Repository 边界与严格命名空间前缀访问）
- **包管理**：pnpm（通过 `pnpm-lock.yaml` 锁定依赖）
- **代码规范**：ESLint + Prettier
- **测试体系**：Vitest（单元测试 + `@webext-core/fake-browser`）+ Playwright（真实构建产物 E2E 测试）
- **CI**：GitHub Actions
- **开源协议**：MIT

## 环境要求

- **Node.js**：`^22.18.0 || >=24.0.0`（与 `package.json` 中 `engines.node` 一致，满足 WXT、ESLint 10 与 Vitest 工具链要求）
- **pnpm**：`>= 10.0.0`（仓库通过 `packageManager` 字段固定为 `pnpm@10.33.0`）
- **浏览器**：Google Chrome `116+`（与 `manifest.json` 的 `minimum_chrome_version: "116"` 一致，支持 `chrome.sidePanel.setPanelBehavior` 等 Manifest V3 Side Panel API）

## 快速使用（普通用户）

1. 在 Chrome（`116+`）中安装正式发布的 SideMemo 扩展：
   - **Chrome Web Store 安装**（正式上架审核通过后在此补充商店链接），或
   - 从 [GitHub Releases](https://github.com/Vc-great/side-memo/releases) 下载 **`side-memo-v{version}-unpacked.zip`**（解压后在 `chrome://extensions/` 开启开发者模式并加载解压目录；**请勿**下载 GitHub 自动生成的 `Source code (zip)`）。
   - 安装前可查阅 [隐私政策（PRIVACY.md）](PRIVACY.md) 了解本地存储与可选 Dropbox 云端备份的数据边界。
2. 将 **SideMemo** 固定到浏览器工具栏，点击图标打开侧边栏即可离线开始记录笔记。
3. 如需开启 **Dropbox 云端备份**（可选）：
   - 点击侧边栏顶栏的 **设置** 图标打开设置页面；
   - 在「云端备份」卡片点击 **「连接 Dropbox」**；
   - 在弹出的 Dropbox 官方页面完成登录与授权，自动返回 SideMemo 即可完成初始化并开启自动备份。
   - **普通用户无需**注册 Dropbox Developer App、填写 App Key、配置 Redirect URI、创建 `.env.local`、重新构建扩展或安装 Dropbox 桌面客户端。
4. **后续升级保留本地数据**：通过 GitHub Release 安装包更新时，先在设置页导出 JSON 备份，再下载新版本 `side-memo-v{version}-unpacked.zip` 覆盖原解压目录并在 `chrome://extensions/` 点击刷新即可（固定 Extension ID 保持本地数据不丢失）。详见 [正式发布与版本管理指南](docs/guides/release-guide.md)。

## 本地开发（开发者）

```bash
# 1. 安装依赖（自动执行 wxt prepare 生成类型）
pnpm install

# 2. 启动开发服务器（输出开发构建至 .output/chrome-mv3-dev 并监听变更）
pnpm dev
```

如需在开发时切换为独立的 Dropbox 测试应用，可复制 `.env.example` 为 `.env.local` 并设置 `WXT_DROPBOX_APP_KEY`（切勿提交 `.env.local` 或任何 App Secret）。详细配置见 [Dropbox 开发与发布配置指南](docs/guides/dropbox-release-setup.md)。

## 在 Chrome 中加载扩展

1. 选择对应的构建模式：
   - **解压分发构建**（固定官方 Extension ID `focchnhijoccdbhdfhdngbkaheafbkjh`）：执行 `pnpm build`，产物输出至 `.output/chrome-mv3`。
   - **开发构建**（用于本地调试与热更新）：保持 `pnpm dev` 运行，产物输出至 `.output/chrome-mv3-dev`。
   - **Chrome Web Store 上传包**（自动移除 `manifest.key`）：执行 `pnpm zip:release:cws`。
2. 在 Chrome 地址栏打开 `chrome://extensions/`。
3. 开启右上角的 **开发者模式（Developer mode）**。
4. 点击 **加载已解压的扩展程序（Load unpacked）**，按第 1 步选择的模式加载对应目录：
   - 生产构建选择 `.output/chrome-mv3`；
   - 开发构建选择 `.output/chrome-mv3-dev`。
5. 将 **SideMemo** 固定到工具栏，点击扩展图标即可打开 Chrome 侧边栏；在侧边栏顶栏点击 **设置** 或在扩展详情中点击 **扩展程序选项** 可打开独立 Options 页面。

## 常用命令

| 命令                        | 说明                                                                                    |
| --------------------------- | --------------------------------------------------------------------------------------- |
| `pnpm dev`                  | 启动 WXT 开发模式（输出开发构建至 `.output/chrome-mv3-dev`）                            |
| `pnpm build`                | 构建解压分发版本至 `.output/chrome-mv3`（含固定 `manifest.key`）                        |
| `pnpm zip`                  | 打包解压分发 ZIP 至 `.output/side-memo-<version>-chrome.zip`                            |
| `pnpm build:cws`            | 构建 Chrome Web Store 版本（自动剔除 `manifest.key`）                                   |
| `pnpm zip:release:unpacked` | 严格校验正式配置并打包可分发的解压版 ZIP（缺少 Dropbox App Key 或公钥时直接失败）       |
| `pnpm zip:release:cws`      | 严格校验正式配置并打包 Chrome Web Store 正式 ZIP（缺少 Dropbox App Key 时直接失败）     |
| `pnpm verify:unpacked`      | 校验 `.output/chrome-mv3` 权限、固定 Extension ID、图标完整性与零敏感信息泄露           |
| `pnpm icons:generate`       | 从唯一源文件 `assets/brand/sidememo-logo.svg` 重新生成全部 PNG 图标、Favicon 与商店图标 |
| `pnpm lint`                 | 运行 ESLint 代码规范检查                                                                |
| `pnpm format`               | 使用 Prettier 自动格式化代码                                                            |
| `pnpm format:check`         | 检查代码格式是否符合 Prettier 规范                                                      |
| `pnpm typecheck`            | 运行 `wxt prepare && tsc --noEmit` 类型检查                                             |
| `pnpm test`                 | 运行 Vitest 单元测试                                                                    |
| `pnpm test:e2e`             | 使用 Playwright 加载 `.output/chrome-mv3` 运行 E2E 测试（需先执行 `pnpm build`）        |

> 首次在本地运行 E2E 测试前，若尚未下载 Playwright Chromium，请先执行：`pnpm exec playwright install chromium`。

## 目录结构

```text
side-memo/
├── src/
│   ├── entrypoints/
│   │   ├── background.ts      # MV3 Service Worker（Side Panel 行为配置与消息处理）
│   │   ├── sidepanel/         # Chrome 侧边栏笔记工作区入口
│   │   └── options/           # 独立设置页面入口（JSON 备份恢复与存储诊断）
│   ├── components/            # 跨入口通用展示组件（BrandMark）
│   ├── features/
│   │   ├── autosave/          # 防抖与单笔记串行写入自动保存协调器
│   │   ├── backup/            # Options 本地 JSON 备份导出与导入确认面板
│   │   ├── cloudBackup/       # Phase 2B Dropbox OAuth PKCE、API 客户端、协调器与 Options 云端备份 UI
│   │   ├── editor/            # Milkdown Crepe WYSIWYG 编辑器、中文词条、精选语言与链接安全
│   │   └── tree/              # 二级文件树、全局搜索、笔记条目、弹窗与回收站面板
│   ├── repositories/          # Chrome Storage 访问边界（文件夹、笔记、偏好、备份、云端状态与诊断仓储）
│   ├── schemas/               # Zod v4 实体 Schema、本地备份信封与云端备份信封校验
│   ├── services/              # 跨入口 Runtime 消息封装、外部导入同步锁与云端草稿刷盘桥接
│   ├── stores/                # Zustand v5 工作区状态管理（workspaceStore）
│   ├── styles/                # 全局样式、CSS 变量与统一 Ant Design 主题配置
│   ├── types/                 # 共享 TypeScript 协议与存储类型定义
│   └── utils/                 # 纯工具函数（单篇 .md 与 .json 文件本地导出）
├── assets/brand/              # 唯一品牌 Logo SVG 源文件（sidememo-logo.svg）
├── public/                    # 派生扩展 PNG 图标（16/24/32/48/128）与页面 favicon.svg
├── store/chrome-web-store/    # Chrome Web Store 独立上架素材（图标、宣传图、1280×800 截图与文案）
├── tests/
│   ├── unit/                  # Vitest 单元测试
│   └── e2e/                   # Playwright 真实扩展产物 E2E 测试
├── scripts/
│   ├── generate-brand-assets.mjs # 从唯一 SVG 源文件统一生成 PNG 图标、Favicon 与商店图标
│   ├── verify-release-build.mjs  # 正式构建与 ZIP 产物校验脚本（权限、Extension ID、图标完整性、版本与零泄露）
│   └── release-automation.mjs    # 发布校验、产物隔离、SHA-256 与 GitHub Release 草稿幂等脚本
├── PRIVACY.md                 # 公开隐私政策（基于真实代码行为）
├── docs/
│   ├── architecture.md          # 系统架构与 MV3 设计说明
│   ├── roadmap.md               # 分阶段开发路线
│   ├── design/                  # 阶段产品与技术设计文档
│   ├── guides/                  # 开发配置与正式发布操作指南
│   └── reports/                 # 阶段验收报告与多宽度实测截图
├── .github/
│   ├── release.yml              # GitHub 原生 Release Notes 分类配置
│   └── workflows/
│       ├── ci.yml               # 日常 CI 质量与 E2E 验证工作流
│       └── release.yml          # 正式发布构建与 GitHub Release 草稿工作流
├── CHANGELOG.md                 # 轻量级版本更新记录
├── AGENTS.md                    # AI Agent 与协作者工程规范
└── wxt.config.ts                # WXT 与 Manifest V3 配置
```

## 文档导航

- [英文 README（README.en.md）](README.en.md)
- [隐私政策（PRIVACY.md）](PRIVACY.md) | [English Privacy Policy（PRIVACY.en.md）](PRIVACY.en.md)
- [Chrome Web Store 上架素材与中文提审指南](store/chrome-web-store/listing-zh-CN.md) | [English Listing](store/chrome-web-store/listing-en.md)
- [Chrome Web Store 本地化上架清单](docs/guides/cws-localization-checklist.md)
- [系统架构说明](docs/architecture.md)
- [分阶段开发路线](docs/roadmap.md)
- [Phase 2A 产品与技术设计文档](docs/design/phase-2a-product-design.md)
- [Phase 2B 产品与技术设计文档](docs/design/phase-2b-product-design.md)
- [开发与 Agent 协作规范](AGENTS.md)
- [Dropbox 开发与发布配置指南](docs/guides/dropbox-release-setup.md)
- [正式发布与版本管理指南](docs/guides/release-guide.md)
- [版本更新记录（CHANGELOG）](CHANGELOG.md)
- [Phase 1 验收报告](docs/reports/phase-1-acceptance.md)
- [Phase 2A 验收报告](docs/reports/phase-2a-acceptance.md)
- [Phase 2B T1 Dropbox 技术验证报告](docs/reports/phase-2b-t1-dropbox-spike.md)
- [Phase 2B V1 验收报告](docs/reports/phase-2b-acceptance.md)

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
