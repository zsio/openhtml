import { expect, test } from "vitest";
import type { R2Bucket } from "@cloudflare/workers-types";
import { R2Storage } from "../src/worker/storage/r2";
import { collectExpired } from "../src/worker/db/sites";
import { fixture } from "./fixture";
import { bootstrap } from "../src/worker/db/schema";
const { db, storage, bucket } = fixture();

test("50 old sites are unlinked together, 16 prefixes per bounded pass", async () => {
  const start = performance.now();
  for (let n = 0; n < 50; n++) storage.objects.set("test" + n + "/v" + n + "/index.html", new Uint8Array(1));
  await db()
    .prepare(
      `WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM n WHERE i<49)
   INSERT INTO sites SELECT 'test'||i,'v'||i,'',NULL,'test',1,1,1,2,3,0,0 FROM n`,
    )
    .run();
  await bootstrap(db());
  const first = await collectExpired(db(), storage);
  expect(first).toMatchObject({ expired: 50, queued: 50, deleted: 16, pending: 34 });
  for (const n of [18, 2, 0]) expect((await collectExpired(db(), storage)).pending).toBe(n);
  expect(storage.objects.size).toBe(0);
  console.log("50 sites in 4 local passes (ms)", Math.round(performance.now() - start));
});
test("R2 paged deletion with 4096 objects never exceeds 1000 keys", async () => {
  const files = new Set(Array.from({ length: 4096 }, (_, i) => "sample/v1/" + i));
  const batches: number[] = [];
  const storage = new R2Storage({
    async list({ prefix, limit }: { prefix: string; limit: number }) {
      expect(prefix).toBe("sample/v1/");
      const objects = Array.from(files)
        .slice(0, limit)
        .map((key) => ({ key }));
      return { objects, cursor: "more", truncated: files.size > limit };
    },
    async delete(keys: string[]) {
      batches.push(keys.length);
      keys.forEach((key) => files.delete(key));
    },
  } as unknown as R2Bucket);
  await storage.deletePrefix("sample/v1/");
  expect(batches).toEqual([1000, 1000, 1000, 1000, 96]);
  expect(files.size).toBe(0);
});
test("paged deletion on emulated R2 preserves the other version", async () => {
  const r2 = bucket();
  const storage = new R2Storage(r2);
  await storage.put("qa/live/index.html", new Uint8Array([1]), 1);
  for (let n = 0; n < 1001; n += 20) {
    await Promise.all(
      Array.from({ length: Math.min(20, 1001 - n) }, (_, i) =>
        storage.put("qa/old/" + (n + i) + ".txt", new Uint8Array([1]), 1),
      ),
    );
  }
  const start = performance.now();
  await storage.deletePrefix("qa/old/");
  console.log("1001 files in emulated R2 (ms)", Math.round(performance.now() - start));
  expect(await storage.get("qa/old/1000.txt")).toBeNull();
  const left = await r2.list({ prefix: "qa/" });
  expect(left.objects.map((o) => o.key)).toEqual(["qa/live/index.html"]);
}, 30000);
