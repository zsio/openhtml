# AGENTS.md — OpenHTML Architecture & Agent Contract

## 1. Project Positioning
**OpenHTML** is a self-hosted, zero-CLI Cloudflare Drop / Vercel Drop alternative for instant temporary static web hosting (single `.html`, Vite/React `dist/`, `.tar.gz`, `.zip`) created by humans or AI Coding Agents.
- **Runtime Architecture**: Single Cloudflare Worker full-stack app (`cloudflare.config.ts` + Vite + `@cloudflare/vite-plugin`), combining a **Hono** gateway/RPC backend, **React 19 + TanStack Router + TanStack Query + Tailwind CSS v4** SPA dashboard, **Cloudflare R2** object storage (behind `StorageAdapter`), and **Cloudflare D1** metadata/settings store.

## 2. Intent Routing (Read Before Acting)
1. **Deploy OpenHTML to the user's own Cloudflare account / domain**
   -> Immediately read and execute [`AGENT_DEPLOY.md`](./AGENT_DEPLOY.md) step-by-step.
2. **Publish a static HTML file or frontend directory to an existing OpenHTML instance**
   -> Follow [`skills/openhtml/SKILL.md`](./skills/openhtml/SKILL.md) using `$HOME/.config/openhtml/curlrc`.
3. **Modify, debug, or extend OpenHTML source code**
   -> Strictly respect the Repository Map and Non-Negotiable Invariants below.

## 3. Repository Map & Extension Boundaries
- `cloudflare.config.ts` — Cloudflare Worker config (`cf/config`), bindings (`BUCKET`, `DB`, `ASSETS`), `runWorkerFirst: true`, Cron schedule.
- `vite.config.ts` — Vite + `@cloudflare/vite-plugin` + Tailwind CSS v4 + React build entry.
- `migrations/0001_init.sql` — D1 SQLite schema (`sites`, `devices`, `device_codes`, `settings`).
- `src/shared/` — Shared constants, MIME map, reserved slugs, DTO & RPC types (`constants.ts`, `types.ts`).
- `src/worker/index.ts` — Worker `fetch` (Host-based traffic split) & `scheduled` (expired site GC) entrypoints.
- `src/worker/env.ts` — Minimal Worker `Env` interface (`BUCKET`, `DB`, `ASSETS`, `ADMIN_TOKEN`).
- `src/worker/storage/` — **Object storage abstraction (`adapter.ts`, `r2.ts`, `memory.ts`)**. All site file reads/writes/deletes MUST go through `StorageAdapter` (never couple business routes directly to `R2Bucket`), preserving clean portability for future S3 and Docker adapters.
- `src/worker/db/` — D1 queries, lazy schema bootstrap, and dynamic `settings` loader (`schema.ts`, `settings.ts`).
- `src/worker/auth/` — Multi-credential auth (`Bearer`, `Basic`, `__Host-` cookie), SHA-256 device token hashing, `401` Agent guidance, and POSIX `/auth/setup` pairing script (`crypto.ts`, `middleware.ts`, `setup-script.ts`).
- `src/worker/archive/` — Magic-byte sniffer, streaming Gzip + USTAR/PAX TAR parser, `fflate` ZIP extractor, path traversal filter & single top-level wrapper directory stripper (`sniff.ts`, `tar-stream.ts`, `zip.ts`, `sanitize.ts`).
- `src/worker/routes/` — Preview subdomain server (`preview.ts`), `PUT/DELETE /_deploy` gateway (`deploy.ts`), Hono RPC `/api/*` (`api.ts`), `/auth/setup` & `/llms.txt` (`meta.ts`).
- `src/web/` — Light-only Admin SPA (`router.tsx`, `api-client.ts`, `pages/{LoginPage,DashboardPage,DevicesPage,SettingsPage,ApprovePage}.tsx`).
- `skills/openhtml/SKILL.md` — Global AI Skill installable via `npx skills add <owner>/openhtml -g`.
- `test/` — Vitest unit & integration suites (`tar-stream.test.ts`, `deploy.test.ts`, `auth.test.ts`).

## 4. Non-Negotiable Architecture & Security Invariants
1. **Modern Cloudflare CLI Only**: Always run `cf` (`cf/config` + `cloudflare.config.ts`) under **Node.js LTS** (`pnpm`). Never create `wrangler.toml` / `wrangler.jsonc`, never run `cf` under Bun, and never invoke interactive commands that hang non-TTY terminals.
2. **Preview vs. Admin Asset Isolation**: `assets.runWorkerFirst` MUST remain `true`. Only requests matching the admin host (`<admin_subdomain>.<base_domain>` or bare `localhost`) may fall through to `env.ASSETS.fetch(request)`. Preview subdomains (`<preview_prefix><slug>.<base_domain>` or `<slug>.localhost`) MUST NEVER serve admin SPA assets.
3. **Zero-Bloat Environment Variables**: Do NOT add extra Worker env vars. Keep bindings strictly to `BUCKET`, `DB`, `ASSETS`, and the single secret `ADMIN_TOKEN`. All runtime parameters (`base_domain`, `admin_subdomain`, `preview_prefix`, `default_ttl`, `max_upload_mb`) live in the D1 `settings` table.
4. **Auth, Cookie & CPU Safety**:
   - Admin browser sessions on HTTPS MUST use `__Host-openhtml_session` (`HttpOnly; Secure; SameSite=Lax; Path=/`, no `Domain` attribute) so `p-*` sibling subdomains cannot read or forge cookies (fallback cookie name allowed only on `http://localhost`).
   - D1 `devices` stores only SHA-256 token hashes and short prefix masks, never plaintext tokens.
   - AI Agents and scripts MUST NEVER `cat`, print, or read the contents of `$HOME/.config/openhtml/curlrc` into model context (check existence strictly via `test -f "$HOME/.config/openhtml/curlrc"`).
   - `.tar.gz` / `.tar` uploads MUST be parsed via streaming `DecompressionStream("gzip")` + incremental 512-byte TAR block parsing to stay within the Cloudflare Workers Free 10ms CPU budget.
5. **Minimalist Light UI Only**: Admin SPA strictly uses a clean light palette (`#F8FAFC` canvas, `#FFFFFF` cards, `1px #E2E8F0` borders, crisp slate typography). Do not introduce dark mode toggles, neon gradients, or visual clutter.

## 5. Development & Verification Commands
Every code modification MUST pass all three verification checks before completion:
- Local Dev Server: `pnpm dev`
- Unit & Gateway Tests: `pnpm test`
- Strict TypeScript Check: `pnpm typecheck` (`tsc --noEmit`)
- Production Bundle Build: `pnpm build`
