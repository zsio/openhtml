# 从单版本实例升级

操作只用于获授权的服务部署。本地验证不会更改线上实例。

1. 记录原 Worker、路由、绑定和 D1 可恢复快照。确认桶没有公开入口，访客地址前缀允许 `ohv-` 加 32 个十六进制字符的临时主机。先检查同名旧站点、管理主机和 DNS 冲突。旧站点页面如依赖第三方脚本、在线字体、外部图片、表单或嵌入，请先在本地验证兼容性。
2. 暂停发布、设置变更和计划清理，排空在途请求。旧版 Worker 不能理解密码和多版本策略，不能与新版本交替服务同一个数据库。升级窗口关闭旧入口，先在副本上演练。
3. 按 [部署指南](../AGENT_DEPLOY.md) 在原库执行 0002。新库依次执行 0001 和 0002。SQL 可重放，沿用原 sites、settings、devices、garbage 和 R2 对象。仅对现有在线指针建立版本记录。旧站点保持原有公开状态。
4. 检查下列查询，前两条都应为空。对照备份的站点数、URL、归属、锁定、永久状态、过期时间、原路径及待清理记录。用临时公开页和密码页验证网关后再恢复写入与定时任务。

```sql
SELECT s.slug FROM sites s LEFT JOIN profiles p USING(slug)
LEFT JOIN versions v ON v.site_id=p.site_id AND v.version=s.version
WHERE v.version IS NULL OR v.root<>s.root OR v.files<>s.files OR v.bytes<>s.bytes;
SELECT version FROM versions JOIN garbage USING(version);
SELECT count(*) FROM sites;
SELECT count(*) FROM profiles;
```

**回退边界。** 在尚未接受新版写入时，可在关闭流量的情况下恢复原 D1 快照及原 Worker。测试在隔离 SQLite 上验证移除新增表后旧表数据不变。新版写入后不能只回滚 Worker，否则可能公开原本受保护或停用的网页。保持入口关闭，核对新写入、已回收对象和密码状态，优先向前修复。D1 快照无法恢复已删除的 R2 文件。

## 安全与资源限制

- [访客验证](../src/worker/auth/visitor.ts) 使用每个密码独立的随机盐和 Web Crypto PBKDF2-SHA256，当前 100,000 次迭代。每站点、每来源一分钟最多 8 次连续失败。正式上线前应实测所选套餐的 CPU 消耗及并发，评估密码强度要求。默认随机密码 14 位，建议优先使用随机密码。
- 访问控制只覆盖平台交付的内容。已公开过的地址可能留有旧缓存或旧 Service Worker。保密级别发生变化时建议新建独立受保护地址并停止原分享。内容运行在独立临时主机，访问密码仅提交给管理域名。
- 默认提供格式、路径、资源限额与部分危险文件特征检查，无法证明文件无恶意。未配置杀毒引擎时 capabilities.scan 为 disabled。可在自己的 Worker 入口向 createApp 第二个参数注入 [Scanner](../src/worker/archive/scanner.ts)。仅提供当前不可变版本的只读文件接口，必须回传同一版本的 clean 结果，超时 15 秒、拒绝或异常都不切换在线版。当前未配置第三方服务，未经许可不能外发文件。
- 本地已用模拟扫描器和模拟对象存储验证边界。需要真实引擎时，应另行确定受控网络、凭证、隐私与费用方案。保持 Worker 四个绑定的约束。Cloudflare 生产配额与本地吞吐不能互相替代。
