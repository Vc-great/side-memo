# SideMemo 开发路线图（Roadmap）

SideMemo 采用分阶段迭代方式推进，每个阶段严格聚焦明确的目标并独立验收，避免范围蔓延与过度设计。

---

## Phase 1：工程初始化与技术验证（已完成，PR #1 已合并）

**目标**：建立稳定、简洁、可维护的 Chrome MV3 扩展工程基础，验证核心技术链路。

- 基于 WXT 官方 React + TypeScript 模板初始化单仓库工程。
- 建立 Side Panel、Background Service Worker、Options 三个标准入口，移除模板冗余代码。
- 落实最小权限 Manifest V3（仅 `sidePanel` 与 `storage`）。
- 接入 Ant Design v6 默认主题算法、`zh_CN` 简体中文界面、统一字号/控件高度规范与原生 CSS Grid / Flexbox / Media Queries 响应式布局基础。
- 建立最小 Chrome Storage 访问边界，完成隔离命名空间的 CRUD 与跨重启/SW 终止持久化验证。
- 建立 ESLint、Prettier、TypeScript strict、Vitest 单元测试、Playwright 真实扩展 E2E 测试与 GitHub Actions CI。
- 完善 `README.md`、`AGENTS.md`、架构文档与 Phase 1 验收报告（PR #1 已合并至 `main`）。

---

## Phase 2A：笔记核心功能（当前阶段）

**目标**：交付日常可用、本地优先（Local-first）、在窄宽侧边栏下均顺手的 Markdown 侧边栏笔记工作区，同时为 Phase 2B 多设备同步预留干净的数据模型边界。

- 引入 Zustand v5（工作区状态管理）、Zod v4（实体与备份 Schema 运行时校验）与 Milkdown Crepe（`CrepeBuilder` + 15 种精选按需加载的 CodeMirror 6 语言包）。
- 落地严格二级文件树模型与独立分键持久化仓储（`sidememo:v1:`）：一级文件夹 + 根目录笔记，文件夹下仅支持二级笔记（禁止多级嵌套）；支持新建、重命名、移动、置顶、展开状态与上次笔记恢复、非空目录默认移回根目录删除策略。
- 集成类 Typora 所见即所得（WYSIWYG）Markdown 编辑器：支持 CommonMark + GFM、选区悬浮中文工具栏、代码块语法高亮、表格编辑、Markdown 源码视图切换、`preserveSource: true` 语法保真、IME 组合态保护与安全外链白名单。
- 建立防抖 + 单笔记串行写入队列 + 生命周期强制刷盘的自动保存协调器，写入失败时保留内存草稿并支持重试。
- 实现全局实时搜索（同时匹配标题与正文并标注所属目录）、简易回收站（软删除、防孤儿恢复、单条彻底删除与清空）。
- 实现侧边栏单篇 Markdown（`.md`）导出，以及 Options 独立页面的全量 JSON 备份导出、校验预览、合并/覆盖双模式导入确认与只读存储诊断，同时退役侧边栏中的 Phase 1 探针面板。
- 覆盖 `320–1600px` 实时响应式布局（拖拽跨断点不卸载编辑器、不丢草稿），完成 15 个单元测试文件（111 用例）与 6 组真实 Chrome MV3 扩展 Playwright E2E 验收测试。

---

## Phase 2B：多设备云同步（下一阶段规划，本阶段不实现）

**目标**：在严格保持**默认本地优先、离线可用、同步完全可选**的前提下，为个人多设备用户提供自主掌控的跨设备笔记同步能力。

> **范围声明**：Phase 2B 属于下一阶段规划，**未在 Phase 2A 中实现**；Phase 2A 保持 100% 本地离线与最小权限（仅 `sidePanel` + `storage`）。

- **优先评估的主同步方案：GitHub 私有数据仓库（GitHub Private Repository）**
  - 以用户自有 GitHub 私有仓库作为首选同步后端，数据归属权完全由用户掌控，天然具备版本历史与透明度。
  - 充分复用 Phase 2A 已经预留的数据同步前置字段（稳定全局 `UUID`、软删除墓碑 `deletedAt`、单调递增 `revision`、UTC `updatedAt` 与独立实体分键），设计增量拉取/推送与冲突解决策略（如保留冲突副本或按版本合并，防止已删笔记“复活”）。
- **权限与安全评审门禁**：
  - 严格采用最小权限原则，评估仅在用户主动启用同步时按需申请最小范围的 `optional_host_permissions` 或授权流程，未经人工评审确认不新增任何默认权限。
  - 未启用同步时零网络请求，彻底保持 Phase 2A 的本地隐私边界。

---

## Phase 3：使用体验与数据可靠性增强

**目标**：提升高频日常使用效率、长期存储稳健性与个性化体验。

- 主题切换（浅色 / 深色 / 跟随系统）与编辑器排版偏好设置。
- 常用全局与编辑器键盘快捷键（新建笔记、聚焦搜索、切换源码视图、置顶等）。
- 本地存储容量监控（`chrome.storage.local` 配额估算）与容量预警/降级引导。
- 数据 Schema 版本演进与平滑自动迁移框架。
- 笔记标签、进阶筛选与列表排序偏好。

---

## Phase 4：网页收藏与提示词管理

**目标**：拓展侧边栏作为浏览器知识助手的场景能力。

- 网页摘要 / 选中文本一键收藏（按最小权限原则单独评估 `activeTab` / `contextMenus` 等可选权限并明确申请说明）。
- AI 提示词（Prompt）模板管理：分类、变量占位与一键复制。
- 笔记与网页收藏 / 提示词之间的轻量关联。

---

## Phase 5：Chrome Web Store 发布与社区生态

**目标**：面向更广泛的开源社区与 Chrome 桌面端用户。

- Chrome Web Store 上架准备（隐私政策、商店素材、权限说明、发布清单与自动化发布评估）。
- 性能审计、无障碍（a11y）优化与大文档渲染调优。
- 开源社区贡献指南（`CONTRIBUTING.md`）、Issue 模板与发布节奏完善。
