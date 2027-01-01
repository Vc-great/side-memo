# Chrome Web Store 上架素材目录

本目录专门存放 Chrome Web Store 商店上架所需的品牌素材、双语截图与文案，与 `docs/reports/screenshots/` 中的开发阶段验收截图完全分离。

## 素材清单

| 类型                  | 文件路径                                                 | 规格要求         | 说明                                                                                                  |
| --------------------- | -------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------- |
| 应用图标              | `icons/store-icon-128.png`                               | `128 × 128` PNG  | 由唯一源文件 `assets/brand/sidememo-logo.svg` 生成，与扩展包 `icon/128.png` 完全一致                  |
| 小型宣传图            | `promo/small-promo-440x280.png`                          | `440 × 280` PNG  | Chrome Web Store 小型宣传图（Small promo tile）                                                       |
| 中文截图 1（`zh_CN`） | `screenshots/zh-CN/01-markdown-editor-1280x800.png`      | `1280 × 800` PNG | Markdown 编辑与快速记录（真实扩展宽屏工作区，合成示例数据）                                           |
| 中文截图 2（`zh_CN`） | `screenshots/zh-CN/02-folders-and-search-1280x800.png`   | `1280 × 800` PNG | 二级文件夹管理与全局实时搜索（真实扩展界面，合成示例数据）                                            |
| 中文截图 3（`zh_CN`） | `screenshots/zh-CN/03-dropbox-cloud-backup-1280x800.png` | `1280 × 800` PNG | Dropbox 云端备份与本地 JSON 恢复设置页（真实扩展界面，无个人敏感信息）                                |
| 英文截图 1（`en`）    | `screenshots/en/01-markdown-editor-1280x800.png`         | `1280 × 800` PNG | Markdown editor & two-level folder tree (real English Chrome extension rendering, synthetic data)     |
| 英文截图 2（`en`）    | `screenshots/en/02-folders-and-search-1280x800.png`      | `1280 × 800` PNG | Two-level folders & global real-time search (real English Chrome extension rendering, synthetic data) |
| 英文截图 3（`en`）    | `screenshots/en/03-dropbox-cloud-backup-1280x800.png`    | `1280 × 800` PNG | Dropbox cloud backup & local JSON restore settings (real English rendering, no sensitive data)        |
| 中文上架文案          | `listing-zh-CN.md`                                       | Markdown         | 简体中文简短/详细描述、权限说明、隐私政策与 CWS 后台填写指南                                          |
| 英文上架文案          | `listing-en.md`                                          | Markdown         | English short/detailed description, permissions justification, privacy disclosures & CWS guide        |

## 核对说明

- 双语截图均基于真实生产构建产物（`.output/chrome-mv3`）在 Chromium 中加载渲染截取，未手工修改 DOM 或拼接合成。
- 品牌图标源文件仍为 `assets/brand/sidememo-logo.svg`，本次国际化任务未修改品牌 SVG 与派生 PNG 图标。
- 人工提审核对步骤见 [Chrome Web Store 本地化上架清单](../../docs/guides/cws-localization-checklist.md)。
