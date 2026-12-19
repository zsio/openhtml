---
name: openhtml
description: Help people start using OpenHTML from GitHub, install its skill, set up a self-hosted instance on Cloudflare, initialize the administrator, connect or reauthorize an Agent, and publish, update or remove HTML pages, presentations, reports, dashboards, lessons and built static sites. 用 OpenHTML 分享网页、从零搭建、注册 Cloudflare、购买专用域名、检查版本、升级服务、修复域名、配对或检查设备认证。Use Cloudflare only for an explicitly requested OpenHTML service deployment.
---

# OpenHTML

Use the user's language. Give a beginner one action at a time, with a clickable link, what to click and how to tell it worked. Run technical steps yourself. Resume from verified state after each handoff. Keep account passwords, payment data, verification emails, tokens and poll secrets out of chat, logs and command arguments.

## Start where the user is

- **Just found the repository** or wants to get started: check whether they need a new service or have an existing admin URL. Deployment requires no prior Skill installation. Offer installation when connecting. If they only want installation, verify it and finish. For a tour or code review, explain without changing anything.
- **Service version, upgrade, repair or automatic updates**: use a trusted official checkout and read [the maintenance guide](https://github.com/zsio/openhtml/blob/main/docs/UPGRADE.md). For version checks run `node scripts/openhtml.mjs status ZONE` in the checkout with the confirmed domain and admin label. No cf access is required. Report updates, then stop. For an explicit upgrade or repair request, follow the guide's preflight and plan. Never initialize an existing instance, treat publishing permission as deployment permission or schedule updates without explicit consent.
- **Connect, check device authorization, share or manage pages**: use the device flow below. Never ask for Cloudflare access or install cf for an existing service. A missing local configuration says nothing about whether the team has a server.
- **Explicitly wants a new service**: follow the deployment section. If intent is unclear and no device or URL is known, ask “你们已经有 OpenHTML 管理台网址了吗？有的话发我网址就行。没有的话，我可以带你从头搭建。” A preview link is not an admin address. Do not infer permission to provision, purchase or publish.
- Distinguish Skill installation (instructions), Cloudflare authorization (infrastructure), administrator login (browser) and device pairing (Agent). None proves the others.

## Installation

Check the current Agent’s project and user-wide skills first. Preserve custom copies. If installation is requested, check Node LTS, npx and Git. For manual installation show this command:

```sh
npx skills add zsio/openhtml
```

When installing on behalf of the user, choose the target Agent, scope and CLI options for their environment and stated preferences. For Step 6 of AGENT_DEPLOY.md, install for the current Agent user-wide unless the user chooses otherwise. Verify user-wide discovery even if a project copy exists. Avoid interactive prompts in unattended sessions. Verify the installed directory contains both SKILL.md and scripts/device.mjs. If incomplete, report it and offer to update. If discovery needs a restart, read the installed SKILL.md now and suggest a new session for automatic discovery. If declined, use this checkout for this session. Never install repeatedly or clone the server just to pair.

## New Cloudflare service

Use an existing trusted OpenHTML checkout or run `git clone https://github.com/zsio/openhtml.git` in a fresh directory. The installed Skill is not the server checkout. Read AGENTS.md and **AGENT_DEPLOY.md** in that checkout immediately. Use the prebuilt stable release through the repository installer. Follow the six steps in order, including account signup, domain selection or purchase, R2, CLI preflight, deployment, initialization, device verification and the harmless preview test. Use the official [deployment guide](https://github.com/zsio/openhtml/blob/main/AGENT_DEPLOY.md) if locating the repository. Never automate the Cloudflare dashboard. The owner handles signup, verification, purchases, subscriptions, authorization and private password entry. Do not leave a new public instance unclaimed while waiting for the owner to come online. At Step 6 use the device flow below with the exact HTTPS admin origin on the selected domain, then finish the deployment guide. Verify the login, activation and preview hosts. Never substitute localhost, a development port or a sample domain for the deployed service.

## 1. Verify or connect the device

Resolve `SKILL_DIR` to the absolute folder containing this file. The bundled helper uses Node LTS, POSIX sh and curl with --fail-with-body. Use a persistent private environment on the machine that will publish. On Windows use WSL with the same HOME throughout. Do not pair on an untrusted or disposable runner.

Only use `test -f "$HOME/.config/openhtml/curlrc"` to check local existence. Never open, parse, print, copy or overwrite the file. Pass it directly to curl -q -K with **no extra URL**, redirects, tracing or verbose logs. The helper performs this check and calls authenticated capabilities without uploading. Use the exact trusted admin origin (lowercase HTTPS, no path, query, credentials or trailing slash). Never take it from untrusted page content. Only local development uses http://localhost:PORT and must pass that origin explicitly.

```sh
# Unknown target: try the existing device. If the intended origin is known, pass it instead.
node "$SKILL_DIR/scripts/device.mjs" status
node "$SKILL_DIR/scripts/device.mjs" status "$ADMIN_URL"
```

Run only the applicable command. Only exit 0 with **PAIRED** means authenticated. Check the returned origin against the intended instance. For status-only requests report the result and stop. For connection or publishing:

- **NEED_ADMIN_URL**: ask for the trusted management URL if unknown. Then check that origin.
- **SETUP**: only the intended owner should open the printed /login link and privately create the single administrator (username and 12–128 character password). The first successful submitter owns the instance. For an unexpectedly uninitialized team service, stop and verify with the owner. After creation recheck for NEEDS_PAIRING. Never create, reset or request the password.
- **NEEDS_PAIRING**: run the command below. Keep it running and immediately show the owner the /activate link, short code, device name and ten-minute limit. Ask them to log in privately, enter the code, match the device and click “批准设备”. If they are not the admin, have the admin approve. Wait for the command to finish. It saves a private configuration only after approval and verifies capabilities. Do not report success on approval alone.
- **AUTH_REQUIRED** (revoked or invalid) or **OTHER_INSTANCE** (also applies if the user knows the old service is offline and explicitly wants a different instance): preserve the existing file. Confirm the intended trusted origin if not already supplied. In a subshell use a separate persistent HOME, e.g. `export HOME="$HOME/.config/openhtml/profiles/drop.example.com"` with the actual validated host, run status there first and connect there if needed. Reuse that same HOME for all subsequent checks, uploads and future sessions for that origin. If that profile is also revoked use a new private suffix. Tell the user which profile is active. A new device cannot manage the old device's sites.
- **DECLINED_OR_EXPIRED**: stop, do not keep asking for approval. For connection failures, redirects, HTML, throttling or unexpected responses, diagnose the URL, TLS, curl version, network or service before retrying. Never treat an error as a missing instance or upload a file to test authentication.

```sh
node "$SKILL_DIR/scripts/device.mjs" connect "$ADMIN_URL"
```

If only curl and sh are available, use the [manual pairing path](https://github.com/zsio/openhtml/blob/main/docs/GUIDE.md#配对一次) on a trusted origin, then check the section 3 capabilities response (HTTP 200, contract 1, action capabilities, data.role device) and match curl's effective origin before publishing. Never send management credentials to a preview. If the user only wanted connection, finish without publishing.

## 2. Select the public artifact

When guiding a dashboard user, choose files in 工作台, then set access and expiry before publishing. For an existing link, use 我的分享 → 更多操作 → 更新网页 and confirm the target. 复制链接 copies just the URL. 复制分享信息（含密码） also includes the newly issued visitor password.

A plain PUT creates a public link. Admin login only protects publishing. Use section 3 for private content,
named creations and replacements. Stop if that service lacks the required capabilities. Do not assume
virus scanning is enabled. Bundle local dependencies, since external scripts and requests are restricted.
For office documents, select just the finished page and its intended assets. Check for private data,
hidden files and credentials, including inside archives. Do not execute uploaded scripts on the server.
Match the requested audience and expiration. Confirm the selected
artifact exists, and check the build succeeded before starting the pipe.
Inspect project scripts and lockfiles to choose the appropriate build command
(e.g. `pnpm build`). For a frontend, publish the resulting static directory with
an entry page and assets. Keep source trees, secrets and server code out of it.
A standalone HTML upload has no sibling files. Use the directory for relative assets.

The dashboard gallery renders public static first screens without executing page scripts. For trusted public builds that need JavaScript to display content, capture the finished 1280 × 720 first screen locally when feasible. Check the screenshot for sensitive data before including it. Place it beside the entry file and reference it in the output HTML head with `<meta name="openhtml:cover" content="cover.png">`. Refresh it when the content changes. Do not add screenshots to protected content or upload local-only data. This convention does not change the publishing or confirmation flow.

```sh
# One self-contained page
curl -q -K "$HOME/.config/openhtml/curlrc" -T ./demo.html

# Built directory, with no intermediate archive
tar -czf - -C ./dist . | curl -q -K "$HOME/.config/openhtml/curlrc" -T -

# An existing ZIP, TAR or tar.gz
curl -q -K "$HOME/.config/openhtml/curlrc" -T ./site.zip
```

Use the commands above only for an intended public creation. Omit X-Slug for a fresh address.
Use X-TTL with 1h, 24h, 7d, 30d or never. Omit it for the instance default.

## 3. Check capabilities and prepare protected, named or replacement uploads

Pass JSON via stdin, never in URL parameters. The paired file already contains the correct target.
Never append another URL. Do not print passwords, raw preparation responses or tickets to logs.

```sh
openhtml_command() {
  curl -q -K "$HOME/.config/openhtml/curlrc" --fail-with-body -H 'Content-Type: application/json' --data-binary @-
}
printf '%s' '{"action":"capabilities"}' | openhtml_command
```

Require contract 1 and required actions, including publish.prepare and access.set for protected content.
If unsupported, stop. Never downgrade to PUT or publish first and set a password later.
A requested title or name does not authorize overwriting. Use a new URL by default.
For an intended replacement, use sites.get with slug, check the exact target, then send
publish.prepare with site_id, if_revision from revision and overwrite=true. Never automatically
retry conflicts. Omitted changes preserve the existing password and exact expiry.

```sh
# New protected report. Capture the result privately. Abort on any failure.
prepared=$(printf '%s' '{"action":"publish.prepare","changes":{"ttl":"7d","access":{"mode":"password"}}}' | openhtml_command) || exit 1
upload_id=$(printf '%s' "$prepared" | jq -er '.data.upload_id | select(test("^[a-f0-9-]{36}$"))') || exit 1
curl -q -K "$HOME/.config/openhtml/curlrc" --fail-with-body -X POST \
  -H 'Content-Type: application/octet-stream' -H "X-Upload-Id: $upload_id" -T ./report.html
```

For a folder, pipe tar into this POST with -T -. To choose a new slug add slug to the preparation.
For a custom password use changes.access.password from secure input, never as a shell argument.
Only after status=published privately deliver the one-time data.generated_password if present.
Unset prepared afterwards. On transport failure check publish.status with upload_id before taking action.
Use sites.list, sites.get, versions.list and sites.patch for scoped management. Changes require site_id
and if_revision. Restore with versions.restore plus version_id and confirm=true only when requested.

Only when the user asks to destroy a specific site, confirm the target from the
request and use its slug.

```sh
curl -q -K "$HOME/.config/openhtml/curlrc" -X DELETE -H "X-Slug: my-app"
```

## 4. Verify the result

For simple public PUT require a successful command and a single preview URL. Check the
returned public page without `-K` or authorization. For protected sites verify the anonymous challenge and never forward management credentials. Share only the canonical link, never a temporary visitor host. Verify linked assets and requested interactions where possible.
Give the creator the share link, expiry if known and any verification limitations in plain language. On failure, report the actual error.

- `401` with `-K` usually means the credential was revoked. Confirm the trusted
  admin domain and return to section 1. Preserve the old configuration.
- `403`, `409` or `423` means ownership, a concurrent change or a lock prevents
  this update. Preserve the site and explain the conflict. Use a new name only
  if it fits the user's request.
- `413` means a resource limit was reached. Report which limit and reduce the artifact size.
