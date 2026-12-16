---
name: openhtml
description: Share an AI-created HTML presentation, report, dashboard or lesson, publish or update an HTML page, a built static frontend (dist, build, out), or a site archive on the user's existing OpenHTML instance. Use when the user asks to share a preview through OpenHTML, set a preview slug or expiration, or remove a named OpenHTML site. Server provisioning belongs to AGENT_DEPLOY.md.
---

# Publish with OpenHTML

Use the existing OpenHTML service directly. Never request Cloudflare credentials, install cf,
or run server provisioning for publishing, site management or device pairing.

## 1. Check pairing silently

Run this exact existence check first.

```sh
test -f "$HOME/.config/openhtml/curlrc"
```

The file holds both the deployment URL and a private device token. Never open, `cat`,
print, parse, copy into chat, or inspect it. Pass it directly to `curl -K`.
Avoid verbose curl output, tracing, redirects on uploads, and shell debugging.

If the check succeeds, continue to publishing. If it fails, ask for the user's
trusted OpenHTML admin hostname, such as `drop.example.com`. If they have no
server, help them clone OpenHTML and follow `AGENT_DEPLOY.md` in that checkout.
Use the confirmed HTTPS hostname only, without a path, query or shell syntax.

```sh
curl -qfsS https://drop.example.com/auth/setup | OPENHTML_NO_BROWSER=1 OPENHTML_DEVICE_NAME="OpenHTML Agent" sh
```

Share only the printed /activate URL and temporary code. Ask the user to sign in, enter the code, compare the displayed
code and device name, and approve within ten minutes. Wait for completion
and repeat the existence check. Never ask for the setup code, password, poll secret or device token.

## 2. Select the public artifact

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

```sh
# One self-contained page
curl -K "$HOME/.config/openhtml/curlrc" -T ./demo.html

# Built directory, with no intermediate archive
tar -czf - -C ./dist . | curl -K "$HOME/.config/openhtml/curlrc" -T -

# An existing ZIP, TAR or tar.gz
curl -K "$HOME/.config/openhtml/curlrc" -T ./site.zip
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
curl -K "$HOME/.config/openhtml/curlrc" -X DELETE -H "X-Slug: my-app"
```

## 4. Verify the result

For simple public PUT require a successful command and a single preview URL. Check the
returned public page without `-K` or authorization. For protected sites verify the anonymous challenge and never forward management credentials. Share only the canonical link, never a temporary visitor host. Verify linked assets and requested interactions where possible.
Give the creator the share link, expiry if known and any verification limitations in plain language. On failure, report the actual error.

- `401` with `-K` usually means the credential was revoked. Confirm the trusted
  admin domain before pairing again. Pairing replaces the local configuration.
- `403`, `409` or `423` means ownership, a concurrent change or a lock prevents
  this update. Preserve the site and explain the conflict. Use a new name only
  if it fits the user's request.
- `413` means a resource limit was reached. Report which limit and reduce the artifact size.
