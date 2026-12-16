import { test, expect } from "vitest";
import { bearer, client, fixture } from "./fixture";
import { findSite, collectExpired } from "../src/worker/db/sites";
const { request, db, storage, device, drain } = fixture();
const { command, update, upload } = client(request);
const put = (token?: string) => request("/demo", { method: "PUT", headers: bearer(token), body: "v1" });
const get = async () => (await (await command("sites.get", { slug: "demo" })).json()).data;
const target = (row: { site_id: string; revision: number }) => ({
  site_id: row.site_id,
  if_revision: row.revision,
});
test("all PUT aliases reject unconfirmed replacement, prepare and upload are scoped", async () => {
  await device("a");
  await device("b");
  await put("a");
  for (const path of ["/demo", "/", "/_deploy", "/api/sites?slug=demo"]) {
    expect(
      (await request(path, { method: "PUT", body: "bad", headers: { ...bearer(), "X-Slug": "demo" } }))
        .status,
    ).toBe(409);
  }
  const site = await get();
  expect((await client(request, "b").command("sites.get", { site_id: site.site_id })).status).toBe(404);
  expect((await client(request, "a").command("settings.get")).status).toBe(403);
  expect((await command("publish.prepare", target(site))).status).toBe(400);
  const prep = await command("publish.prepare", { ...target(site), overwrite: true });
  const id = (await prep.json()).data.upload_id;
  expect((await client(request, "b").upload(id, "wrong")).status).toBe(409);
  await command("sites.lock", { ...target(site), enabled: true });
  expect((await upload(id, "locked")).status).toBe(423);
  expect((await upload(id, "twice")).status).toBe(409);
  expect((await findSite(db(), "demo"))!.version).toBe(site.current_version_id);
});
test("five versions, restore, prune, delete and recreate", async () => {
  await put();
  const initial = await get();
  for (let i = 2; i <= 5; i++) expect((await update("demo", "v" + i)).status).toBe(200);
  const current = await get();
  expect(current.expires_at).toBe(initial.expires_at);
  const history = async () =>
    (await (await command("versions.list", { site_id: current.site_id })).json()).data;
  const list = await history();
  expect(list).toHaveLength(3);
  expect(
    (
      await command("versions.delete", {
        ...target(current),
        version_id: current.current_version_id,
        confirm: true,
      })
    ).status,
  ).toBe(409);
  expect(
    (await command("versions.restore", { ...target(current), version_id: list[2].version, confirm: true }))
      .status,
  ).toBe(200);
  expect(await (await request("https://p-demo.example.com")).text()).toBe("v3");
  const patch = { ...target(await get()), changes: { retain: 1 } };
  expect((await command("sites.patch", patch)).status).toBe(409);
  expect((await command("sites.patch", { ...patch, confirm_prune: true })).status).toBe(200);
  expect(await history()).toHaveLength(1);
  await collectExpired(db(), storage);
  expect(storage.objects.size).toBe(1);
  expect((await request("/demo", { method: "DELETE", headers: bearer() })).status).toBe(200);
  await drain();
  await put();
  expect((await get()).site_id).not.toBe(initial.site_id);
});
test("batch deletion is scoped and storage failure does not block other items", async () => {
  await device("a");
  await device("b");
  await put("a");
  const first = await get();
  await request("/second", { method: "PUT", headers: bearer("b"), body: "second" });
  const second = (await (await command("sites.get", { slug: "second" })).json()).data;
  const items = [target(first), target(second)];
  const result = await client(request, "a").command("sites.delete", { items, confirm: true });
  expect((await result.json()).data.items.map((r: { ok: boolean }) => r.ok)).toEqual([true, false]);
  expect((await request("https://p-demo.example.com")).status).toBe(404);
  expect(storage.objects.size).toBe(2);
  await command("sites.delete", { items: [items[1]], confirm: true });
  const remove = storage.deletePrefix.bind(storage);
  storage.deletePrefix = async (prefix) => {
    if (prefix.startsWith("demo/")) throw new Error("temporarily unavailable");
    await remove(prefix);
  };
  try {
    expect(await collectExpired(db(), storage)).toMatchObject({ deleted: 1, failed: 1, pending: 1 });
  } finally {
    storage.deletePrefix = remove;
  }
  await db().prepare("UPDATE garbage SET due_at=0").run();
  expect(await collectExpired(db(), storage)).toMatchObject({ deleted: 1, failed: 0, pending: 0 });
});
test("inherited caches never exceed expiry; site override can be cleared", async () => {
  await put();
  const policy = (await (await command("settings.get")).json()).data;
  await command("settings.patch", { if_revision: policy.revision, changes: { cache: "3600" } });
  const read = async () => (await request("https://p-demo.example.com")).headers.get("Cache-Control");
  expect(await read()).toBe("public, max-age=3600");
  await command("sites.patch", { ...target(await get()), changes: { cache: "no-store" } });
  expect(await read()).toBe("private, no-store");
  await command("sites.patch", { ...target(await get()), changes: { cache: null } });
  await db()
    .prepare("UPDATE sites SET expires_at=?")
    .bind(Date.now() + 30000)
    .run();
  expect(await read()).toMatch(/max-age=(29|30)$/);
});
test("scoped limits, revision and removal survive a roll back to an older version", async () => {
  await put();
  const original = await get();
  expect((await command("sites.patch", { ...target(original), changes: { max_files: 501 } })).status).toBe(
    400,
  );
  expect(
    (await command("sites.patch", { ...target(original), changes: { max_files: 1, max_upload_mb: 1 } }))
      .status,
  ).toBe(200);
  expect((await command("sites.patch", { ...target(original), changes: { title: "stale" } })).status).toBe(
    409,
  );
  expect((await update("demo", "x".repeat(1048577))).status).toBe(413);
  expect((await update("demo", "second")).status).toBe(200);
  const current = await get();
  expect(
    (
      await command("versions.delete", {
        ...target(current),
        version_id: original.current_version_id,
        confirm: true,
      })
    ).status,
  ).toBe(200);
  await drain();
  await collectExpired(db(), storage);
  expect(storage.objects.size).toBe(1);
  expect(await (await request("https://p-demo.example.com")).text()).toBe("second");
});
test("device revoked while uploading cannot commit", async () => {
  await device("a");
  await put("a");
  const saved = storage.put.bind(storage);
  storage.put = async (...args) => {
    await saved(...args);
    await db().prepare("DELETE FROM devices WHERE id='a'").run();
  };
  try {
    expect((await client(request, "a").update("demo", "no")).status).toBe(409);
  } finally {
    storage.put = saved;
  }
  expect(await (await request("https://p-demo.example.com")).text()).toBe("v1");
});
test("simple uploads fail closed for unknown password flags and updates keep timed sites timed", async () => {
  const invalid = await request("/demo", {
    method: "PUT",
    headers: { ...bearer(), "x-auth": "password" },
    body: "secret",
  });
  expect(invalid.status).toBe(400);
  expect(storage.objects.size).toBe(0);
  await put();
  await db().prepare("UPDATE settings SET value='never' WHERE key='default_ttl'").run();
  expect((await update("demo", "updated")).status).toBe(200);
  expect((await get()).is_pinned).toBe(false);
});
test("concurrent preparations and settings changes never authorize accidental replacement", async () => {
  const first = await command("publish.prepare", { slug: "demo" });
  const second = await command("publish.prepare", { slug: "demo" });
  const [a, b] = await Promise.all(
    [first, second].map(async (r) => upload((await r.json()).data.upload_id, "demo")),
  );
  expect([a!.status, b!.status].sort()).toEqual([200, 409]);
  const site = await get();
  const prep = await command("publish.prepare", { ...target(site), overwrite: true });
  await db().prepare("UPDATE policies SET revision=revision+1").run();
  expect((await upload((await prep.json()).data.upload_id, "rejected")).status).toBe(409);
  expect((await get()).current_version_id).toBe(site.current_version_id);
});
test("device cannot remove administrator password, including via prepared update", async () => {
  await device("a");
  await put("a");
  const access = await command("access.set", { ...target(await get()), access: { mode: "password" } });
  expect(access.status).toBe(200);
  const owner = client(request, "a");
  const args = target(await get());
  const disable = { mode: "public", confirm: true };
  expect((await owner.command("access.set", { ...args, access: disable })).status).toBe(403);
  expect(
    (await owner.command("publish.prepare", { ...args, overwrite: true, changes: { access: disable } }))
      .status,
  ).toBe(403);
  expect((await request("https://p-demo.example.com")).status).toBe(401);
});
