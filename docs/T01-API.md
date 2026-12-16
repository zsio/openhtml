# T01 · 谁可以做什么，网页和 curl 如何调用

[任务计划](ROADMAP.md) · [当前使用说明](../README.md) · [开发约束](../AGENTS.md)

**设计阶段存档。** 当前实现以 [实际命令表](COMMANDS.md) 为准。部分字段、错误码、认证路由和清理方式在实现阶段做了调整。 第 1 节记录本次源码核对结果。第 2 节起是供 T02–T10 实现与测试的设计选择。尤其不能把新密码参数附加到旧上传命令上，旧服务可能忽略参数并公开文件。

## 1. 当前入口和权限

核对依据为 [Host 分流](../src/worker/index.ts)、[身份中间件](../src/worker/auth/middleware.ts)、[管理接口](../src/worker/routes/api.ts)、[发布接口](../src/worker/routes/deploy.ts)、[预览](../src/worker/routes/preview.ts) 和 [网页路由](../src/web/router.tsx)。下表中的路径属于管理域名，末行除外。

| 现有入口 | 当前调用方和行为 |
| --- | --- |
| 登录页 `/login` · `POST /api/auth/login` | 管理员密钥换管理会话。会话查询 `GET /api/auth/session` 和退出 `POST /api/auth/logout` 仅管理员 |
| `GET /auth/setup`、`GET /llms.txt` | 公开安装脚本与使用说明。获取说明不会授权 |
| `POST /api/auth/device/start`、`POST /api/auth/device/poll` | 可匿名发起配对。轮询需要私有 secret，管理员批准后仅能兑换一次，配对码单独无效 |
| `/approve/:code` · `GET /api/auth/device/:code`、`POST /api/auth/device/:code/approve` | 仅管理员查看与批准 |
| `/devices` · `GET /api/devices`、`DELETE /api/devices/:id` | 仅管理员列出和吊销设备 |
| `/settings` · `GET /api/settings`、`PUT /api/settings` | 仅管理员，现有 PUT 接收完整设置 |
| `/` · `GET /api/sites`、`PUT /api/sites` | 仅管理员列出有效站点、发布或替换。上传表单总是传有效期 |
| 站点行 · `PATCH /api/sites/:slug`、`DELETE /api/sites/:slug` | 仅管理员，每次 PATCH 只改永久或锁定之一。管理员可删除锁定站点 |
| `PUT /_deploy`、`PUT /`、`PUT /:slug` | 管理员和设备均可新建。管理员或原创建设备可直接覆盖未锁定站点。管理员更新保留原 owner，上传来源会变 |
| `DELETE /_deploy`、`DELETE /:slug` | 管理员可删全部，设备只能删自己的未锁定站点 |
| 预览域名 `GET/HEAD /*` | 任何人可读有效站点。过期返回 410，回收后 404。管理身份不会给访客额外权限 |

[配对脚本](../src/worker/auth/setup-script.ts) 和 [首台设备脚本](../scripts/bootstrap-device.mjs) 都把目标固定为管理域名的 `/_deploy`。不要给 `curl -K` 再追加另一个 URL，避免多发请求或把授权头带到另一主机。无需读取本机私有配置。

**现存覆盖风险。** [在线说明生成器](../src/worker/routes/meta.ts) 用固定的 `X-Slug: my-app` 演示上传，重复执行可能覆盖同名内容，旧版随后被清理。省略 TTL 时只有永久站点继承永久，其余重新计时。T03 应把默认示例改为随机地址，另列显式更新示例，并同步管理台终端说明、README 和发布 Skill。

## 2. 目标权限矩阵

设备指仍有效的配对身份。归属只由稳定的 owner ID 判断，不能用设备名称、最近上传来源或网址判断。管理员创建的站点没有设备所有者。吊销和重新配对不会移交旧站点。管理台继续使用管理员会话，设备不用管理员登录也能用 curl 完成自己的工作。

