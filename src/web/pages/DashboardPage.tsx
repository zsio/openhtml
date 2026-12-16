import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Clock3,
  ExternalLink,
  Globe,
  History,
  Infinity as Forever,
  Laptop,
  LockKeyhole,
  LockKeyholeOpen,
  Pin,
  PinOff,
  Search,
  Trash2,
} from "lucide-react";
import type { Site } from "../../shared/types";
import { command, api, queryClient, settingsQuery, sitesQuery } from "../api-client";
import { SiteOptions } from "../components/SiteOptions";
import { Terminal } from "../components/Terminal";
import { Uploader } from "../components/Uploader";
import { CopyButton, ErrorText, Modal, dateText, sizeText } from "../components/ui";

function remaining(seconds: number) {
  if (seconds < 60) return "不足 1 分钟";
  if (seconds < 3600) return Math.floor(seconds / 60) + " 分钟";
  if (seconds < 86400) return Math.floor(seconds / 3600) + " 小时";
  return Math.floor(seconds / 86400) + " 天 " + Math.floor((seconds % 86400) / 3600) + " 小时";
}

async function remove(sites: Site[]) {
  const items = sites.map((s) => ({
    site_id: s.site_id,
    if_revision: s.revision,
    confirm_locked: s.is_locked || undefined,
  }));
  const result = await command<{ items: { ok: boolean; error?: string }[] }>("sites.delete", {
    items,
    confirm: true,
  });
  await queryClient.invalidateQueries({ queryKey: ["sites"] });
  const errors = result.items.filter((item) => !item.ok);
  if (errors.length) throw new Error(`${errors.length} 项未删除。${errors[0]?.error}`);
}

function SiteRow({ site, now }: { site: Site; now: number }) {
  const [show, setShow] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const endpoint = api.sites[":slug"];
  const param = { slug: site.slug };
  const action = useMutation({
    mutationFn: async (op: "pin" | "lock" | "destroy") => {
      if (op === "destroy") await remove([site]);
      else
        await endpoint.$patch({
          param,
          json: op === "pin" ? { is_pinned: !site.is_pinned } : { is_locked: !site.is_locked },
        });
    },
    onSuccess: () => {
      setConfirm(false);
      return queryClient.invalidateQueries({ queryKey: ["sites"] });
    },
  });
  const seconds = site.expires_at ? (site.expires_at - now) / 1000 : 0;
  const pinText = site.is_pinned ? "取消永久保留" : "永久保留";
  const lockText = site.is_locked ? "解除锁定" : "锁定站点";
  return (
    <li>
      <div className="site-row">
        <div className="site-domain">
          <span className="tile">
            <Globe size={19} />
          </span>
          <a href={site.url} target="_blank" rel="noreferrer" title={site.url}>
            <span className="min-w-0">
              <span className="block truncate">
                {site.suspended ? "[已停用] " : ""}
                {site.protected ? "[密码] " : ""}
                {site.title || new URL(site.url).host}
              </span>
              {site.title && (
                <span className="block truncate text-xs font-normal text-slate-500">
                  {new URL(site.url).host}
                </span>
              )}
            </span>
            <ExternalLink size={13} />
          </a>
        </div>
        <div>
          {site.is_pinned || !site.expires_at ? (
            <span className="tag permanent">
              <Forever size={15} />
              永久
            </span>
          ) : (
            <span
              className={`tag ${seconds < 3600 ? "soon" : ""}`}
              title={dateText(site.expires_at) + " 到期"}
            >
              <Clock3 size={13} />
              {remaining(seconds)}
            </span>
          )}
        </div>
        <div className="file-info">
          {site.files} 个文件 <span>{sizeText(site.bytes)}</span>
        </div>
        <div className="source" title={site.source}>
          <Laptop size={15} />
          <span className="truncate">{site.source}</span>
        </div>
        <time title={dateText(site.updated_at)}>{dateText(site.updated_at).slice(5)}</time>
        <div className="actions">
          <CopyButton value={site.url} />
          <button
            className="icon"
            aria-label="历史版本与设置"
            title="历史版本与设置"
            onClick={() => setShow(true)}
          >
            <History />
          </button>
          <button
            aria-label={pinText}
            title={pinText}
            disabled={action.isPending || site.is_locked || site.suspended}
            aria-pressed={site.is_pinned}
            className="icon"
            onClick={() => action.mutate("pin")}
          >
            {site.is_pinned ? <PinOff /> : <Pin />}
          </button>
          <button
            aria-label={lockText}
            title={lockText}
            disabled={action.isPending}
            aria-pressed={site.is_locked}
            className="icon"
            onClick={() => action.mutate("lock")}
          >
            {site.is_locked ? <LockKeyhole /> : <LockKeyholeOpen />}
          </button>
          <button
            className="icon danger"
            title="删除网页"
            aria-label="删除网页"
            disabled={action.isPending}
            onClick={() => setConfirm(true)}
          >
            <Trash2 />
          </button>
        </div>
      </div>
      {show && <SiteOptions site={site} close={() => setShow(false)} />}
      {!confirm && action.error && (
        <div className="px-5 pb-4">
          <ErrorText error={action.error} />
        </div>
      )}
      {confirm && (
        <Modal title="删除网页？" close={() => setConfirm(false)}>
          <p className="break-all">
            将永久删除 <strong>{new URL(site.url).host}</strong> 的所有版本。
            {site.is_locked ? "该网页已锁定。" : ""}此操作无法撤销。
          </p>
          <ErrorText error={action.error} />
          <div className="buttons">
            <button className="btn" onClick={() => setConfirm(false)}>
              取消
            </button>
            <button
              className="btn destructive"
              disabled={action.isPending}
              onClick={() => action.mutate("destroy")}
            >
              确认删除
            </button>
          </div>
        </Modal>
      )}
    </li>
  );
}

