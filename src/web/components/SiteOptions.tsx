import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { Site, HistoryEntry, Policy } from "../../shared/types";
import { command, queryClient } from "../api-client";
import { SiteArt } from "./SiteArt";
import { TtlOptions, CopyButton, Modal, ErrorText, dateText, sizeText, useConfirmation } from "./ui";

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
const panels = { general: "网页设置", access: "访问权限", history: "历史版本" };
export type SitePanel = keyof typeof panels;

export function SiteOptions({
  site: initialSite,
  initial,
  close,
}: {
  site: Site;
  initial: SitePanel;
  close: (message?: string) => void;
}) {
  const { ask, confirmation } = useConfirmation();
  const [panel, setPanel] = useState(initial);
  const [site, setSite] = useState(initialSite);
  const [password, setPassword] = useState("");
  const [created, setCreated] = useState("");
  const target = { site_id: site.site_id, if_revision: site.revision };
  const versions = useQuery({
    enabled: panel === "history",
    queryKey: ["versions", site.site_id, site.revision],
    queryFn: () => command<HistoryEntry[]>("versions.list", { site_id: site.site_id }),
  });
  const save = useMutation({
    mutationFn: ({ action, ...args }: { action: string; [key: string]: unknown }) =>
      command<Site>(action, { ...target, ...args }),
    onSuccess: async (_, { action, enabled }) => {
      await queryClient.invalidateQueries({ queryKey: ["sites"] });
      const messages: Record<string, string> = {
        "access.revoke": "访客需要重新验证",
        "sites.suspend": enabled ? "已停止分享" : "已恢复分享",
        "versions.restore": "已恢复历史版本",
        "versions.delete": "已删除历史版本",
      };
      close(messages[action] ?? "已保存网页设置");
    },
  });
  const access = useMutation({
    gcTime: 0,
    mutationFn: (args: object) =>
      command<{ site: Site; generated_password?: string }>("access.set", { ...target, access: args }),
    onSuccess: async (result) => {
      setSite(result.site);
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
    <Modal
      title="历史版本与设置"
      close={() => close()}
      lightDismiss={!created}
      busy={save.isPending || access.isPending}
    >
      <div className="receipt">
        <span className="site-art">
          <SiteArt slug={site.slug} />
        </span>
        <div className="min-w-0">
          <h3 className="truncate" title={site.title || site.slug}>
            {site.title || site.slug}
          </h3>
          <a href={site.url} className="muted" target="_blank" rel="noreferrer">
            {site.url}
          </a>
        </div>
        <div className="ml-auto">
          <CopyButton value={site.url} />
        </div>
      </div>
      <div className="panel-switch" role="group" aria-label="管理网页">
        {(Object.keys(panels) as SitePanel[]).map((key) => (
          <button key={key} aria-pressed={key === panel} onClick={() => setPanel(key)}>
            {panels[key]}
          </button>
        ))}
      </div>
      {site.suspended ? (
        <p className="muted">网页已停用，可以在「访问权限」中恢复分享。</p>
      ) : (
        site.is_locked && <p className="muted">网页已锁定。请先在「更多操作」中解除锁定。</p>
      )}
      <form
        hidden={panel !== "general"}
        className="site-form"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const retain = Number(form.get("retain")) || null;
          const changed = retain !== site.retain;
          if (changed && !(await ask("调整保留数量？", "超出上限的旧版本将永久删除。", "确认调整", true)))
            return;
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
          <input
            name="title"
            maxLength={120}
            defaultValue={site.title ?? ""}
            placeholder="留空时显示网址中的名称"
          />
        </label>
        <label>
          备注
          <input name="note" maxLength={500} defaultValue={site.note ?? ""} />
        </label>
        <label>
          有效期
          <select name="ttl">
            <option value="">
              {site.expires_at ? `保持到期时间 · ${dateText(site.expires_at)}` : "保持永久有效"}
            </option>
            <TtlOptions />
          </select>
        </label>
        <details>
          <summary>更多设置</summary>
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
      <div hidden={panel !== "access"}>
        <h3>{site.protected ? "已启用密码保护" : "公开分享"}</h3>
        <p className="muted">
          {site.protected
            ? "更换密码后，访客需要使用新密码重新验证。"
            : "分享期间，获得链接的人都能查看网页。"}
        </p>
        <form
          className="grid gap-2 mt-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (
              site.protected &&
              !(await ask("更换访问密码？", "修改后所有访客都需要重新验证密码。", "确认更换"))
            )
              return;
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
          <button className="btn primary" disabled={blocked}>
            {site.protected ? "更换密码" : "开启密码保护"}
          </button>
          {site.protected && (
            <div className="flex flex-wrap gap-2">
              <button
                className="btn"
                type="button"
                disabled={save.isPending || access.isPending}
                onClick={() => save.mutate({ action: "access.revoke" })}
              >
                让访客重新验证
              </button>
              <button
                className="btn"
                type="button"
                disabled={blocked}
                onClick={async () => {
                  if (await ask("改为公开？", "关闭密码后，所有获得链接的人都可查看。", "确认公开", true))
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
              <CopyButton
                variant="text"
                label="复制分享信息（含密码）"
                value={site.url + "\n访问密码 " + created}
              />
            </div>
          )}
          {access.isSuccess && !created && <span role="status">访问权限已更新</span>}
          <p className="muted">已下载或缓存的公开副本无法撤回。</p>
        </form>
        <button
          className={site.suspended ? "btn primary w-full mt-4" : "btn danger w-full mt-4"}
          disabled={save.isPending || access.isPending}
          onClick={async () => {
            if (
              await ask(
                site.suspended ? "恢复分享？" : "停止分享？",
                site.suspended
                  ? "原链接将重新开放访问，沿用之前的访问权限。"
                  : "所有访客将无法访问这个网页，之后可以恢复分享。",
                site.suspended ? "确认恢复" : "确认停止",
                !site.suspended,
              )
            )
              save.mutate({ action: "sites.suspend", enabled: !site.suspended });
          }}
        >
          {site.suspended ? "恢复分享" : "停止分享"}
        </button>
      </div>
      <div hidden={panel !== "history"}>
        {versions.isLoading && <p role="status">正在加载历史版本…</p>}
        <ErrorText error={versions.error ?? preview.error} />
        <ul className="version-list">
          {versions.data?.map((v) => (
            <li key={v.version} className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                {dateText(v.published_at, true)}
                <p className="muted break-all">
                  {v.source} · {v.files} 个文件 · {sizeText(v.bytes)}
                </p>
              </div>
              {site.current_version_id === v.version ? (
                <span className="tag public">当前版本</span>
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
                        className={op === "delete" ? "btn danger" : "btn"}
                        disabled={blocked}
                        key={op}
                        onClick={async () => {
                          if (
                            await ask(
                              verb + "历史版本？",
                              dateText(v.published_at, true) +
                                (op === "restore"
                                  ? " 的内容将成为当前版本，链接和访问权限保持不变。"
                                  : " 的版本将永久删除。"),
                              "确认" + verb,
                              op === "delete",
                            )
                          )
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
        <p className="muted mt-3">恢复旧版只会替换网页内容，链接和访问权限保持不变。</p>
      </div>
      <ErrorText error={save.error ?? access.error} />
      {confirmation}
    </Modal>
  );
}

export function PolicyForm() {
  const { ask, confirmation } = useConfirmation();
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
  if (!policy)
    return settings.isPending ? <p role="status">正在加载资源设置…</p> : <ErrorText error={settings.error} />;
  return (
    <>
      {confirmation}
      <form
        className="card config"
        onChange={() => save.reset()}
        key={policy.revision}
        onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const retain = Number(form.get("retain"));
          const lower = retain < policy.retain;
          if (
            lower &&
            !(await ask("减少保留版本？", "跟随系统的网页将按新上限清理历史版本。", "确认调整", true))
          )
            return;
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
            onClick={async () => {
              if (
                await ask("清理存储？", "将立即回收已过期网页、超出上限的旧版和失效上传。", "确认清理", true)
              )
                cleanup.mutate();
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
    </>
  );
}
