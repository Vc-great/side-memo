import { chromeLocalStorageClient } from '@/repositories/storageClient';
import { META_KEY, PREFS_KEY } from '@/repositories/notesStorageKeys';
import {
  SCHEMA_VERSION,
  StorageMetaSchema,
  WorkspacePrefsSchema,
  type StorageMeta,
  type WorkspacePrefs,
} from '@/schemas/notes';
import type { StorageClient } from '@/types/storage';

export { META_KEY, PREFS_KEY };

export type WorkspacePrefsPatch = Partial<
  Pick<WorkspacePrefs, 'expandedFolderIds' | 'lastActiveNoteId'>
>;

export interface WorkspacePrefsRepository {
  ensureSchemaMeta(): Promise<StorageMeta>;
  getSchemaMeta(): Promise<StorageMeta | null>;
  getWorkspacePrefs(): Promise<WorkspacePrefs>;
  saveWorkspacePrefs(patch: WorkspacePrefsPatch): Promise<WorkspacePrefs>;
  setExpandedFolderIds(expandedFolderIds: string[]): Promise<WorkspacePrefs>;
  setLastActiveNoteId(lastActiveNoteId: string | null): Promise<WorkspacePrefs>;
}

function createDefaultWorkspacePrefs(): WorkspacePrefs {
  return {
    expandedFolderIds: [],
    lastActiveNoteId: null,
    updatedAt: new Date().toISOString(),
  };
}

export function createWorkspacePrefsRepository(
  client: StorageClient = chromeLocalStorageClient,
): WorkspacePrefsRepository {
  return {
    async getSchemaMeta(): Promise<StorageMeta | null> {
      const raw = await client.get<unknown>(META_KEY);
      if (raw === null) {
        return null;
      }
      const parsed = StorageMetaSchema.safeParse(raw);
      if (!parsed.success) {
        console.warn('[SideMemo] 检测到损坏的 schema 元信息，已忽略并回退。', parsed.error.issues);
        return null;
      }
      return parsed.data;
    },

    async ensureSchemaMeta(): Promise<StorageMeta> {
      const existing = await this.getSchemaMeta();
      if (existing !== null) {
        return existing;
      }
      const meta: StorageMeta = StorageMetaSchema.parse({
        schemaVersion: SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
      });
      await client.set(META_KEY, meta);
      return meta;
    },

    async getWorkspacePrefs(): Promise<WorkspacePrefs> {
      const raw = await client.get<unknown>(PREFS_KEY);
      if (raw === null) {
        return createDefaultWorkspacePrefs();
      }
      const parsed = WorkspacePrefsSchema.safeParse(raw);
      if (!parsed.success) {
        console.warn(
          '[SideMemo] 检测到损坏的工作区偏好数据，已回退默认配置。',
          parsed.error.issues,
        );
        return createDefaultWorkspacePrefs();
      }
      return parsed.data;
    },

    async saveWorkspacePrefs(patch: WorkspacePrefsPatch): Promise<WorkspacePrefs> {
      const current = await this.getWorkspacePrefs();
      const nextExpandedFolderIds =
        patch.expandedFolderIds !== undefined
          ? Array.from(new Set(patch.expandedFolderIds))
          : current.expandedFolderIds;
      const nextLastActiveNoteId =
        patch.lastActiveNoteId !== undefined ? patch.lastActiveNoteId : current.lastActiveNoteId;

      const updated: WorkspacePrefs = WorkspacePrefsSchema.parse({
        expandedFolderIds: nextExpandedFolderIds,
        lastActiveNoteId: nextLastActiveNoteId,
        updatedAt: new Date().toISOString(),
      });
      await client.set(PREFS_KEY, updated);
      return updated;
    },

    async setExpandedFolderIds(expandedFolderIds: string[]): Promise<WorkspacePrefs> {
      return this.saveWorkspacePrefs({ expandedFolderIds });
    },

    async setLastActiveNoteId(lastActiveNoteId: string | null): Promise<WorkspacePrefs> {
      return this.saveWorkspacePrefs({ lastActiveNoteId });
    },
  };
}

export const workspacePrefsRepository: WorkspacePrefsRepository = createWorkspacePrefsRepository();
