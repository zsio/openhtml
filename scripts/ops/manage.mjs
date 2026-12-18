import { initialize, requireThat, verifyDatabase } from "./cloudflare.mjs";
import { compare, schema, sha, version } from "./release.mjs";

// The last pre-release personal build has migrations 0001 through 0003.
const legacySchema = "e46c345ee62a20496fe97aed5ec563a6de372cdadd2fa062e0f19297b7f4daaf";

export async function live(t) {
  const read = (path) => fetch("https://" + t.host + path, {
    redirect: "error", signal: AbortSignal.timeout(15000), cache: "no-store",
  });
  const auth = await read("/api/auth/state");
  requireThat(auth.ok, "Check DNS, TLS and the admin URL");
  const {state} = await auth.json();
  requireThat(["ready", "setup"].includes(state), "Unexpected administrator state");
  const info = await read("/api/version");
  if (info.status === 404 && (await info.json()).error === "未知接口") return { state, tag: null };
  requireThat(info.ok, "Cannot verify service version");
  const {name, version: number} = await info.json();
  requireThat(name === "openhtml", "Unexpected service");
  version("v" + number);
  return { state, tag: "v" + number };
}

export function status(current, latest) {
  const diff = current.tag && compare(latest, current.tag);
  return { ...current, latest, update: !current.tag ? "legacy" : diff > 0 ? "available" : diff < 0 ? "ahead" : "current" };
}

function sameStorage(a, b) {
  return ["account", "zoneId", "db", "bucket"].every((key) => a[key] === b[key]);
}

function stable(a, b) {
  return sameStorage(a, b) && a.deployed === b.deployed && a.cron === b.cron &&
    String(a.missingRoutes) === String(b.missingRoutes) && String(a.missingDns) === String(b.missingDns);
}

