export interface StoredFile {
  body: ReadableStream<Uint8Array>;
  size: number;
  etag: string;
}

export interface StorageAdapter {
  put(key: string, content: Uint8Array | ReadableStream<Uint8Array>, size: number): Promise<void>;
  get(key: string): Promise<StoredFile | null>;
  deletePrefix(prefix: string): Promise<void>;
}
