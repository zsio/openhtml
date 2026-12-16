# 将 OpenHTML 部署到自己的 Cloudflare 账号

本流程供本地 AI Agent 执行。团队管理员搭建一次后，办公人员就可以通过已配对的助手或管理台分享 HTML 演示文稿和报告。只有在用户要求部署服务端时才操作云资源。
若用户要把一个网页发到已有实例，请直接使用 [发布 Skill](./skills/openhtml/SKILL.md)。

只有服务端部署、升级和基础设施维护使用 Cloudflare 权限。Agent 全程使用命令行，不自动操作控制台。
Cloudflare 凭证由 cf 或部署环境管理，禁止存入 OpenHTML 配置目录、仓库、D1 或 Worker。
首次部署可顺带注册首台设备。其他设备通过 OpenHTML 配对，后续发布和管理站点都不需要 cf。
命令在仓库根目录运行，已按 Node 24 LTS、`cf 1.1.0` 和 `@cloudflare/vite-plugin 2.0.3` 核对。
以下大写名称是本次操作的本地 Shell 变量，由 Agent 根据查询结果填写。不要把它们添加到 Worker。
禁止打印密钥到日志、提交本机配置、读取用户的 curlrc 或使用 `--force` 跳过资源冲突。

## Step 1 · 检查工具链与身份

```sh
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm exec cf --version
pnpm exec cf auth whoami
```

