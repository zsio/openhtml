import { afterAll, beforeAll, beforeEach } from "vitest";
import { Miniflare } from "miniflare";
import { createApp } from "../src/worker";
import type { Env } from "../src/worker/env";
import { MemoryStorage } from "../src/worker/storage/memory";
import { sha256 } from "../src/worker/auth/crypto";
import { loadSettings } from "../src/worker/db/settings";

export const origin = "https://drop.example.com";
export const admin = "admin-test-only";
export const bearer = (token = admin) => ({ Authorization: "Bearer " + token });
export const json = (body: object): RequestInit => ({
  headers: { ...bearer(), "content-type": "application/json" },
  body: JSON.stringify(body),
});

export function fixture() {
  const storage = new MemoryStorage();
  const app = createApp(() => storage);
  let mf: Miniflare;
  let env: Env;
  const jobs: Promise<unknown>[] = [];
  async function drain() {
    await Promise.all(jobs.splice(0));
  }
  const db = () => env.DB;
  beforeAll(async () => {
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
      ADMIN_TOKEN: admin,
      ASSETS: { fetch: async () => new Response("ADMIN_ASSETS") },
    };
    await loadSettings(env.DB);
  });
  beforeEach(async () => {
    await drain();
    storage.objects.clear();
    await env.DB.batch([
      ...["devices", "device_codes", "sites", "garbage"].map((name) => env.DB.prepare("DELETE FROM " + name)),
      env.DB.prepare("UPDATE settings SET value='example.com' WHERE key='base_domain'"),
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
  return { storage, db, request, device, drain };
}
