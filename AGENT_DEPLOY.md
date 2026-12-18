# 将 OpenHTML 部署到自己的 Cloudflare 账号

本流程供本地 AI Agent 执行。个人版只有一个管理员，可批准多台设备。只有在用户要求部署服务端时才操作云资源。
若用户要把一个网页发到已有实例，请直接使用 [发布 Skill](./skills/openhtml/SKILL.md)。

只有服务端部署、升级和基础设施维护使用 Cloudflare 权限。Agent 全程使用命令行，不自动操作控制台。
Cloudflare 凭证由 cf 或部署环境管理，禁止存入 OpenHTML 配置目录、仓库、D1 或 Worker。
首次部署后由用户设置管理员账号和密码。包括首台电脑在内，所有设备均须管理员批准配对，后续发布和管理站点都不需要 cf。
在可信仓库根目录执行命令。使用 GitHub 稳定版预构建包，Agent 直接调用全局 `cf`，用户不必构建或维护源码。
以下大写名称是本次操作的本地 Shell 变量，由 Agent 根据查询结果填写。不要把它们添加到 Worker。
禁止打印密钥到日志、提交本机配置、读取用户的 curlrc 或使用 `--force` 跳过资源冲突。

## Step 1 · 检查工具链与身份

搭建平台无需预装 Skill。收到仓库链接和搭建请求后，由 Agent 判断进度，按需提问，不要求用户提前准备域名或理解部署流程。

