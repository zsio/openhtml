import type { StorageAdapter } from "./adapter";

export class MemoryStorage implements StorageAdapter {
  readonly objects = new Map<string, Uint8Array<ArrayBuffer>>();

  async put(key: string, data: Uint8Array | ReadableStream<Uint8Array>, size: number) {
    const bytes =
      data instanceof Uint8Array ? data.slice() : new Uint8Array(await new Response(data).arrayBuffer());
    if (bytes.length !== size) throw new Error("Content length mismatch");
    this.objects.set(key, bytes);
  }
  async get(key: string) {
    const bytes = this.objects.get(key);
    if (!bytes) return null;
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return {
      body: new Response(bytes).body!,
      size: bytes.length,
      etag: `"${new Uint32Array(digest).join("-")}"`,
    };
  }
  async deletePrefix(prefix: string) {
    for (const key of this.objects.keys()) if (key.startsWith(prefix)) this.objects.delete(key);
  }
}
