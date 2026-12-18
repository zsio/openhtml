import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";

export const sha = (data) => createHash("sha256").update(data).digest("hex");
const sql = new URL("../../migrations/", import.meta.url);
export const migrations = readdirSync(sql).filter((name) => name.endsWith(".sql")).sort()
  .map((name) => readFileSync(new URL(name, sql), "utf8").replaceAll("\r\n", "\n"));
export const schema = sha(JSON.stringify(migrations));
const stable = /^v(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
const base = "https://api.github.com/repos/zsio/openhtml/releases";
const maxSize = 8 * 1024 * 1024;
const output = ".cloudflare/output/v1";
const worker = "workers/default";
const asset = /^(?:bundle\/index\.js|assets\/(?:index\.html|mark\.svg|assets\/[\w-]+\.(?:js|css)))$/;
const config = {
  name: "openhtml", compatibilityDate: "2026-12-01", compatibilityFlags: ["no_strict_compression_checks"],
  assets: { notFoundHandling: "single-page-application", runWorkerFirst: true },
  triggers: [{ type: "scheduled", schedule: "17 * * * *" }], workersDev: false,
  env: { BUCKET: { type: "r2", name: "openhtml-sites" }, DB: { type: "d1", name: "openhtml-db" },
    ASSETS: { type: "assets" } },
  manifest: { type: "partial", mainModule: "index.js", modules: {} },
};

export function version(tag) {
  if (typeof tag !== "string" || !stable.test(tag)) throw new Error("Expected a stable vX.Y.Z release");
  return tag.slice(1).split(".").map(Number);
}

export function compare(a, b) {
  const prev = version(b);
  return version(a).map((n, i) => n - prev[i]).find(Boolean) ?? 0;
}

function validate(pkg, tag) {
  version(tag);
  if (pkg.format !== 1 || pkg.tag !== tag || pkg.schema !== schema || pkg.runtime !== sha(JSON.stringify(config)))
    throw new Error("Installer, runtime or migrations changed. Review docs/UPGRADE.md before continuing.");
  const files = Object.keys(pkg.files);
  if (!files.includes("bundle/index.js") || !files.includes("assets/index.html") ||
      !files.some((name) => name.startsWith("assets/assets/") && name.endsWith(".js")) ||
      files.some((name) => !asset.test(name) || typeof pkg.files[name] !== "string" || !pkg.files[name]))
    throw new Error("Unexpected build files");
  return pkg;
}

// Never distribute an operator's account, resource IDs, routes or local CLI files.
export function pack(root, tag, compatiblePatch) {
  const dir = join(root, output);
  const meta = JSON.parse(readFileSync(join(dir, "config.json")));
  const folder = join(dir, worker);
  const built = JSON.parse(readFileSync(join(folder, "worker.config.json")));
  if (meta.settings || meta.buildContext?.mode !== "production" || meta.buildContext?.isPreview !== false ||
      !isDeepStrictEqual(config, built)) throw new Error("Build from a clean, unconfigured production template");
  const files = {};
  for (const path of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (path.isDirectory()) continue;
    const name = join(path.parentPath, path.name).slice(folder.length + 1);
    if (!path.isFile() || (name !== "worker.config.json" && !asset.test(name))) throw new Error("Unexpected build file");
    if (name !== "worker.config.json") files[name] = readFileSync(join(folder, name), "base64");
  }
  const pkg = validate({ format: 1, tag, schema, runtime: sha(JSON.stringify(config)),
    compatiblePatch, producer: meta.producer, files }, tag);
  const code = Buffer.from(files["bundle/index.js"], "base64").toString();
  if (!code.includes('"/api/version"') || !code.includes('var version = "' + tag.slice(1) + '";'))
    throw new Error("Rebuild the Worker with the requested version before packing");
  if (compatiblePatch && version(tag)[2] === 0) throw new Error("Not a patch release");
  const data = gzipSync(JSON.stringify(pkg), { level: 9 });
  if (data.length > maxSize) throw new Error("Release exceeds size limit");
  return data;
}

export function unpack(data, tag, digest) {
  if (data.length > maxSize || digest !== "sha256:" + sha(data)) throw new Error("Release digest mismatch");
  return validate(JSON.parse(gunzipSync(data, { maxOutputLength: maxSize * 4 })), tag);
}

async function download(url, limit, redirect) {
  const response = await fetch(url, { redirect, signal: AbortSignal.timeout(45000) });
  if (!response.ok || !response.url.startsWith("https://")) throw new Error(`GitHub release unavailable (HTTP ${response.status})`);
  const chunks = [];
  let bytes = 0;
  for await (const part of response.body) {
    bytes += part.length;
    if (bytes > limit) throw new Error("GitHub response exceeds size limit");
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}

export async function release(tag) {
  if (tag) version(tag);
  const data = JSON.parse(await download(base + (tag ? "/tags/" + tag : "/latest"), 512 * 1024, "error"));
  version(data.tag_name);
  if (data.draft !== false || data.prerelease !== false || (tag && data.tag_name !== tag))
    throw new Error("Not the requested stable release");
  tag = data.tag_name;
  const name = `openhtml-${tag}.json.gz`;
  const file = data.assets.find((item) => item.name === name);
  const url = `https://github.com/zsio/openhtml/releases/download/${tag}/${name}`;
  if (file?.browser_download_url !== url || !/^sha256:[a-f0-9]{64}$/.test(file.digest) ||
      file.state !== "uploaded" || file.size > maxSize) throw new Error("Missing verified OpenHTML release asset");
  return { tag, digest: file.digest, load: async () => unpack(await download(url, maxSize, "follow"), tag, file.digest) };
}

export function stage(root, pkg, target) {
  const { account, db, host, zone, cron } = target;
  const dir = join(root, output);
  const folder = join(dir, worker);
  const instance = structuredClone(config);
  instance.env.DB.id = db;
  if (!cron) instance.triggers = [];
  instance.triggers.unshift(...[host, "*." + zone].map((name) => ({ type: "fetch", pattern: name + "/*", zone })));
  validate(pkg, pkg.tag);
  for (const [name, data] of Object.entries(pkg.files)) {
    const path = join(folder, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.from(data, "base64"), { flag: "wx" });
  }
  writeFileSync(join(folder, "worker.config.json"), JSON.stringify(instance));
  writeFileSync(join(dir, "config.json"), JSON.stringify({ producer: pkg.producer, settings: { accountId: account },
    buildContext: { isPreview: false, mode: "production" } }));
}
