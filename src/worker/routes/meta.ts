import { Hono } from "hono";
import { INSTALL } from "../../shared/constants";
import { setupScript } from "../auth/setup-script";
import type { AppEnv } from "../env";

export const meta = new Hono<AppEnv>()
  .get("/auth/setup", (c) => c.text(setupScript(c.var.url.origin)))
  .get("/llms.txt", (c) =>
    c.text(`# OpenHTML · ${c.var.url.host}

Check with test -f "$HOME/.config/openhtml/curlrc" only. Never read or print the file.
Pair on a trusted instance and approve the displayed code in your browser:
curl -fsSL ${c.var.url.origin}/auth/setup | sh

Publish one HTML page, a ZIP or the contents of a static build:
curl -K "$HOME/.config/openhtml/curlrc" -T demo.html
tar -czf - -C ./dist . | curl -K "$HOME/.config/openhtml/curlrc" -H "X-Slug: my-app" -H "X-TTL: 24h" -T -

TTLs: 1h, 24h, 7d, 30d, never. Default: ${c.var.settings.default_ttl}.
Return the preview URL to the user. Only delete when requested:
curl -K "$HOME/.config/openhtml/curlrc" -X DELETE -H "X-Slug: my-app"

Install the global skill (replace <owner> with the GitHub owner of this checkout):
${INSTALL}
`),
  );
