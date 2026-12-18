import { afterAll, beforeAll, beforeEach } from "vitest";
import { Miniflare } from "miniflare";
import { createApp } from "../src/worker";
import type { Env } from "../src/worker/env";
import { MemoryStorage } from "../src/worker/storage/memory";
import { sha256, passwordHash } from "../src/worker/auth/crypto";
import { loadSettings } from "../src/worker/db/settings";

export const origin = "https://drop.example.com";
export const admin = "admin-test-only";
const cookie = "a".repeat(64);
export const bearer = (token = admin): Record<string, string> =>
  token === admin
    ? { Cookie: "__Host-openhtml_session=" + cookie, Origin: origin }
    : { Authorization: "Bearer " + token };
export const json = (body: object): RequestInit => ({
  headers: { ...bearer(), "content-type": "application/json" },
  body: JSON.stringify(body),
});

export function fixture(scanner?: import("../src/worker/archive/scanner").Scanner) {
  const storage = new MemoryStorage();
  const app = createApp(() => storage, scanner);
  let mf: Miniflare;
  let env: Env;
  const jobs: Promise<unknown>[] = [];
  async function drain() {
    await Promise.all(jobs.splice(0));
  }
  const db = () => env.DB;
  let digest: string;
  beforeAll(async () => {
    digest = await passwordHash(admin);
    mf = new Miniflare({
      cf: false,
      enableDevRegistry: false,
      workers: [
        {
          config: {
            name: "openhtml-test",
            compatibilityDate: "2026-12-01",
            manifest: {
              mainModule: "test.mjs",
              modulesRoot: process.cwd(),
              modules: { "test.mjs": { type: "esm", contents: "export default {}" } },
            },
            env: { DB: { type: "d1", id: "DB" }, BUCKET: { type: "r2", name: "BUCKET" } },
          },
        },
      ],
    });
    env = {
      DB: (await mf.getD1Database("DB")) as unknown as Env["DB"],
      BUCKET: (await mf.getR2Bucket("BUCKET")) as unknown as Env["BUCKET"],
      ASSETS: { fetch: async () => new Response("ADMIN_ASSETS") },
    };
    await loadSettings(env.DB);
  });
  beforeEach(async () => {
    await drain();
    storage.objects.clear();
    await env.DB.batch([
      ...["devices", "device_codes", "sites", "garbage", "uploads", "admin_sessions", "attempts"].map(
        (name) => env.DB.prepare("DELETE FROM " + name),
      ),
      env.DB.prepare("UPDATE administrator SET username='owner',password_hash=?,revision=1").bind(digest),
      env.DB.prepare("INSERT INTO admin_sessions VALUES(?,?,1,?)").bind(
        await sha256(cookie),
        origin,
        Date.now() + 60000,
      ),
      env.DB.prepare(
        "UPDATE policies SET retain=3,cache='revalidate',max_files=500,max_file_mb=20,max_expanded_mb=100",
      ),
      env.DB.prepare("UPDATE settings SET value='example.com' WHERE key='base_domain'"),
      env.DB.prepare("UPDATE settings SET value='drop' WHERE key='admin_subdomain'"),
      env.DB.prepare("UPDATE settings SET value='p-' WHERE key='preview_prefix'"),
      env.DB.prepare("UPDATE settings SET value='7d' WHERE key='default_ttl'"),
    ]);
  });
  afterAll(async () => {
    await drain();
    await mf?.dispose();
  });
  async function request(path: string, init?: RequestInit) {
    const req = new Request(new URL(path, origin), init);
    return app.fetch(req, env, {
      waitUntil(promise) {
        jobs.push(promise);
      },
      passThroughOnException() {},
      props: {},
    });
  }
  async function device(id: string) {
    await env.DB.prepare(
      "INSERT INTO devices (id,name,token_hash,token_prefix,created_at) VALUES (?,?,?,?,?)",
    )
      .bind(id, "computer " + id, await sha256(id), "test…", Date.now())
      .run();
  }
  return { storage, db, request, device, drain, bucket: () => env.BUCKET };
}

export function client(request: ReturnType<typeof fixture>["request"], token = admin) {
  const command = (action: string, values: object = {}) =>
    request("/_deploy", {
      method: "POST",
      headers: { ...bearer(token), "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...values }),
    });
  const upload = (id: string, body: BodyInit) =>
    request("/_deploy", {
      method: "POST",
      headers: { ...bearer(token), "Content-Type": "application/octet-stream", "X-Upload-Id": id },
      body,
    });
  const update = async (slug: string, body: BodyInit) => {
    const lookup = await command("sites.get", { slug });
    if (!lookup.ok) return lookup;
    const { data } = await lookup.json();
    const prep = await command("publish.prepare", {
      site_id: data.site_id,
      if_revision: data.revision,
      overwrite: true,
    });
    if (!prep.ok) return prep;
    return upload((await prep.json()).data.upload_id, body);
  };
  return { command, upload, update };
}
