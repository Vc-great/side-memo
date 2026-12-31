import { z } from 'zod';
import { t } from '@/i18n';

export const SCHEMA_VERSION = 1 as const;

export const UuidSchema = z.uuid({
  error: () => t('backup.validation.invalidUuid'),
});
export const IsoDateTimeSchema = z.iso.datetime({
  offset: true,
  error: () => t('backup.validation.invalidIsoDateTime'),
});

export const FolderNameSchema = z
  .string()
  .trim()
  .min(1, { error: () => t('backup.validation.folderNameEmpty') })
  .max(100, { error: () => t('backup.validation.folderNameTooLong') });

export const NoteTitleSchema = z.string().max(200, {
  error: () => t('backup.validation.noteTitleTooLong'),
});

/**
 * 二级文件树中的一级文件夹结构。
 * 严格禁止包含 parentId 字段，确保不存在多级嵌套子文件夹。
 */
export const FolderSchema = z.strictObject({
  id: UuidSchema,
  name: FolderNameSchema,
  sortOrder: z.number().int().min(0),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  deletedAt: IsoDateTimeSchema.nullable(),
});

/**
 * 笔记实体结构。
 * folderId 为 null 表示位于根目录，为 UUID 表示归属于对应一级文件夹。
 */
export const NoteSchema = z.strictObject({
  id: UuidSchema,
  folderId: UuidSchema.nullable(),
  title: NoteTitleSchema,
  content: z.string(),
  pinned: z.boolean(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  revision: z.number().int().min(1),
  deletedAt: IsoDateTimeSchema.nullable(),
});

/**
 * 侧边栏工作区偏好状态（展开文件夹与上次活跃笔记）。
 */
export const WorkspacePrefsSchema = z.strictObject({
  expandedFolderIds: z.array(z.string()),
  lastActiveNoteId: z.string().nullable(),
  updatedAt: IsoDateTimeSchema,
});

/**
 * 本地存储 Schema 版本元信息，用于后续平滑迁移。
 */
export const StorageMetaSchema = z.strictObject({
  schemaVersion: z.number().int().min(1),
  updatedAt: IsoDateTimeSchema,
});

/**
 * JSON 手动备份与导入的顶层信封协议。
 */
export const BackupPayloadSchema = z.strictObject({
  app: z.literal('SideMemo'),
  schemaVersion: z.literal(SCHEMA_VERSION),
  exportedAt: IsoDateTimeSchema,
  folders: z.array(FolderSchema),
  notes: z.array(NoteSchema),
});

export type Folder = z.infer<typeof FolderSchema>;
export type Note = z.infer<typeof NoteSchema>;
export type WorkspacePrefs = z.infer<typeof WorkspacePrefsSchema>;
export type StorageMeta = z.infer<typeof StorageMetaSchema>;
export type BackupPayload = z.infer<typeof BackupPayloadSchema>;

function isLocalizedCustomSchemaMessage(message: string): boolean {
  return (
    message === t('backup.validation.invalidUuid') ||
    message === t('backup.validation.invalidIsoDateTime') ||
    message === t('backup.validation.folderNameEmpty') ||
    message === t('backup.validation.folderNameTooLong') ||
    message === t('backup.validation.noteTitleTooLong')
  );
}

/**
 * Formats any Zod v4 validation issue into a fully localized `<path>: <message>` string,
 * preserving custom localized schema messages while mapping built-in Zod error codes so
 * English defaults never leak into Simplified Chinese UI (and vice versa).
 */
export function formatZodIssue(issue: z.core.$ZodIssue): string {
  const path = issue.path.length > 0 ? issue.path.join('.') : 'root';
  if (isLocalizedCustomSchemaMessage(issue.message)) {
    return `${path}: ${issue.message}`;
  }

  let localizedMessage: string;
  switch (issue.code) {
    case 'invalid_type':
      localizedMessage = t('backup.validation.invalidType');
      break;
    case 'too_small':
      localizedMessage = t('backup.validation.tooSmall');
      break;
    case 'too_big':
      localizedMessage = t('backup.validation.tooBig');
      break;
    case 'invalid_format':
      localizedMessage = t('backup.validation.invalidFormat');
      break;
    case 'invalid_value':
      localizedMessage = t('backup.validation.invalidValue');
      break;
    case 'unrecognized_keys':
      localizedMessage = t('backup.validation.unrecognizedKeys');
      break;
    default:
      localizedMessage = t('backup.validation.invalidField');
      break;
  }

  return `${path}: ${localizedMessage}`;
}
