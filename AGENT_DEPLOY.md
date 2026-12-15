# AGENT_DEPLOY.md — Automated Cloudflare Deployment SOP (for AI Agents)

> **Target Reader**: Local AI Coding Agents (Claude Code, Codex, Gemini CLI, Cursor, etc.) assisting a user to deploy OpenHTML to their own Cloudflare account.
> **Strict Rules**:
> 1. Always use the modern **`cf` CLI** (`cf 1.1+`) under **Node.js LTS** (`pnpm`). Never use `wrangler` or `wrangler.toml`, and never run `cf` via Bun.
> 2. Never run interactive commands that hang a non-TTY terminal without informing the user first.
> 3. Never read or print existing plaintext tokens from `$HOME/.config/openhtml/curlrc` into conversation context.

---

## Step 1: Environment & `cf` CLI Check

1. Verify Node.js LTS (`>=22`), `pnpm`, and project dependencies:
   ```bash
   node -v && pnpm -v
   pnpm install
   ```
2. Verify the `cf` CLI is available (either globally or via `pnpm exec cf`):
   ```bash
   pnpm exec cf --version
   ```
   *(Optional: if the user wants `cf` globally available, suggest `pnpm add --global cf`.)*
3. Check Cloudflare login state:
   ```bash
   pnpm exec cf auth whoami
   ```
   - If not authenticated, inform the user that a browser window will open and run `pnpm exec cf auth login`, then re-verify `pnpm exec cf auth whoami`.

---

## Step 2: Auto-Discover Cloudflare Zones & Confirm Domain

1. List all active domains (Zones) in the user's Cloudflare account:
   ```bash
   pnpm exec cf zones list
   ```
2. Present the discovered domains as clear options and ask the user to confirm:
   - **`base_domain`**: Which domain to host OpenHTML on (e.g. `example.com`).
   - **`admin_subdomain`**: Admin & deploy gateway subdomain (default: `drop`, yielding `drop.example.com`).
   - **`preview_prefix`**: Prefix for temporary preview subdomains (default: `p-`, yielding `p-<slug>.example.com`; or empty `""` for `<slug>.example.com`).

---

## Step 3: Account Resources & DNS Conflict Pre-flight Check

1. **Check R2 availability**:
   ```bash
   pnpm exec cf r2 buckets list
   ```
   - If the API returns an R2-not-enabled error, ask the user to enable R2 once in the Cloudflare Dashboard (`R2 Object Storage -> Get Started`) and confirm when ready.
2. **Check existing DNS records on the selected zone** to ensure neither `<admin_subdomain>` (e.g. `drop`) nor wildcard `*` conflicts with existing production records:
   ```bash
   pnpm exec cf dns records list --zone <base_domain>
   ```
   - Inspect whether `<admin_subdomain>.<base_domain>` or `*.<base_domain>` already exists.
   - If a conflicting record exists (especially wildcard `*`), **STOP and warn the user** before modifying DNS. Ask whether to use a dedicated subdomain zone or proceed if `preview_prefix` routes alone are desired.

---

## Step 4: Provision R2 + D1, Initialize Schema & Deploy Worker

1. **Create R2 bucket** (`openhtml-sites`, or reuse if already created for OpenHTML):
   ```bash
   pnpm exec cf r2 buckets create --name openhtml-sites
   ```
2. **Create D1 database** (`openhtml-db`):
   ```bash
   pnpm exec cf d1 create --name openhtml-db
   ```
   Record the returned UUID (`database_id`).
3. **Update `cloudflare.config.ts`** with the real `database_id` and custom Worker routes for `<admin_subdomain>.<base_domain>/*` and `*.<base_domain>/*`:
   ```ts
   routes: [
     { pattern: "<admin_subdomain>.<base_domain>/*", zone_name: "<base_domain>" },
     { pattern: "*.<base_domain>/*", zone_name: "<base_domain>" },
   ],
   ```
4. **Apply D1 schema migration & seed initial `settings`**:
   ```bash
   pnpm exec cf d1 migrations apply openhtml-db
   pnpm exec cf d1 query <database_id> --sql "INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('base_domain', '<base_domain>', unixepoch()*1000), ('admin_subdomain', '<admin_subdomain>', unixepoch()*1000), ('preview_prefix', '<preview_prefix>', unixepoch()*1000);"
   ```
