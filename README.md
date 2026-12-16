# OpenHTML

**把 AI 做好的演示文稿、报告和交互网页，变成一个可以直接发给同事的链接。**

OpenHTML 是开源、自托管的静态网页分享工具。团队管理员搭建一次，办公人员可以让已配对的 AI 助手代发，也可以自己在管理台拖入文件。收件人点开链接就能看，无需安装软件、解压文件或注册账号。

给已配对的 AI 助手发这样一句话就可以开始分享。

> 把刚做好的活动介绍页和配图一起发出去，保留 7 天。检查图片和翻页按钮能不能用，把链接发给我。

**当前版本只适合公开内容。** 拿到链接的人都能访问。管理台登录和设备配对只限制谁能发布。尚无访客密码、病毒扫描或历史版本恢复。指定已有网址可能直接覆盖原内容。请勿上传内部报告、个人信息、密钥或整个项目源码。

## 现在怎么分享

1. **准备文件。** 单个 HTML 可以直接上传。页面引用了本地图片、字体或脚本时，把它们和入口文件 `index.html` 一起放进专用文件夹。
2. **发布。** 让已配对的助手发布，或登录管理台拖入文件、文件夹或压缩包。第一次分享建议留空子域名，由系统生成新地址。默认有效期为 7 天，管理员可以调整。
3. **检查并转发。** 打开链接，确认图片、图表和交互正常，再复制链接发给收件人。需要提前停止分享时，可在管理台销毁站点。已下载或缓存的副本无法撤回。

[产品与任务计划](docs/ROADMAP.md) 区分现有能力、已确定的需求和待验证方案。下文命令只描述当前实现。

### 给管理员和 Agent

服务运行在一个 Cloudflare Worker 上。配对后，单个页面用 `curl` 就能发布，整个目录可以通过 `tar` 管道上传。

```sh
tar -czf - -C ./dist . | curl -K "$HOME/.config/openhtml/curlrc" -T -
# https://p-k9x2m8.example.com
```

![OpenHTML 管理台，包含拖放上传、自定义子域名、有效期和站点列表](docs/dashboard.png)

## 从哪里开始

- **还没有服务端**　克隆本仓库，在仓库根目录打开你的 Coding Agent，把下面这句话发给它。

  > 请阅读 AGENT_DEPLOY.md，帮我把 OpenHTML 部署到我的 Cloudflare 账号。先列出我能选择的域名，核对 DNS 和 Worker 路由冲突，再完成部署、首台电脑配对和 Hello World 验收。

  需要一个已接入 Cloudflare 的专用域名和已开通的 R2。完整步骤见 [Agent 部署指南](AGENT_DEPLOY.md)。通配路由可能影响同域其他橙云服务，请使用专用 Zone。

- **已有服务端**　用管理员密钥登录 `https://drop.example.com`，拖入 HTML、文件夹或压缩包。要从终端或 Agent 发布，按下文配对。示例中的域名请换成你的管理台地址。

## 配对一次

仅在信任该管理台及其脚本时运行。浏览器打开后，核对机器名和配对码，点击「批准设备」。配对码 10 分钟有效。

```sh
curl -fsSL https://drop.example.com/auth/setup | sh
```

脚本将地址和设备凭证存到独立的 `$HOME/.config/openhtml/curlrc`，权限为 `0600`。不会修改全局 `~/.curlrc`。
每台电脑有独立凭证。设备丢失时，在「设备」页吊销即可。重新配对会替换本机配置。

## 给 AI Agent 安装发布 Skill

在克隆后的仓库根目录执行一行命令。

```sh
npx skills add ./skills/openhtml -g
```

若仓库已在 GitHub 发布，可用 `npx skills add <owner>/openhtml -g`，将 `<owner>` 换成实际用户名或组织名。
[内置 Skill](skills/openhtml/SKILL.md) 可安装到 `~/.agents/skills/openhtml`。安装后可以用自然语言发布站点。

> 把这份可公开的 HTML 演示文稿用 OpenHTML 分享 24 小时，生成新网址，确认能打开后把链接给我。

Agent 只检查配置文件是否存在，将路径直接交给 curl。请勿把凭证复制进对话。实例还在 `/llms.txt` 提供命令说明。

## curl 速查

```sh
# 独立页面
curl -K "$HOME/.config/openhtml/curlrc" -T demo.html

# 构建目录，以当前目录的内容作为网站根目录
tar -czf - -C ./dist . | curl -K "$HOME/.config/openhtml/curlrc" -T -

# 仅在明确要更新 my-app 时使用。当前服务不会额外询问，旧版会被清理
tar -czf - -C ./build . | curl -K "$HOME/.config/openhtml/curlrc" -H "X-Slug: my-app" -H "X-TTL: 24h" -T -

# 上传已有 ZIP，返回含 url、文件数量、大小、来源、锁定状态和到期时间的 JSON
curl -K "$HOME/.config/openhtml/curlrc" -H "Accept: application/json" -T site.zip

# 立即销毁指定站点
curl -K "$HOME/.config/openhtml/curlrc" -X DELETE -H "X-Slug: my-app"
```

默认返回一行预览地址。单文件统一作为 `index.html`，有相对引用时请一起上传依赖文件。目录可带一层 `dist/` 等外壳。
支持未压缩 USTAR、gzip TAR、PAX 长路径、中文文件名和 ZIP。过滤 macOS 元数据，拒绝目录穿越和重复文件，跳过 TAR 链接。

