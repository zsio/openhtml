import { describe, expect, test } from "vitest";
import { strToU8, zipSync } from "fflate";
import { admin, bearer, fixture, json, client } from "./fixture";
import { collectExpired, findSite } from "../src/worker/db/sites";
import { MemoryStorage } from "../src/worker/storage/memory";

const { request, device, db, storage, drain } = fixture();
function put(slug: string, body: BodyInit = "<h1>v1</h1>", token = admin, ttl = "24h") {
  return request("/_deploy", {
    method: "PUT",
    body,
    headers: { ...bearer(token), "X-Slug": slug, "X-TTL": ttl },
  });
}
const preview = (path = "", headers?: Record<string, string>) =>
  request("https://p-demo.example.com/" + path, { headers });

describe("deployment gateway", () => {
  test("X-Slug, X-TTL and the plain URL contract", async () => {
    const start = Date.now();
    const result = await put("demo");
    expect(result.status).toBe(200);
    expect(await result.text()).toBe("https://p-demo.example.com\n");
    const site = await findSite(db(), "demo");
    expect(site!.expires_at).toBeGreaterThanOrEqual(start + 86400000);
    expect(site!.expires_at).toBeLessThanOrEqual(Date.now() + 86400000);
    expect(await (await preview()).text()).toBe("<h1>v1</h1>");
    expect(await (await request("/", { method: "PUT", headers: bearer(), body: "test" })).text()).toMatch(
      /^https:\/\/p-[a-z2-9]{6}\.example\.com\n$/,
    );
  });
  test("direct PUT and DELETE, JSON, local hosts and never", async () => {
    await device("local-agent");
    const result = await request("http://localhost:5173/demo?ttl=never", {
      method: "PUT",
      headers: { ...bearer("local-agent"), Accept: "application/json" },
      body: "local",
    });
    expect(await result.json()).toMatchObject({
      url: "http://demo.localhost:5173",
      bytes: 5,
      files: 1,
      is_pinned: true,
      expires_at: null,
    });
    expect(await (await request("http://demo.localhost:5173")).text()).toBe("local");
    expect((await request("/demo", { method: "DELETE", headers: bearer() })).status).toBe(200);
    await collectExpired(db(), storage);
    expect(storage.objects.size).toBe(0);
  });
  test.each(["admin", "drop", "api", "_x", "-x", "bad-", "abc.d", "中文", "a".repeat(49)])(
    "rejects %s",
    async (slug) => {
      const res = await request("/" + encodeURIComponent(slug), {
        method: "PUT",
        body: "x",
        headers: bearer(),
      });
      expect(res.status).toBe(400);
    },
  );
  test("rejects invalid TTL, empty data and missing deletion target", async () => {
    expect((await put("demo", "ok", admin, "10d")).status).toBe(400);
    expect((await put("demo", "")).status).toBe(400);
    expect((await request("/_deploy", { method: "DELETE", headers: bearer() })).status).toBe(400);
  });
  test("device ownership, administrator overwrite, lock and removal", async () => {
    await device("one");
    await device("two");
    expect((await put("demo", "a", "one")).status).toBe(200);
    expect((await put("demo", "b", "two")).status).toBe(403);
    expect((await request("/demo", { method: "DELETE", headers: bearer("two") })).status).toBe(403);
    expect((await client(request, "one").update("demo", "b")).status).toBe(200);
    expect((await client(request).update("demo", "c")).status).toBe(200);
    expect((await findSite(db(), "demo"))!.owner_id).toBe("one");
    const lock = (value: boolean) =>
      request("/api/sites/demo", { method: "PATCH", ...json({ is_locked: value }) });
    expect((await lock(true)).status).toBe(200);
    expect((await put("demo", "d", "one")).status).toBe(423);
    expect((await put("demo")).status).toBe(423);
    expect(await (await preview()).text()).toBe("c");
    await lock(false);
    expect(
      (await request("/_deploy", { method: "DELETE", headers: { ...bearer("one"), "X-Slug": "demo" } }))
        .status,
    ).toBe(200);
    await drain();
    await collectExpired(db(), storage);
    expect(storage.objects.size).toBe(0);
  });
  test("failed upload and concurrent lock preserve the live version", async () => {
    await put("demo", "original");
    expect((await client(request).update("demo", new Uint8Array([31, 139, 1]))).status).toBe(400);
    const original = MemoryStorage.prototype.put;
    storage.put = async (...args) => {
      await original.call(storage, ...args);
      await db().prepare("UPDATE sites SET is_locked=1 WHERE slug='demo'").run();
    };
    try {
      expect((await client(request).update("demo", "lost")).status).toBe(409);
    } finally {
      storage.put = original;
    }
    await drain();
    expect(await (await preview()).text()).toBe("original");
    expect(storage.objects.size).toBe(1);
  });
});

