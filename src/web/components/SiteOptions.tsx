import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { Site, HistoryEntry, Policy } from "../../shared/types";
import { command, queryClient } from "../api-client";
import { TtlOptions, CopyButton, Modal, ErrorText, dateText, sizeText } from "./ui";

function CacheOptions() {
  return (
    <>
      <option value="revalidate">每次检查更新</option>
      <option value="no-store">不缓存</option>
      <option value="300">缓存 5 分钟</option>
      <option value="3600">缓存 1 小时</option>
    </>
  );
}
export function SiteOptions({ site, close }: { site: Site; close: () => void }) {
  const [password, setPassword] = useState("");
  const [created, setCreated] = useState("");
  const target = { site_id: site.site_id, if_revision: site.revision };
  const versions = useQuery({
    queryKey: ["versions", site.site_id, site.revision],
    queryFn: () => command<HistoryEntry[]>("versions.list", { site_id: site.site_id }),
  });
  const save = useMutation({
    mutationFn: ({ action, ...args }: { action: string; [key: string]: unknown }) =>
      command<Site>(action, { ...target, ...args }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["sites"] });
      close();
    },
  });
  const access = useMutation({
    gcTime: 0,
    mutationFn: (args: object) =>
      command<{ generated_password?: string }>("access.set", { ...target, access: args }),
    onSuccess: async (result) => {
      setPassword("");
      setCreated(result.generated_password ?? "");
      await queryClient.invalidateQueries({ queryKey: ["sites"] });
    },
  });
  const preview = useMutation({
    gcTime: 0,
    mutationFn: (version_id: string) =>
      command<{ history: string; endpoint: string }>("versions.preview", {
        site_id: site.site_id,
        version_id,
      }),
    onSuccess: ({ endpoint, history }) => {
      const form = document.createElement("form");
      form.method = "POST";
      form.action = endpoint;
      form.target = "_blank";
      form.rel = "noopener";
      const field = document.createElement("input");
      field.type = "hidden";
      field.name = "history";
      field.value = history;
      form.append(field);
      document.body.append(form);
      form.submit();
      form.remove();
    },
  });
  const blocked = site.is_locked || site.suspended || save.isPending || access.isPending;
  return (
    <Modal title="历史版本与设置" close={close}>
      <div className="break-all">{site.url}</div>
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const retain = Number(form.get("retain")) || null;
          const changed = retain !== site.retain;
          if (changed && !window.confirm("确认调整保留数量？超出上限的旧版本将永久删除。")) return;
          save.mutate({
            action: "sites.patch",
            changes: {
              retain,
              ttl: form.get("ttl") || undefined,
              max_files: Number(form.get("max_files")) || null,
              max_upload_mb: Number(form.get("max_upload_mb")) || null,
              max_file_mb: Number(form.get("max_file_mb")) || null,
              max_expanded_mb: Number(form.get("max_expanded_mb")) || null,
              title: form.get("title") || null,
              note: form.get("note") || null,
              cache: form.get("cache") || null,
            },
            confirm_prune: changed || undefined,
          });
        }}
      >
        <label>
          网页标题
          <input name="title" maxLength={120} defaultValue={site.title ?? ""} placeholder="默认显示网址" />
        </label>
        <label>
          备注
          <input name="note" maxLength={500} defaultValue={site.note ?? ""} />
        </label>
        <div className="two-col">
          <label>
            保留版本（含当前版）
            <input
              name="retain"
              type="number"
              min={1}
              max={20}
              defaultValue={site.retain ?? ""}
              placeholder="跟随系统"
            />
          </label>
          <label>
            缓存策略
            <select name="cache" defaultValue={site.cache ?? ""}>
              <option value="">跟随系统</option>
              <CacheOptions />
            </select>
          </label>
        </div>
        <details>
          <summary className="cursor-pointer">有效期与上传限制</summary>
          <label>
            有效期
            <select name="ttl">
              <option value="">沿用原到期时间</option>
              <TtlOptions />
            </select>
          </label>
          <p className="muted">留空跟随系统，只能收紧限制。</p>
          <div className="two-col">
            {(
              [
                ["max_files", "文件数"],
                ["max_upload_mb", "上传（MiB）"],
                ["max_file_mb", "单文件（MiB）"],
                ["max_expanded_mb", "解包总量（MiB）"],
              ] as const
            ).map(([key, label]) => (
              <label key={key}>
                {label}
                <input
                  name={key}
                  type="number"
                  min={1}
                  defaultValue={site[key] ?? ""}
                  placeholder="跟随系统"
                />
              </label>
            ))}
          </div>
        </details>
        <button className="btn primary" disabled={blocked}>
          保存网页设置
        </button>
      </form>
      <details open={!!created || undefined}>
        <summary className="cursor-pointer font-semibold">
          访问权限 · {site.protected ? "密码保护" : "公开分享"}
        </summary>
        <form
          className="grid gap-2 mt-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (site.protected && !window.confirm("修改后所有访客都需要重新验证密码，确认继续？")) return;
            access.mutate(password ? { mode: "password", password } : { mode: "password", generate: true });
          }}
        >
          <label>
            新密码
            <input
              type="password"
              autoComplete="new-password"
              placeholder="留空随机生成，手动设置至少 8 个字符"
              minLength={8}
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <button className="btn" disabled={blocked}>
            {site.protected ? "更换密码" : "开启密码保护"}
          </button>
          {site.protected && (
            <div className="flex flex-wrap gap-2">
              <button
                className="btn"
                type="button"
                disabled={save.isPending}
                onClick={() => save.mutate({ action: "access.revoke" })}
              >
                让访客重新验证
              </button>
              <button
                className="btn"
                type="button"
                disabled={blocked}
                onClick={() => {
                  if (window.confirm("关闭密码后，所有获得链接的人都可查看。确认公开？"))
                    access.mutate({ mode: "public", confirm: true });
                }}
              >
                改为公开
              </button>
            </div>
          )}
          {created && (
            <div className="success">
              新密码（仅显示一次） {created}
              <CopyButton label="复制分享信息" value={site.url + "\n访问密码 " + created} />
            </div>
          )}
          {access.isSuccess && !created && <span role="status">访问权限已更新</span>}
          <p className="muted">已下载或缓存的公开副本无法撤回。</p>
        </form>
      </details>
      <ErrorText error={save.error ?? versions.error ?? access.error ?? preview.error} />
      <ul className="grid gap-3">
        {versions.data?.map((v) => (
          <li key={v.version} className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              {dateText(v.published_at)}
              <p className="muted break-all">
                {v.source} · {v.files} 个文件 · {sizeText(v.bytes)}
              </p>
            </div>
            {site.current_version_id === v.version ? (
              <strong>当前版本</strong>
            ) : (
              <div className="flex gap-2 flex-wrap">
                <button
                  className="btn"
                  disabled={site.suspended || preview.isPending}
                  onClick={() => preview.mutate(v.version)}
                >
                  预览
                </button>
                {(["restore", "delete"] as const).map((op) => {
                  const verb = op === "restore" ? "恢复" : "删除";
                  return (
                    <button
                      className="btn"
                      disabled={blocked}
                      key={op}
                      onClick={() => {
                        if (window.confirm(`确认${verb} ${dateText(v.published_at)} 的版本？`))
                          save.mutate({ action: "versions." + op, version_id: v.version, confirm: true });
                      }}
                    >
                      {verb}
                    </button>
                  );
                })}
              </div>
            )}
          </li>
        ))}
      </ul>
      <button
        className="btn"
        disabled={save.isPending}
        onClick={() => {
          if (window.confirm(site.suspended ? "重新开放访问？" : "立即停止所有人访问这个网页？"))
            save.mutate({ action: "sites.suspend", enabled: !site.suspended });
        }}
      >
        {site.suspended ? "恢复分享" : "停止分享"}
      </button>
    </Modal>
  );
}

