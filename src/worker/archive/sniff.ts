import { checkResource, defaultLimits, tooLarge } from "./limits";
import { MIB } from "../../shared/constants";
import type { StorageAdapter } from "../storage/adapter";
import { GzipFooter } from "./gzip";
import { Cursor, collect } from "./reader";
import { badArchive, commonRoot } from "./sanitize";
import { extractTar, type WriteFile } from "./tar-stream";
import { extractZip } from "./zip";

export async function unpack(
  request: Request,
  storage: StorageAdapter,
  prefix: string,
  zipMb: number,
  limits = defaultLimits(zipMb),
  paths = new Set<string>(),
) {
  if (!request.body) badArchive("上传内容不能为空");

  const titles = new Map<string, string>();
  let bytes = 0;
  const write: WriteFile = async (path, data, size) => {
    if (paths.has(path)) badArchive("归档中包含重复路径");
    if (paths.size >= limits.files || size > limits.file || bytes + size > limits.expanded) tooLarge();
    const sampleSize = path.endsWith("index.html") ? 8192 : 1024;
    let sample: Uint8Array;
    if (data instanceof Uint8Array) sample = data.subarray(0, sampleSize);
    else {
      const stream = new Cursor(data);
      const head = await stream.read(Math.min(size, sampleSize));
      sample = head;
      data = stream.stream(size, head);
    }
    checkResource(path, sample);
    if (path.endsWith("index.html")) {
      const title = /<title(?:\s[^>]*)?>([^<]{1,512})<\/title>/i
        .exec(new TextDecoder().decode(sample))?.[1]
        ?.replace(/\s+/g, " ")
        .trim();
      if (title) titles.set(path, title.slice(0, 120));
    }
    paths.add(path);
    bytes += size;
    await storage.put(prefix + path, data, size);
  };

  const cursor = new Cursor(request.body, limits.upload);
  const length = Number(request.headers.get("content-length"));
  try {
    if (length > limits.upload) tooLarge();
    const head = await cursor.read(512, true);
    if (!head.length) badArchive("上传内容不能为空");
    if (head[0] === 0x1f && head[1] === 0x8b) {
      const footer = new GzipFooter();
      const compressed = cursor.stream(Infinity, head, footer.append);
      const length = await extractTar(compressed.pipeThrough(new DecompressionStream("gzip")), write, limits);
      footer.check(length);
    } else if (new TextDecoder().decode(head.subarray(257, 262)) === "ustar") {
      await extractTar(cursor.stream(Infinity, head), write, limits);
    } else if (
      head[0] === 80 &&
      head[1] === 75 &&
      ((head[2] === 3 && head[3] === 4) || (head[2] === 5 && head[3] === 6))
    ) {
      await extractZip(cursor.stream(Infinity, head), limits, write);
    } else if (length >= head.length && Number.isSafeInteger(length)) {
      if (length > limits.file || length > limits.expanded) tooLarge();
      await write("index.html", cursor.stream(length, head), length);
      if ((await cursor.read(1, true)).length) badArchive("实际长度与声明不符");
    } else {
      const data = await collect(
        cursor.stream(Infinity, head),
        Math.min(limits.file, limits.expanded, 32 * MIB),
        "单文件超过大小上限",
      );
      await write("index.html", data, data.length);
    }
    if (length && length !== cursor.position) badArchive("实际长度与声明不符");
    const root = commonRoot(paths);
    return { root, files: paths.size, bytes, detectedTitle: titles.get(root + "index.html") };
  } finally {
    await cursor.cancel();
  }
}