5. **Build and deploy the Worker**:
   ```bash
   pnpm build
   pnpm exec cf deploy
   ```
   - **Free Plan Cron Quota Fallback**: If `cf deploy` fails because the user's Cloudflare Free account already uses all 5 Cron Triggers, remove the `triggers: { crons: [...] }` block from `cloudflare.config.ts` and re-run `pnpm exec cf deploy`. OpenHTML's lazy expiration (`410 Gone` + `ctx.waitUntil()` cleanup on access) guarantees expired sites remain isolated and cleaned up without Cron.

---

## Step 5: Generate `ADMIN_TOKEN` Secret & Configure Proxied DNS

1. Generate a high-entropy `ADMIN_TOKEN` locally and upload it to the Worker secret binding:
   ```bash
   ADMIN_TOKEN="oh_admin_$(openssl rand -hex 24)"
   printf "%s" "$ADMIN_TOKEN" | pnpm exec cf workers secrets put ADMIN_TOKEN
   echo "Your OpenHTML Web Admin Token: $ADMIN_TOKEN"
   ```
   *(Check `pnpm exec cf workers secrets --help` if positional worker name is required in your `cf` version, e.g. `--script openhtml`.)*
   **Important**: Print `$ADMIN_TOKEN` once clearly for the user so they can log in at `https://<admin_subdomain>.<base_domain>/login`.
2. Create Proxied (orange-cloud) originless `AAAA 100::` DNS records for `<admin_subdomain>` and `*` (only if confirmed non-conflicting in Step 3):
   ```bash
   pnpm exec cf dns records create --zone <base_domain> --body '{"type":"AAAA","name":"<admin_subdomain>","content":"100::","proxied":true,"ttl":1}'
   pnpm exec cf dns records create --zone <base_domain> --body '{"type":"AAAA","name":"*","content":"100::","proxied":true,"ttl":1}'
   ```

---

## Step 6: First-Machine Zero-Pairing Bootstrap, Global Skill & Smoke Test

1. **Bootstrap `$HOME/.config/openhtml/curlrc`** on this machine without manual browser pairing by minting a dedicated device token directly into D1 (storing ONLY its SHA-256 hash in D1 and writing the token directly into `$HOME/.config/openhtml/curlrc` with `chmod 600`, without echoing the device token to stdout):
   ```bash
   mkdir -p "$HOME/.config/openhtml"
   umask 077
   DEV_TOKEN="oh_dev_$(openssl rand -hex 24)"
   TOKEN_PREFIX="$(printf "%s" "$DEV_TOKEN" | cut -c1-11)..."
   TOKEN_HASH="$(printf "%s" "$DEV_TOKEN" | shasum -a 256 | awk '{print $1}')"
   DEV_ID="dev_$(openssl rand -hex 8)"
   HOST_NAME="$(hostname)"

   pnpm exec cf d1 query <database_id> --sql "INSERT INTO devices (id, name, token_hash, token_prefix, created_at, last_used_at) VALUES ('${DEV_ID}', '${HOST_NAME}', '${TOKEN_HASH}', '${TOKEN_PREFIX}', unixepoch()*1000, unixepoch()*1000);"

   FAIL_OPT=""
   if curl --help all 2>/dev/null | grep -q -- "--fail-with-body"; then
     FAIL_OPT="fail-with-body"
   fi

   cat > "$HOME/.config/openhtml/curlrc" <<EOF
   url = "https://<admin_subdomain>.<base_domain>/_deploy"
   header = "Authorization: Bearer ${DEV_TOKEN}"
   silent
   show-error
   ${FAIL_OPT}
   EOF
   chmod 600 "$HOME/.config/openhtml/curlrc"
   unset DEV_TOKEN
   ```
2. **Install the Global AI Skill** (ask user confirmation, then install to `~/.agents/skills/openhtml`):
   ```bash
   mkdir -p "$HOME/.agents/skills/openhtml"
   cp skills/openhtml/SKILL.md "$HOME/.agents/skills/openhtml/SKILL.md"
   ```
   *(Or via `npx skills add ./skills/openhtml -g` when `skills` CLI is available.)*
3. **End-to-End Smoke Test**:
   ```bash
   printf '<!doctype html><meta charset="utf-8"><title>OpenHTML Ready</title><h1>OpenHTML 部署成功</h1>' \
     | curl -K "$HOME/.config/openhtml/curlrc" -H "X-TTL: 1h" -T -
   ```
   Report the returned preview URL and the Admin Dashboard URL (`https://<admin_subdomain>.<base_domain>`) to the user.