export function DashboardPage() {
  const sites = useQuery(sitesQuery);
  const settings = useQuery(settingsQuery);
  const [batch, setBatch] = useState(false);
  const [selected, setSelected] = useState<Site[]>([]);
  const destroy = useMutation({
    mutationFn: remove,
    onSuccess: () => setBatch(false),
    onSettled: () => setSelected([]),
  });
  const [search, setSearch] = useState("");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  const active = sites.data?.filter((s) => s.is_pinned || !s.expires_at || s.expires_at > now) ?? [];
  const filtered = active.filter((site) =>
    [site.url, site.title, site.note, site.source]
      .join(" ")
      .toLowerCase()
      .includes(search.toLowerCase().trim()),
  );
  return (
    <>
      <div className="title-row">
        <h1>我的网页</h1>
        <Terminal />
      </div>
      <ErrorText error={settings.error} />
      {settings.data && <Uploader settings={settings.data} />}
      <section className="site-list">
        <div className="title-row">
          <h2>
            我的分享<span className="count">{active.length}</span>
          </h2>
          <div className="field search">
            <Search size={16} />
            <input
              type="search"
              placeholder="搜索标题、网址或设备"
              aria-label="搜索标题、网址或设备"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
        {active.length > 0 && (
          <button
            className="text-btn mb-2"
            onClick={() => {
              setBatch(true);
              destroy.reset();
            }}
          >
            批量删除
          </button>
        )}
        {batch && (
          <Modal
            title="批量删除网页"
            close={() => {
              setBatch(false);
              setSelected([]);
            }}
          >
            <p>一次最多选择 10 个网页，删除后所有版本都将无法恢复。</p>
            <div className="max-h-72 overflow-auto">
              {filtered.map((site) => (
                <label key={site.site_id} className="flex gap-2 py-2 break-all">
                  <input
                    style={{ width: 18, height: 18, flexShrink: 0 }}
                    type="checkbox"
                    checked={selected.some((s) => s.site_id === site.site_id)}
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? [...selected, site]
                          : selected.filter((s) => s.site_id !== site.site_id),
                      )
                    }
                  />
                  {site.is_locked ? "[已锁定] " : ""}
                  {new URL(site.url).host}
                </label>
              ))}
            </div>
            <ErrorText error={destroy.error} />
            <button
              className="btn destructive"
              disabled={!selected.length || selected.length > 10 || destroy.isPending}
              onClick={() => {
                if (
                  window.confirm(
                    "确认删除以下网页及其全部版本？\n" +
                      selected.map((site) => site.url + (site.is_locked ? "（已锁定）" : "")).join("\n"),
                  )
                )
                  destroy.mutate(selected);
              }}
            >
              删除已选 {selected.length} 项
            </button>
          </Modal>
        )}
        <ErrorText error={sites.error} />
        <div className="card rows-card">
          <div className="site-row column-labels">
            <span>网页名称与网址</span>
            <span>剩余时间</span>
            <span>文件</span>
            <span>上传来源</span>
            <span>更新时间</span>
            <span>操作</span>
          </div>
          <ul>
            {filtered.map((site) => (
              <SiteRow site={site} key={site.site_id} now={now} />
            ))}
          </ul>
          {!filtered.length && (
            <div className="empty">
              <Globe size={29} strokeWidth={1.5} />
              {sites.isPending
                ? "正在加载…"
                : sites.isError
                  ? "未能获取站点"
                  : search
                    ? "没有匹配的站点"
                    : "发布后，你的站点会显示在这里"}
            </div>
          )}
        </div>
      </section>
    </>
  );
}
