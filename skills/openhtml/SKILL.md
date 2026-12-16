---
name: openhtml
description: Share an AI-created HTML presentation, report, dashboard or lesson, publish or update an HTML page, a built static frontend (dist, build, out), or a site archive on the user's existing OpenHTML instance. Use when the user asks to share a preview through OpenHTML, set a preview slug or expiration, or remove a named OpenHTML site. Server provisioning belongs to AGENT_DEPLOY.md.
---

# Publish with OpenHTML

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
curl -fsSL https://drop.example.com/auth/setup | sh
```

The app opens or prints an approval URL. Tell the user to compare the displayed
code and device name, sign in, and approve within ten minutes. Wait for completion
and repeat the existence check. Never ask for the admin key or device token.

## 2. Select the public artifact

Readers with the URL can access all uploaded files. Admin login protects publishing only.
If the user requires a password or private access, do not upload to the current public-only service.
For office documents, select just the finished page and its intended assets. Check for private data,
hidden files and credentials, including inside archives. Do not execute uploaded scripts on the server.
Publish only material the user intends to make public. Confirm the selected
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

Choose one command. Omit `X-Slug` for a fresh random URL. The current API can silently replace an unlocked site
and discard its previous contents. A title or requested name alone does not authorize replacement.
Use a fixed slug only for an explicitly intended update or a confirmed unused name. If availability is uncertain
and the exact URL is required, explain the risk and obtain explicit replacement authorization before proceeding. Never retry a conflict as an overwrite.
Use 2–48 lowercase letters, digits or internal hyphens. Map requested durations
to `1h`, `24h`, `7d`, `30d` or `never`. Omitting `X-TTL` uses the instance default except for an existing pinned site. Updating can change the expiry.

```sh
tar -czf - -C ./dist . | curl -K "$HOME/.config/openhtml/curlrc" -H "X-Slug: my-app" -H "X-TTL: 24h" -T -
```

Only when the user asks to destroy a specific site, confirm the target from the
request and use its slug.

```sh
curl -K "$HOME/.config/openhtml/curlrc" -X DELETE -H "X-Slug: my-app"
```

## 3. Verify the result

For uploads, require a successful command and a single preview URL. Check the
returned public page without `-K` or authorization. Verify linked assets and requested interactions where possible.
Give the creator the share link, expiry if known and any verification limitations in plain language. On failure, report the actual error.

- `401` with `-K` usually means the credential was revoked. Confirm the trusted
  admin domain before pairing again. Pairing replaces the local configuration.
- `403`, `409` or `423` means ownership, a concurrent change or a lock prevents
  this update. Preserve the site and explain the conflict. Use a new name only
  if it fits the user's request.
- `413` on ZIP means the user can publish the unpacked directory via streaming TAR.
