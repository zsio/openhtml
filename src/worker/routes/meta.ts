import { Hono } from "hono";
import { INSTALL } from "../../shared/constants";
import { setupScript } from "../auth/setup-script";
import type { AppEnv } from "../env";

export const meta = new Hono<AppEnv>()
  .get("/auth/setup", (c) => c.text(setupScript(c.var.url.origin)))
  .get("/llms.txt", (c) =>
    c.text(`# OpenHTML · ${c.var.url.host}

Check with test -f "$HOME/.config/openhtml/curlrc" only. Never read or print the file.
For terminal pairing, give the user the /activate link and short code. Never request passwords or private credentials.
curl -fsSL ${c.var.url.origin}/auth/setup | OPENHTML_NO_BROWSER=1 sh

Share PUBLIC AI-created slides, reports or static files. Keep secrets and source trees out.
Use self-contained HTML or local assets. External scripts and network calls are blocked.
Do not assume malware scanning is enabled. Use a new URL by default:
curl -K "$HOME/.config/openhtml/curlrc" -T demo.html
tar -czf - -C ./dist . | curl -K "$HOME/.config/openhtml/curlrc" -H "X-TTL: 24h" -T -

TTLs: 1h, 24h, 7d, 30d, never. Default: ${c.var.settings.default_ttl}.
Use JSON commands with the paired target. Check capabilities before uploading private content:
curl -q -K "$HOME/.config/openhtml/curlrc" -H 'Content-Type: application/json' --data '{"action":"capabilities"}'
Require contract 1. For private creation send publish.prepare with changes.access.mode=password.
For an intended update use sites.get by slug, then publish.prepare with site_id, if_revision and overwrite:true.
Never retry a conflict as overwrite. POST the raw file with Content-Type: application/octet-stream and X-Upload-Id.
Only share after published. Keep generated_password private. Never fall back to PUT for protected content.
Only delete when requested:
curl -K "$HOME/.config/openhtml/curlrc" -X DELETE -H "X-Slug: my-app"

Install the official OpenHTML skill:
${INSTALL}
`),
  );
