# SideMemo

SideMemo 是一个轻量级、本地优先（Local-first）的开源 Chrome 侧边栏笔记扩展，基于 Manifest V3 与 WXT 构建。

> **当前阶段：Phase 1（工程初始化与技术验证）**
> 本阶段仅建立扩展工程骨架、最小权限 Manifest、统一 Ant Design UI 与响应式布局基础（默认简体中文界面）、Chrome Storage 本地存储边界、自动化测试与 CI 流程，尚未包含正式笔记管理、Markdown 编辑器或同步功能。

## 技术栈

- **扩展框架**：WXT（官方 React + TypeScript 模板）
- **扩展规范**：Chrome Manifest V3
- **前端框架**：React 19 + TypeScript（`strict` 模式）
- **UI 与样式**：Ant Design v6（默认主题算法 + `zh_CN` 简体中文，统一 14px 正文 / 13px 辅助 / 15–16px 卡片标题 / 18px 页面标题 / 32px 控件高度）+ CSS Modules（CSS Grid / Flexbox / Media Queries，断点 `320–479px` / `480–767px` / `768px+`）
- **本地存储**：Chrome Storage API（`chrome.storage.local`，经由 Repository 边界访问）
- **包管理**：pnpm（通过 `pnpm-lock.yaml` 锁定依赖）
- **代码规范**：ESLint + Prettier
- **测试体系**：Vitest（单元测试 + `@webext-core/fake-browser`）+ Playwright（真实构建产物 E2E 测试）
- **CI**：GitHub Actions
- **开源协议**：MIT

> Zustand、Zod 等业务阶段依赖已按规划推迟至 Phase 2 安装，避免引入未使用的依赖。

## 环境要求

- **Node.js**：`^22.18.0 || >=24.0.0`（与 `package.json` 中 `engines.node` 一致，满足 WXT、ESLint 10 与 Vitest 工具链要求）
- **pnpm**：`>= 10.0.0`（仓库通过 `packageManager` 字段固定为 `pnpm@10.33.0`）
- **浏览器**：Google Chrome（支持 Manifest V3 Side Panel API，建议 Chrome 116+）

## 本地开发

```bash
# 1. 安装依赖（自动执行 wxt prepare 生成类型）
pnpm install

# 2. 启动开发服务器（输出开发构建至 .output/chrome-mv3-dev 并监听变更）
pnpm dev
```

## 在 Chrome 中加载扩展

1. 选择对应的构建模式：
   - **生产构建**（推荐用于验收与常规使用）：执行 `pnpm build`，产物输出至 `.output/chrome-mv3`。
   - **开发构建**（用于本地调试与热更新）：保持 `pnpm dev` 运行，产物输出至 `.output/chrome-mv3-dev`。
2. 在 Chrome 地址栏打开 `chrome://extensions/`。
3. 开启右上角的 **开发者模式（Developer mode）**。
4. 点击 **加载已解压的扩展程序（Load unpacked）**，按第 1 步选择的模式加载对应目录：
   - 生产构建选择 `.output/chrome-mv3`；
   - 开发构建选择 `.output/chrome-mv3-dev`。
5. 将 **SideMemo** 固定到工具栏，点击扩展图标即可打开 Chrome 侧边栏；在扩展详情中点击 **扩展程序选项** 可打开独立 Options 页面。

## 常用命令

| 命令                | 说明                                                                             |
| ------------------- | -------------------------------------------------------------------------------- |
| `pnpm dev`          | 启动 WXT 开发模式（输出开发构建至 `.output/chrome-mv3-dev`）                     |
| `pnpm build`        | 构建生产版本至 `.output/chrome-mv3`                                              |
| `pnpm zip`          | 打包 Chrome 扩展 ZIP 至 `.output/side-memo-<version>-chrome.zip`                 |
| `pnpm lint`         | 运行 ESLint 代码规范检查                                                         |
| `pnpm format`       | 使用 Prettier 自动格式化代码                                                     |
| `pnpm format:check` | 检查代码格式是否符合 Prettier 规范                                               |
| `pnpm typecheck`    | 运行 `wxt prepare && tsc --noEmit` 类型检查                                      |
| `pnpm test`         | 运行 Vitest 单元测试                                                             |
| `pnpm test:e2e`     | 使用 Playwright 加载 `.output/chrome-mv3` 运行 E2E 测试（需先执行 `pnpm build`） |

> 首次在本地运行 E2E 测试前，若尚未下载 Playwright Chromium，请先执行：`pnpm exec playwright install chromium`。

## 目录结构

```text
side-memo/
├── src/
│   ├── entrypoints/
│   │   ├── background.ts      # MV3 Service Worker（Side Panel 行为配置与消息处理）
│   │   ├── sidepanel/         # Chrome 侧边栏主界面入口
│   │   └── options/           # 独立设置页面入口
│   ├── components/            # 通用 UI 组件（BrandMark、StorageProbeCard）
│   ├── repositories/          # 本地存储访问边界与 Phase 1 存储验证仓储
│   ├── services/              # 跨入口 Runtime 消息封装
│   ├── styles/                # 全局样式、CSS 变量与统一 Ant Design 主题配置
│   └── types/                 # 共享 TypeScript 类型定义
├── public/icon/               # 扩展 PNG 图标（16/32/48/128）
├── tests/
│   ├── unit/                  # Vitest 单元测试
│   └── e2e/                   # Playwright 扩展 E2E 测试
├── docs/
│   ├── architecture.md        # 系统架构与 MV3 设计说明
│   ├── roadmap.md             # 分阶段开发路线
│   └── reports/               # 阶段验收报告
├── .github/workflows/ci.yml   # GitHub Actions CI 工作流
├── AGENTS.md                  # AI Agent 与协作者工程规范
└── wxt.config.ts              # WXT 与 Manifest V3 配置
```

## 文档导航

- [系统架构说明](docs/architecture.md)
- [分阶段开发路线](docs/roadmap.md)
- [开发与 Agent 协作规范](AGENTS.md)
- [Phase 1 验收报告](docs/reports/phase-1-acceptance.md)

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