| 选项 | 行为 |
| --- | --- |
| `X-Slug` | 默认生成 6 位短名。自定义用 2–48 位小写字母、数字或内部连字符。避免 `admin`、`drop`、`api` 等[保留名](src/shared/constants.ts)。 |
| `X-TTL` | `1h`、`24h`、`7d`、`30d`、`never`。新站点默认 7 天。永久站点未传 TTL 时沿用永久状态。 |
| 更新 | 管理员或原创建设备可以更新未锁定站点。上传到独立版本，成功后切换并清理旧文件。 |
| 永久与锁定 | Pin 取消过期时间。取消 Pin 后重新按默认时长计时，默认永久时取 7 天。锁定阻止覆盖和设备删除，管理员仍可确认销毁。 |

不使用配对文件时，可向管理域名直接发送 `PUT /`、`PUT /my-app?ttl=24h`、`DELETE /my-app`，或 `PUT /_deploy` 和 `DELETE /_deploy`。
支持 Bearer 和 HTTP Basic（如 netrc 的 password 字段）。请勿将密钥写入公开脚本、URL、调试输出或浏览器存储。
只有管理员可以查看设备、批准授权、修改配置或管理其他设备的站点。

| 状态 | 下一步 |
| --- | --- |
| 401 | 用 `test -f "$HOME/.config/openhtml/curlrc"` 检查配对。已带 `-K` 仍失败时重新配对。 |
| 403 / 423 | 检查站点归属、锁定状态和请求来源。 |
| 409 | 上传时站点已发生变化，刷新后确认新状态。 |
| 410 | 预览已到期。清理完成后原地址返回 404。 |
| 413 | ZIP 太大，改用 `tar -czf -` 上传构建目录。 |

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

[Worker 配置](cloudflare.config.ts) 始终将请求先交给 Worker。预览路径依次尝试文件、目录的 `index.html` 和符合 Accept 条件的无扩展名 SPA 路由。
HTML 使用 UTF-8 和 `no-cache`，其他资源缓存一小时并支持 ETag / 304。覆盖更新时建议使用带内容哈希的资源文件名。
目前提供 R2 和内存测试适配器。自定义 S3、Docker 存储可从 [StorageAdapter](src/worker/storage/adapter.ts) 扩展。

**公开边界。** 拿到 URL 的人可以访问预览。`noindex` 不能提供访问控制。只发布可公开的静态文件，避免上传源码、环境文件和私钥。
预览页面可以执行脚本，请与敏感业务使用独立域名，避免共享根域 Cookie。HTTPS 管理会话使用 [`__Host-` Cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)，并校验写操作来源。
D1 只保存设备令牌摘要和短掩码。删除云端文件无法撤回访客已经下载或缓存的副本。

### 配置与限制

Worker 仅绑定 `BUCKET`、`DB`、`ASSETS` 和唯一 Secret `ADMIN_TOKEN`。
管理台「设置」页保存后，D1 在下个请求生效。更改域名前先处理 Worker 路由、DNS 与证书。不要将曾用于不可信预览的主机名改为管理台地址。

| D1 设置 | 初始值 | 用途 |
| --- | --- | --- |
| `base_domain` | 空 | 部署时设置，或首次在 `drop.<域名>` 用管理员密钥认证成功时推导 |
| `admin_subdomain` | `drop` | 管理台和部署入口 |
| `preview_prefix` | `p-` | 留空使用 `<slug>.<根域名>`，修改会改变已有链接 |
| `default_ttl` | `7d` | 新站点默认有效期 |
| `max_upload_mb` | `25` | ZIP 直传限制，允许设置 1–32 MiB |

- ZIP 在内存解压，解包上限为 32 MiB。TAR 逐项写入，解包上限为 512 MiB。每包最多 4,096 个有效文件。无长度信息的单 HTML 最多 32 MiB。
- 这些是应用保护上限。实际容量还取决于 [Cloudflare 平台限制](https://developers.cloudflare.com/workers/platform/limits/)，包括请求体、CPU、子请求和存储配额。Free 计划每次请求 CPU 预算为 10 ms，含大量文件的站点和高压缩率 ZIP 可能提前触及限制。
- 默认每小时第 17 分钟运行一次清理。Cron 名额不足时可去掉定时触发器。访问时仍会拒绝过期内容并安排删除，未再访问的旧数据可能继续占用存储。
- 使用原生 gzip 解压。为接收 macOS `bsdtar` 管道的零填充，[兼容性设置](https://developers.cloudflare.com/workers/configuration/compatibility-flags/) 关闭严格尾部检查，读取器另验 gzip 长度、TAR 校验和及结束块。

## 本地开发

使用 `.node-version` 中的 Node 24 LTS 和 pnpm 10，从仓库根目录启动。

```sh
pnpm install --frozen-lockfile
test -f .dev.vars || cp .dev.vars.example .dev.vars
pnpm dev
```

打开终端输出的 `http://localhost:5173`，用 `.dev.vars` 中的开发密钥登录。示例密钥仅用于本地回环地址。
本地 D1 会自动初始化，R2 和 D1 都由本机模拟。无需设置真实域名或登录 Cloudflare。
本地预览使用 `http://<slug>.localhost:5173`，不加远端前缀。只在裸 `http://localhost` 使用开发 Cookie。

```sh
pnpm test
pnpm typecheck
pnpm build
pnpm exec cf deploy --prebuilt --dry-run
```

测试覆盖上传、设备授权、覆盖竞态、过期清理、归档解析与 workerd 集成。构建产物在 `.cloudflare/output/v1/`。
真实部署前请阅读 [AGENT_DEPLOY.md](AGENT_DEPLOY.md)。源码修改约定见 [AGENTS.md](AGENTS.md)。

## 许可

[MIT](LICENSE)
