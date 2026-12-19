import { z } from 'zod';

export const SCHEMA_VERSION = 1 as const;

export const UuidSchema = z.uuid('必须为有效的 UUID 格式');
export const IsoDateTimeSchema = z.iso.datetime({
  offset: true,
  error: '必须为有效的 ISO 8601 时间格式',
});

export const FolderNameSchema = z
  .string()
  .trim()
  .min(1, '文件夹名称不能为空')
  .max(100, '文件夹名称不能超过 100 个字符');

export const NoteTitleSchema = z.string().max(200, '笔记标题不能超过 200 个字符');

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
