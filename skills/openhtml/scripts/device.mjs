// Standalone Skill helper. Only curl consumes the private device configuration.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { linkSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { arch, platform } from "node:os";
import { isAbsolute, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const [mode, target, ...extra] = process.argv.slice(2);
const home = process.env.HOME;
const directory = join(home || "", ".config/openhtml");
const config = join(directory, "curlrc");

function stop(message) {
  console.error(message);
  process.exit(1);
}

function validOrigin(value) {
  if (!value) return false;
  try {
    const url = new URL(value);
    if (url.origin !== value) return false;
    if (url.hostname === "localhost") return url.protocol === "http:";
    const labels = url.hostname.split(".");
    return url.protocol === "https:" && !url.port && labels.length >= 3 &&
      /[a-z]/.test(labels.at(-1)) && labels.at(-1) !== "localhost" &&
      labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
  } catch {
    return false;
  }
}

// Fail closed on redirects, malformed replies and transport errors. Never print curl diagnostics,
// response bodies or exception details: a polling response can contain a device credential.
function request(args, input) {
  const protocol = target?.startsWith("http://localhost") ? "=http,https" : "=https";
  const result = spawnSync("curl", [
    "-q", ...args, "--proto", protocol, "--no-location", "--silent", "--max-time", "15",
    "--max-filesize", "65536", "--write-out", "\n%{http_code}\n%{url_effective}",
  ], { input, encoding: "utf8", timeout: 18000, maxBuffer: 131072 });
  // Existing curlrc may enable fail-with-body, which sets exit code 22 for HTTP errors.
  if (result.error || (result.status !== 0 && result.status !== 22)) stop("CONNECTION_FAILED");
  const lines = result.stdout.split("\n");
  const url = lines.pop();
  const status = Number(lines.pop());
  const body = lines.join("\n");
  return { status, url, body };
}

function json(body) {
  try {
    return JSON.parse(body);
  } catch {
    stop("UNEXPECTED_RESPONSE");
  }
}

function verify() {
  const { status, url, body } = request([
    "-K", config, "-H", "Content-Type: application/json", "--data-binary", "@-",
  ], '{"action":"capabilities"}');
  const origin = url?.endsWith("/_deploy") && url.slice(0, -"/_deploy".length);
  if (!validOrigin(origin)) stop("UNEXPECTED_TARGET");
  if (target && target !== origin) stop("OTHER_INSTANCE");
  const reply = json(body);
  if (status === 401 && reply?.contract === 1 && reply.code === "AUTH_REQUIRED")
    stop("AUTH_REQUIRED " + origin);
  if (status !== 200 || reply?.contract !== 1 || reply.action !== "capabilities" ||
      reply.data?.role !== "device" || !Array.isArray(reply.data.actions))
    stop("UNVERIFIED HTTP " + status);
  console.log("PAIRED " + origin);
}

async function pair() {
  const name = "OpenHTML Agent " + randomUUID().slice(0, 6);
  const start = request(["--data-binary", "@-", target + "/api/auth/device/start"],
    new URLSearchParams({ name, system: platform() + " " + arch() }).toString());
  if (start.status !== 200) stop("START_FAILED HTTP " + start.status);
  const { code, secret } = json(start.body);
  if (!/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code) || !/^[a-f0-9]{64}$/.test(secret))
    stop("UNEXPECTED_RESPONSE");
  console.log(target + "/activate", code, name, "(10 min)");
  const deadline = Date.now() + 600000;
  while (Date.now() < deadline) {
    await sleep(3000);
    const { status, body } = request(["--data-binary", "@-", target + "/api/auth/device/poll"],
      "secret=" + secret);
    if (status === 202 && body === "pending") continue;
    if (status === 410) stop("DECLINED_OR_EXPIRED");
    if (status !== 200 || !/^oh_dev_[0-9a-f]{64}$/.test(body)) stop("POLL_FAILED HTTP " + status);

    // Publish the complete file only if the destination is still free.
    const temp = join(directory, ".pair-" + randomUUID());
    writeFileSync(temp, 'url = "' + target + '/_deploy"\nheader = "Authorization: Bearer ' +
      body + '"\nsilent\nshow-error\nfail-with-body\n', { mode: 0o600, flag: "wx" });
    try {
      linkSync(temp, config);
    } finally {
      unlinkSync(temp);
    }
    return verify();
  }
  stop("DECLINED_OR_EXPIRED");
}

async function main() {
  if (!home || !isAbsolute(home) || !["status", "connect"].includes(mode) || extra.length ||
      (target !== undefined && !validOrigin(target)) || (mode === "connect" && !target))
    stop("Usage: node device.mjs status [https://drop.example.com] | connect https://drop.example.com");
  const check = spawnSync("sh", ["-c", 'test -f "$HOME/.config/openhtml/curlrc"']);
  if (check.status === 0) return verify();
  if (check.status !== 1) stop("CHECK_FAILED");
  if (!target) stop("NEED_ADMIN_URL");

  const state = request([target + "/api/auth/state"]);
  if (state.status !== 200) stop("STATE_FAILED HTTP " + state.status);
  const { state: account } = json(state.body);
  if (account === "setup") stop("SETUP " + target + "/login");
  if (account !== "ready") stop("UNEXPECTED_RESPONSE");
  if (mode === "status") stop("NEEDS_PAIRING " + target);
  if (spawnSync("curl", ["-q", "--fail-with-body", "--version"]).status !== 0)
    stop("UPDATE_CURL");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  await pair();
}

main().catch(() => stop("PAIRING_FAILED Check local permissions and the dashboard device list."));
