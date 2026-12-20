import { describe, expect, it } from 'vitest';
import {
  BackupPayloadSchema,
  FolderSchema,
  NoteSchema,
  SCHEMA_VERSION,
  StorageMetaSchema,
  WorkspacePrefsSchema,
} from '@/schemas/notes';

const VALID_FOLDER_ID = '550e8400-e29b-41d4-a716-446655440000';
const VALID_NOTE_ID = '660e8400-e29b-41d4-a716-446655440001';
const VALID_TIMESTAMP = '2026-12-19T13:37:09.000Z';

describe('notes schemas', () => {
  describe('FolderSchema', () => {
    it('accepts a valid folder and trims surrounding whitespace in name', () => {
      const parsed = FolderSchema.parse({
        id: VALID_FOLDER_ID,
        name: '  工作笔记  ',
        sortOrder: 0,
        createdAt: VALID_TIMESTAMP,
        updatedAt: VALID_TIMESTAMP,
        deletedAt: null,
      });

      expect(parsed.name).toBe('工作笔记');
      expect(parsed.sortOrder).toBe(0);
    });

    it('strictly rejects parentId to enforce two-level tree boundary', () => {
      const result = FolderSchema.safeParse({
        id: VALID_FOLDER_ID,
        name: '子文件夹',
        parentId: VALID_NOTE_ID,
        sortOrder: 1,
        createdAt: VALID_TIMESTAMP,
        updatedAt: VALID_TIMESTAMP,
        deletedAt: null,
      });

      expect(result.success).toBe(false);
    });

    it('rejects blank names, overlong names, invalid UUIDs, and negative sortOrder', () => {
      expect(
        FolderSchema.safeParse({
          id: VALID_FOLDER_ID,
          name: '   ',
          sortOrder: 0,
          createdAt: VALID_TIMESTAMP,
          updatedAt: VALID_TIMESTAMP,
          deletedAt: null,
        }).success,
      ).toBe(false);

      expect(
        FolderSchema.safeParse({
          id: VALID_FOLDER_ID,
          name: 'a'.repeat(101),
          sortOrder: 0,
          createdAt: VALID_TIMESTAMP,
          updatedAt: VALID_TIMESTAMP,
          deletedAt: null,
        }).success,
      ).toBe(false);

      expect(
        FolderSchema.safeParse({
          id: 'not-a-uuid',
          name: '合法名称',
          sortOrder: 0,
          createdAt: VALID_TIMESTAMP,
          updatedAt: VALID_TIMESTAMP,
          deletedAt: null,
        }).success,
      ).toBe(false);

      expect(
        FolderSchema.safeParse({
          id: VALID_FOLDER_ID,
          name: '合法名称',
          sortOrder: -1,
          createdAt: VALID_TIMESTAMP,
          updatedAt: VALID_TIMESTAMP,
          deletedAt: null,
        }).success,
      ).toBe(false);
    });
  });

  describe('NoteSchema', () => {
    it('accepts valid root and folder-scoped notes including empty titles', () => {
      const rootNote = NoteSchema.parse({
        id: VALID_NOTE_ID,
        folderId: null,
        title: '',
        content: '# 标题\n\n正文内容',
        pinned: false,
        createdAt: VALID_TIMESTAMP,
        updatedAt: VALID_TIMESTAMP,
        revision: 1,
        deletedAt: null,
      });

      expect(rootNote.folderId).toBeNull();
      expect(rootNote.revision).toBe(1);

      const folderNote = NoteSchema.parse({
        ...rootNote,
        folderId: VALID_FOLDER_ID,
        title: '会议纪要',
        pinned: true,
        revision: 3,
      });

      expect(folderNote.folderId).toBe(VALID_FOLDER_ID);
      expect(folderNote.pinned).toBe(true);
    });

    it('rejects overlong titles, invalid revision, and invalid folderId', () => {
      expect(
        NoteSchema.safeParse({
          id: VALID_NOTE_ID,
          folderId: null,
          title: 't'.repeat(201),
          content: '',
          pinned: false,
          createdAt: VALID_TIMESTAMP,
          updatedAt: VALID_TIMESTAMP,
          revision: 1,
          deletedAt: null,
        }).success,
      ).toBe(false);

      expect(
        NoteSchema.safeParse({
          id: VALID_NOTE_ID,
          folderId: null,
          title: 'ok',
          content: '',
          pinned: false,
          createdAt: VALID_TIMESTAMP,
          updatedAt: VALID_TIMESTAMP,
          revision: 0,
          deletedAt: null,
        }).success,
      ).toBe(false);

      expect(
        NoteSchema.safeParse({
          id: VALID_NOTE_ID,
          folderId: 'invalid-folder-id',
          title: 'ok',
          content: '',
          pinned: false,
          createdAt: VALID_TIMESTAMP,
          updatedAt: VALID_TIMESTAMP,
          revision: 1,
          deletedAt: null,
        }).success,
      ).toBe(false);
    });
  });

  describe('WorkspacePrefsSchema, StorageMetaSchema, and BackupPayloadSchema', () => {
    it('validates workspace prefs and storage meta', () => {
      expect(
        WorkspacePrefsSchema.safeParse({
          expandedFolderIds: [VALID_FOLDER_ID],
          lastActiveNoteId: VALID_NOTE_ID,
          updatedAt: VALID_TIMESTAMP,
        }).success,
      ).toBe(true);

      expect(
        StorageMetaSchema.safeParse({
          schemaVersion: SCHEMA_VERSION,
          updatedAt: VALID_TIMESTAMP,
        }).success,
      ).toBe(true);
    });

    it('validates BackupPayloadSchema and rejects wrong app or unsupported schemaVersion', () => {
      const validPayload = {
        app: 'SideMemo' as const,
        schemaVersion: SCHEMA_VERSION,
        exportedAt: VALID_TIMESTAMP,
        folders: [
          {
            id: VALID_FOLDER_ID,
            name: '项目',
            sortOrder: 0,
            createdAt: VALID_TIMESTAMP,
            updatedAt: VALID_TIMESTAMP,
            deletedAt: null,
          },
        ],
        notes: [
          {
            id: VALID_NOTE_ID,
            folderId: VALID_FOLDER_ID,
            title: '计划',
            content: '- 任务 1',
            pinned: false,
            createdAt: VALID_TIMESTAMP,
            updatedAt: VALID_TIMESTAMP,
            revision: 1,
            deletedAt: null,
          },
        ],
      };

      expect(BackupPayloadSchema.safeParse(validPayload).success).toBe(true);
      expect(BackupPayloadSchema.safeParse({ ...validPayload, app: 'OtherApp' }).success).toBe(
        false,
      );
      expect(BackupPayloadSchema.safeParse({ ...validPayload, schemaVersion: 2 }).success).toBe(
        false,
      );
    });
  });
});
