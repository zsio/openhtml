import { tooLarge, type Limits } from "./limits";
import { MIB } from "../../shared/constants";
import { Cursor } from "./reader";
import { badArchive, cleanPath } from "./sanitize";

export type WriteFile = (
  path: string,
  data: Uint8Array | ReadableStream<Uint8Array>,
  size: number,
) => Promise<void>;

const utf8 = new TextDecoder("utf-8", { fatal: true });
function decode(bytes: Uint8Array) {
  try {
    return utf8.decode(bytes);
  } catch {
    badArchive("归档路径必须使用 UTF-8");
  }
}
function field(bytes: Uint8Array) {
  const end = bytes.indexOf(0);
  return decode(end < 0 ? bytes : bytes.subarray(0, end));
}
function octal(bytes: Uint8Array) {
  const value = field(bytes).trim();
  if (!/^[0-7]+$/.test(value)) badArchive("无效的 TAR 数值");
  return parseInt(value, 8);
}

type Pax = { path?: string; size?: string };
function parsePax(data: Uint8Array): Pax {
  const values: Pax = {};
  let offset = 0;
  // PAX lengths count bytes, including the decimal length and newline.
  while (offset < data.length) {
    const space = data.indexOf(32, offset);
    if (space < 0 || space - offset > 8) badArchive();
    const length = Number(decode(data.subarray(offset, space)));
    const end = offset + length;
    if (!Number.isInteger(length) || end <= space + 2 || end > data.length || data[end - 1] !== 10)
      badArchive();
    const record = data.subarray(space + 1, end - 1);
    const equals = record.indexOf(61);
    if (equals < 1) badArchive();
    const key = decode(record.subarray(0, equals));
    if (key === "path" || key === "size") values[key] = decode(record.subarray(equals + 1));
    offset = end;
  }
  return values;
}

export async function extractTar(stream: ReadableStream<Uint8Array>, write: WriteFile, limits: Limits) {
  const cursor = new Cursor(stream, Math.min(513 * MIB, limits.expanded + 8 * MIB));
  let entries = 0;
  let globals: Pax = {};
  let local: Pax = {};
  let total = 0;
  try {
    while (true) {
      if (cursor.position > 513 * MIB) badArchive("归档超过大小上限");
      const header = await cursor.read(512);
      if (header.every((b) => b === 0)) {
        if ((await cursor.read(512)).some(Boolean)) badArchive("无效的 TAR 结束块");
        // Drain the gzip footer so a CRC/truncation error prevents publication.
        for (;;) {
          const tail = await cursor.read(8192, true);
          if (tail.some(Boolean) || cursor.position > 513 * MIB) badArchive("TAR 结束块后存在额外内容");
          if (tail.length < 8192) return cursor.position;
        }
      }
      if (++entries > 8192) tooLarge();
      const checksum = octal(header.subarray(148, 156));
      header.fill(32, 148, 156);
      let sum = 0;
      for (let i = 0; i < 512; i++) sum += header[i]!;
      if (checksum !== sum || field(header.subarray(257, 262)) !== "ustar") badArchive("无效的 USTAR 文件头");

      const type = String.fromCharCode(header[156]!);
      let size = octal(header.subarray(124, 136));
      if (type === "x" || type === "g" || type === "L") {
        if (size > MIB) badArchive("TAR 扩展头过大");
        const data = await cursor.read(size);
        if (type === "g") globals = { ...globals, ...parsePax(data) };
        else if (type === "L") local.path = field(data);
        else local = { ...local, ...parsePax(data) };
      } else {
        const pax = { ...globals, ...local };
        local = {};
        if (pax.size !== undefined) size = Number(pax.size);
        total += size;
        if (total > limits.expanded || size > limits.file) tooLarge();
        if (!Number.isSafeInteger(size) || size < 0 || total > 512 * MIB)
          badArchive("TAR 解包大小无效或超过 512 MiB");
        // A truncated fallback name can end in the middle of a UTF-8 character.
        const path = cleanPath(
          pax.path ??
            [field(header.subarray(345, 500)), field(header.subarray(0, 100))].filter(Boolean).join("/"),
        );
        if (path && (type === "0" || type === "\0")) {
          // Small entries avoid the overhead of setting up a second stream.
          await write(path, size <= 65536 ? await cursor.read(size) : cursor.stream(size), size);
        } else {
          await cursor.skip(size); // directories, links, metadata and filtered files
        }
      }
      await cursor.skip((512 - (size % 512)) % 512);
    }
  } finally {
    await cursor.cancel();
  }
}
