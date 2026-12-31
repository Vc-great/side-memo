import type { CrepeLocale } from '@milkdown/crepe/builder';
import { getAppLocale, type AppLocale } from '@/i18n';

/**
 * Milkdown Crepe 简体中文（zh-CN）界面文案配置。
 * 覆盖当前已启用的全部 feature（cursor、listItem、linkTooltip、blockEdit、placeholder、toolbar、codeMirror、table），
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

/**
 * Milkdown Crepe English (en) UI locale configuration.
 * Explicitly covers the same 49 keys used by SideMemo's enabled features so
 * English and fallback locales stay completely consistent without mixed languages.
 */
export const EN_CREPE_LOCALE: Readonly<Partial<CrepeLocale>> = {
  'common.confirm': 'Confirm',
  'placeholder.text': 'Type content, or type / to insert a block...',

  // Floating selection toolbar formatting buttons
  'format.bold': 'Bold',
  'format.italic': 'Italic',
  'format.strikethrough': 'Strikethrough',
  'format.inlineCode': 'Inline code',
  'format.link': 'Link',

  // Block elements and slash menu
  'block.paragraph': 'Paragraph',
  'block.heading1': 'Heading 1',
  'block.heading2': 'Heading 2',
  'block.heading3': 'Heading 3',
  'block.heading4': 'Heading 4',
  'block.heading5': 'Heading 5',
  'block.heading6': 'Heading 6',
  'block.quote': 'Quote',
  'block.divider': 'Divider',
  'block.bulletList': 'Bullet list',
  'block.orderedList': 'Ordered list',
  'block.taskList': 'Task list',
  'block.table': 'Table',
  'block.codeBlock': 'Code block',

  'slashMenu.textGroup': 'Text',
  'slashMenu.listGroup': 'List',
  'slashMenu.advancedGroup': 'Advanced',
  'slashMenu.text': 'Text',
  'slashMenu.bulletList': 'Bullet list',
  'slashMenu.orderedList': 'Ordered list',
  'slashMenu.taskList': 'Task list',
  'slashMenu.codeBlock': 'Code block',
  'blockHandle.add': 'Add block',

  // Link tooltip
  'link.placeholder': 'Paste or enter link...',
  'link.copy': 'Copy link',
  'link.edit': 'Edit link',
  'link.remove': 'Remove link',

  // CodeMirror code block
  'code.searchLanguage': 'Search language',
  'code.noResult': 'No matching language',
  'code.noLanguage': 'Plain text',
  'code.copy': 'Copy',
  'code.edit': 'Edit',
  'code.hide': 'Hide',
  'code.preview': 'Preview',
  'code.previewLoading': 'Loading...',

  // Table action tooltips
  'table.addRow': 'Add row',
  'table.addColumn': 'Add column',
  'table.deleteRow': 'Delete row',
  'table.deleteColumn': 'Delete column',
  'table.alignLeft': 'Align column left',
  'table.alignCenter': 'Align column center',
  'table.alignRight': 'Align column right',
};

export function getCrepeLocaleConfig(
  locale: AppLocale = getAppLocale(),
): Readonly<Partial<CrepeLocale>> {
  return locale === 'zh_CN' ? ZH_CN_CREPE_LOCALE : EN_CREPE_LOCALE;
}

export function getCodeCopyDoneLabel(locale: AppLocale = getAppLocale()): string {
  return locale === 'zh_CN' ? '已复制' : 'Copied';
}

export const CODE_COPY_DONE_LABEL = '已复制';
