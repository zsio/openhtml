import { unzipSync } from "fflate";
import { HTTPException } from "hono/http-exception";
import { MIB } from "../../shared/constants";
import { collect } from "./reader";
import { badArchive, cleanPath } from "./sanitize";
import type { WriteFile } from "./tar-stream";

export async function extractZip(
  source: ReadableStream<Uint8Array>,
  length: number,
  maxMb: number,
  write: WriteFile,
) {
  const message = `ZIP 超过 ${maxMb} MiB，或解包超过 32 MiB。请改用 tar -czf - 流式上传。`;
  const tooLarge = () => new HTTPException(413, { message });
  if (length > maxMb * MIB) throw tooLarge();
  const bytes = await collect(source, maxMb * MIB, message);
  const sizes = new Map<string, number>();
  let expanded = 0;
  let entries;
  try {
    entries = unzipSync(bytes, {
      filter({ name, originalSize, compression, size }) {
        const path = cleanPath(name);
        if (!path || name.endsWith("/")) return false;
        if (sizes.has(path) || (!compression && size !== originalSize)) badArchive();
        expanded += originalSize;
        if (expanded > 32 * MIB || sizes.size >= 4096) throw tooLarge();
        sizes.set(path, originalSize);
        return true;
      },
    });
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    badArchive();
  }
  for (const [name, data] of Object.entries(entries)) {
    const path = cleanPath(name)!;
    if (data.length !== sizes.get(path)) badArchive();
    await write(path, data, data.length);
  }
}
