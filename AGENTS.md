# AGENTS.md — OpenHTML

## 1. Project positioning

OpenHTML helps non-developers share AI-created HTML slides, reports, dashboards and lessons through a link.
An operator provisions the self-hosted service once. Creators typically ask an agent to publish or use the dashboard directly.
Recipients should be able to open the link in a browser without an account or development tools.
One Cloudflare Worker serves a Hono gateway and RPC API, a React 19 + TanStack Router/Query SPA, R2 objects and D1 metadata.
Publishing an HTML page, static build, ZIP, TAR or gzip TAR requires only curl and optionally tar.

### Product decisions for future work

Read [the task plan](docs/ROADMAP.md) for dependencies and [the command guide](docs/COMMANDS.md) for shipped interfaces. [T01](docs/T01-API.md) records design proposals and test cases.
[The usage and development guide](docs/GUIDE.md) and the running service define available behavior. Never advertise planned flags or protection as shipped.

- Give every user operation a dashboard path and a documented curl path with equivalent authorization, results and errors.
  Share server-side rules. Keep device privileges scoped. Update the publishing skill and served `/llms.txt` with each contract change.
- A requested name alone never authorizes replacement. All PUT aliases are create-only. Updates require publish.prepare, site_id, if_revision and overwrite=true. Never retry a conflict as an overwrite.
- Preserve explicit overwrite confirmation, configurable retention (default three versions) and global cache defaults with site overrides.
- Previews default to public. Never publish confidential material under the assumption that admin login protects readers.
  Visitor authentication must cover all resources before storage reads, fallback and cache validation.
- Treat uploads as untrusted static content. Never run uploaded code on the server. Bound actual input, extracted bytes,
  file count and individual file size. Distinguish validation from malware scanning. Keep unpublished versions private.
- Use plain language for creators. Keep advanced settings out of the basic share flow and check real presentations on mobile.

## 2. Intent routing

For the README setup request, start with [AGENT_DEPLOY.md](AGENT_DEPLOY.md).
Deployment requires no preinstalled Skill. Step 6 covers user-wide installation for the current Agent once the platform is ready. Verify the installed files and preserve custom copies.
If they only want installation, stop there. Otherwise check for an existing service before suggesting a new one.
Guide the owner one action at a time. Never collect passwords or payment information.

1. Install, check, upgrade or repair the **OpenHTML service** into the user's Cloudflare account or domain.
   Read [AGENT_DEPLOY.md](./AGENT_DEPLOY.md) immediately and follow its six steps in order.
   For maintenance follow [docs/UPGRADE.md](docs/UPGRADE.md). Version checks need no cf. Keep the open-source service single-admin.
   Reuse the deployment agent's cf authentication. Never store Cloudflare credentials in OpenHTML.
   Use the CLI only. Follow Step 3 for missing cf commands.
   Never fall back to dashboard automation. Stop on incomplete checks or missing permissions.
   Check zone ownership, DNS, certificates, Worker routes and custom domains before any remote writes.
2. Connect an Agent or publish a **static page or build** to an existing OpenHTML service.
   Never require cf, Cloudflare access or the server bootstrap script for ordinary use.
   Follow [skills/openhtml/SKILL.md](./skills/openhtml/SKILL.md) and pass the private config to curl.
   Check local presence only with `test -f "$HOME/.config/openhtml/curlrc"`. Verify authentication and the intended origin with the Skill’s capabilities probe before uploading.
   Use the build output, keep source trees and secrets out of public previews.
3. Modify, debug or extend this checkout.
   Read the relevant task in [docs/ROADMAP.md](docs/ROADMAP.md). Follow the boundaries and invariants below. Run the complete local verification suite for code changes.
   A source change or a local test does not authorize a production deployment.

## 3. Repository map and extension boundaries

### Project and data

- `package.json`, `pnpm-lock.yaml` and `.node-version` pin the toolchain and define the project commands.
- `cloudflare.config.ts` uses `@cloudflare/config/public` for the Worker, bindings, asset handling and scheduled trigger.
- `vite.config.ts` registers React, Tailwind v4 and `@cloudflare/vite-plugin`.
- `vitest.config.ts` keeps tests separate from the dev server. `tsconfig.json` enables strict checking.
- `migrations/0001_init.sql` creates `sites`, `devices`, `device_codes`, `settings` and `garbage`.
- `src/shared/constants.ts` owns TTL options, DNS limits, reserved names, MIME and UTF-8 policy.
- `migrations/0002_versions.sql` adds profiles, immutable version history, policies, upload intents, visits and attempt counters. See [upgrade notes](docs/UPGRADE.md).
- `src/shared/types.ts` carries the public site, device, pairing and settings shapes.