| 目标操作 | 管理员 | 原创建设备 | 其他有效设备 | 无管理凭证的访客 |
| --- | --- | --- | --- | --- |
| 新建独立站点 | 可 | 可 | 可 | 否 |
| 列表、详情、发布进度 | 全部 | 仅自己的 | 仅各自的 | 否 |
| 更新内容、标题、备注、有效期、永久保留、缓存、版本上限 | 可 | 可 | 否 | 否 |
| 设密码、重置、改为公开、撤销访客会话 | 可 | 可，受管理员保护策略约束 | 否 | 否 |
| 查看历史、申请历史预览 | 可 | 可 | 否 | 否 |
| 恢复、删除非在线版 | 可 | 可 | 否 | 否 |
| 锁定、解锁、紧急停用、解除停用 | 可 | 否 | 否 | 否 |
| 单删、批删 | 含锁定站点，须明确确认 | 仅自己未锁定的 | 否 | 否 |
| 设备审批、列出与吊销，系统配置、执行清理 | 可 | 否 | 否 | 否 |
| 发起配对、凭私有 secret 轮询 | 可 | 可 | 可 | 可，仅申请 |
| 访问线上内容 | 按访客规则 | 按访客规则 | 按访客规则 | 公开可读，受保护时须认证 |

**限制叠加。** 锁定时所有人都不能覆盖、恢复、删除历史或修改普通站点策略，管理员先解锁；管理员仍可停用、撤销访问或确认删除。停用和隔离阻断所有内容读取及设备写入，管理员只能管理状态、查元数据或删除，解除停用不能绕过扫描。过期站点不可通过更新复活。历史预览同时要求管理侧归属授权和当前访客策略，不能凭版本号直接取文件。

设备新权限包括查询自己的元数据及管理自己站点的策略，不含全局设置。为避免设备取消管理员设置的密码，管理员可设置站点保护下限。建议管理员对设备站点启用密码时默认同时限定仅管理员可更改该保护；响应返回可执行操作与限制原因。此策略仍需产品确认，T02 预留策略字段。

## 3. 统一调用约定

建议让管理台和 curl 共用一个新增的 `POST /_deploy`，沿用已有配对文件。只在管理域名接收，复用现有身份和 Cookie 写入来源校验。JSON 命令采用严格的、有类型的 action 联合，映射到固定业务函数。禁止透传任意 URL、方法或查询。已有管理 RPC 保留原权限，并调用同一组业务函数。

- 命令体为 JSON，必填 `action`。所有命令以 JSON 返回。成功包含 `contract: 1`、`action` 和 `data`。仅返回调用者有权查看的字段。时间为 Unix 毫秒，大小为字节。
- 详情返回 `site_id, slug, url, revision, current_version_id, title, note, expires_at, is_pinned, is_locked, state, access, cache, retain, files, bytes, allowed_actions`。策略字段区分显式值和生效值。列表返回 `items, next_cursor`，先按身份过滤再分页。
- 下表 **目标** 表示必填 `site_id` 和 `if_revision`，后者取自详情。不透明修订号随内容、权限或配置变化而更新。站点 ID 永不复用，版本 ID 只标识内容。提交时原子复核身份有效性、归属、锁、状态和修订号。版本恢复、清理须互斥。
- 参数缺省表示保持已有值，新建时采用默认值。仅明确允许的字段接受 JSON null。拒绝空密码、未知字段、冲突参数、重复选择器和无意义的空修改。错误时不得降级为公开发布。
- 管理操作响应及凭证交换一律 `no-store`。管理 Cookie、设备令牌、配对 secret、访客凭证分开验证。敏感值不得进入 URL、审计日志、命令参数或通用查询结果。

### 操作表

下表是建议的 JSON 命令名。网页入口描述目标交互，管理台无需为每条命令增加独立按钮。