- **只检查版本、升级、修复或设置自动更新**时，先读[维护指南](docs/UPGRADE.md)。只检查版本不需要 cf。不要对旧实例执行首次安装。
- **已有平台**：先从上下文或 [设备认证检查](skills/openhtml/SKILL.md#1-verify-or-connect-the-device) 确认管理台。若用户想用已有平台，按第 6 步安装 Skill 并核验设备，完成后停止。无需 Cloudflare 授权，也不发布测试页，除非用户明确要求。
- **需要新建**：本机没配对不代表没有平台。意图不明确时只问是否已经有管理台。确认新建后，复用可信的仓库副本，或在新目录执行 `git clone https://github.com/zsio/openhtml.git` 并进入仓库。继续本步，按第 2 步处理域名。

**给新手一次一个动作。** Agent 自己运行命令，遇到需要本人处理的步骤，给可点击的链接、按钮名称和完成标志。回来后重新检查该步，别让用户复制终端输出或提供密钥。先说明域名需要付费，云服务可能按用量收费。注册、验证、付费和订阅由用户本人在 Cloudflare 页面操作，Agent 不代点。

使用 Node.js LTS、npm 和 Git，缺少工具时由 Agent 协助补齐。全局安装或更新 Cloudflare CLI，后续直接使用 `cf`。不要用 Bun 运行 cf。Windows 请在同一 WSL 环境完成安装、部署和配对。

```sh
npm install -g cf@latest
cf --version
cf auth whoami
```

- 若确认没有账号，请用户打开 [Cloudflare 注册页](https://dash.cloudflare.com/sign-up)，本人填写邮箱和密码、创建账号，在邮件里完成验证。看不到验证邮件时检查垃圾邮件或重新发送。[官方注册说明](https://developers.cloudflare.com/fundamentals/account/create-account/)
- 浏览器已登录也要核对 CLI 身份。未登录不等于没有账号。遇到网络或权限错误时先诊断，避免引导重复注册。
- 优先复用部署 Agent 已有的 cf 登录。未登录时运行 [`cf auth login --no-browser`](https://developers.cloudflare.com/api/tooling/auth/login/)，
  将授权链接交给管理员在自己的设备上批准，限时等待，再运行 `cf auth whoami` 核对身份。
  已登录但权限不足时，用 `cf auth scopes` 诊断，说明缺少的权限，引导管理员为 cf 补授权，不覆盖已有登录。
- 尽量限定目标账号和 Zone。
  预检需要读取账号、Zone、DNS、SSL 证书、Workers Routes、Workers Scripts、D1 和 R2。
  正式部署另需编辑 DNS、Workers Routes、Workers Scripts、D1 和 R2。不要把令牌发到聊天、写进仓库、传入命令行参数或注入 Worker。
- 不要提取 cf 私有凭证。切换身份后从 Step 1 重新核对账号。
- 命令有变化时先用匿名操作描述运行 `cf cli search "create D1 database"` 等，再读对应帮助。
  配置结构以 `@cloudflare/config/public` 的声明和[程序化配置文档](https://developers.cloudflare.com/cf/projects/cloudflare-config/)为准。

保留现有登录时，先用 `cf auth list` 检查名称。以下为新建独立只读配置的示例，已有同名配置时跳过创建。

```sh
cf auth create openhtml --no-browser --scopes user:read account:read zone:read dns.read ssl-and-certificates.read d1.read workers-r2.read workers-routes.read workers-scripts.read
cf auth whoami --profile openhtml
```

选用此配置时运行 `export CLOUDFLARE_AUTH_PROFILE=openhtml`。只读配置不能用于部署。
用户要求部署且已同意授权范围时，可以直接创建独立部署配置，跳过只读配置。OAuth 权限可能涉及同账号其他资源，
先说明范围并让管理员核对。不要覆盖已有配置。请在同一终端执行后续命令。

```sh
cf auth create openhtml-deploy --no-browser --scopes user:read account:read zone:read dns.write ssl-and-certificates.read d1.write workers-r2.write workers-routes.write workers-scripts.write
export CLOUDFLARE_AUTH_PROFILE=openhtml-deploy
cf auth whoami
```

## Step 2 · 自动发现可用域名并确认

```sh
cf zones list --status active --per-page 50 --page 1
```

读完所有分页，列出所属账号和域名，让用户选一个专用域名（Zone）。解释“专用”是这个域名下没有官网、邮箱等要保留的业务。已有可用域名就跳过购买。

**没有合适的域名时**，用 `cf zones list --per-page 50 --page 1` 逐页检查所有状态，先确认账号、权限和待激活的域名，不能把查询失败或尚在生效当成需要购买。已有其他注册商的域名可按 [接入指南](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/) 单独规划，未经确认不要迁移 DNS。决定新购时这样带用户操作。

1. 根据用户想要的名字给两三个简短的英文候选，说明可用性和价格以结账页为准。请用户在目标账号打开 [注册域名](https://dash.cloudflare.com/?to=/:account/registrar/register)，输入候选并点 Search，选择可用域名。搜不到就换名字或后缀。
2. 请用户核对完整拼写、注册年数、首期总价、续费价格、币种和自动续费安排。由本人填写真实联系人及付款资料，阅读条款，决定是否点击 Complete purchase。不要接收支付截图，也不要替用户同意条款。[官方购域说明](https://developers.cloudflare.com/registrar/get-started/register-domain/)
3. 购买后提醒检查注册联系人验证邮件和自动续费设置。回到上面的 CLI 查询，确认域名确实在目标账号且已 active。尚在处理中就稍后复查，付款结果不明时先核订单，不能重复购买。用户不想购买且无可用域名时停在这里。

确认管理台子域名（默认 `drop`）和预览前缀（默认 `p-`，可留空）。正式地址必须来自用户选定的域名。管理台、登录、激活和设备认证统一使用 `https://$HOST`，分享页使用 `https://$PREFIX<随机名>.$ZONE`。文档中的 example.com 仅作示例。不得用开发地址作为部署结果或回退地址。
展示一个实际预览地址并提醒用户，未启用密码的预览对外公开。域名和标签使用小写 ASCII 或 Punycode。
核对 Zone 所属账号和当前身份。安装器在独立临时目录中指定账号和绑定，不修改仓库配置。
把查询得到的值代入下例。不要要求用户手填环境文件。

```sh
ZONE='example.com'
ADMIN='drop'
PREFIX='p-'
HOST="$ADMIN.$ZONE"
```

## Step 3 · 只读预检与确认

```sh
node scripts/openhtml.mjs setup "$ZONE" --admin "$ADMIN" --prefix "$PREFIX"
```

Agent 检查返回的账号、Zone、管理台、预览示例、Worker、D1、R2、路由、证书和 DNS。默认使用专用 Zone、`openhtml`、`openhtml-db`、`openhtml-sites`。安装器核对 GitHub 正式版摘要、运行配置和迁移文件。它不会接管来历不明的同名资源。遇到以下情况先处理，再重跑。

- **EXISTING** 表示已有服务。核对归属，按第 5 步确认建号状态，再做第 6 步。不得重复初始化。
- 若已确认 R2 未开通，请用户在同账号打开 [R2 概览](https://dash.cloudflare.com/?to=/:account/r2/overview)，查看免费额度、超额费用和结算信息，自行决定是否开通。遇到 403 先核实权限。
- DNS 或路由冲突时另选专用域名。`*.域名/*` 可能接管其他业务，预览前缀只能过滤进入 Worker 的请求。等待通配证书生效，保持桶私有。
- 遇到权限不足、分页不完整、版本校验失败、无法确认归属或连接失败时停止写入。用 `cf cli search` 和[逐项核查说明](docs/MANUAL_DEPLOY.md)排查，禁止自动降级到未发布的 main、覆盖配置或跳过检查。

用一句话向用户说明将在哪个账号、哪个域名启用服务，列出拟创建或复用的资源、管理和预览地址、费用与公开范围。确认操作在授权内。把本次输出的 `plan` 值赋给本地变量 `PLAN`，数字和参数由 Agent 处理。

## Step 4 · 准备存储与部署预检

```sh
node scripts/openhtml.mjs setup "$ZONE" --admin "$ADMIN" --prefix "$PREFIX" --apply "$PLAN"
```

只创建缺少的专用存储，对本次新库依次初始化并校验域名，用 `cf deploy --prebuilt --no-provision --dry-run` 检查配置。返回 `OWNER_REQUIRED` 时尚未对外发布。保留同一部署机、HOME 和 cf 身份，回执在 `~/.config/openhtml/deployments/`，不含凭证。中断后重新预检并使用新计划。写入结果不明先核对远端，不重复创建。旧库迁移另见[升级指南](docs/UPGRADE.md)。

## Step 5 · 上线与初始化

**首个成功提交的人会成为唯一管理员。** 提前把 `https://$HOST/login` 发给所有者，确认本人现在能立即建号。否则停在第 4 步。准备好后重新预检，用新返回的 `plan` 赋给 `PUBLISH_PLAN`，再执行第二条。

```sh
node scripts/openhtml.mjs setup "$ZONE" --admin "$ADMIN" --prefix "$PREFIX" --owner-ready
node scripts/openhtml.mjs setup "$ZONE" --admin "$ADMIN" --prefix "$PREFIX" --owner-ready --apply "$PUBLISH_PLAN"
```

安装器发布 Worker，核对路由，只新增缺失的代理 DNS。返回 `CREATE_OWNER` 时立即请用户建号。若上传后中断，先检查登录页，确保未留下无人认领的公网实例。DNS 未生效时勿反复发布。部分记录缺失时，在原部署机重新运行本步的只读命令，核对后补齐。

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

在完成新建的平台上执行一次只读版本检查。告知用户以后可以直接说“帮我检查或升级 OpenHTML”。默认仅在搭建验收和维护时检查并提示，未经明确授权不设定时任务、不自动升级。详情见[维护指南](docs/UPGRADE.md)。

```sh
node scripts/openhtml.mjs status "$ZONE" --admin "$ADMIN"
```
