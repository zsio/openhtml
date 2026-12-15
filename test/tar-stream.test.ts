import { gzipSync } from "node:zlib";
import { zipSync, strToU8 } from "fflate";
import { expect, test } from "vitest";
import { pack } from "../src/web/files";
import { GzipFooter } from "../src/worker/archive/gzip";
import { unpack } from "../src/worker/archive/sniff";
import { cleanPath, commonRoot } from "../src/worker/archive/sanitize";
import { MemoryStorage } from "../src/worker/storage/memory";

async function archive(entries: Record<string, string>) {
  const files = Object.entries(entries).map(([path, data]) => ({
    path,
    file: new File([data], path.split("/").pop()!),
  }));
  return new Uint8Array(await pack(files).arrayBuffer());
}
function upload(bytes: Uint8Array, step = 23, maxMb = 25) {
  let offset = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (offset >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(offset, offset + step));
      offset += step;
    },
  });
  const storage = new MemoryStorage();
  const request = new Request("http://localhost/", {
    method: "PUT",
    body: stream,
    duplex: "half",
  } as RequestInit);
  return unpack(request, storage, "version/", maxMb).then((stat) => ({ ...stat, storage }));
}

test.each([true, false])(
  "fragmented USTAR, macOS metadata, UTF-8 PAX and root stripping, gzip=%s",
  async (compress) => {
    const longPath = "dist/" + "长目录/".repeat(19) + "é.js";
    const archiveBytes = await archive({
      "./dist/index.html": "root",
      [longPath]: "module",
      "dist/.DS_Store": "x",
      "._dist": "x",
      "__MACOSX/dist/waste": "x",
      "dist/nested/._file": "x",
      "dist/empty.txt": "",
    });
    const { storage, files, root, bytes } = await upload(compress ? gzipSync(archiveBytes) : archiveBytes, 7);
    expect({ files, root, bytes }).toEqual({ files: 3, root: "dist/", bytes: 10 });
    expect(new TextDecoder().decode(storage.objects.get("version/" + longPath))).toBe("module");
  },
);
test("PAX global header applies to a following entry, directory and file chunks may split anywhere", async () => {
  const tar = await archive({ "site/中文.html": "PAX" });
  tar[156] = "g".charCodeAt(0);
  tar.fill(32, 148, 156);
  const sum = tar.subarray(0, 512).reduce((a, b) => a + b, 0);
  tar.set(strToU8(sum.toString(8).padStart(6, "0") + "\0 "), 148);
  const { storage } = await upload(tar, 1);
  expect(storage.objects.has("version/site/中文.html")).toBe(true);
});
test("streams a large file and resumes at the next header", async () => {
  const { storage, root } = await upload(
    await archive({ "dist/big.bin": "x".repeat(190073), "index.html": "next" }),
    8219,
  );
  expect(root).toBe("");
  expect(storage.objects.get("version/dist/big.bin")).toHaveLength(190073);
  expect(new TextDecoder().decode(storage.objects.get("version/index.html"))).toBe("next");
  expect(commonRoot(new Set(["dist/a", "build/b"]))).toBe("");
});
test("macOS gzip stdout padding is allowed, missing or corrupt ISIZE fails", () => {
  const footer = new GzipFooter();
  footer.append(new Uint8Array(20000));
  footer.append(new Uint8Array([1, 2, 3, 4, 0, 40, 0, 0]));
  footer.append(new Uint8Array(9713));
  footer.check(10240);
  expect(() => footer.check(4096)).toThrow();
  footer.append(new Uint8Array([255]));
  expect(() => footer.check(10240)).toThrow();
});
test("truncation, bad checksums and repeated paths fail without publishing", async () => {
  const tar = await archive({ "site/file.txt": "hello" });
  await expect(upload(tar.subarray(0, 515))).rejects.toThrow();
  await expect(upload(gzipSync(tar).subarray(0, -4))).rejects.toThrow();
  tar[0] = 99;
  await expect(upload(tar)).rejects.toThrow();
  const repeated = await archive({ "site/a": "a", "./site/a": "b" });
  await expect(upload(repeated)).rejects.toThrow();
});
test.each(["../bad", "./a/../../x", "a\\..\\bad", "/bad", "C:/bad", "a/\0b", "__MACOSX/../bad"])(
  "rejects unsafe path %j",
  (path) => {
    expect(() => cleanPath(path)).toThrow();
  },
);
test("ZIP rejects traversal and limits chunked uploads without Content-Length", async () => {
  await expect(upload(zipSync({ "../bad": strToU8("evil") }))).rejects.toThrow();
  const zip = zipSync({ "big.dat": new Uint8Array(1024 * 1024 + 1) }, { level: 0 });
  await expect(upload(zip, 8123, 1)).rejects.toMatchObject({
    status: 413,
    message: expect.stringContaining("tar -czf -"),
  });
});
test("plain HTML sniffs a partial header and preserves multibyte characters", async () => {
  const { storage } = await upload(strToU8("你好，世界"), 1);
  expect(new TextDecoder().decode(storage.objects.get("version/index.html"))).toBe("你好，世界");
});
