import { MIB } from "../../shared/constants";
import type { StorageAdapter } from "../storage/adapter";
import { GzipFooter } from "./gzip";
import { Cursor, collect } from "./reader";
import { badArchive, commonRoot } from "./sanitize";
import { extractTar, type WriteFile } from "./tar-stream";
import { extractZip } from "./zip";

export async function unpack(request: Request, storage: StorageAdapter, prefix: string, zipMb: number) {
  if (!request.body) badArchive("上传内容不能为空");
  const paths = new Set<string>();
  let bytes = 0;
  const write: WriteFile = async (path, data, size) => {
    if (paths.has(path)) badArchive("归档中包含重复路径");
    if (paths.size >= 4096) badArchive("文件数超过 4096");
    paths.add(path);
    bytes += size;
    await storage.put(prefix + path, data, size);
  };

  const cursor = new Cursor(request.body);
  const length = Number(request.headers.get("content-length"));
  try {
    const head = await cursor.read(512, true);
    if (!head.length) badArchive("上传内容不能为空");
    if (head[0] === 0x1f && head[1] === 0x8b) {
      const footer = new GzipFooter();
      const compressed = cursor.stream(Infinity, head, footer.append);
      const length = await extractTar(compressed.pipeThrough(new DecompressionStream("gzip")), write);
      footer.check(length);
    } else if (new TextDecoder().decode(head.subarray(257, 262)) === "ustar") {
      await extractTar(cursor.stream(Infinity, head), write);
    } else if (
      head[0] === 80 &&
      head[1] === 75 &&
      ((head[2] === 3 && head[3] === 4) || (head[2] === 5 && head[3] === 6))
    ) {
      await extractZip(cursor.stream(Infinity, head), length, zipMb, write);
    } else if (length >= head.length && Number.isSafeInteger(length)) {
      await write("index.html", cursor.stream(length, head), length);
    } else {
      const data = await collect(
        cursor.stream(Infinity, head),
        32 * MIB,
        "无长度信息的单文件超过 32 MiB，请用 tar -czf -",
      );
      await write("index.html", data, data.length);
    }
    return { root: commonRoot(paths), files: paths.size, bytes };
  } finally {
    await cursor.cancel();
  }
}