### Worker

- `src/worker/index.ts` owns the top-level Hono host boundary and the `fetch` and `scheduled` handlers.
- `src/worker/env.ts` defines the three bindings, request variables and authenticated principals.
- `src/worker/db/schema.ts` bootstraps a fresh local D1 from the migration using prepared statements.
- `src/worker/db/settings.ts` loads settings per request, validates names and builds preview URLs.
- `src/worker/db/sites.ts` owns version publication, conditional deletion, expiry and garbage retries.
- `src/worker/storage/adapter.ts` defines `StorageAdapter`. Implement future S3 or Docker storage here as siblings.
- `src/worker/storage/r2.ts` adapts known-length streams, object reads and paginated prefix deletion.
- `src/worker/storage/memory.ts` provides a deterministic in-memory test implementation.
- `src/worker/auth/crypto.ts` generates secrets, SHA-256 digests and salted PBKDF2 password hashes.
- `src/worker/auth/middleware.ts` checks device keys and server-side sessions, admin roles and the 401 recovery hint.
- `src/worker/auth/setup-script.ts` generates the POSIX pairing script and writes the private curl config.
- `src/worker/archive/sniff.ts` selects single HTML, TAR, gzip or ZIP from the first 512 bytes.
- `src/worker/archive/reader.ts` bounds reads and streams individual entries with backpressure.
- `src/worker/archive/tar-stream.ts` handles USTAR, PAX local/global records and GNU long names.
- `src/worker/archive/gzip.ts` validates ISIZE while permitting macOS bsdtar stdout padding.
- `src/worker/archive/zip.ts` enforces compressed and expanded size limits before fflate extraction.
- `src/worker/archive/sanitize.ts` rejects unsafe paths, filters metadata and finds a common wrapper.
- `src/worker/routes/commands.ts` serves POST /_deploy for the admin SPA and paired curl. Keep authorization and revision checks shared.
- `src/worker/auth/visitor.ts` owns password challenges, isolated temporary hosts, history and one-time tickets.
- `src/worker/archive/limits.ts` and `scanner.ts` enforce file policy and optional fail-closed scanning.
- `src/web/components/SiteOptions.tsx` contains version, access, cleanup and policy controls.
- `src/worker/routes/preview.ts` handles per-site GET/HEAD, SPA fallback, conditional responses and 410.
- `src/worker/routes/deploy.ts` handles PUT/DELETE, ownership, locks and version staging.
- `src/worker/routes/api.ts` defines the management RPC contract, pairing and credential revocation.
- `src/worker/routes/meta.ts` serves `/api/version`, `/auth/setup` and `/llms.txt` for the current administrator origin.

### SPA, operations and tests

- `index.html` and `public/mark.svg` are the dashboard entry and logo. `public/flight.svg` and `public/inbox.svg` illustrate publishing and the empty share list.
- `src/web/main.tsx`, `src/web/router.tsx` and `src/web/api-client.ts` own providers, guards and typed Hono RPC.
- `src/web/files.ts` walks directory entries and composes TAR Blobs from File references.
- `src/web/components/` contains `Layout.tsx`, `Uploader.tsx`, `Terminal.tsx` and `ui.tsx`.
  `DashboardPage.tsx` owns list and gallery views, search, filters, sorting and selection. `Uploader.tsx` handles file selection, explicit update confirmation and sharing results.
  `SiteArt.tsx` loads nearby gallery covers and uses `public/prints.svg` for the list and fallback.
  `src/web/cover.ts` rasterizes inert public HTML or a supplied screenshot. `cover-files.ts` bounds versioned resource reads.
  Never embed live uploaded pages in the dashboard or run their scripts for a cover.