export function PolicyForm() {
  const cleanup = useMutation({
    mutationFn: () =>
      command<{ deleted: number; pending: number; failed: number }>("cleanup.run", { confirm: true }),
  });
  const settings = useQuery({ queryKey: ["policy"], queryFn: () => command<Policy>("settings.get") });
  const save = useMutation({
    mutationFn: (args: object) => command<Policy>("settings.patch", args),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["policy"] });
    },
  });
  const policy = settings.data;
  if (!policy) return <ErrorText error={settings.error} />;
  return (
    <form
      className="card config mt-5"
      key={policy.revision}
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const retain = Number(form.get("retain"));
        const lower = retain < policy.retain;
        if (lower && !window.confirm("跟随系统的网页将按新上限清理历史版本，确认继续？")) return;
        save.mutate({
          if_revision: policy.revision,
          changes: {
            retain,
            cache: form.get("cache"),
            max_files: Number(form.get("max_files")),
            max_file_mb: Number(form.get("max_file_mb")),
            max_expanded_mb: Number(form.get("max_expanded_mb")),
          },
          confirm_prune: lower || undefined,
        });
      }}
    >
      <section>
        <h2>网页与资源限制</h2>
        <div className="two-col">
          <label>
            默认缓存
            <select name="cache" defaultValue={policy.cache}>
              <CacheOptions />
            </select>
          </label>
          {(
            [
              ["retain", "保留版本（含当前版）", 20],
              ["max_files", "每站文件数", 4096],
              ["max_file_mb", "单文件大小（MiB）", 32],
              ["max_expanded_mb", "解包总大小（MiB）", 512],
            ] as const
          ).map(([key, label, max]) => (
            <label key={key}>
              {label}
              <input type="number" name={key} defaultValue={policy[key]} min={1} max={max} required />
            </label>
          ))}
        </div>
      </section>
      <footer>
        <ErrorText error={save.error} />
        {save.isSuccess && <span role="status">已保存</span>}
        <button className="btn primary" disabled={save.isPending}>
          保存限制
        </button>
      </footer>
      <section>
        <h2>存储清理</h2>
        <p className="muted">仅回收已过期网页、超出上限的旧版和失效上传。</p>
        <button
          type="button"
          disabled={cleanup.isPending}
          className="btn mt-3"
          onClick={() => {
            if (window.confirm("立即回收符合清理条件的文件？")) cleanup.mutate();
          }}
        >
          立即清理
        </button>
        <ErrorText error={cleanup.error} />
        {cleanup.data && (
          <p role="status">
            已清理 {cleanup.data.deleted} 个版本，待处理 {cleanup.data.pending}，失败 {cleanup.data.failed}
          </p>
        )}
      </section>
    </form>
  );
}
