import { sha256 } from "../src/worker/auth/crypto";
import { gzipSync } from "node:zlib";
import { Miniflare } from "miniflare";
import { build } from "vite";
import { afterAll, beforeAll, expect, test } from "vitest";
import config from "../cloudflare.config";
import { pack } from "../src/web/files";

let runtime: Miniflare;
const worker = config.worker;
const host = "http://localhost:5173";
let sessionHeaders: Record<string, string>;
const upload = (bytes: Uint8Array) =>
  runtime.dispatchFetch(host + "/_deploy", {
    method: "PUT",
    headers: { ...sessionHeaders, "x-slug": "sample" },
    body: bytes,
  });

beforeAll(async () => {
  const output = await build({
    configFile: false,
    logLevel: "error",
    build: {
      write: false,
      lib: { entry: worker.entrypoint, formats: ["es"], fileName: "worker" },
    },
  });
  const bundle = Array.isArray(output) ? output[0] : output;
  if (!bundle || !("output" in bundle)) throw new Error("Worker build failed");
  const entry = bundle.output.find((chunk) => chunk.type === "chunk" && chunk.isEntry);
  if (!entry || entry.type !== "chunk") throw new Error("Missing entry module");
  runtime = new Miniflare({
    cf: false,
    enableDevRegistry: false,
    workers: [
      {
        config: {
          name: "runtime",
          compatibilityDate: worker.compatibilityDate,
          compatibilityFlags: worker.compatibilityFlags,
          manifest: {
            mainModule: "worker.js",
            modulesRoot: process.cwd(),
            modules: {
              "worker.js": { type: "esm", contents: entry.code },
            },
          },
          env: {
            DB: { type: "d1", id: "DB" },
            BUCKET: { type: "r2", name: "BUCKET" },
          },
        },
      },
    ],
  });
  await runtime.dispatchFetch(host + "/api/auth/state");
  const db = await runtime.getD1Database("DB");
  await db
    .prepare("UPDATE administrator SET setup_hash=?,setup_expires_at=?")
    .bind(await sha256("setup"), Date.now() + 60000)
    .run();
  const res = await runtime.dispatchFetch(host + "/api/auth/setup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "owner", password: "workerd-example", code: "setup" }),
  });
  expect(res.status, await res.text()).toBe(200);
  sessionHeaders = { Cookie: res.headers.get("set-cookie")!.split(";")[0]!, Origin: host };
});
afterAll(async () => runtime?.dispose());

test("workerd accepts bsdtar's padded gzip via a real R2 stream and rejects a truncated replacement", async () => {
  const js = "export default 123;\n".repeat(10000);
  const tar = pack([
    { path: "dist/index.html", file: new File(["<h1>首页</h1>"], "index.html") },
    { path: "dist/应用.js", file: new File([js], "应用.js") },
  ]);
  const gzip = gzipSync(new Uint8Array(await tar.arrayBuffer()));
  const padded = new Uint8Array(Math.ceil(gzip.length / 10240) * 10240);
  padded.set(gzip);
  const result = await upload(padded);
  expect(await result.text()).toBe("http://sample.localhost:5173\n");
  expect(await (await runtime.dispatchFetch("http://sample.localhost:5173/应用.js")).text()).toBe(js);
  const command = async (action: string, params: object) =>
    (
      await runtime.dispatchFetch(host + "/_deploy", {
        method: "POST",
        headers: { ...sessionHeaders, "content-type": "application/json" },
        body: JSON.stringify({ action, ...params }),
      })
    ).json() as Promise<{ data: Record<string, string> }>;
  const { data } = await command("sites.get", { slug: "sample" });
  const prep = await command("publish.prepare", {
    site_id: data.site_id,
    if_revision: data.revision,
    overwrite: true,
  });
  const broken = await runtime.dispatchFetch(host + "/_deploy", {
    method: "POST",
    headers: {
      ...sessionHeaders,
      "content-type": "application/octet-stream",
      "x-upload-id": prep.data.upload_id!,
    },
    body: gzip.subarray(0, -5),
  });
  expect(broken.status).toBe(400);
  expect(await (await runtime.dispatchFetch("http://sample.localhost:5173/")).text()).toBe("<h1>首页</h1>");
  expect(worker.assets.runWorkerFirst).toBe(true);
  expect((await runtime.dispatchFetch("http://sample.localhost:5173/mark.svg")).status).toBe(404);
});

test("workerd password preparation and shared link protect assets", async () => {
  const command = async (data: object) =>
    runtime.dispatchFetch(host + "/_deploy", {
      method: "POST",
      headers: { ...sessionHeaders, "content-type": "application/json" },
      body: JSON.stringify(data),
    });
  const prep = await command({
    action: "publish.prepare",
    slug: "private-test",
    changes: { access: { mode: "password" } },
  });
  expect(prep.status).toBe(200);
  const { data } = (await prep.json()) as { data: { upload_id: string; generated_password: string } };
  const response = await runtime.dispatchFetch(host + "/_deploy", {
    method: "POST",
    headers: {
      ...sessionHeaders,
      "content-type": "application/octet-stream",
      "x-upload-id": data.upload_id,
    },
    body: "private sample",
  });
  expect(response.status).toBe(200);
  expect((await runtime.dispatchFetch("http://private-test.localhost:5173/data.json")).status).toBe(401);
  const auth = await runtime.dispatchFetch(host + "/visitor/private-test", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ password: data.generated_password }).toString(),
  });
  expect(auth.status).toBe(200);
});
