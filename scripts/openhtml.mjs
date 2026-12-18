import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { connect } from "./ops/client.mjs";
import { cf, inspect, requireThat, target } from "./ops/cloudflare.mjs";
import { live, manage } from "./ops/manage.mjs";
import { release, stage } from "./ops/release.mjs";

const log = (value) => console.log(JSON.stringify(value, null, 2));
async function main() {
  const { positionals: [action, zone, extra], values } = parseArgs({
    allowPositionals: true, options: { admin: {type: "string"}, prefix: {type: "string"},
      apply: {type: "string"}, "owner-ready": {type: "boolean"}, "allow-patch": {type: "boolean"} },
  });
  requireThat(["status", "setup", "upgrade", "repair", "auto"].includes(action) && extra === undefined &&
    (!values["owner-ready"] || action === "setup") && (action === "auto") === !!values["allow-patch"] &&
    (values.apply === undefined || (["setup", "upgrade", "repair"].includes(action) && /^[a-f0-9]{16}$/.test(values.apply))),
    "Usage: node scripts/openhtml.mjs status|setup|upgrade|repair ZONE [--apply PLAN] or auto ZONE --allow-patch");
  const t = target(zone, values.admin, values.prefix);
  const read = () => live(t);
  if (action === "status") return manage(action, t, {}, { read, release });

  const home = join(homedir(), ".config/openhtml/deployments");
  const file = join(home, t.host + ".json");
  const root = mkdtempSync(join(tmpdir(), "openhtml-"));
  const write = !!values.apply || action === "auto";
  const lock = join(home, t.host + ".lock");
  let locked = false;
  try {
    if (write) {
      mkdirSync(home, {recursive: true, mode: 0o700});
      mkdirSync(lock, {mode: 0o700});
      locked = true;
    }
    const get = await connect();
    let account;
    return await manage(action, t, {apply: values.apply, ownerReady: values["owner-ready"]}, {
      saved: existsSync(file) ? JSON.parse(readFileSync(file)) : undefined,
      save(data) {
        const next = join(lock, "receipt");
        writeFileSync(next, JSON.stringify(data), {mode: 0o600});
        renameSync(next, file);
      },
      inspect: async () => {
        const s = await inspect(get, t);
        requireThat(!account || account === s.account, "Unexpected account change");
        account = s.account;
        return s;
      },
      read, release, log, stage: (pkg, config) => stage(root, pkg, config),
      run: (args) => cf(root, account, args),
    });
  } finally {
    if (locked) rmSync(lock, {recursive: true, force: true});
    rmSync(root, {recursive: true, force: true});
  }
}
main().then(log).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