- `src/web/pages/` contains `LoginPage.tsx`, `DashboardPage.tsx`, `DevicesPage.tsx`, `SettingsPage.tsx` and `ApprovePage.tsx`.
- `src/web/styles.css` owns the responsive light theme.
- `scripts/openhtml.mjs` and `scripts/ops/` manage operator-approved installs, checks, upgrades and repairs. Never enable unattended updates by default.
- `scripts/build-release.mjs` packages unconfigured builds for GitHub Releases. Follow [docs/RELEASE.md](docs/RELEASE.md) and [the installer tests](test/ops.test.mjs).
- `scripts/check-routes.mjs` lists routes and custom domains via the global cf client and its active profile.
- First-run setup uses only a username and password at `/login` from any network. Do not require a setup code or a deployment IP. The owner enters them privately. Never request or generate a password for them.
- `migrations/0003_accounts.sql` and `src/worker/auth/account.ts` own single-admin setup, login and password rotation.
  Browser sessions and device API keys are distinct. Never authorize a device directly through D1 or accept administrator passwords as API keys.
  The official Skill source is `zsio/openhtml`.
- `skills/openhtml/SKILL.md` is the installable onboarding and publishing skill. Its `scripts/device.mjs` checks the instance and pairs devices. `test/skill.test.ts` exercises it with curl.
- `test/fixture.ts` provides isolated D1 and request fixtures. `test/auth.test.ts` covers sessions and pairing.
- `test/deploy.test.ts` covers routing, ownership, expiration, concurrency and preview semantics.
- `test/cover.test.ts` checks dashboard-origin reads of current public files and gallery resource limits.
- `test/tar-stream.test.ts` covers fragmented archives, paths and limits.
- `test/{migration,versions,visitor,cleanup,scanner}.test.ts` cover upgrade, permission and lifecycle cases.
- `test/runtime.test.ts` exercises the Worker in workerd with emulated D1 and R2.

## 4. Non-negotiable invariants

1. Use Node.js LTS and pnpm. Install or update the Cloudflare CLI with `npm install -g cf@latest` and invoke `cf` directly.
   Follow the installed `@cloudflare/config/public` types. Never run cf under Bun.
   Never create `wrangler.toml` or `wrangler.jsonc`, or block a non-TTY on an interactive prompt.
2. Keep `worker.assets.runWorkerFirst: true` and the `ASSETS` binding.
   Only the exact admin origin or bare localhost may reach `env.ASSETS.fetch`.
   A preview, unknown host, missing file or expired link must never receive dashboard assets or API handlers.
3. Limit Worker bindings to `BUCKET`, `DB`, `ASSETS` only.
   Store `base_domain`, `admin_subdomain`, `preview_prefix`, `default_ttl` and `max_upload_mb` in D1.
4. Route every site object read, write and delete through `StorageAdapter`. Keep R2 calls out of business code.
   Stage each upload under a fresh version. Publish with an atomic D1 ownership/version/lock check.
   Never remove the live version on an ambiguous write. Retry cleanup by immutable version.
   Check expiry before every preview read, even when scheduled collection is unavailable.
5. Use `__Host-openhtml_session` on HTTPS with Secure, HttpOnly, SameSite=Lax, Path=/ and no Domain.
   Allow the fallback cookie only on `http://localhost`. Check the origin of cookie-authenticated mutations.
   Keep device tokens and poll secrets out of D1, logs, URLs, browser storage and chat.
   Store only SHA-256 token digests and short prefix masks. Approval codes alone cannot retrieve tokens.
   Never read, print, parse or trace `$HOME/.config/openhtml/curlrc`. Never change the global `~/.curlrc`.
6. Preserve streaming `DecompressionStream("gzip")` and incremental 512-byte TAR parsing for the Free CPU budget.
   Do not buffer a TAR archive. Test macOS padding and corrupt streams when changing decompression.
   Filter traversal before storage and keep both ZIP limits. Retain UTF-8 MIME, ETag and noindex headers.
7. Keep the SPA light only. Use `#F8FAFC` canvas, `#FFFFFF` cards, `1px #E2E8F0` borders and slate typography.
   No dark theme, flashy gradients or decorative clutter. Check mobile layouts and keyboard interaction.

## 5. Development and verification

Install with `pnpm install --frozen-lockfile`. Run `pnpm dev` and open the dashboard to create the first local account.
Never commit credentials. After every code change complete all four checks before reporting completion.

- `pnpm dev` — run locally, verify the dashboard and an isolated `<slug>.localhost` request, then stop as needed.
- `pnpm test` — run the Vitest unit, gateway and workerd integration suites.
- `pnpm typecheck` — run strict `tsc --noEmit`.
- `pnpm build` — build the Worker and admin assets into `.cloudflare/output/v1/`.

For deployment-related changes, also inspect `cf deploy --prebuilt --dry-run`.
Keep this map, the publishing skill, [README.md](./README.md), [the guide](docs/GUIDE.md) and deployment commands synchronized.