- 使用 `.node-version` 指定的 Node LTS 和 `package.json` 中的 pnpm 版本，禁止用 Bun 运行 cf。
- 全局没有 `cf` 时可引导用户执行 `pnpm add --global cf`。仓库内以 `pnpm exec cf` 为准。
- 优先复用部署 Agent 已有的 cf 登录。未登录时运行 [`pnpm exec cf auth login --no-browser`](https://developers.cloudflare.com/api/tooling/auth/login/)，
  将授权链接交给管理员在自己的设备上批准，限时等待，再运行 `pnpm exec cf auth whoami` 核对身份。
  已登录但权限不足时，用 `pnpm exec cf auth scopes` 诊断，说明缺少的权限，引导管理员为 cf 补授权，不覆盖已有登录。
- 尽量限定目标账号和 Zone。
  预检需要读取账号、Zone、DNS、SSL 证书、Workers Routes、Workers Scripts、D1 和 R2。
  正式部署另需编辑 DNS、Workers Routes、Workers Scripts、D1 和 R2。不要把令牌发到聊天、写进仓库、传入命令行参数或注入 Worker。
- 不要提取 cf 私有凭证。切换身份后从 Step 1 重新核对账号。
- 版本不同时先用匿名操作描述运行 `pnpm exec cf cli search "create D1 database"` 等，再读对应帮助。
  配置结构以安装包 `cf/config` 的声明和[程序化配置文档](https://developers.cloudflare.com/cf/projects/cloudflare-config/)为准。

保留现有登录时，先用 `pnpm exec cf auth list` 检查名称。以下为新建独立只读配置的示例，已有同名配置时跳过创建。

```sh
pnpm exec cf auth create openhtml --no-browser --scopes user:read account:read zone:read dns.read ssl-and-certificates.read d1.read workers-r2.read workers-routes.read workers-scripts.read
pnpm exec cf auth whoami --profile openhtml
```

选用此配置时，后续每条远端 cf 查询都追加 `--profile openhtml`。只读配置不能用于部署或注册首台设备。

## Step 2 · 自动发现可用域名并确认

```sh
pnpm exec cf zones list --status active --per-page 50 --page 1
```

读完所有分页，列出所属账号和域名，让用户选一个专用 Zone。确认管理台子域名（默认 `drop`）和预览前缀（默认 `p-`，可留空）。
展示一个实际预览地址并提醒用户，未启用密码的预览对外公开。域名和标签使用小写 ASCII 或 Punycode。
有多个账号时同时核对 Zone 所属账号和当前身份，将该账号的 ID 写到配置顶层 `accountId`。
把查询得到的值代入下例。不要要求用户手填环境文件。

```sh
ZONE='example.com'
ACCOUNT_ID='替换为区域所属账号的 ID'
ZONE_ID='替换为已选区域的 ID'
ADMIN='drop'
PREFIX='p-'
HOST="$ADMIN.$ZONE"
```

## Step 3 · 检查资源、DNS 和路由冲突

```sh
pnpm exec cf r2 buckets list
pnpm exec cf d1 list --name openhtml-db
pnpm exec cf workers scripts search --name openhtml
pnpm exec cf workers list --page 1 --per-page 10
pnpm exec cf dns records list --zone "$ZONE_ID" --name "$HOST"
pnpm exec cf dns records list --zone "$ZONE_ID" --name "*.$ZONE"
pnpm exec cf dns records list --zone "$ZONE_ID" --per-page 100 --page 1
pnpm exec cf ssl certificate-packs list --zone "$ZONE_ID"
```

逐页检查 `cf workers list` 返回的每个 Worker 的 `references.domains`，按 `zone_id` 和 `hostname` 核对自定义域名。
该字段不包含区域路由。cf 1.1.0 的 `workers triggers` 只有 deploy，不能用写操作探测路由。
下列命令单独查询区域路由，并交叉核对自定义域名。
仅当部署环境已通过标准环境变量 `CLOUDFLARE_API_TOKEN` 为 cf 授权时，才可用下列只读命令复用同一身份。
仅有 OAuth 时，报告缺少的 CLI 能力并停在远端写入之前。不要要求用户为 OpenHTML 另存令牌。

```sh
ACCOUNT_ID="$ACCOUNT_ID" ZONE_ID="$ZONE_ID" node --input-type=module <<'NODE'
const { ACCOUNT_ID, ZONE_ID, CLOUDFLARE_API_TOKEN } = process.env
if (!CLOUDFLARE_API_TOKEN) throw Error('缺少 CLOUDFLARE_API_TOKEN')
if (![ACCOUNT_ID, ZONE_ID].every(id => /^[a-f0-9]{32}$/.test(id))) throw Error('请核对账号和 Zone ID')
for (const path of [
  '/zones/' + ZONE_ID + '/workers/routes',
  '/accounts/' + ACCOUNT_ID + '/workers/domains?zone_id=' + ZONE_ID,
]) {
  const response = await fetch('https://api.cloudflare.com/client/v4' + path, {
    headers: { Authorization: 'Bearer ' + CLOUDFLARE_API_TOKEN },
    signal: AbortSignal.timeout(15000), redirect: 'error',
  })
  if (!response.ok) throw Error(path + ' HTTP ' + response.status)
  const { success, result, result_info: page } = await response.json()
  if (!success || !Array.isArray(result) || page?.total_pages > 1 ||
      page?.total_count > result.length || page?.cursors?.after) throw Error(path + ' 列表不完整')
  console.log(path, result.map(({ pattern, script, hostname, service }) => ({ pattern, script, hostname, service })))
}
NODE
```

任一检查失败、分页不完整或返回 401/403，停止所有远端写入，报告失败的命令和缺少的权限。不能将失败当作空列表。

1. 若 R2 未开通，请管理员完成首次启用，随后用 CLI 复查。
2. 检查所有分页（R2 使用 `--cursor`），只复用已确认属于此实例的资源。重名时选择新名称并同步后文配置。
3. 核对上述路由和 Custom Domains，并确认有效证书覆盖管理域名与通配预览域名。`*.example.com/*` 可能接管已有橙云子域名，
   即使 DNS 泛解析记录原本不存在。`p-` 仅在 Worker 内过滤，无法保护这些业务。
   任何重叠、已有通配记录、管理主机已占用或归属不明时，列出影响并请用户选择其他专用 Zone 或确认隔离方式。
   不覆盖已有 DNS 或生产路由。核对 [Workers Routes](https://developers.cloudflare.com/workers/configuration/routing/routes/) 和证书覆盖范围。
4. 重部署时先保存原配置和当前版本信息，保留已生效的密钥、数据库、桶、站点与用户设置。

## Step 4 · 建立存储、初始化 D1、配置并预检部署

只对缺少的专用资源执行创建。记录 D1 返回的 UUID。

```sh
pnpm exec cf r2 buckets create --name openhtml-sites
pnpm exec cf d1 create --name openhtml-db
DB_ID='替换为 D1 UUID'
pnpm exec cf d1 query "$DB_ID" --sql "$(cat migrations/0001_init.sql)"
pnpm exec cf d1 query "$DB_ID" --sql "$(cat migrations/0002_versions.sql)"
```

旧实例先按 [迁移与回退指南](docs/UPGRADE.md) 核对备份和停写窗口，升级现有 0001 库只执行 0002。保留管理域名及临时访问域名路由。

仅在新实例上写入用户确认的值。旧实例先查询当前设置，避免每次升级重置它们。

```sh
pnpm exec cf d1 query "$DB_ID" --sql "UPDATE settings SET value=CASE key WHEN 'base_domain' THEN ? WHEN 'admin_subdomain' THEN ? WHEN 'preview_prefix' THEN ? END, updated_at=unixepoch()*1000 WHERE key IN ('base_domain','admin_subdomain','preview_prefix')" --params "$ZONE" "$ADMIN" "$PREFIX"
pnpm exec cf d1 query "$DB_ID" --sql "SELECT key,value FROM settings ORDER BY key"
```

编辑 `cloudflare.config.ts`，保留原 `entrypoint`、兼容性标志、`assets.runWorkerFirst: true`、`workersDev: false` 和四个绑定。
将 `worker.env.DB` 改成 `bindings.d1({ name: "openhtml-db", id: "实际 UUID" })`，核对桶名。
把 `worker.triggers` 改为下列数组并替换示例域名与管理台名称。路由的 `zone` 使用实际 Zone 名。

```ts
triggers: [
  triggers.fetch({ pattern: "drop.example.com/*", zone: "example.com" }),
  triggers.fetch({ pattern: "*.example.com/*", zone: "example.com" }),
  triggers.scheduled({ schedule: "17 * * * *" }),
],
```

```sh
pnpm test
pnpm typecheck
pnpm build
pnpm exec cf deploy --prebuilt --dry-run
```

核对产物路径 `.cloudflare/output/v1/`、目标账号、两个路由、数据库 UUID、桶与 Static Assets。
已有实例如已设置 `ADMIN_TOKEN`，使用 `pnpm exec cf workers secrets list --worker openhtml` 核对名称，
再执行 `pnpm exec cf deploy --prebuilt`。首次部署在下一步将密钥和应用一起提交。
每次修改配置后重新构建，`--prebuilt` 只消费最近一次构建结果。

若真实部署明确报告 Cron Trigger 达到[账号上限](https://developers.cloudflare.com/workers/platform/limits/)，
只移除 `triggers.scheduled(...)`，保留两条 fetch 路由，重新构建、预检并重试。
告诉用户过期访问仍返回 410 并安排清理，未再访问的对象与待回收版本需恢复定时任务才能自动回收。
若失败发生在上传之后，先检查已生效的版本和密钥，避免重复创建或轮换凭证。

## Step 5 · 首次部署密钥和代理 DNS

下列命令限新实例。在用户可见的私密本地终端执行，关闭命令跟踪，不把密钥粘贴到 Agent 对话。
临时 JSON 权限由 `umask 077` 保护。`--secrets-file` 随版本写入唯一的 Worker Secret。
成功后只向用户终端打印一次，请用户立即存入密码管理器。
若 Agent 运行环境无法直连用户终端，改为将密钥存入用户可访问的本地 0600 文件，告知其路径，保存后由用户移除。

```sh
(
  set -eu
  set +x
  umask 077
  secret_dir=$(mktemp -d)
  secret_file="$secret_dir/secrets.json"
  secret="oh_admin_$(openssl rand -hex 32)"
  printf '{"ADMIN_TOKEN":"%s"}\n' "$secret" > "$secret_file"
  if pnpm exec cf deploy --prebuilt --secrets-file "$secret_file"; then
    printf 'OpenHTML ADMIN_TOKEN = %s\n' "$secret" > /dev/tty
    rm -f "$secret_file"
    rmdir "$secret_dir"
  else
    printf '部署未确认完成。请保留本机密钥文件供重试 %s\n' "$secret_file" >&2
    exit 1
  fi
)
```

若需重试，复用本次保留的文件。已有实例不要生成新密钥，除非用户明确要求轮换。
更新 DNS 前再次核对 Step 3。仅对**缺少且已确认**的记录逐项创建橙云代理，绝不改写既有记录。

```sh
pnpm exec cf dns records create --zone "$ZONE_ID" --body "{\"type\":\"AAAA\",\"name\":\"$HOST\",\"content\":\"100::\",\"proxied\":true,\"ttl\":1}"
pnpm exec cf dns records create --zone "$ZONE_ID" --body "{\"type\":\"AAAA\",\"name\":\"*.$ZONE\",\"content\":\"100::\",\"proxied\":true,\"ttl\":1}"
curl -fsS "https://$HOST/llms.txt"
```

等待 DNS、代理与证书就绪。确认返回正确实例的说明，检查 `https://$HOST/login`。不要跳过 TLS 验证。

## Step 6 · 首台电脑、全局 Skill 与全链路验收

只允许使用以下方式检查配对状态。

```sh
test -f "$HOME/.config/openhtml/curlrc"
```

- 文件不存在时，运行 `node scripts/bootstrap-device.mjs "$HOST" "$DB_ID"`。脚本通过已认证的 cf 注册本机，
  D1 仅接收设备令牌的 SHA-256 和短掩码，本地文件以 0600 独占创建，无需浏览器批准。
- 文件已存在时，绝不打开、解析、打印或覆盖它。先请用户确认它对应本实例，再用它验收。
  若它指向其他实例，可在独立 HOME 下运行 `curl -fsSL "https://$HOST/auth/setup" | sh` 并由用户批准，
  同一 HOME 下执行测试。切勿把新站点传到未确认的实例。
- 询问是否安装全局 Skill。用户同意后，在仓库根运行 `npx --yes skills add ./skills/openhtml -g -a codex -y`，
  将 `codex` 换成用户实际使用的 Agent。确认 `~/.agents/skills/openhtml/SKILL.md` 存在。已安装的自定义版本先核对再更新。

在已确认的配对环境中用一个真实的临时页面验收。检查返回值为所选 Zone 下的预览 HTTPS URL 后再访问，
预览请求不携带管理凭证。

```sh
preview=$(printf '<!doctype html><meta charset="utf-8"><title>OpenHTML</title><h1>Hello World</h1>' |
  curl -K "$HOME/.config/openhtml/curlrc" -H "X-TTL: 1h" -T -) || exit 1
case "$preview" in
  "https://$PREFIX"??????".$ZONE") curl -fsS "$preview/" | grep -F 'Hello World' || exit 1 ;;
  *) printf '未获得预期的预览地址\n' >&2; exit 1 ;;
esac
printf '管理台 https://%s\n预览 %s\n' "$HOST" "$preview"
```

交付时提醒管理员，默认分享链接公开可读，密码保护需在发布时选择，设备配对只控制发布权限。保持 R2 存储桶私有，避免绕过平台的有效期和删除检查。验收只用无敏感内容的测试页。
报告实际可访问的 URL、有效期、设备和 Skill 状态、定时任务是否启用，以及任何未完成的 DNS 或账号操作。
