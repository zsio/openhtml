import type { R2Bucket, ReadableStream as WorkerStream } from "@cloudflare/workers-types";
import type { StorageAdapter } from "./adapter";

// workerd requires a known length for R2 uploads, including slices of a TAR stream.
declare const FixedLengthStream: new (size: number) => {
  readable: WorkerStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
};

export class R2Storage implements StorageAdapter {
  constructor(private readonly bucket: R2Bucket) {}

  async put(key: string, data: Uint8Array | ReadableStream<Uint8Array>, size: number) {
    if (data instanceof Uint8Array) {
      await this.bucket.put(key, data);
      return;
    }
    const stream = new FixedLengthStream(size);
    const controller = new AbortController();
    try {
      await Promise.all([
        this.bucket.put(key, stream.readable),
        data.pipeTo(stream.writable, { signal: controller.signal }),
      ]);
    } finally {
      controller.abort();
    }
  }

  async get(key: string) {
    const result = await this.bucket.get(key);
    if (!result) return null;
    return {
      body: result.body as unknown as ReadableStream<Uint8Array>,
      size: result.size,
      etag: result.httpEtag,
    };
  }

  async deletePrefix(prefix: string) {
    let cursor: string | undefined;
    do {
      const page = await this.bucket.list({ prefix, cursor, limit: 1000 });
      if (page.objects.length) await this.bucket.delete(page.objects.map((o) => o.key));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
}