| 网页入口 | curl 的 action | 输入与结果 |
| --- | --- | --- |
| 打开发布面板 | `capabilities` | 返回契约版本、当前身份可用操作、可用上传格式与生效限额，不泄露系统密钥 |
| 我的网页、搜索、详情 | `sites.list`、`sites.get` | 列表可给 `query, cursor, limit`；详情用 `site_id` 或 `slug` 二选一 |
| 发布、确认替换 | `publish.prepare` | 新建可给 `slug`。更新必须给目标和 `overwrite:true`。可带下节策略。返回一次性上传编号与期限 |
| 上传进度、结果 | `publish.status` | 用 `upload_id` 查本人或管理员可见的状态、失败原因或最终站点，不重复返回密码 |
| 编辑网页、永久保留、更多设置 | `sites.patch` | 目标加 `changes`，返回新详情。永久等价于 `ttl:"never"`，取消永久须指定有限 TTL |
| 访问权限、重置密码 | `access.set` | 目标加 `access`，返回新状态，生成密码时仅在本次响应交付 |
| 让访客重新验证 | `access.revoke` | 目标，提升认证修订号，保留密码 |
| 历史记录 | `versions.list` | `site_id, cursor?`，返回版本 ID、当前标记、创建时间、来源、文件数、大小和状态 |
| 历史预览 | `versions.preview` | `site_id, version_id`，授予受限预览流程，仍须通过 T06 读取检查，不返回 R2 地址 |
| 恢复此版、删除此版 | `versions.restore`、`versions.delete` | 目标加 `version_id, confirm:true`，返回新详情；在线版不可删 |
| 锁定、停用 | `sites.lock`、`sites.suspend` | 目标加布尔 `enabled`。停用时立即撤销会话，恢复不复用旧凭证 |
| 删除、批量删除 | `sites.delete` | `items` 放一个或多个目标，`confirm:true`。锁定站点另需管理员逐项 `confirm_locked:true`。逐项返回成功或错误，不把部分成功当成整批成功 |
| 设备列表、吊销 | `devices.list`、`devices.revoke` | 列表仅含掩码和设备元数据。吊销传 `device_id, confirm:true` |
| 配对审批页 | `devices.request`、`devices.approve` | 用 `code` 查申请；核对设备后用 `code, confirm:true` 批准。令牌仅由原轮询方领取 |
| 系统设置 | `settings.get`、`settings.patch` | 返回设置与修订号；写入传 `if_revision, changes`，仅改明确字段，检查域名冲突 |
| 存储与清理 | `cleanup.run`、`cleanup.status` | 触发传 `confirm:true`，只清符合策略的对象；查 `job_id` 返回进度、失败数、积压量 |

**认证入口例外。** 管理登录、会话、退出、配对申请和轮询沿用第 1 节 HTTP 路径与格式。网页审批和管理员 curl 均可走现有审批 RPC。管理员 curl 使用独立受保护的管理员凭证输入，不能复用设备配置获得管理员权限。收件人通过可信认证页提交密码，拟用认证来源的 `POST /visitor/verify`，请求含服务端签发的站点挑战和密码。浏览器和访客 curl 均通过一次性 POST 交换建立仅目标主机有效的会话，随后用 GET/HEAD 读取。认证来源、交换端点和历史预览隔离由 T06 核定，未通过前不开放。访客请求绝不携带管理配置。

### 发布与配置语义

1. 纯公开随机地址继续支持旧 PUT 单次流式上传和一行 URL。指定名称的新客户端、受保护发布和更新均先调用 `publish.prepare`。准备只检查并绑定意图，绝不改变在线内容。缺省为新建，名称已用返回冲突。更新仅允许针对明确目标，目标消失绝不转为新建。
2. 准备成功返回短时单次 `upload_id`，绑定主体、意图、目标、策略及有效期。按需生成的密码只在准备响应中交付，服务端仅留加盐哈希。上传失败则密码不生效。客户端确认发布成功才向创作者交付链接与密码。准备响应丢失时放弃该准备，不能从状态查询取回明文。
3. 文件走同一地址的 **POST**，带 `Content-Type: application/octet-stream` 和 `X-Upload-Id`，请求体为原始文件或归档流。编号不能替代身份。原子领取一次，重新检查权限、配置和限额。同步完成返回 200，等待扫描返回 202 和状态查询编号。只有 `published` 可报告成功。其他状态为 `prepared, uploading, scanning, rejected, expired`。响应丢失先查状态，禁止盲目重传。
4. 配置可放在准备请求的 `changes` 中，和内容一起生效。单独修改访问权限用 `access.set`，普通 `sites.patch` 不接受访问字段。系统设置复用同类校验，站点不能放宽系统硬限制。

| 字段 | 提议的缺省和清空规则 |
| --- | --- |
| `title, note` | 标题与网址独立。null 恢复自动标题或清空备注，展示时按文本处理 |
| `ttl` | 新建取系统默认，更新省略保留原绝对到期时间。显式 `1h/24h/7d/30d` 从成功提交时重算，`never` 永久，null 无效 |
| `cache` | null 跟随系统，可选 `revalidate`、`no-store` 或带正整数秒数的 `max_age` 对象。受保护内容强制 private、no-store |
| `retain` | null 跟随系统。正整数，默认 3 含当前版。恢复切换指针并保留原版本 ID，不复制对象；优先保留当前版，再按发布时间从新到旧保留。降低上限时先显示影响，实际淘汰需 `confirm_prune:true`，提交后异步回收 |
| `limits` | 按字段限制 `max_files, max_file_bytes, max_upload_bytes, max_expanded_bytes`，正整数，单字段 null 继承。和格式硬上限取更小值 |
| `access` | 新建默认公开，更新缺省保持。`{"mode":"password"}` 沿用有效密码，否则随机生成。可给 `password` 或 `generate:true`，二者互斥。显式 `{"mode":"public","confirm":true}` 撤销会话并清除旧哈希，再开启时重新生成。null 无效 |

