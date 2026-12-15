---
name: openhtml
description: Publish temporary or persistent static web pages, single HTML files, Vite/React/Vue frontend build directories (dist/build), or archives to a self-hosted OpenHTML Drop server with isolated preview subdomains and auto-expiration via zero-CLI curl streaming. Use whenever the user asks to preview, share, host, deploy, or drop an HTML file or static frontend site via OpenHTML.
---

# OpenHTML Static Drop Skill

Publish single `.html` files or static frontend build folders (`dist/`, `build/`, `out/`) to the user's self-hosted **OpenHTML** instance and return a live HTTPS preview subdomain URL.

## Security Redline (Mandatory)

- Credentials and the user's target deployment endpoint live inside `"$HOME/.config/openhtml/curlrc"`.
- **NEVER** read, `cat`, `head`, `grep`, or print the contents of `"$HOME/.config/openhtml/curlrc"` into your terminal output or conversation context.
- Only check whether the file exists using `test -f "$HOME/.config/openhtml/curlrc"`.

---

## Workflow

### Step 1: Silently Check Pairing State

Run a non-reading existence check:

```bash
test -f "$HOME/.config/openhtml/curlrc" && echo "PAIRED" || echo "UNPAIRED"
```

- If `PAIRED` -> Proceed directly to **Step 3**.
- If `UNPAIRED` -> Proceed to **Step 2**.

### Step 2: First-Time Device Pairing (Only When Unpaired)

1. Ask the user for their self-hosted OpenHTML admin domain (for example, `drop.example.com`).
   - If the user has not deployed an OpenHTML server yet, instruct them to clone the OpenHTML repository and ask their AI Agent to follow `AGENT_DEPLOY.md` for automated Cloudflare deployment.
2. Once the user provides `<admin-domain>`, run the official pairing script:
   ```bash
   curl -fsSL "https://<admin-domain>/auth/setup" | sh
   ```
3. The script opens the browser approval page (`https://<admin-domain>/approve/XXXX-XXXX`) and polls until the user clicks **Approve Device**, then writes `"$HOME/.config/openhtml/curlrc"` (`chmod 600`).

### Step 3: Package & Stream-Deploy

Choose the command matching the target artifact:

#### A. Single `.html` File
```bash
curl -K "$HOME/.config/openhtml/curlrc" -T path/to/index.html
```

#### B. Static Directory or Frontend Project (`package.json`)
1. If the target is a source project (React, Vite, Vue, Astro, Next static export, etc.) and hasn't been built yet, build the static output folder first (e.g., `pnpm build` / `npm run build`).
2. Stream the built static directory (`dist`, `build`, or `out`) directly via `tar -czf -` without creating temporary archive files on disk:
```bash
tar -czf - -C ./dist . | curl -K "$HOME/.config/openhtml/curlrc" -T -
```

#### C. Custom Subdomain Slug or Expiration TTL (Optional)
- Specify subdomain name (`X-Slug: <slug>`, lowercase alphanumeric + hyphens, 2–48 chars):
  ```bash
  tar -czf - -C ./dist . | curl -K "$HOME/.config/openhtml/curlrc" -H "X-Slug: my-demo" -T -
  ```
- Specify expiration (`X-TTL: 1h` | `24h` | `7d` | `30d` | `never`):
  ```bash
  curl -K "$HOME/.config/openhtml/curlrc" -H "X-TTL: 24h" -T demo.html
  ```

#### D. Destroy a Deployed Temporary Site (When Requested)
```bash
curl -K "$HOME/.config/openhtml/curlrc" -X DELETE -H "X-Slug: my-demo"
```

### Step 4: Report Preview URL & Troubleshooting

- Present the returned `https://...` preview URL clearly to the user.
- If `curl` returns `401 Unauthorized`, the device token may have been revoked in the Admin Dashboard — ask the user for their OpenHTML admin domain and re-run Step 2 (`curl -fsSL https://<admin-domain>/auth/setup | sh`).
- If `curl` returns `423 Locked` or `403 Forbidden` on an existing `X-Slug`, that slug is either locked against overwrites or owned by another device; omit `X-Slug` for a fresh random subdomain or choose a new `X-Slug`.
