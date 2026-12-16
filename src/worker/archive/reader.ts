import { HTTPException } from "hono/http-exception";
import { badArchive } from "./sanitize";

// The cursor retains only the tail of one source chunk between file streams.
export class Cursor {
  position = 0;
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private rest: Uint8Array<ArrayBuffer> = new Uint8Array();
  constructor(
    source: ReadableStream<Uint8Array>,
    private readonly limit = Infinity,
  ) {
    this.reader = source.getReader();
  }
  private async take(max: number) {
    while (!this.rest.length) {
      const { done, value } = await this.reader.read().catch((err) => {
        if (err instanceof HTTPException) throw err;
        badArchive();
      });
      if (done) return null;
      this.rest = value as Uint8Array<ArrayBuffer>;
    }
    const part = this.rest.subarray(0, max);
    this.rest = this.rest.subarray(part.length);
    this.position += part.length;
    if (this.position > this.limit) throw new HTTPException(413, { message: "数据超过大小上限" });
    return part;
  }
  async read(length: number, short = false) {
    const data = new Uint8Array(length);
    let offset = 0;
    while (offset < length) {
      const part = await this.take(length - offset);
      if (!part) {
        if (short) return data.subarray(0, offset);
        badArchive("归档意外结束");
      }
      data.set(part, offset);
      offset += part.length;
    }
    return data;
  }
  async skip(length: number) {
    while (length > 0) {
      const part = await this.take(length);
      if (!part) badArchive("归档意外结束");
      length -= part.length;
    }
  }
  stream(length = Infinity, first?: Uint8Array<ArrayBuffer>, tap?: (chunk: Uint8Array) => void) {
    return new ReadableStream<Uint8Array<ArrayBuffer>>({
      start(controller) {
        if (first?.length) {
          tap?.(first);
          controller.enqueue(first);
          length -= first.length;
        }
      },
      pull: async (controller) => {
        if (length > 0) {
          const part = await this.take(length);
          if (!part && Number.isFinite(length)) badArchive("文件数据不完整");
          if (part) {
            tap?.(part);
            controller.enqueue(part);
            length -= part.length;
            if (length > 0) return;
          }
        }
        controller.close();
      },
      cancel: () => this.cancel(),
    });
  }
  async cancel() {
    await this.reader.cancel().catch(() => {});
  }
}

export async function collect(source: ReadableStream<Uint8Array>, limit: number, message: string) {
  const reader = source.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      throw new HTTPException(413, { message });
    }
    chunks.push(value);
  }
  if (chunks.length === 1) return chunks[0]!;
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