系统设置若影响现有站点，须在确认前返回影响范围。建议 T02 为站点和系统策略分别保留修订号，T03 校验准备与实际提交期间策略未变化。扫描状态、站点停用状态和访客认证修订号独立于内容版本，恢复不得复原旧密码或撤销停用。

## 4. 错误与兼容性

新命令失败返回非 2xx、JSON 字符串 `error`（兼容管理台显示）和稳定的 `code`。可带 `field`、`request_id`。只有已授权主体可获得纠正输入所需的目标信息。批量命令先验证整体格式和身份，逐项授权，200 时检查每项 `ok` 及错误码。访客资源错误不带站点管理字段。

```json
{"contract":1,"action":"publish.prepare","code":"SITE_EXISTS","error":"这个网址已被使用，请选择新网址或确认更新原网页。"}
```

| HTTP | code 示例 | 网页与 Agent 的动作 |
| --- | --- | --- |
| 400 / 415 | `INVALID_INPUT`、`UNSUPPORTED_MEDIA` | 修正字段或格式，不自动丢弃保护参数 |
| 401 | `AUTH_REQUIRED`、`VISITOR_AUTH_REQUIRED` | 管理端检查配对或登录。访客导航进入平台认证页，未授权子资源和 HEAD 返回 401 |
| 403 / 404 | `FORBIDDEN`、`NOT_FOUND` | 无管理权限拒绝。设备跨归属详情或历史按不存在处理，列表不包含别人的数据 |
| 409 | `SITE_EXISTS`、`REVISION_CHANGED`、`CURRENT_VERSION`、`UPLOAD_CONSUMED` | 新建撞名不披露归属。重新核对目标和用户意图。绝不自动附加覆盖确认，已消费编号查状态 |
| 410 | `EXPIRED` | 站点、申请或上传准备已过期。已清理资源可返回 404 |
| 413 / 422 | `LIMIT_EXCEEDED`、`CONTENT_REJECTED` | 返回安全可读的限制原因，保留旧版。不得换格式规避限制 |
| 423 | `LOCKED`、`SUSPENDED` | 由管理员处理，不能换入口继续写 |
| 429 / 503 | `RATE_LIMITED`、`SCAN_UNAVAILABLE` | 遵守 Retry-After，强制扫描未完成不得发布 |
| 500 | `INTERNAL_ERROR` | 记录请求编号。状态不明时先查结果，不删除可能已上线的版本 |

| 客户端与服务端组合 | 升级行为 |
| --- | --- |
| 旧 curl → 新服务 | 随机公开上传仍可用，指定未占用名称可新建。所有旧 PUT 路径含管理 RPC 遇同名均拒绝隐式覆盖。锁定与无权请求优先拒绝。简单成功仍返回一行 URL，原 JSON 协商保留。若需异步扫描且旧协议不能表示进度，上传前拒绝并提示升级 |
| 旧管理台 → 新服务 | 保留原查询形状和 `error` 字段，冲突提示刷新。旧完整设置 PUT 仅能改变原五个字段，不能重置新增策略。旧 PATCH 同样执行锁定和保护下限校验 |
| 旧删除入口 → 新服务 | 建议改为拒绝无目标修订号的删除并提示升级到 `sites.delete`，避免陈旧请求删除同名新站。这是额外兼容性取舍，实施前需确认 |
| 新客户端 → 旧服务 | 只先发不含敏感内容的 `capabilities`。必须检查 HTTP、JSON、契约版本和所需操作。404、HTML 或未知契约都停止。受保护发布、覆盖和其他新功能绝不回退到旧 PUT |
| 新客户端 → 新服务 | 能力只列已启用且身份可用的操作。准备和上传都走 POST。扫描中显示等待，发布失败不发送链接。纯公开随机上传仍可用原命令 |

## 5. curl 草案

