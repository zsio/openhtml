# 将 OpenHTML 部署到自己的 Cloudflare 账号

本流程供本地 AI Agent 执行。团队管理员搭建一次后，办公人员就可以通过已配对的助手或管理台分享 HTML 演示文稿和报告。只有在用户要求部署服务端时才操作云资源。
若用户要把一个网页发到已有实例，请直接使用 [发布 Skill](./skills/openhtml/SKILL.md)。

只有服务端部署、升级和基础设施维护使用 Cloudflare 权限。Agent 全程使用命令行，不自动操作控制台。
Cloudflare 凭证由 cf 或部署环境管理，禁止存入 OpenHTML 配置目录、仓库、D1 或 Worker。
首次部署后由用户设置管理员账号和密码。包括首台电脑在内，所有设备均须管理员批准配对，后续发布和管理站点都不需要 cf。
命令在仓库根目录运行，已按 Node 24 LTS、`cf 1.1.0` 和 `@cloudflare/vite-plugin 2.0.3` 核对。
以下大写名称是本次操作的本地 Shell 变量，由 Agent 根据查询结果填写。不要把它们添加到 Worker。
禁止打印密钥到日志、提交本机配置、读取用户的 curlrc 或使用 `--force` 跳过资源冲突。

## Step 1 · 检查工具链与身份

搭建平台无需预装 Skill。收到仓库链接和搭建请求后，由 Agent 判断进度，按需提问，不要求用户提前准备域名或理解部署流程。

