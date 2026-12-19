# 网页与 curl 操作对照

本文描述本仓库的实现。运行中的实例可能尚未升级，先确认能力。旧服务会忽略它不认识的请求头，切勿用 PUT 发送需要保护的文件。

## 查看服务版本

管理域名的 `GET /api/version` 返回 `name` 和 `version`，不需要登录。可在浏览器打开，或运行 `curl -qfsS https://drop.example.com/api/version`。仅旧版返回的“未知接口”表示该接口尚不可用。升级服务请用[维护指南](UPGRADE.md)，设备 Key 不能用于云资源操作。

## 配对设备

管理台点「连接 AI 助手」。已有平台无需 cf。只检查本机是否有配置时用 `test -f "$HOME/.config/openhtml/curlrc"`。文件存在不代表凭证有效，登录网页也不会授权设备。

仓库根目录或已安装的 Skill 目录中，用 Node LTS、sh 和 curl 执行下列命令（仓库内把 `scripts/` 换成 `skills/openhtml/scripts/`）。仅想检查就只运行 status。管理台地址请替换成自己的可信地址。

```sh
node scripts/device.mjs status https://drop.example.com
node scripts/device.mjs connect https://drop.example.com
```

`status` 可省略地址来验证默认设备。`connect` 复用有效凭证，缺少配置时先查 `GET /api/auth/state`。如为 `setup`，实例所有者先在 `/login` 私下建号，然后重新连接。如为 `ready`，管理员在 `/activate` 输入临时码并核对设备，10 分钟内批准。助手保持进程运行，最终输出 `PAIRED` 和正确管理台地址才算成功。收到 `AUTH_REQUIRED` 或 `OTHER_INSTANCE` 时按 [Skill](../skills/openhtml/SKILL.md#1-verify-or-connect-the-device) 使用独立 HOME，不能覆盖旧配置。拒绝、断网或异常响应不能视为成功。

手动验证时，保持 shell 跟踪关闭，禁止输出配置文件。配置已含 URL，不能再追加第二个 URL。以下 Bash 示例需要 jq 和支持 `--fail-with-body` 的 curl。

```sh
openhtml_command() {
  curl -q -K "$HOME/.config/openhtml/curlrc" --fail-with-body \
    -H 'Content-Type: application/json' --data-binary @-
}

printf '%s' '{"action":"capabilities"}' | openhtml_command
```

要求 HTTP 200、`contract=1`、`action=capabilities`、设备请求的 `data.role=device` 且 `data.actions` 包含所需命令。检查 `data.scan` 是 `disabled` 或 `required`。旧实例返回 HTML、404 或缺少能力时，停止相关操作。公开随机地址仍可直接 PUT。管理台通过同一管理域名的 `POST /_deploy` 使用相同命令。

## 画廊封面

列表继续显示插画。画廊在浏览器中按需渲染当前公开版本的静态首屏，每张最多读取 20 个文件、合计 8 MiB。每次最多同时生成两张，不请求外站。密码保护、已停用、已过期和历史版本不开放封面读取。

对于依赖脚本的公开页面，可在入口 HTML 的 `<head>` 中加入 `<meta name="openhtml:cover" content="cover.png">` 并把本地首屏截图放在入口文件旁。支持 PNG、JPEG 和 WebP，建议 1280 × 720。截图和网页一起公开，更新时需同步更换。在工作台选择整个成品文件夹，或按原有流程用 curl 上传同一目录的打包结果。已有链接仍须走确认更新流程。

浏览器从预览域名读取首屏素材，携带管理台来源和当前版本号。以下命令与画廊读取同一个文件，无需管理凭据。将 `VERSION` 换成 `sites.get` 返回的 `current_version_id`，域名换成实际值。

```sh
curl -qfsS -H 'Origin: https://drop.example.com' \
  "https://p-demo.example.com/?__openhtml_cover=$VERSION" -o index-preview.html
```

响应是指定的公开原文件，合成缩略图由浏览器完成。版本或来源不匹配、受保护、已停用、文件不存在时返回 404。到期且尚未回收时返回 410。不要向预览域名发送设备密钥或登录凭据。

## 发布带密码的报告

先准备目标。新建可以省略 slug。密码模式下不传密码时，服务端沿用现有密码，没有有效密码才生成。

```sh
set -euo pipefail
capabilities=$(printf '%s' '{"action":"capabilities"}' | openhtml_command)
printf '%s' "$capabilities" | jq -e '.contract==1 and (.data.actions | contains(["publish.prepare","access.set"]))' >/dev/null
prepared=$(printf '%s' '{"action":"publish.prepare","changes":{"ttl":"7d","access":{"mode":"password"}}}' | openhtml_command)
upload_id=$(printf '%s' "$prepared" | jq -er '.data.upload_id | select(test("^[a-f0-9-]{36}$"))')
result=$(curl -q -K "$HOME/.config/openhtml/curlrc" --fail-with-body -X POST \
  -H 'Content-Type: application/octet-stream' -H "X-Upload-Id: $upload_id" -T ./report.html)
printf '%s' "$result" | jq -er '.data | select(.status=="published") | .site.url'
```

准备结果中的 `data.generated_password` 只提供一次。发布成功后由调用方从内存中的 `prepared` 提取并私下交付收件人，随后 `unset prepared`。不要把整个响应写进日志。自定义密码通过安全输入构建 JSON 标准输入，字段为 `changes.access.password`，长度 8–128 个字符。密码不可放入命令行、URL 或管理凭证文件。上传编号有效期 10 分钟，绑定操作人，只能领取一次。目录可把 TAR 流送入同一 POST 并将 `-T ./report.html` 改为 `-T -`。

上传连接中断时使用 `{"action":"publish.status","upload_id":"…"}`，检查 `status` 和 `current`。准备、上传、扫描中、拒绝或已过期均不能报告成功。上传结束约一小时后记录可被清理。不要盲目重传。

## 更新同一链接

```sh
current=$(printf '%s' '{"action":"sites.get","slug":"annual-report"}' | openhtml_command)
printf '%s' "$current" | jq '.data | {url,title,revision,expires_at,is_locked,protected}'
```

网页端从「我的分享」→「更多操作」→「更新网页」选择新文件，核对原地址和更新时间后确认。使用 curl 时，确认用户确实要求替换这个网页后，使用刚看过的修订号。

```sh
prepared=$(printf '%s' "$current" | jq -c '{action:"publish.prepare",site_id:.data.site_id,if_revision:.data.revision,overwrite:true}' | openhtml_command)
```

接着复用上一节从提取 upload_id 开始的上传步骤。更新省略 changes 时保留绝对到期时间、密码和站点策略。显式 TTL 从成功发布时重新计算。提交冲突必须重新核对目标。旧客户端所有同名 PUT 都会失败，不允许自动补确认。

## 命令表

“目标”代表 `site_id` 和最新整数 `if_revision`。操作后刷新详情。普通设备仅管理自己创建的站点，管理员可跨设备。时间为 Unix 毫秒。错误含可读的 error 字段，命令失败时同时检查 HTTP 状态与 code。

| 网页 | action | 必要输入与行为 |
| --- | --- | --- |
| 我的分享、搜索 | sites.list / sites.get | 列表支持 query、cursor、limit（1–100）。详情指定 slug 或 site_id 之一 |
| 发布 / 确认更新 | publish.prepare / publish.status | 见上文。准备只支持 changes.ttl 与 changes.access。完成后其他策略可单独编辑 |
| 历史版本与设置 | sites.patch | 目标和 changes。可改 title、note、ttl、retain、cache、max_files、max_file_mb、max_upload_mb、max_expanded_mb。null 清空标题、备注或继承系统策略，ttl 不接受 null。降低保留上限另传 confirm_prune=true |
| 永久保留 | sites.patch | changes.ttl 设为 never，恢复计时传有限 TTL |
| 访问权限 | access.set | 目标和 access。mode=password 可附 password 或 generate=true 二选一。改公开用 mode=public 和 access.confirm=true，清除旧哈希。管理员设的保护只能由管理员更改 |
| 让访客重新验证 | access.revoke | 目标。立即作废会话，保留密码 |
| 版本列表 | versions.list | site_id，返回数组。与详情的 current_version_id 对照 |
| 历史预览 | versions.preview | site_id、version_id。60 秒内把返回的 history 表单字段 POST 到管理域名下的 endpoint，仍需通过现有密码验证 |
| 恢复 / 删除旧版本 | versions.restore / versions.delete | 目标、version_id、confirm=true。恢复切换内容指针，保留原访问策略，不复制对象 |
| 锁定 / 停止分享 | sites.lock / sites.suspend | 仅管理员，目标和 enabled 布尔值。停止分享会撤销访客会话 |
| 批量删除 | sites.delete | confirm=true，items 为 1–10 个目标。管理员删除锁定项需在该项附 confirm_locked=true。逐项检查 ok，成功项立即下线 |
| 系统限制 | settings.get / settings.patch | 管理员读策略；写入带 if_revision 和 changes，可修改 retain、cache、max_files、max_file_mb、max_expanded_mb。降低保留数量另传 confirm_prune=true |
| 存储清理 | cleanup.status / cleanup.run | 管理员查待回收记录数或带 confirm=true 同步执行一轮。返回 expired、queued、deleted、failed、pending。pending 包含尚未到期的暂存记录 |

缓存值为字符串 `revalidate`、`no-store`、`300` 或 `3600`。受保护内容和历史预览一律禁止存储。版本数量 1–20，含当前版本。设备无权管理系统或解除锁定。原 DELETE 路径仍按名称工作，自动化优先使用带修订号的 sites.delete。

### 管理员专用 RPC

管理员账号密码只在登录时提交。管理操作使用会话 Cookie，写请求必须附带同源 Origin。
下列 Bash 示例由管理员自己在私密终端执行。设备和 Agent 走上方配对流程，无需掌握密码。
首次创建管理员时将 `login` 改为 `setup`，JSON 正文同样只需 username 和 password。不要把密码或会话放进参数或日志。

```bash
(
  set -euo pipefail
  set +x
  umask 077
  base=https://drop.example.com
  jar=$(mktemp)
  trap 'rm -f "$jar"' EXIT
  read -r -p '管理员账号 ' account
  read -rs -p '管理员密码 ' password
  printf '%s' "$password" | jq -Rs --arg username "$account" '{username:$username,password:.}' |
    curl -qfsS -c "$jar" -H "Origin: $base" -H 'Content-Type: application/json' --data-binary @- "$base/api/auth/login"
  unset password
  curl -qfsS -b "$jar" "$base/api/devices"
  curl -qfsS -b "$jar" -H "Origin: $base" -X POST "$base/api/auth/logout"
)
```

| 网页 | HTTP 调用 |
| --- | --- |
| 首次设置 | GET /api/auth/state 返回 setup 或 ready。POST /api/auth/setup 提交 username、password，创建唯一管理员并登录。重复创建返回 409 |
| 修改密码 | POST /api/auth/password 提交 current、password。所有网页会话失效，设备 Key 保留 |
| 管理登录、会话、退出 | POST /api/auth/login，GET /api/auth/session，POST /api/auth/logout |
| 配对申请、轮询 | POST /api/auth/device/start 和 /poll，由安装脚本处理 |
| 审批设备 | GET /api/auth/device/:code，POST /api/auth/device/:code/approve 或 /reject |
| 创建、重命名 API Key | POST /api/devices 或 PATCH /api/devices/:id，JSON 字段 name。只在创建时返回一次完整 token，妥善保管 |
| 设备列表、吊销 | GET /api/devices，DELETE /api/devices/:id |
| 域名、有效期、上传上限 | GET /api/settings，PUT /api/settings 提交完整原五项，不会覆盖扩展策略 |

### 收件人访问

浏览器打开正式分享网址。平台认证页仅由可信管理域名提供。每次从原链接进入受保护内容都需验证。不要分享验证后的临时域名。

访客 curl 绝不使用管理配置。向已确认的管理域名 `POST /visitor/<slug>`，用 `Accept: application/json` 和 `--data-urlencode password@-` 从标准输入提交密码。验证响应 endpoint 是本实例同协议、同端口的预览子域名且路径恰为 `/_visit`，再向它 POST 表单 ticket 和可选站内 path，接收 303 和 Cookie。用独立临时 Cookie jar 读取该主机资源，使用结束后清除。票据 60 秒内单次有效，普通会话 1 小时，历史预览 10 分钟，均受站点到期和撤销约束。不要把票据或密码交给上传的页面。
