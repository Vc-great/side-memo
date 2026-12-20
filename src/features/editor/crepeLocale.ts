import type { CrepeLocale } from '@milkdown/crepe/builder';

/**
 * Milkdown Crepe 简体中文（zh-CN）界面文案配置。
 * 严格匹配 `@milkdown/crepe/builder` 的 `CrepeLocale` 类型键。
 */
export const ZH_CN_CREPE_LOCALE: Readonly<Partial<CrepeLocale>> = {
  'common.confirm': '确认',
  'placeholder.text': '输入内容，或输入 / 插入模块...',

  // 悬浮工具栏格式化按钮
  'format.bold': '粗体',
  'format.italic': '斜体',
  'format.strikethrough': '删除线',
  'format.inlineCode': '行内代码',
  'format.link': '链接',

  // 块级元素与斜杠菜单
  'block.paragraph': '正文',
  'block.heading1': '一级标题',
  'block.heading2': '二级标题',
  'block.heading3': '三级标题',
  'block.heading4': '四级标题',
  'block.heading5': '五级标题',
  'block.heading6': '六级标题',
  'block.quote': '引用',
  'block.divider': '分割线',
  'block.bulletList': '无序列表',
  'block.orderedList': '有序列表',
  'block.taskList': '任务列表',
  'block.table': '表格',
  'block.codeBlock': '代码块',

  'slashMenu.textGroup': '文本',
  'slashMenu.listGroup': '列表',
  'slashMenu.advancedGroup': '高级',
  'slashMenu.text': '正文',
  'slashMenu.bulletList': '无序列表',
  'slashMenu.orderedList': '有序列表',
  'slashMenu.taskList': '任务列表',
  'slashMenu.codeBlock': '代码块',
  'blockHandle.add': '添加块',

  // 链接气泡提示
  'link.placeholder': '粘贴或输入链接...',
  'link.copy': '复制链接',
  'link.edit': '编辑链接',
  'link.remove': '移除链接',

  // CodeMirror 代码块
  'code.searchLanguage': '搜索语言',
  'code.noResult': '无匹配语言',
  'code.noLanguage': '纯文本',
  'code.copy': '复制',
  'code.edit': '编辑',
  'code.hide': '隐藏',
  'code.preview': '预览',
  'code.previewLoading': '加载中...',

  // 表格操作提示
  'table.addRow': '添加行',
  'table.addColumn': '添加列',
  'table.deleteRow': '删除行',
  'table.deleteColumn': '删除列',
  'table.alignLeft': '左对齐',
  'table.alignCenter': '居中对齐',
  'table.alignRight': '右对齐',
};

export const CODE_COPY_DONE_LABEL = '已复制';