- **已有平台**：先从上下文或 [设备认证检查](skills/openhtml/SKILL.md#1-verify-or-connect-the-device) 确认管理台。若用户想用已有平台，按第 6 步安装 Skill 并核验设备，完成后停止。无需 Cloudflare 授权，也不发布测试页，除非用户明确要求。
- **需要新建**：本机没配对不代表没有平台。意图不明确时只问是否已经有管理台。确认新建后，复用可信的仓库副本，或在新目录执行 `git clone https://github.com/zsio/openhtml.git` 并进入仓库。继续本步，按第 2 步处理域名。

**给新手一次一个动作。** Agent 自己运行命令，遇到需要本人处理的步骤，给可点击的链接、按钮名称和完成标志。回来后重新检查该步，别让用户复制终端输出或提供密钥。先说明域名需要付费，云服务可能按用量收费。注册、验证、付费和订阅由用户本人在 Cloudflare 页面操作，Agent 不代点。

缺少工具时先检查 Git、Node、npm、pnpm 和 curl。在用户同意的范围内补齐，或引导从 [Node 官网](https://nodejs.org/en/download) 安装兼容的 LTS。缺 pnpm 可用 `npm install -g pnpm@10.30.3`，无需另装全局 cf。Windows 请在同一 WSL 环境完成安装、部署和后续配对。

```sh
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm exec cf --version
pnpm exec cf auth whoami
```

- 使用 `.node-version` 指定的 Node LTS 和 `package.json` 中的 pnpm 版本，禁止用 Bun 运行 cf。
- 若确认没有账号，请用户打开 [Cloudflare 注册页](https://dash.cloudflare.com/sign-up)，本人填写邮箱和密码、创建账号，在邮件里完成验证。看不到验证邮件时检查垃圾邮件或重新发送。[官方注册说明](https://developers.cloudflare.com/fundamentals/account/create-account/)
- 浏览器已登录也要核对 CLI 身份。未登录不等于没有账号。遇到网络或权限错误时先诊断，避免引导重复注册。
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

选用此配置时运行 `export CLOUDFLARE_AUTH_PROFILE=openhtml`。只读配置不能用于部署。
用户要求部署且已同意授权范围时，可以直接创建独立部署配置，跳过只读配置。OAuth 权限可能涉及同账号其他资源，
先说明范围并让管理员核对。不要覆盖已有配置。请在同一终端执行后续命令。

```sh
pnpm exec cf auth create openhtml-deploy --no-browser --scopes user:read account:read zone:read dns.write ssl-and-certificates.read d1.write workers-r2.write workers-routes.write workers-scripts.write
export CLOUDFLARE_AUTH_PROFILE=openhtml-deploy
pnpm exec cf auth whoami
```

## Step 2 · 自动发现可用域名并确认

```sh
pnpm exec cf zones list --status active --per-page 50 --page 1
```

读完所有分页，列出所属账号和域名，让用户选一个专用域名（Zone）。解释“专用”是这个域名下没有官网、邮箱等要保留的业务。已有可用域名就跳过购买。

**没有合适的域名时**，用 `pnpm exec cf zones list --per-page 50 --page 1` 逐页检查所有状态，先确认账号、权限和待激活的域名，不能把查询失败或尚在生效当成需要购买。已有其他注册商的域名可按 [接入指南](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/) 单独规划，未经确认不要迁移 DNS。决定新购时这样带用户操作。

1. 根据用户想要的名字给两三个简短的英文候选，说明可用性和价格以结账页为准。请用户在目标账号打开 [注册域名](https://dash.cloudflare.com/?to=/:account/registrar/register)，输入候选并点 Search，选择可用域名。搜不到就换名字或后缀。
2. 请用户核对完整拼写、注册年数、首期总价、续费价格、币种和自动续费安排。由本人填写真实联系人及付款资料，阅读条款，决定是否点击 Complete purchase。不要接收支付截图，也不要替用户同意条款。[官方购域说明](https://developers.cloudflare.com/registrar/get-started/register-domain/)
3. 购买后提醒检查注册联系人验证邮件和自动续费设置。回到上面的 CLI 查询，确认域名确实在目标账号且已 active。尚在处理中就稍后复查，付款结果不明时先核订单，不能重复购买。用户不想购买且无可用域名时停在这里。

确认管理台子域名（默认 `drop`）和预览前缀（默认 `p-`，可留空）。正式地址必须来自用户选定的域名。管理台、登录、激活和设备认证统一使用 `https://$HOST`，分享页使用 `https://$PREFIX<随机名>.$ZONE`。文档中的 example.com 仅作示例。localhost 和 .localhost 仅供本机开发，不能用作部署结果或回退地址。
展示一个实际预览地址并提醒用户，未启用密码的预览对外公开。域名和标签使用小写 ASCII 或 Punycode。
核对 Zone 所属账号和当前身份，将该账号的 ID 写到配置顶层 `accountId`，避免多账号时误操作。配置只保留在部署工作区，不提交到公开仓库。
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
用仓库脚本查询区域路由、交叉核对自定义域名。脚本通过锁定的 cf 1.1.0 内部请求模块发送 GET，
沿用 cf 登录，不提取密钥。升级 cf 后必须重新验证该模块。使用命名配置时，在同一终端导出
`CLOUDFLARE_AUTH_PROFILE`，确保脚本与 cf 命令身份一致。

```sh
node scripts/check-routes.mjs "$ACCOUNT_ID" "$ZONE_ID"
```

任一检查失败、分页不完整或返回 401/403，停止所有远端写入，报告失败的命令和缺少的权限。不能将失败当作空列表。

1. 若确定 R2 未开通，请用户在相同账号打开 [R2 概览](https://dash.cloudflare.com/?to=/:account/r2/overview)（Storage & databases → R2 → Overview），本人查看免费额度、超额费用和结算信息并决定是否开通。[官方开通说明](https://developers.cloudflare.com/r2/get-started/) 开通后重跑本步所有预检。单纯 403 先查权限，不要重复开通。
2. 检查所有分页（R2 使用 `--cursor`），只复用已确认属于此实例的资源。重名时选择新名称并同步后文配置。
3. 核对上述路由和 Custom Domains，并确认有效证书覆盖管理域名与通配预览域名。`*.example.com/*` 可能接管已有橙云子域名，
   即使 DNS 泛解析记录原本不存在。`p-` 仅在 Worker 内过滤，无法保护这些业务。
   任何重叠、已有通配记录、管理主机已占用或归属不明时，列出影响并请用户选择其他专用 Zone 或确认隔离方式。
   不覆盖已有 DNS 或生产路由。核对 [Workers Routes](https://developers.cloudflare.com/workers/configuration/routing/routes/) 和证书覆盖范围。
4. 重部署时先保存原配置和当前版本信息，保留已生效的密钥、数据库、桶、站点与用户设置。

## Step 4 · 建立存储、初始化 D1、配置并预检部署

用一句话列出目标账号、域名、管理台和预览示例，以及准备新建或复用的资源、管理和预览路由和可能的费用。确保实际改动在用户确认的范围内，预检全部通过才继续。

只对缺少的专用资源执行创建。记录 D1 返回的 UUID。保留 `--sql=` 中的等号，
否则 cf 1.1.0 会将第二份迁移开头的 SQL 注释当成命令选项。

```sh
pnpm exec cf r2 buckets create --name openhtml-sites
pnpm exec cf d1 create --name openhtml-db
DB_ID='替换为 D1 UUID'
pnpm exec cf d1 query "$DB_ID" --sql="$(cat migrations/0001_init.sql)"
pnpm exec cf d1 query "$DB_ID" --sql="$(cat migrations/0002_versions.sql)"
pnpm exec cf d1 query "$DB_ID" --sql="$(cat migrations/0003_accounts.sql)"
```

旧实例先按 [迁移与回退指南](docs/UPGRADE.md) 核对备份和停写窗口，从 0001 升级依次执行 0002、0003，从 0002 升级只执行 0003。保留管理域名及临时访问域名路由。

仅在新实例上写入用户确认的值。旧实例先查询当前设置，避免每次升级重置它们。

```sh
pnpm exec cf d1 query "$DB_ID" --sql "UPDATE settings SET value=CASE key WHEN 'base_domain' THEN ? WHEN 'admin_subdomain' THEN ? WHEN 'preview_prefix' THEN ? END, updated_at=unixepoch()*1000 WHERE key IN ('base_domain','admin_subdomain','preview_prefix')" --params "$ZONE" "$ADMIN" "$PREFIX"
pnpm exec cf d1 query "$DB_ID" --sql "SELECT key,value FROM settings ORDER BY key"
```

编辑 `cloudflare.config.ts`，保留原 `entrypoint`、兼容性标志、`assets.runWorkerFirst: true`、`workersDev: false` 和三个绑定。
将 `worker.env.DB` 改成 `bindings.d1({ name: "openhtml-db", id: "实际 UUID" })`，核对桶名。
把 `worker.triggers` 改为下列数组并替换示例域名与管理台名称。路由的 `zone` 使用实际 Zone 名。

```ts
triggers: [
  triggers.fetch({ pattern: "drop.example.com/*", zone: "example.com" }),
  triggers.fetch({ pattern: "*.example.com/*", zone: "example.com" }),
  triggers.scheduled({ schedule: "17 * * * *" }),
],
```

首次建号只需用户名和密码，不限制用户所在网络。首个成功提交的人会成为唯一管理员。

```sh
pnpm test
pnpm typecheck
pnpm build
pnpm exec cf deploy --prebuilt --dry-run
```

核对产物路径 `.cloudflare/output/v1/`、目标账号、两个路由、数据库 UUID、桶与 Static Assets。
每次修改配置后重新构建，`--prebuilt` 只消费最近一次构建结果。

若真实部署明确报告 Cron Trigger 达到[账号上限](https://developers.cloudflare.com/workers/platform/limits/)，
只移除 `triggers.scheduled(...)`，保留两条 fetch 路由，重新构建、预检并重试。
告诉用户过期访问仍返回 410 并安排清理，未再访问的对象与待回收版本需恢复定时任务才能自动回收。
若失败发生在上传之后，先检查已生效的版本和密钥，避免重复创建或轮换凭证。

## Step 5 · 发布 Worker、配置代理 DNS 并初始化账号

**新实例上线前确保所有者现在就能建号。** 第一个成功提交的人会成为唯一管理员。提前给出登录网址，如所有者不在场，暂停在开放公网之前。域名可访问后立即引导建号，不要先做耗时验收。

```sh
pnpm exec cf deploy --prebuilt
```

新版不接收管理员密钥。旧版升级先按 [升级指南](docs/UPGRADE.md) 处理。
更新 DNS 前再次核对 Step 3。仅对**缺少且已确认**的记录逐项创建橙云代理，绝不改写既有记录。

```sh
pnpm exec cf dns records create --zone "$ZONE_ID" --body "{\"type\":\"AAAA\",\"name\":\"$HOST\",\"content\":\"100::\",\"proxied\":true,\"ttl\":1}"
pnpm exec cf dns records create --zone "$ZONE_ID" --body "{\"type\":\"AAAA\",\"name\":\"*.$ZONE\",\"content\":\"100::\",\"proxied\":true,\"ttl\":1}"
curl -qfsS "https://$HOST/llms.txt"
```

等待 DNS、代理与证书就绪。确认返回正确实例的说明，检查 `https://$HOST/login`。不要跳过 TLS 验证。
若刚创建记录后本机仍无法连接，分别查询 A 和 AAAA，对照系统解析缓存、递归 DNS 与代理记录。
本机可能还缓存着建站前的空结果。可用 `curl -qfsS --resolve "$HOST:443:$IP" "https://$HOST/llms.txt"`
临时验证 HTTPS，其中 IP 取自该主机最新的公共 A 记录。不要把地址写入设备配置或 hosts。
缓存到期后去掉 `--resolve` 再验收，单独报告尚未恢复的本机解析。

确认管理台 HTTPS 正常后，用 `curl -qfsS "https://$HOST/api/auth/state"` 查询初始化状态。
`ready` 表示已有账号，不执行初始化。`setup` 表示尚未建号。请用户打开 `https://$HOST/login`，
自行填写用户名和至少 12 个字符的密码，点击「创建并登录」。不要向用户索取密码。
请用户确认已亲自登录，并重新查询到 `ready` 后再配对。若全新实例在用户建号前意外变成 `ready`，立即暂停并核查归属，不向其发送文件或尝试重置账号。

## Step 6 · 首台电脑、Skill 与全链路验收

平台就绪后，按 [Skill 安装说明](skills/openhtml/SKILL.md#installation) 为当前 Agent 全局安装 `openhtml`。由 Agent 选择适合当前环境的参数并执行，已有全局安装时先验证复用，保留用户自定义版本。若用户另有安装范围要求或明确跳过，以用户选择为准。

核对当前 Agent 的全局列表及安装目录中的 `SKILL.md` 和 `scripts/device.mjs`。仅有仓库源码或项目内副本不能算全局安装成功。把实际安装目录的绝对路径设为 `SKILL_DIR`，将 `HOST` 设为已核对的管理台主机名（不含协议和路径），再按 [设备认证说明](skills/openhtml/SKILL.md#1-verify-or-connect-the-device) 连接。若用户跳过安装，可用本次部署仓库中的 `skills/openhtml` 目录。

```sh
node "$SKILL_DIR/scripts/device.mjs" connect "https://$HOST"
```

已配对时自动验证并复用。未配对时保持进程运行，立即把激活链接、临时码和设备名交给管理员，请本人在 10 分钟内登录、输入码并核对名称，点击「批准设备」。只认最终退出码 0 和目标管理台的 `PAIRED`。认证失效或指向别的实例时保留旧配置，按 Skill 使用独立 HOME，后续验收沿用该 HOME。拒绝、超时或验证失败时停止，不传页面。

在已确认的配对环境中用一个真实的临时页面验收。检查返回值为所选 Zone 下的预览 HTTPS URL 后再访问，
预览请求不携带管理凭证。

```sh
preview=$(printf '<!doctype html><meta charset="utf-8"><title>OpenHTML</title><h1>Hello World</h1>' |
  curl -q -K "$HOME/.config/openhtml/curlrc" -H "X-TTL: 1h" -T -) || exit 1
case "$preview" in
  "https://$PREFIX"??????".$ZONE") curl -qfsS "$preview/" | grep -F 'Hello World' || exit 1 ;;
  *) printf '未获得预期的预览地址\n' >&2; exit 1 ;;
esac
printf '管理台 https://%s\n预览 %s\n' "$HOST" "$preview"
```

交付时提醒管理员，默认分享链接公开可读，密码保护需在发布时选择，设备配对只控制发布权限。保持 R2 存储桶私有，避免绕过平台的有效期和删除检查。验收只用无敏感内容的测试页。
报告实际可访问的 URL、有效期、设备和 Skill 状态、定时任务是否启用，以及任何未完成的 DNS 或账号操作。
