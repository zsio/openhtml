import { randomBytes, createHash, randomUUID } from "node:crypto";
import { chmod, link, mkdir, unlink, writeFile } from "node:fs/promises";
import { hostname, homedir, type, arch } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const [host, database] = process.argv.slice(2);
if (
  !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host ?? "") ||
  !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(database ?? "")
) {
  throw new Error("Usage: node scripts/bootstrap-device.mjs <admin-host> <D1-UUID>");
}
const dir = join(homedir(), ".config", "openhtml");
const target = join(dir, "curlrc");
const id = randomUUID();
const temp = join(dir, "." + id);
const token = "oh_dev_" + randomBytes(32).toString("hex");
const hash = createHash("sha256").update(token).digest("hex");
const help = spawnSync("curl", ["-q", "--help", "all"], { encoding: "utf8" });
if (help.status !== 0) throw new Error("curl --help all failed");
const options = [
  `url = "https://${host}/_deploy"`,
  `header = "Authorization: Bearer ${token}"`,
  "silent",
  "show-error",
];
if (help.stdout.includes("--fail-with-body")) options.push("fail-with-body");
const sql =
  "INSERT INTO devices (id,name,system,token_hash,token_prefix,created_at) VALUES (?,?,?,?,?,unixepoch()*1000)";
const params = [id, hostname().slice(0, 80), type() + " " + arch(), hash, token.slice(0, 13) + "…"];
const query = (sql, params) =>
  spawnSync("pnpm", ["exec", "cf", "d1", "query", database, "--body", JSON.stringify({ sql, params })], {
    stdio: ["ignore", "ignore", "inherit"],
  }).status === 0;

await mkdir(dir, { mode: 0o700, recursive: true });
await writeFile(temp, options.join("\n") + "\n", { mode: 0o600, flag: "wx" });
try {
  await chmod(temp, 0o600);
  if (!query(sql, params)) throw new Error("Could not register device in D1");
  try {
    await link(temp, target); // exclusive creation, never overwrite an existing pairing
  } catch (error) {
    if (!query("DELETE FROM devices WHERE id=?", [id])) console.error("Revoke unused device", id);
    throw error;
  }
} finally {
  await unlink(temp);
}
console.log("OpenHTML device registered for", host);
