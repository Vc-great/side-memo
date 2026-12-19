# SideMemo 开发路线图（Roadmap）

SideMemo 采用分阶段迭代方式推进，每个阶段严格聚焦明确的目标并独立验收，避免范围蔓延与过度设计。

---

## Phase 1：工程初始化与技术验证（当前阶段）

**目标**：建立稳定、简洁、可维护的 Chrome MV3 扩展工程基础，验证核心技术链路。

- 基于 WXT 官方 React + TypeScript 模板初始化单仓库工程。
- 建立 Side Panel、Background Service Worker、Options 三个标准入口，移除模板冗余代码。
- 落实最小权限 Manifest V3（仅 `sidePanel` 与 `storage`）。
- 接入 Ant Design v6 紧凑主题与 CSS Modules，验证窄/宽侧边栏视口适配。
- 建立最小 Chrome Storage 访问边界，完成隔离命名空间的 CRUD 与跨重启持久化验证。
- 建立 ESLint、Prettier、TypeScript strict、Vitest 单元测试、Playwright 真实扩展 E2E 测试与 GitHub Actions CI。
- 完善 `README.md`、`AGENTS.md`、架构文档与 Phase 1 验收报告。

---

## Phase 2：笔记核心功能

**目标**：交付可用的本地优先 Markdown 侧边栏笔记 MVP。

- 引入 Zustand（状态管理）与 Zod（数据结构与持久化校验）。
- 设计正式 Note 数据模型与 `NoteRepository`（命名空间隔离、版本号预留）。
- 实现侧边栏笔记列表、新建、编辑、自动保存、删除与基础置顶。
- 集成轻量 Markdown 编辑与实时/切换预览能力。
- 补充针对核心笔记流程的单元测试与 E2E 测试。

---

## Phase 3：数据可靠性与使用体验

**目标**：提升长期使用的数据安全性、检索效率与交互流畅度。

- 本地数据导出与导入（JSON / Markdown 打包），支持手动备份与恢复。
- 数据 Schema 版本管理与平滑迁移机制。
- 本地全文搜索、标签与基础分类过滤。
- 快捷键支持、主题切换（浅色/深色）与 Options 偏好设置完善。
- 存储容量监控与异常降级提示。

---

## Phase 4：网页收藏与提示词管理

**目标**：拓展侧边栏作为浏览器知识助手的场景能力。

- 网页摘要/选中文本一键收藏（按最小权限原则评估 `activeTab` / `contextMenus` 等可选权限并明确申请说明）。
- AI 提示词（Prompt）模板管理：分类、变量占位与一键复制。
- 笔记与收藏内容之间的轻量关联。

---

## Phase 5：发布与可选数据同步

**目标**：面向更广泛的开源与个人多设备用户。

- Chrome Web Store 上架准备（隐私政策、商店素材、发布清单与自动化发布评估）。
- 可选、用户自主掌控的跨设备同步方案（如 GitHub Gist/Repo 或 WebDAV，保持完全可选且默认离线本地优先）。
- 性能审计、无障碍（a11y）优化与社区贡献指南完善。
