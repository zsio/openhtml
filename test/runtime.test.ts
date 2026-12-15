import { gzipSync } from "node:zlib";
import { Miniflare } from "miniflare";
import { build } from "vite";
import { afterAll, beforeAll, expect, test } from "vitest";
import config from "../cloudflare.config";
import { pack } from "../src/web/files";

let runtime: Miniflare;
const worker = config.worker;
const host = "http://localhost:5173";
const upload = (bytes: Uint8Array) =>
  runtime.dispatchFetch(host + "/_deploy", {
    method: "PUT",
    headers: { authorization: "Bearer smoke", "x-slug": "sample" },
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
            ADMIN_TOKEN: { type: "text", value: "smoke" },
          },
        },
      },
    ],
  });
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
  const broken = await upload(gzip.subarray(0, -5));
  expect(broken.status).toBe(400);
  expect(await (await runtime.dispatchFetch("http://sample.localhost:5173/")).text()).toBe("<h1>首页</h1>");
  expect(worker.assets.runWorkerFirst).toBe(true);
  expect((await runtime.dispatchFetch("http://sample.localhost:5173/mark.svg")).status).toBe(404);
});
