export interface StorageClient {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
  setMany(entries: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  getByPrefix(prefix: string): Promise<Record<string, unknown>>;
  clearByPrefix(prefix: string): Promise<number>;
}

export interface StorageProbeRecord {
  id: string;
  value: string;
  revision: number;
  updatedAt: string;
}