// Keep policy independent of subprocesses. Every decision is based on a fresh
// authenticated inventory, never on the mere presence of a local config file.
export async function manage(action, t, options, io) {
  const { read, inspect, release, save, run, stage, log } = io;
  if (action === "status") return status(await read(), (await release()).tag);
  const setup = action === "setup";
  const repair = action === "repair";
  const auto = action === "auto";
  const saved = io.saved;
  const s = await inspect();
  if (saved) requireThat(sameStorage(saved, s) && saved.host === t.host && saved.prefix === t.prefix,
    "Resource identity changed since the last operation. Check this installation.");
  if (saved) requireThat(saved.schema === schema, "New migration detected. Review docs/UPGRADE.md.");
  const missing = s.missingDns.length || s.missingRoutes.length;
  const tracked = !!s.deployed && saved?.deployed === s.deployed;
  let current;
  if (!s.deployed) {
    requireThat(setup && !saved?.deployed, "Missing Worker. Review the previous deployment before recovery.");
    requireThat(!s.db && !s.bucket || saved, "Existing storage without a verified installation. Never adopt by name.");
  } else if (setup) {
    if (!missing) return { result: "EXISTING", ...await read(), host: t.host };
    requireThat(tracked && saved.pendingSetup, "Incomplete existing instance. Inspect with repair.");
    if (!options.ownerReady) return {result: "OWNER_REQUIRED", host: t.host, tag: saved.tag};
    verifyDatabase(run, s.db, t, false);
  } else {
    requireThat(!missing || repair && tracked, "Check missing routes or DNS with repair on the original deployment machine.");
    verifyDatabase(run, s.db, t, true);
    current = missing ? {state: "ready", tag: saved.tag} : await read();
    requireThat(current.state === "ready", "The owner must finish initialization first");
    if (repair) requireThat(current.tag && tracked && saved.tag === current.tag,
      "Repair needs the original deployment receipt and matching release.");
    if (auto) requireThat(tracked && current.tag && saved.tag === current.tag && saved.cron === s.cron,
      "Automatic updates require an unchanged, managed deployment.");
  }

  const rel = await release(repair ? current.tag : s.deployed && setup ? saved.tag : undefined);
  if (current?.tag && !repair) {
    const diff = compare(rel.tag, current.tag);
    if (diff === 0) return { result: "CURRENT", tag: current.tag };
    requireThat(diff > 0, "Refusing to downgrade");
  }
  if (repair && !missing) return {result: "HEALTHY", tag: current.tag};
  if (s.deployed && (setup || repair)) requireThat(saved.digest === rel.digest, "Release asset changed");
  if (current && !current.tag) requireThat(schema === legacySchema, "Legacy instance requires manual migration");
  if (current?.tag && (!tracked || saved.tag !== current.tag)) {
    // A newer installer checkout must also be compatible with the source version.
    await (await release(current.tag)).load();
  }
  const pkg = await rel.load();
  if (saved) requireThat(saved.runtime === pkg.runtime, "Runtime configuration changed. Review before upgrading.");
  if (auto) {
    const [major, minor] = version(current.tag);
    const [nextMajor, nextMinor] = version(rel.tag);
    requireThat(major === nextMajor && minor === nextMinor && pkg.compatiblePatch === true,
      "Update needs operator review. No automatic changes.");
  }
  const plan = sha(JSON.stringify([action, t, s, rel.tag, rel.digest, !!options.ownerReady])).slice(0, 16);
  const deploy = !s.deployed || !setup && (!repair || s.missingRoutes.length > 0);
  const preview = {
    plan, action, ...t, ...s, tag: rel.tag, from: current?.tag ?? null,
    create: [!s.db && "openhtml-db", !s.bucket && "openhtml-sites"].filter(Boolean),
    publish: !!(deploy && (!setup || options.ownerReady)),
  };
  if (!options.apply && !auto) return preview;
  requireThat(auto || options.apply === plan, "Plan changed. Review the new preview first.");
  requireThat(stable(s, await inspect()), "Remote state changed. Recheck before applying.");
  const identity = () => ({account: s.account, zoneId: s.zoneId, db: s.db, bucket: s.bucket,
    host: t.host, prefix: t.prefix, cron: s.cron, tag: rel.tag, digest: rel.digest, schema, runtime: pkg.runtime});
  if (!s.deployed) {
    if (!s.db) {
      const db = run(["d1", "create", "--name", "openhtml-db"]);
      requireThat(db?.name === "openhtml-db" && db.uuid, "Verify the newly created D1 database");
      s.db = db.uuid;
      save(identity());
    }
    if (!s.bucket) {
      const bucket = run(["r2", "buckets", "create", "--name", "openhtml-sites"]);
      requireThat(bucket?.name === "openhtml-sites" && bucket.creation_date, "Verify the newly created R2 bucket");
      s.bucket = bucket.creation_date;
      save(identity());
    }
    requireThat(stable(s, await inspect()), "Recheck newly created storage before initialization");
    if (!saved?.initialized) initialize(run, s.db, t);
    else verifyDatabase(run, s.db, t, false);
    save({...identity(), initialized: true});
  }
  if (deploy) {
    stage(pkg, { ...s, ...t });
    const args = ["deploy", "--prebuilt", "--no-provision", "--tag", rel.tag];
    run([...args, "--dry-run"]);
    if (setup && !options.ownerReady) return {result: "OWNER_REQUIRED", host: t.host, tag: rel.tag};
    requireThat(stable(s, await inspect()), "Remote state changed before deploy");
    verifyDatabase(run, s.db, t, !setup);
    log({previous: s.deployed, target: rel.tag, host: t.host});
    run(args);
    const after = await inspect();
    requireThat(sameStorage(s, after) && after.deployed && after.deployed !== s.deployed &&
      !after.missingRoutes.length && after.cron === s.cron, "Inspect the uploaded Worker and routes before continuing");
    Object.assign(s, after);
    if (setup) save({ ...identity(), deployed: s.deployed, pendingSetup: true });
  }
  if (setup || repair) {
    if (setup) log({login: "https://" + t.host + "/login", action: "OWNER_CLAIM_NOW"});
    for (const name of [...s.missingDns]) {
      const check = await inspect();
      requireThat(stable(s, check) && !check.missingRoutes.length, "DNS or Worker changed. Stop and recheck.");
      run(["dns", "records", "create", "--zone", s.zoneId, "--body",
        JSON.stringify({type: "AAAA", name, content: "100::", proxied: true, ttl: 1})]);
      s.missingDns = s.missingDns.filter((h) => h !== name);
    }
  }
  const final = await inspect();
  requireThat(stable(s, final) && !final.missingRoutes.length && !final.missingDns.length, "Verify final routing");
  const result = await read();
  requireThat(result.tag === rel.tag && result.state === (setup ? "setup" : "ready"),
    "Unexpected owner or release after deployment. Stop and verify ownership and the active version.");
  save({ ...identity(), deployed: s.deployed, previous: preview.deployed });
  return { result: setup ? "CREATE_OWNER" : "VERIFIED", host: t.host, ...result };
}
