import { Inflate } from "fflate";
import { HTTPException } from "hono/http-exception";
import { MIB } from "../../shared/constants";
import { collect } from "./reader";
import { badArchive, cleanPath } from "./sanitize";
import { tooLarge, type Limits } from "./limits";
import type { WriteFile } from "./tar-stream";

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});
function checksum(bytes: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]!;
  return ~crc >>> 0;
}

// Preflight the central directory before inflating. ZIP64, split archives,
// encrypted files, symbolic links and ambiguous local headers are unsupported.
function directory(bytes: Uint8Array, limits: Limits) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u16 = (i: number) => view.getUint16(i, true);
  const u32 = (i: number) => view.getUint32(i, true);
  let end = bytes.length - 22;
  while (end >= 0 && end >= bytes.length - 65557 && u32(end) !== 0x06054b50) end--;
  if (
    end < 0 ||
    end < bytes.length - 65557 ||
    u16(end + 20) + end + 22 !== bytes.length ||
    u32(end + 4) !== 0 ||
    u16(end + 8) !== u16(end + 10)
  )
    badArchive();
  const count = u16(end + 10);
  if (count > 8192) tooLarge();
  const start = u32(end + 16);
  if (start + u32(end + 12) !== end) badArchive();
  let offset = start,
    total = 0;
  const paths = new Set<string>();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (u32(offset) !== 0x02014b50) badArchive();
    const flags = u16(offset + 8),
      method = u16(offset + 10),
      crc = u32(offset + 16),
      size = u32(offset + 20),
      original = u32(offset + 24);
    const length = u16(offset + 28),
      local = u32(offset + 42);
    if (
      length > 1024 ||
      flags & 1 ||
      ![0, 8].includes(method) ||
      u16(offset + 34) !== 0 ||
      u32(offset + 38) >>> 28 === 10 ||
      u32(local) !== 0x04034b50 ||
      u16(local + 6) !== flags ||
      u16(local + 8) !== method ||
      u16(local + 26) !== length
    )
      badArchive();
    if (!(flags & 8) && (u32(local + 14) !== crc || u32(local + 18) !== size || u32(local + 22) !== original))
      badArchive();
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + length));
    if (name !== decoder.decode(bytes.subarray(local + 30, local + 30 + length))) badArchive();
    const from = local + 30 + length + u16(local + 28);
    if (from + size > start || (!method && size !== original)) badArchive();
    offset += 46 + length + u16(offset + 30) + u16(offset + 32);
    const path = cleanPath(name);
    total += original;
    if (original > limits.file || total > Math.min(32 * MIB, limits.expanded)) tooLarge();
    if (!path || name.endsWith("/")) continue;
    if (paths.has(path)) badArchive("归档中包含重复路径");
    paths.add(path);
    if (paths.size > limits.files) tooLarge();
    entries.push({ path, original, crc, method, data: bytes.subarray(from, from + size) });
  }
  if (offset !== end) badArchive();
  return entries;
}

function decode<T>(op: () => T): T {
  try {
    return op();
  } catch (error) {
    if (error instanceof HTTPException) throw error;
    badArchive();
  }
}
export async function extractZip(source: ReadableStream<Uint8Array>, limits: Limits, write: WriteFile) {
  const bytes = await collect(source, Math.min(limits.upload, 32 * MIB), "ZIP 超过上传上限");
  for (const entry of decode(() => directory(bytes, limits))) {
    const { original, data, path, method, crc } = entry;
    let output = data;
    if (method === 8) {
      output = new Uint8Array(original);
      let offset = 0;
      const inflater = new Inflate((chunk) => {
        if (offset + chunk.length > original) badArchive("ZIP 实际输出超过声明");
        output.set(chunk, offset);
        offset += chunk.length;
      });
      decode(() => {
        for (let i = 0; i < data.length; i += 2048)
          inflater.push(data.subarray(i, i + 2048), i + 2048 >= data.length);
      });
      if (!data.length || offset !== original) badArchive();
    }
    if (checksum(output) !== crc) badArchive("ZIP 校验失败");
    await write(path, output, original);
  }
}
