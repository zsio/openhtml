// cf workers list omits zone routes. Use the installed CLI's authenticated
// GET client until cf exposes both lists as read-only commands.
import { execFileSync } from "node:child_process";
import { readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export async function connect() {
  const root = join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(), "cf");
  const executable = execFileSync("sh", ["-c", "command -v cf"], { encoding: "utf8" }).trim();
  if (realpathSync(executable) !== realpathSync(join(root, "bin", "cf"))) {
    throw new Error("The active cf differs from the global npm installation. Check PATH.");
  }

  // Bundle filenames change between releases. Require named helpers and fail
  // closed if the CLI changes its interface. Never read credentials ourselves.
  async function helper(prefix, name) {
    const dist = join(root, "dist");
    for (const file of readdirSync(dist)) {
      if (!file.startsWith(prefix) || !file.endsWith(".mjs")) continue;
      const module = await import(pathToFileURL(join(dist, file)));
      if (typeof module[name] === "function") return module[name];
    }
    throw new Error(`Installed cf lacks ${name}. Stop deployment and check cf cli search.`);
  }

  const resolveProfile = await helper("oauth-", "resolveProfile");
  const createCommandClient = await helper("auth-", "createCommandClient");
  resolveProfile(process.env.CLOUDFLARE_AUTH_PROFILE);
  const client = await createCommandClient({});

  return async function get(path) {
    let data;
    try {
      const response = await client.fetch(client.baseUrl + path, { method: "GET" }, { timeoutInSeconds: 20 });
      if (!response.ok) throw Object.assign(new Error(), { statusCode: response.status });
      data = await response.json();
    } catch (error) {
      throw new Error(`cf GET ${path} failed (${error.statusCode ?? "client error"}). Check cf auth whoami.`);
    }
    if (data.success !== true || data.result == null) throw new Error(`Incomplete cf response for ${path}`);
    return data;
  };
}

export async function list(get, path, field, key) {
  const items = [];
  let url = path;
  for (let page = 1; page <= 100; page++) {
    const { result, result_info: info } = await get(url);
    const rows = key ? result[key] : result;
    if (!Array.isArray(rows) || rows.some((r) => typeof r?.[field] !== "string" || !r[field]))
      throw new Error(`Invalid list for ${path}`);
    items.push(...rows);
    const next = info?.cursors?.after ?? result.cursor;
    const more = info?.total_pages > page || info?.total_count > items.length;
    if (!next && !more) return items;
    if (!rows.length || (!next && info?.page !== page)) break;
    url = path + (path.includes("?") ? "&" : "?") +
      (next ? "cursor=" + encodeURIComponent(next) : "page=" + (page + 1));
  }
  throw new Error(`Incomplete pagination for ${path}`);
}

export async function routing(get, account, zone) {
  const routes = await list(get, `/zones/${zone}/workers/routes`, "pattern");
  const domains = await list(get, `/accounts/${account}/workers/domains?zone_id=${zone}`, "hostname");
  return {
    routes: routes.map(({ pattern, script }) => ({ pattern, script })),
    domains: domains.map(({ hostname, service }) => ({ hostname, service })),
  };
}
