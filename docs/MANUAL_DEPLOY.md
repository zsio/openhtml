# 源码部署与旧实例维护

此页供明确需要自行构建、处理旧数据库或自定义资源的维护者使用。常规搭建与升级请用 [Agent 部署指南](../AGENT_DEPLOY.md)。
先完成主指南的身份、授权、域名确认，再按本页核对资源。任何权限、冲突、完整性或归属检查失败都必须停止。不得用源码部署绕过失败的检查。
从主指南第 2 步获取 `ZONE`、`HOST`、`ADMIN`、`PREFIX`，从所选 Zone 查询结果取 `ACCOUNT_ID` 和 `ZONE_ID`。仅在本地部署副本的 `cloudflare.config.ts` 顶层设置对应 `accountId`，不要提交该文件。

## 检查资源、DNS 和路由冲突

```sh
cf r2 buckets list
cf d1 list --name openhtml-db
cf workers scripts search --name openhtml
cf workers list --page 1 --per-page 10
cf dns records list --zone "$ZONE_ID" --name "$HOST"
cf dns records list --zone "$ZONE_ID" --name "*.$ZONE"
cf dns records list --zone "$ZONE_ID" --per-page 100 --page 1
cf ssl certificate-packs list --zone "$ZONE_ID"
```

逐页检查 `cf workers list` 返回的每个 Worker 的 `references.domains`，按 `zone_id` 和 `hostname` 核对自定义域名。
该字段不包含区域路由。用下列脚本沿用全局 cf 登录，只读查询路由和自定义域名。使用命名配置时，在同一终端导出 `CLOUDFLARE_AUTH_PROFILE`。
若新版 cf 的内部接口变化导致脚本无法运行，用 `cf cli search` 查找对应的只读命令。未完整核验前停止部署，禁止用写操作探测路由。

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

## 建立存储、初始化 D1、配置并预检部署

用一句话列出目标账号、域名、管理台和预览示例，以及准备新建或复用的资源、管理和预览路由和可能的费用。确保实际改动在用户确认的范围内，预检全部通过才继续。

只对缺少的专用资源执行创建。记录 D1 返回的 UUID。保留 `--sql=` 中的等号，避免把 SQL 开头的注释当成命令选项。

```sh
cf r2 buckets create --name openhtml-sites
cf d1 create --name openhtml-db
DB_ID='替换为 D1 UUID'
cf d1 query "$DB_ID" --sql="$(cat migrations/0001_init.sql)"
cf d1 query "$DB_ID" --sql="$(cat migrations/0002_versions.sql)"
cf d1 query "$DB_ID" --sql="$(cat migrations/0003_accounts.sql)"
```

旧实例先按 [迁移与回退指南](UPGRADE.md) 核对备份和停写窗口，从 0001 升级依次执行 0002、0003，从 0002 升级只执行 0003。保留管理域名及临时访问域名路由。

仅在新实例上写入用户确认的值。旧实例先查询当前设置，避免每次升级重置它们。

```sh
cf d1 query "$DB_ID" --sql "UPDATE settings SET value=CASE key WHEN 'base_domain' THEN ? WHEN 'admin_subdomain' THEN ? WHEN 'preview_prefix' THEN ? END, updated_at=unixepoch()*1000 WHERE key IN ('base_domain','admin_subdomain','preview_prefix')" --params "$ZONE" "$ADMIN" "$PREFIX"
cf d1 query "$DB_ID" --sql "SELECT key,value FROM settings ORDER BY key"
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
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm build
cf deploy --prebuilt --dry-run
```

核对产物路径 `.cloudflare/output/v1/`、目标账号、两个路由、数据库 UUID、桶与 Static Assets。
每次修改配置后重新构建，`--prebuilt` 只消费最近一次构建结果。

若真实部署明确报告 Cron Trigger 达到[账号上限](https://developers.cloudflare.com/workers/platform/limits/)，
只移除 `triggers.scheduled(...)`，保留两条 fetch 路由，重新构建、预检并重试。
告诉用户过期访问仍返回 410 并安排清理，未再访问的对象与待回收版本需恢复定时任务才能自动回收。
若失败发生在上传之后，先检查已生效的版本和密钥，避免重复创建或轮换凭证。

## 发布 Worker、配置代理 DNS 并初始化账号

**新实例上线前确保所有者现在就能建号。** 第一个成功提交的人会成为唯一管理员。提前给出登录网址，如所有者不在场，暂停在开放公网之前。域名可访问后立即引导建号，不要先做耗时验收。

```sh
cf deploy --prebuilt
```

新版不接收管理员密钥。旧版升级先按 [升级指南](UPGRADE.md) 处理。
更新 DNS 前再次核对本页的资源与路由。仅对**缺少且已确认**的记录逐项创建橙云代理，绝不改写既有记录。

```sh
cf dns records create --zone "$ZONE_ID" --body "{\"type\":\"AAAA\",\"name\":\"$HOST\",\"content\":\"100::\",\"proxied\":true,\"ttl\":1}"
cf dns records create --zone "$ZONE_ID" --body "{\"type\":\"AAAA\",\"name\":\"*.$ZONE\",\"content\":\"100::\",\"proxied\":true,\"ttl\":1}"
curl -qfsS "https://$HOST/llms.txt"
```

上线后回到 [第 5 步](../AGENT_DEPLOY.md#step-5--上线与初始化)，按主指南完成建号、Skill 与设备验收。