以下示例用于接口评审，尚不能在现有服务上使用新命令。仅第一条是已有公开发布方式。执行时不要开启 shell 跟踪或输出敏感响应。使用支持 `--fail-with-body` 的 curl，检查返回码和业务状态。命令分段演示，不能整段自动执行。

```sh
# 已有能力，仅公开、随机新网址
curl -q -K "$HOME/.config/openhtml/curlrc" -T ./slides.html
```

```sh
# 提议的 JSON 命令助手。从标准输入读取 JSON，沿用配对目标
openhtml_command() {
  curl -q -K "$HOME/.config/openhtml/curlrc" --fail-with-body \
    -H 'Content-Type: application/json' --data-binary @-
}

printf '%s' '{"action":"capabilities"}' | openhtml_command
printf '%s' '{"action":"sites.list","limit":20}' | openhtml_command
printf '%s' '{"action":"sites.get","slug":"annual-report"}' | openhtml_command
```

```sh
# 新建受保护报告。调用方在内存接收 upload_id 和一次性生成的密码
prepared=$(printf '%s' '{"action":"publish.prepare","slug":"annual-report","changes":{"ttl":"7d","access":{"mode":"password"}}}' | openhtml_command) || exit 1
upload_id=$(printf '%s' "$prepared" | jq -er '.data.upload_id | strings | select(test("^[A-Za-z0-9_-]+$"))') || exit 1

curl -q -K "$HOME/.config/openhtml/curlrc" --fail-with-body -X POST \
  -H 'Content-Type: application/octet-stream' -H "X-Upload-Id: $upload_id" -T ./report.html
# 若返回 202 或连接中断，按编号查状态
printf '{"action":"publish.status","upload_id":"%s"}' "$upload_id" | openhtml_command
# 仅在 published 后通过受控界面向用户交付生成的密码，完成后清除临时变量
unset prepared upload_id
```

以下 JSON 均可单独作为 `openhtml_command` 的标准输入。示例 ID 为占位值，每次写入前取最新详情并核对用户意图。指定密码时由安全输入生成 JSON 流，不能把密码写进命令行。管理员动作使用独立管理员身份。

```jsonl
{"action":"publish.prepare","site_id":"s1","if_revision":"r3","overwrite":true}
{"action":"sites.patch","site_id":"s1","if_revision":"r4","changes":{"cache":null,"note":null,"retain":3}}
{"action":"access.set","site_id":"s1","if_revision":"r5","access":{"mode":"password","generate":true}}
{"action":"versions.list","site_id":"s1"}
{"action":"versions.restore","site_id":"s1","if_revision":"r6","version_id":"v2","confirm":true}
{"action":"sites.delete","items":[{"site_id":"s1","if_revision":"r7"}],"confirm":true}
```

## 6. 后续实现验收清单

以下为待执行用例。当前已有 [鉴权测试](../test/auth.test.ts) 和 [发布测试](../test/deploy.test.ts) 可作为起点。每条业务规则都需验证网页与 curl 的等效结果，并在服务端测试拒绝路径。

| 编号 | 操作与预期 | 负责阶段 |
| --- | --- | --- |
| C01 | 管理员、设备 A/B、匿名分别查列表、详情、设置和设备；A 看不到 B 的数据。管理员替换 A 的站点不改变归属，吊销 A 后未提交上传也不得生效 | T02–03 |
| C02 | 所有旧 PUT 路径重发同名、两个并发新建、确认后锁定或删除重建，均不能错误替换；失败无在线指针变化 | T03 |
| C03 | 发布五次、恢复较早版、降低上限、尝试删除当前版，检查保留集、修订号和清理任务不重叠 | T03、T09 |
| C04 | 超限、扫描拒绝或超时、重复上传、响应丢失，验证旧版可读、状态可查、密码不重复返回 | T04–05、T07 |
| C05 | 开启、指定、沿用、重置、撤销、关闭再开启，跨站和历史附件、HEAD、304、SPA 深链均先验权 | T06–08 |
| C06 | 设备无权降低管理员保护；旧管理台更新设置不清空新字段；缓存继承、显式覆盖和恢复跟随分别验证 | T07–08 |
| C07 | 批删混合归属、锁定和过期目标，核对逐项结果；后台失败不影响已撤销访问的状态 | T09 |
| C08 | 新客户端连接旧服务时只发送能力查询，绝不上传私密内容；模拟 202 时不提前分享。检查 Skill、终端说明和在线示例默认生成新地址 | T10 |
