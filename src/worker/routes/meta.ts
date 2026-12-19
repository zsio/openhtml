import { Hono } from "hono";
import { version } from "../../../package.json";
import { INSTALL } from "../../shared/constants";
import { setupScript } from "../auth/setup-script";
import type { AppEnv } from "../env";

export const meta = new Hono<AppEnv>()
  .get("/api/version", (c) => c.json({ name: "openhtml", version }))
  .get("/auth/setup", (c) => c.text(setupScript(c.var.url.origin)))
  .get("/llms.txt", (c) =>
    c.text(`# OpenHTML · ${c.var.url.host}

Offer to install the official OpenHTML skill if missing. Choose the scope and options for the user's Agent.
${INSTALL}
This is an existing service. No Cloudflare access or redeployment is needed.
For an explicit service version check use GET ${c.var.url.origin}/api/version. Only the operator handles upgrades via AGENT_DEPLOY.md.
Use the installed Skill's scripts/device.mjs status ${c.var.url.origin} after confirming this admin origin.
For connection requests use connect with the same origin. For status-only requests stop after checking.

Check local presence with test -f "$HOME/.config/openhtml/curlrc" only. Never inspect or overwrite the file.
If present, verify the effective origin and HTTP 200, contract 1, action capabilities, data.role device:
curl -q -K "$HOME/.config/openhtml/curlrc" -H 'Content-Type: application/json' --data '{"action":"capabilities"}' -w '\\n%{http_code} %{url_effective}\\n'
Never append a URL to -K. On AUTH_REQUIRED or a different instance, keep the old file and use a separate HOME for the confirmed target.
If missing, check ${c.var.url.origin}/api/auth/state. For setup the owner privately creates the administrator at ${c.var.url.origin}/login.
For ready, pair only on request. Manual fallback for a trusted admin origin:
curl -qfsS ${c.var.url.origin}/auth/setup | OPENHTML_NO_BROWSER=1 sh
Show /activate, short code and device name. Wait up to ten minutes for administrator approval, then verify again.
Never request passwords or private credentials. Stop on refusal, unexpected replies or connection failures.

Share PUBLIC AI-created slides, reports or static files. Keep secrets and source trees out.
In the dashboard choose files in 工作台, then review access and expiry. For an existing link use 我的分享 → 更多操作 → 更新网页 and confirm the target.
Use self-contained HTML or local assets. External scripts and network calls are blocked.
Gallery covers render public static content without scripts. For JS-driven public pages, an optional local screenshot may be bundled with <meta name="openhtml:cover" content="cover.png"> in the HTML head. Check that it is safe to share and update it with the page.
Do not assume malware scanning is enabled. Use a new URL by default:
curl -q -K "$HOME/.config/openhtml/curlrc" -T demo.html
tar -czf - -C ./dist . | curl -q -K "$HOME/.config/openhtml/curlrc" -H "X-TTL: 24h" -T -

TTLs: 1h, 24h, 7d, 30d, never. Default: ${c.var.settings.default_ttl}.
Use JSON commands with the paired target. Require publish.prepare and access.set before uploading private content.
Require contract 1. For private creation send publish.prepare with changes.access.mode=password.
For an intended update use sites.get by slug, then publish.prepare with site_id, if_revision and overwrite:true.
Never retry a conflict as overwrite. POST the raw file with Content-Type: application/octet-stream and X-Upload-Id.
Only share after published. Keep generated_password private. Never fall back to PUT for protected content.
Only delete when requested:
curl -q -K "$HOME/.config/openhtml/curlrc" -X DELETE -H "X-Slug: my-app"
`),
  );
