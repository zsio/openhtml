# 发布个人版稳定版

只有维护者在明确获授权后才能发版。普通提交不触发部署。用户实例从 [GitHub Releases](https://github.com/zsio/openhtml/releases) 获取构建产物，不会跟随 main。

1. 在独立、干净的检出目录中更新 `package.json` 的三段版本号，核对迁移、现有实例的兼容性与回退办法。同步版本接口、Skill、文档和测试。禁止使用带真实账号、绑定、路由、密钥或私有环境变量的目录。
2. 使用项目 Node LTS 和 pnpm，安装最新版全局 cf。按 [AGENTS.md](../AGENTS.md) 在开发模式下验收管理台、设备配对与预览隔离，停止开发服务。执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm typecheck
pnpm build
cf deploy --prebuilt --dry-run
pnpm release:pack
```

3. 打包程序仅收录 Worker 和前端文件，核对默认模板，并记录迁移与运行配置摘要。只在审查确认同一主次版本的旧版均可直接升级、无数据迁移、无新权限且可兼容回退的补丁上，才用 `pnpm release:pack --compatible-patch` 明确允许自动安装。默认关闭。
4. 检查包内文件和 SHA-256，使用安装器的 `unpack` 和 `stage` 将包落到空目录，使用示例账号、D1 UUID 和域名运行 `cf deploy --prebuilt --no-provision --dry-run`。核对三个绑定与路由。不得上传实际 Cloudflare 配置。
5. 核对 GitHub main 的完整提交号与已验收源文件匹配。新建对应的稳定标签和 GitHub Release，附带 `dist/openhtml-vX.Y.Z.json.gz` 与升级说明。发布前核对草稿资产的摘要。禁止复用标签、替换既有版本资产或把未通过验证的版本设为 latest。
6. 匿名回读 [最新稳定版](https://api.github.com/repos/zsio/openhtml/releases/latest)，核对标签、目标提交、资产地址与摘要。用 `scripts/ops/release.mjs` 的 `release().then(r => r.load())` 验证实际下载与解包。发版不会更新任何已部署的实例。
