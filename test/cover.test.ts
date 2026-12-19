import { afterEach, expect, test, vi } from "vitest";
import { strToU8, zipSync } from "fflate";
import { MIB } from "../src/shared/constants";
import { coverFiles } from "../src/web/cover-files";
import { findSite } from "../src/worker/db/sites";
import { bearer, client, fixture, origin } from "./fixture";

const { request, storage, db } = fixture();
const { command, update } = client(request);
const preview = "https://p-demo.example.com";
const cover = (version: string, path = "/", from = origin) =>
  request(preview + path + "?__openhtml_cover=" + version, {
    headers: { Origin: from, Accept: "*/*", "If-None-Match": "*" },
  });

async function publish() {
  const body = new Uint8Array(
    zipSync({
      "dist/index.html": strToU8('<link rel="stylesheet" href="app.css">'),
      "dist/app.css": strToU8("body {color: red}"),
    }),
  );
  expect((await request("/demo", { method: "PUT", body, headers: bearer() })).status).toBe(200);
  return (await findSite(db(), "demo"))!;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("only the exact dashboard origin can read current public files for rasterization", async () => {
  const site = await publish();
  expect(
    (await request(preview, { headers: { Origin: origin } })).headers.has("Access-Control-Allow-Origin"),
  ).toBe(false);
  const css = await cover(site.version, "/app.css");
  expect(css.status).toBe(200);
  expect(css.headers.get("Access-Control-Allow-Origin")).toBe(origin);
  expect(css.headers.has("Access-Control-Allow-Credentials")).toBe(false);
  expect(css.headers.get("Cache-Control")).toContain("no-store");
  expect(css.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
  expect(await css.text()).toContain("color: red");
  expect((await cover(site.version, "/missing")).status).toBe(404);
  const spy = vi.spyOn(storage, "get");
  for (const from of ["null", "https://drop.example.com.other", "https://p-site.example.com"]) {
    const blocked = await cover(site.version, "/", from);
    expect(blocked.status).toBe(404);
    expect(blocked.headers.has("Access-Control-Allow-Origin")).toBe(false);
  }
  expect(spy).not.toHaveBeenCalled();
  expect((await update("demo", "v2")).status).toBe(200);
  spy.mockClear();
  expect((await cover(site.version)).status).toBe(404);
  expect(spy).not.toHaveBeenCalled();
  const current = (await findSite(db(), "demo"))!;
  expect(await (await cover(current.version)).text()).toBe("v2");
});

test("private, suspended and expired cover requests stop before storage", async () => {
  const { site_id, revision, version } = await publish();
  const protect = await command("access.set", {
    site_id,
    if_revision: revision,
    access: { mode: "password" },
  });
  expect(protect.status).toBe(200);
  const spy = vi.spyOn(storage, "get");
  expect((await cover(version, "/app.css")).status).toBe(404);
  expect((await cover(version)).status).toBe(404);
  await db().prepare("UPDATE profiles SET password_hash=NULL, suspended=1").run();
  expect((await cover(version)).status).toBe(404);
  await db().prepare("UPDATE profiles SET suspended=0").run();
  await db().prepare("UPDATE sites SET expires_at=1, is_pinned=0").run();
  expect((await cover(version)).status).toBe(410);
  expect(spy).not.toHaveBeenCalled();
});

const assets = () => coverFiles({ url: preview, current_version_id: "v1" }, new AbortController().signal);

test("local CSS paths resolve relative to the stylesheet, without redirects, credentials or third-party requests", async () => {
  const fetch = vi.fn(async (_url: URL, _options: RequestInit) => new Response("ok"));
  vi.stubGlobal("fetch", fetch);
  const files = assets();
  const sheet = new URL("assets/main.css", preview);
  await files.styles(
    'url("//other.example.com/a") url(https://drop.example.com/api) url(data:image/png;base64,AB) url(#filter)',
    sheet,
  );
  expect(fetch).not.toHaveBeenCalled();
  await files.styles("url(icon.png?v=1) url('./icon.png')", sheet);
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, options] = fetch.mock.calls[0]!;
  expect(url.href).toBe(preview + "/assets/icon.png?__openhtml_cover=v1");
  expect(options).toMatchObject({
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    cache: "no-store",
  });
});

test("cover budgets bound file counts, actual streamed bytes and expanded references", async () => {
  const fetch = vi.fn(async () => new Response("x"));
  vi.stubGlobal("fetch", fetch);
  const files = assets();
  await Promise.all(Array.from({ length: 32 }, (_, i) => files.file("/" + i)));
  expect(fetch).toHaveBeenCalledTimes(20);
  fetch.mockResolvedValueOnce(new Response(new Uint8Array(8 * MIB), { headers: { "Content-Length": "12" } }));
  const fresh = assets();
  expect((await fresh.file("/a"))?.size).toBe(8 * MIB);
  expect(await fresh.file("/b")).toBeNull();
  const content = "x".repeat(MIB);
  expect(() => {
    for (let i = 0; i < 17; i++) fresh.account(content);
  }).toThrow();
});