describe("preview isolation", () => {
  test("no asset or API fallback from unknown and preview hosts", async () => {
    const assets = await request("/settings");
    expect(await assets.text()).toBe("ADMIN_ASSETS");
    expect(assets.headers.get("x-frame-options")).toBe("DENY");
    expect(assets.headers.get("referrer-policy")).toBe("no-referrer");
    for (const url of [
      "https://example.com",
      "https://drop.other.com/",
      "https://p-demo.example.com/api/sites",
      "https://p-a.b.example.com/",
      "http://demo.localhost/mark.svg",
      "https://other.example.com/",
    ]) {
      const response = await request(url, { headers: bearer() });
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain("ADMIN_ASSETS");
    }
  });
  test("ZIP root, index lookup, SPA accept, UTF-8, ETag, HEAD and stale file removal", async () => {
    const zip = zipSync({
      "dist/index.html": strToU8("首页"),
      "dist/docs/index.html": strToU8("docs"),
      "dist/app.mjs": strToU8("ok"),
      "dist/logo.svg": strToU8("svg"),
      "__MACOSX/a": strToU8("ignored"),
    });
    expect((await put("demo", new Uint8Array(zip))).status).toBe(200);
    expect(storage.objects.size).toBe(4);
    expect(await (await preview("docs/")).text()).toBe("docs");
    const spa = await preview("foo/bar", { Accept: "text/html" });
    expect(await spa.text()).toBe("首页");
    expect(spa.headers.get("Cache-Control")).toBe("no-cache");
    expect(spa.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect((await preview("missing.js", { Accept: "*/*" })).status).toBe(404);
    expect((await preview("missing", { Accept: "application/json" })).status).toBe(404);
    const js = await preview("app.mjs");
    expect(js.headers.get("Content-Type")).toMatch(/javascript; charset=utf-8/);
    expect(js.headers.get("Cache-Control")).toBe("no-cache");
    const cached = await preview("app.mjs", { "If-None-Match": js.headers.get("etag")! });
    expect(cached.status).toBe(304);
    expect(cached.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect((await preview("logo.svg")).headers.get("Content-Type")).toBe("image/svg+xml; charset=utf-8");
    expect(await (await request("https://p-demo.example.com", { method: "HEAD" })).text()).toBe("");
    expect((await client(request).update("demo", "new")).status).toBe(200);
    await drain();
    expect((await preview("app.mjs")).status).toBe(404);
    expect(storage.objects.size).toBe(5);
  });
  test("immediate 410 and deferred deletion independently of scheduled collection", async () => {
    await put("demo");
    await db().prepare("UPDATE sites SET expires_at=1").run();
    const res = await preview();
    expect(res.status).toBe(410);
    await drain();
    expect((await preview()).status).toBe(404);
    await collectExpired(db(), storage);
    expect(storage.objects.size).toBe(0);
    await put("job");
    await put("pinned");
    await db().prepare("UPDATE sites SET expires_at=1,is_pinned=(slug='pinned')").run();
    expect(await collectExpired(db(), storage)).toMatchObject({ expired: 1, deleted: 1 });
    expect(await findSite(db(), "job")).toBeNull();
    expect(await findSite(db(), "pinned")).toBeTruthy();
    expect(storage.objects.size).toBe(1);
  });
  test("settings change preview prefix and default TTL immediately", async () => {
    const old = await (await request("/api/settings", { headers: bearer() })).json();
    const saved = await request("/api/settings", {
      method: "PUT",
      ...json({ ...old, preview_prefix: "", default_ttl: "never" }),
    });
    expect(saved.status).toBe(200);
    const res = await request("/demo", { method: "PUT", headers: bearer(), body: "foo" });
    expect(await res.text()).toBe("https://demo.example.com\n");
    expect((await findSite(db(), "demo"))!.is_pinned).toBe(1);
    expect(await (await request("https://demo.example.com/")).text()).toBe("foo");
    expect((await preview()).status).toBe(404);
  });
});
