# OpenHTML 使用与开发指南

[项目首页](../README.md) · [部署指南](../AGENT_DEPLOY.md) · [命令参考](COMMANDS.md) · [本地开发](#本地开发)

**已经有管理台？** 把下面的网址换成自己的管理台地址。只需管理员批准设备，不需要 Cloudflare 账号。

> 请从 https://github.com/zsio/openhtml 安装 openhtml Skill，已有就复用。连接我的管理台 https://drop.example.com ，先检查认证，没连上就发我配对码。只连接，不发布网页。

**已经连上？** 直接说“用 OpenHTML 把活动介绍页和配图一起公开分享 7 天。检查图片和翻页按钮，把链接发给我。”

**先选访问权限。** 默认获得链接即可查看。需要密码时可自己设置或让平台随机生成，发布成功后复制分享信息。旧实例可能还不支持密码，请先检查能力。默认未接入病毒扫描，只上传可信成品，避免源码、个人信息和密钥。

## 现在怎么分享

1. **准备文件。** 单个 HTML 可以直接上传。页面引用了本地图片、字体或脚本时，把它们和入口文件 `index.html` 一起放进专用文件夹。
2. **发布。** 让已配对的助手发布，或在「工作台」选择文件、文件夹或压缩包。选好文件后再设置访问权限和有效期，点击「发布并分享」。选错时可点「重选文件」或「重选文件夹」，已填的分享设置会保留。第一次分享建议留空自定义网址，由系统生成新地址。默认有效期为 7 天，管理员可以调整。
3. **检查并转发。** 在独立浏览器打开分享链接，确认图片、图表和交互正常。「复制链接」只复制网址。新密码仅显示一次，点「复制分享信息（含密码）」会连同密码一起复制，注意接收范围。

## 管理已分享的网页

在「我的分享」按 `/` 即可搜索标题、网址、备注或设备名。也可以按访问权限等条件筛选，或将即将到期的网页排到前面。

列表和画廊共用搜索、筛选和勾选结果，当前浏览器会记住上次使用的视图。点击封面或标题可以打开实际网页。

**按首屏找网页。** 切换到画廊后，浏览器会按需把公开网页的 HTML、样式和站内图片渲染成 16∶9 首屏缩略图。同址更新和恢复旧版都会切换封面。列表、密码保护和已停用的网页使用插画。生成失败或画面为空时也会显示插画。自动生成的图片只在管理台浏览器内存中短暂保留。

**动态图表和应用。** 自动生成封面时不会运行网页脚本。如果内容要等脚本执行后才出现，可以让 AI 助手在本地截取首屏，按[封面说明](COMMANDS.md#画廊封面)随成品一起发布。截图也是公开网页的一部分，发布前检查画面里有没有敏感信息。

- **更新内容并保留链接。** 点击对应网页的「更多操作」→「更新网页」，选择新文件，核对原地址和上次更新时间，再点击「确认更新」。默认沿用原到期时间和访问权限。
- **查看或恢复旧版。** 点击「历史版本」图标。恢复只切换网页内容，保留当前访问权限。标题、备注、有效期和高级选项在同一窗口的「网页设置」中。
- **更换密码或停止分享。** 点击「公开」「密码保护」或「已停用」标签进入「访问权限」。停止分享后可以恢复，已下载或缓存的副本无法撤回。
- **删除网页。** 在「更多操作」中删除单项，或勾选最多 10 项后批量删除。确认前请核对网页和网址，所有版本都将永久删除。

[网页与 curl 操作对照](COMMANDS.md) 包含密码发布、同名更新、历史版本和管理命令。[产品与任务计划](ROADMAP.md) 区分现有能力、已确定的需求和待验证方案。下文命令只描述当前实现。

### 给管理员和 Agent

服务运行在一个 Cloudflare Worker 上。配对后，单个页面用 `curl` 就能发布，整个目录可以通过 `tar` 管道上传。

```sh
tar -czf - -C ./dist . | curl -q -K "$HOME/.config/openhtml/curlrc" -T -
# https://p-k9x2m8.example.com
```

下图是本机开发示例。正式部署后，管理台和分享链接都会使用你选定的域名。

![OpenHTML 画廊展示公开网页首屏、受保护网页插画、访问权限和有效期](dashboard.png)

## 从零搭建时，我要做什么？

| 轮到你时 | 助手负责 |
| --- | --- |
| 在 [Cloudflare 注册](https://dash.cloudflare.com/sign-up) 并验证邮箱，已有账号直接登录，在授权页确认授权 | 准备工具，检查登录和权限，给你授权链接 |
| 选已有的专用域名，或在 [Cloudflare 购买域名](https://developers.cloudflare.com/registrar/get-started/register-domain/)，核对首年和续费价格、自动续费，再自行付款 | 查找可用域名，检查是否会影响原有网站，遇到冲突就暂停 |
| 如未开通 [R2 文件存储](https://developers.cloudflare.com/r2/get-started/)，查看用量计费说明后决定是否开通 | 核对证书和域名配置，创建存储、数据库，部署管理台 |
| 打开助手给的管理台链接，自己创建管理员账号，核对并批准设备 | 确认账号和设备可用，用不含个人信息的临时测试页验证分享链接 |

**部署后访问自己的域名。** 假如你选了 `example.com`，默认管理台是 `https://drop.example.com`，配对时打开 `https://drop.example.com/activate`，分享页类似 `https://p-k9x2m8.example.com`。本地开发用的 `localhost` 无法发给同事访问。

请把密码、验证码和付款资料留在官方页面。域名要付费，云服务可能产生用量费用。已有平台请跳过搭建。技术步骤见 [Agent 部署指南](../AGENT_DEPLOY.md)。

## 首次初始化

首次打开管理台，填写用户名和至少 12 个字符的密码，点击「创建并登录」。
每个实例只有一个管理员，创建后自动登录。其他设备此后只能登录，不能重复建号。
上线后请立即建号，第一个成功提交的人会成为唯一管理员。
在「系统设置」→「账号安全」修改密码后，所有浏览器需要重新登录，设备 Key 继续有效。

## 配对一次

使用已有服务时，无需安装 `cf` 或登录 Cloudflare。设备配对后，Agent 只用 OpenHTML 设备凭证和 curl 就能发布、更新、回滚和删除网页。打包目录时还可使用 tar。

仅在信任该管理台及其脚本时运行。浏览器打开后，核对机器名和配对码，点击「批准设备」。配对码 10 分钟有效。

```sh
curl -qfsS https://drop.example.com/auth/setup | sh
```

脚本将地址和设备凭证存到独立的 `$HOME/.config/openhtml/curlrc`，权限为 `0600`。不会修改全局 `~/.curlrc`。
每台电脑有独立凭证。设备丢失时，在「设备」页吊销即可。脚本不会覆盖已有配置。助手会验证设备是否有效。旧配置失效或属于另一平台时，可以保留原文件，在独立的 HOME 中配对。

远程 Agent 可以只显示激活地址和临时码，用户在自己的设备上登录 `/activate`，输入配对码后核对名称，批准或拒绝。

```sh
curl -qfsS https://drop.example.com/auth/setup | OPENHTML_DEVICE_NAME="办公电脑" OPENHTML_NO_BROWSER=1 sh
```

CI 或其他工具可以在管理台「设备」页创建命名 API Key，完整值仅显示一次。设备和手动创建的 Key
权限相同，可以重命名或单独吊销。吊销不会删除站点，也不会将站点移交给同名新设备。

## 安装 OpenHTML Skill

如果想自己安装，在终端运行下面这条命令，按提示操作即可。

```sh
npx skills add zsio/openhtml
```

也可以让助手根据你的使用场景选择安装范围和参数。安装后按 [Skill 说明](../skills/openhtml/SKILL.md) 连接平台。若当前会话没有发现 Skill，请新开会话。安装本身不会授权任何设备。

> 把这份可公开的 HTML 演示文稿用 OpenHTML 分享 24 小时，生成新网址，确认能打开后把链接给我。

Agent 只把配置路径交给 curl，通过服务端回应验证认证状态，详见[认证检查](COMMANDS.md#配对设备)。请勿把凭证复制进对话。实例还在 `/llms.txt` 提供命令说明。

## curl 速查

```sh
# 独立页面
curl -q -K "$HOME/.config/openhtml/curlrc" -T demo.html

# 构建目录，以当前目录的内容作为网站根目录
tar -czf - -C ./dist . | curl -q -K "$HOME/.config/openhtml/curlrc" -T -

# 指定新网址和有效期。若已占用，新版服务拒绝覆盖。旧实例可能直接替换，请先核对
tar -czf - -C ./build . | curl -q -K "$HOME/.config/openhtml/curlrc" -H "X-Slug: my-app" -H "X-TTL: 24h" -T -

# 上传已有 ZIP，返回含 url、文件数量、大小、来源、锁定状态和到期时间的 JSON
curl -q -K "$HOME/.config/openhtml/curlrc" -H "Accept: application/json" -T site.zip

# 立即销毁指定站点
curl -q -K "$HOME/.config/openhtml/curlrc" -X DELETE -H "X-Slug: my-app"
```

默认返回一行预览地址。单文件统一作为 `index.html`，有相对引用时请一起上传依赖文件。目录可带一层 `dist/` 等外壳。
支持未压缩 USTAR、gzip TAR、PAX 长路径、中文文件名和 ZIP。过滤 macOS 元数据，拒绝目录穿越和重复文件，跳过 TAR 链接。

| 选项 | 行为 |
| --- | --- |
| `X-Slug` | 默认生成 6 位短名。自定义用 2–48 位小写字母、数字或内部连字符。避免 `admin`、`drop`、`api` 等[保留名](../src/shared/constants.ts)。 |
| `X-TTL` | `1h`、`24h`、`7d`、`30d`、`never`。新站点默认 7 天。永久站点未传 TTL 时沿用永久状态。 |
| 更新 | 管理员或原创建设备需明确确认同名更新。使用 [两步发布](COMMANDS.md)，默认保留三版，含在线版。更新默认沿用原到期时间。 |
| 永久与锁定 | Pin 取消过期时间。取消 Pin 后重新按默认时长计时，默认永久时取 7 天。锁定阻止覆盖和设备删除，管理员仍可确认销毁。 |

不使用配对文件时，可向管理域名直接发送 `PUT /`、`PUT /my-app?ttl=24h`、`DELETE /my-app`，或 `PUT /_deploy` 和 `DELETE /_deploy`。
Bearer 和 HTTP Basic 只接受设备 API Key，不能使用管理员账号密码。请勿将密钥写入公开脚本、URL、调试输出或浏览器存储。
只有管理员可以查看设备、批准授权、修改配置或管理其他设备的站点。

| 状态 | 下一步 |
| --- | --- |
| 401 | 用 `test -f "$HOME/.config/openhtml/curlrc"` 检查配对。已带 `-K` 仍失败时重新配对。 |
| 403 / 423 | 检查站点归属、锁定状态和请求来源。 |
| 409 | 网址已被占用或状态已变化。核对目标后再决定是否更新，不自动重试覆盖。 |
| 410 | 预览已到期。清理完成后原地址返回 404。 |
| 413 | 检查上传、单文件、文件数和解包上限，精简文件后再试。 |

## 运行方式

```text
浏览器 / curl / AI Agent
          │
          ▼
 Cloudflare Worker · Hono 先检查 Host
          ├─ drop.example.com
          │    ├─ /_deploy、/auth/setup、/llms.txt
          │    ├─ /api/* ── 管理、设备配对、D1 设置
          │    └─ ASSETS ── React 19 + TanStack Router / Query + Tailwind CSS v4
          └─ p-<slug>.example.com
               ├─ D1 读取站点版本、有效期和根目录
               ├─ StorageAdapter ── 私有 R2
               └─ 过期立即返回 410，waitUntil 清理
 定时触发器 ── 批量回收过期站点与废弃版本
```

[Worker 配置](../cloudflare.config.ts) 始终将请求先交给 Worker。预览路径依次尝试文件、目录的 `index.html` 和符合 Accept 条件的无扩展名 SPA 路由。
公开文件默认每次检查更新，支持 ETag / 304。可在系统和网页上设置不缓存、5 分钟或 1 小时。私密内容与历史预览强制禁止存储。
目前提供 R2 和内存测试适配器。自定义 S3、Docker 存储可从 [StorageAdapter](../src/worker/storage/adapter.ts) 扩展。

**访问边界。** 密码页由管理域名提供，验证后使用独立临时主机。只转发原分享地址。网关检查资源访问，R2 必须保持私有。公开网页的 noindex 不限制访问。
预览页面允许本地脚本和内联交互，默认限制外部 CDN、网络请求、表单和 Service Worker。请把依赖打包进网页。上传内容仍可能诱导用户操作，浏览器限制无法保证内容可信。使用专用域名，避免与敏感业务共享根域 Cookie。
D1 只保存设备令牌摘要和短掩码。删除云端文件无法撤回访客已经下载或缓存的副本。

### 配置与限制

Worker 仅绑定 `BUCKET`、`DB`、`ASSETS`。管理员密码经独立随机盐和 PBKDF2 处理。会话令牌只存摘要，退出时立即撤销。
管理台「系统设置」中，「域名与发布」管理域名和发布默认值，「资源管理」调整版本、缓存和上传限制，也可以手动清理存储。保存后 D1 在下个请求生效。更改域名前先处理 Worker 路由、DNS 与证书。不要将曾用于不可信预览的主机名改为管理台地址。

| D1 设置 | 初始值 | 用途 |
| --- | --- | --- |
| `base_domain` | 空 | 部署时设置，或首次在 `drop.<域名>` 完成初始化时推导 |
| `admin_subdomain` | `drop` | 管理台和部署入口 |
| `preview_prefix` | `p-` | 留空使用 `<slug>.<根域名>`，修改会改变已有链接 |
| `default_ttl` | `7d` | 新站点默认有效期 |
| `max_upload_mb` | `25` | 所有上传共用的输入上限，允许设置 1–32 MiB |

- 默认单文件 20 MiB、每站 500 个文件、总解包 100 MiB，ZIP 另有 32 MiB 硬上限。每包最多 8,192 个条目。站点只能收紧系统限制。ZIP 仅支持普通存储或 Deflate，拒绝加密、ZIP64 和嵌套包。TAR 流式处理。
- 这些是应用保护上限。实际容量还取决于 [Cloudflare 平台限制](https://developers.cloudflare.com/workers/platform/limits/)，包括请求体、CPU、子请求和存储配额。Free 计划每次请求 CPU 预算为 10 ms，含大量文件的站点和高压缩率 ZIP 可能提前触及限制。
- 每小时第 17 分钟最多下线 50 个过期站点，每轮回收最多 16 个版本前缀。删除先撤销访问，文件随后清理。停用 Cron 时过期校验仍生效，请在设置页手动清理。
- 使用原生 gzip 解压。为接收 macOS `bsdtar` 管道的零填充，[兼容性设置](https://developers.cloudflare.com/workers/configuration/compatibility-flags/) 关闭严格尾部检查，读取器另验 gzip 长度、TAR 校验和及结束块。

已有实例可以直接请 Agent 检查版本、升级服务或修复域名。默认只提醒，管理员可以单独授权定期安装兼容补丁。详见[升级、修复和回退](UPGRADE.md)。

## 本地开发

使用 `.node-version` 中的 Node 24 LTS 和 pnpm 10，从仓库根目录启动。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开终端输出的 `http://localhost:5173`，填写用户名和密码即可创建管理员账号。已初始化则直接登录。
本地 D1 会自动初始化，R2 和 D1 都由本机模拟。无需设置真实域名或登录 Cloudflare。
本地预览使用 `http://<slug>.localhost:5173`，不加远端前缀。只在裸 `http://localhost` 使用开发 Cookie。

```sh
pnpm test
pnpm typecheck
pnpm build
```

需要预检部署时，全局安装或更新 Cloudflare CLI，再直接运行 `cf`。

```sh
npm install -g cf@latest
cf deploy --prebuilt --dry-run
```

测试覆盖上传、设备授权、覆盖竞态、过期清理、归档解析与 workerd 集成。构建产物在 `.cloudflare/output/v1/`。
真实部署前请阅读 [AGENT_DEPLOY.md](../AGENT_DEPLOY.md)。源码修改约定见 [AGENTS.md](../AGENTS.md)。

## 许可

[MIT](../LICENSE)
