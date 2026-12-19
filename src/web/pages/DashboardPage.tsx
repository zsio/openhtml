import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowDownWideNarrow,
  Check,
  ChevronDown,
  Clock3,
  Ellipsis,
  ExternalLink,
  Globe2,
  Grid2X2,
  List,
  PauseCircle,
  History,
  Infinity as Forever,
  LockKeyhole,
  LockKeyholeOpen,
  Pin,
  PinOff,
  Search,
  Settings2,
  ShieldCheck,
  ListFilter,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { Site } from "../../shared/types";
import { command, api, queryClient, settingsQuery, sitesQuery } from "../api-client";
import { GalleryCover, SiteArt } from "../components/SiteArt";
import { SiteOptions, type SitePanel } from "../components/SiteOptions";
import { Uploader } from "../components/Uploader";
import { CopyButton, Dropdown, ErrorText, Modal, dateText, sizeText } from "../components/ui";

function remaining(seconds: number) {
  if (seconds < 60) return "不足 1 分钟";
  if (seconds < 3600) return Math.floor(seconds / 60) + " 分钟";
  if (seconds < 86400) return Math.floor(seconds / 3600) + " 小时";
  const hours = Math.floor((seconds % 86400) / 3600);
  return Math.floor(seconds / 86400) + " 天" + (hours ? " " + hours + " 小时" : "");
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

function SiteRow({
  site,
  view,
  now,
  setPanel,
  update,
  destroy,
  checked,
  toggle,
  limit,
  notify,
}: {
  site: Site;
  view: View;
  now: number;
  setPanel: (panel: SitePanel) => void;
  update: () => void;
  destroy: () => void;
  checked: boolean;
  toggle: () => void;
  limit: boolean;
  notify: (message: string) => void;
}) {
  const action = useMutation({
    mutationFn: async (op: "pin" | "lock") => {
      if (op === "lock") {
        await command("sites.lock", {
          site_id: site.site_id,
          if_revision: site.revision,
          enabled: !site.is_locked,
        });
      } else {
        await api.sites[":slug"].$patch({
          param: { slug: site.slug },
          json: { is_pinned: !site.is_pinned },
        });
      }
    },
    onSuccess: async (_, op) => {
      await queryClient.invalidateQueries({ queryKey: ["sites"] });
      notify(
        op === "lock"
          ? site.is_locked
            ? "已解除锁定"
            : "已锁定网页"
          : site.is_pinned
            ? "已取消永久保留"
            : "已永久保留",
      );
    },
  });
  const seconds = site.expires_at ? (site.expires_at - now) / 1000 : 0;
  const blocked = action.isPending || site.is_locked || site.suspended;
  const name = site.title || site.slug;
  const access = site.suspended ? "stopped" : site.protected ? "private" : "public";
  const Visibility = site.suspended ? PauseCircle : site.protected ? LockKeyhole : Globe2;
  const updated = dateText(site.updated_at);
  const today = dateText(now).slice(0, 10);
  return (
    <li>
      <div className={`site-row ${checked ? "selected" : ""}`}>
        <input
          type="checkbox"
          aria-label={`选择 ${name}`}
          checked={checked}
          onChange={toggle}
          disabled={limit && !checked}
        />
        <div className="site-domain">
          <a href={site.url} target="_blank" rel="noreferrer" title={name + "\n" + site.url}>
            {view === "gallery" ? (
              <GalleryCover site={site} />
            ) : (
              <span className="site-art">
                <SiteArt slug={site.slug} />
              </span>
            )}
            <span className="site-title">
              <span className="site-name">
                <span className="truncate">{name}</span>
                {site.is_locked && <LockKeyhole size={14} aria-label="已锁定" />}
                <ExternalLink size={13} />
              </span>
              <span className="site-url truncate">{new URL(site.url).host}</span>
            </span>
          </a>
        </div>
        <button className={`tag ${access}`} title="管理访问权限" onClick={() => setPanel("access")}>
          <Visibility size={14} />
          {site.suspended ? "已停用" : site.protected ? "密码保护" : "公开"}
        </button>
        <div className="expiry">
          {site.is_pinned || !site.expires_at ? (
            <span>
              <Forever size={17} />
              永久
            </span>
          ) : (
            <span className={seconds < 3600 ? "soon" : ""} title={dateText(site.expires_at) + " 到期"}>
              <Clock3 size={15} />
              {remaining(seconds)}
            </span>
          )}
        </div>
        <div className="file-info">
          {site.files} 个文件 <span>{sizeText(site.bytes)}</span>
        </div>
        <div className="updated">
          <time dateTime={new Date(site.updated_at).toISOString()} title={updated}>
            {updated.startsWith(today) ? "今天 " + updated.slice(11) : updated.slice(0, 10)}
          </time>
          <span title={site.source} className="truncate">
            {site.source}
          </span>
        </div>
        <div className="actions">
          <CopyButton value={site.url} variant="compact" />
          <button className="icon" aria-label="历史版本" title="历史版本" onClick={() => setPanel("history")}>
            <History />
          </button>
          <Dropdown label="更多操作" trigger={<Ellipsis />}>
            <button disabled={blocked} onClick={update}>
              <Upload />
              更新网页
            </button>
            <button onClick={() => setPanel("general")}>
              <Settings2 />
              历史版本与设置
            </button>
            <button onClick={() => setPanel("access")}>
              <ShieldCheck />
              访问权限
            </button>
            <hr />
            <button disabled={blocked} onClick={() => action.mutate("pin")}>
              {site.is_pinned ? (
                <>
                  <PinOff />
                  取消永久保留
                </>
              ) : (
                <>
                  <Pin />
                  永久保留
                </>
              )}
            </button>
            <button disabled={action.isPending} onClick={() => action.mutate("lock")}>
              {site.is_locked ? (
                <>
                  <LockKeyholeOpen />
                  解除锁定
                </>
              ) : (
                <>
                  <LockKeyhole />
                  锁定网页
                </>
              )}
            </button>
            <hr />
            <button className="danger" onClick={destroy}>
              <Trash2 />
              删除网页
            </button>
          </Dropdown>
        </div>
      </div>
      {action.error && (
        <div className="px-5 pb-4">
          <ErrorText error={action.error} />
        </div>
      )}
    </li>
  );
}

const filters = ["全部", "公开", "密码保护", "已停用", "已锁定", "永久保留"] as const;
type Filter = (typeof filters)[number];
const sorts = ["最近更新", "即将到期", "网页名称"] as const;
type Sort = (typeof sorts)[number];

function matches(site: Site, filter: Filter) {
  switch (filter) {
    case "公开":
      return !site.protected && !site.suspended;
    case "密码保护":
      return site.protected && !site.suspended;
    case "已停用":
      return site.suspended;
    case "已锁定":
      return site.is_locked;
    case "永久保留":
      return site.is_pinned || !site.expires_at;
    case "全部":
      return true;
  }
}

type View = "list" | "gallery";
const batchLimit = 10;
const viewKey = "openhtml.shareView";

function initialView(): View {
  try {
    return localStorage.getItem(viewKey) === "gallery" ? "gallery" : "list";
  } catch {
    return "list";
  }
}

export function DashboardPage() {
  const sites = useQuery(sitesQuery);
  const settings = useQuery(settingsQuery);
  const [editing, setEditing] = useState<{ site: Site; panel: SitePanel }>();
  const [updating, setUpdating] = useState<Site>();
  const [deleting, setDeleting] = useState<Site[]>([]);
  const [selected, setSelected] = useState<Site[]>([]);
  const [view, setView] = useState<View>(initialView);
  const searchInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        !searchInput.current ||
        event.key !== "/" ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.isComposing
      )
        return;
      if (
        document.querySelector("dialog[open]") ||
        (event.target instanceof Element &&
          event.target.closest("input, textarea, select, [contenteditable]"))
      )
        return;
      event.preventDefault();
      searchInput.current?.focus();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  function changeView(next: View) {
    setView(next);
    try {
      localStorage.setItem(viewKey, next);
    } catch {
      // Keep the in-memory choice when browser storage is disabled.
    }
  }
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("全部");
  const [sort, setSort] = useState<Sort>("最近更新");
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 2800);
    return () => clearTimeout(timer);
  }, [message]);
  const [now, setNow] = useState(Date.now);
  const destroy = useMutation({
    mutationFn: remove,
    onSuccess: (_, items) => setMessage(`已删除 ${items.length} 个网页`),
    onSettled: () => {
      setSelected([]);
      setDeleting([]);
    },
  });
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);
  const active = sites.data?.filter((s) => s.is_pinned || !s.expires_at || s.expires_at > now) ?? [];
  const query = search.toLowerCase().trim();
  const filtered = active.filter(
    (site) =>
      matches(site, filter) &&
      [site.url, site.title, site.note, site.source].join(" ").toLowerCase().includes(query),
  );
  if (sort === "即将到期") filtered.sort((a, b) => (a.expires_at ?? Infinity) - (b.expires_at ?? Infinity));
  if (sort === "网页名称")
    filtered.sort((a, b) => (a.title || a.slug).localeCompare(b.title || b.slug, "zh-CN"));
  const filtering = !!query || filter !== "全部";
  const selection = selected.filter((s) =>
    filtered.some((row) => row.site_id === s.site_id && row.revision === s.revision),
  );
  const full = selection.length === batchLimit;
  const all = selection.length === filtered.length;
  return (
    <>
      {message && (
        <div role="status" className="toast card">
          <Check size={17} />
          {message}
        </div>
      )}
      <ErrorText error={settings.error} />
      {settings.data ? (
        <Uploader settings={settings.data} updating={updating} close={() => setUpdating(undefined)} />
      ) : settings.isPending ? (
        <div className="loading-banner" />
      ) : (
        <button className="btn" onClick={() => settings.refetch()}>
          重新加载发布设置
        </button>
      )}
      {editing && (
        <SiteOptions
          site={editing.site}
          initial={editing.panel}
          close={(feedback) => {
            setEditing(undefined);
            if (feedback) setMessage(feedback);
          }}
        />
      )}
      <section className="site-list">
        <div className="title-row">
          <h2>
            我的分享<span className="count">{filtering ? filtered.length : active.length}</span>
          </h2>
          {(active.length > 0 || filtering) && (
            <div className="tools">
              <div className="field search">
                <Search size={16} />
                <input
                  ref={searchInput}
                  aria-keyshortcuts="/"
                  type="search"
                  placeholder="搜索网页"
                  aria-label="搜索标题、网址或设备"
                  value={search}
                  onChange={(e) => {
                    setSelected([]);
                    setSearch(e.target.value);
                  }}
                />
                {!search && <kbd aria-hidden="true">/</kbd>}
              </div>
              <Dropdown
                className={`btn filter ${filter !== "全部" ? "on" : ""}`}
                label="筛选"
                trigger={
                  <>
                    <ListFilter size={17} />
                    <span>{filter === "全部" ? "筛选" : filter}</span>
                  </>
                }
              >
                {filters.map((item) => (
                  <button
                    key={item}
                    aria-pressed={filter === item}
                    onClick={() => {
                      setSelected([]);
                      setFilter(item);
                    }}
                  >
                    {item}
                    {filter === item && <Check className="ml-auto" />}
                  </button>
                ))}
              </Dropdown>
              <Dropdown
                className="btn sort"
                label="排序"
                trigger={
                  <>
                    <ArrowDownWideNarrow size={17} />
                    <span>{sort}</span>
                    <ChevronDown size={14} />
                  </>
                }
              >
                {sorts.map((item) => (
                  <button key={item} aria-pressed={sort === item} onClick={() => setSort(item)}>
                    {item}
                    {sort === item && <Check className="ml-auto" />}
                  </button>
                ))}
              </Dropdown>
              <div className="views" role="group" aria-label="视图">
                <button
                  title="列表视图"
                  aria-label="列表视图"
                  aria-pressed={view === "list"}
                  onClick={() => changeView("list")}
                >
                  <List size={18} />
                </button>
                <button
                  title="画廊视图"
                  aria-label="画廊视图"
                  aria-pressed={view === "gallery"}
                  onClick={() => changeView("gallery")}
                >
                  <Grid2X2 size={16} />
                </button>
              </div>
            </div>
          )}
        </div>
        {!!selection.length && (
          <div className="selection">
            已选 {selection.length} 项（最多 {batchLimit} 项）
            <button className="btn danger ml-auto" onClick={() => setDeleting(selection)}>
              <Trash2 size={15} />
              批量删除
            </button>
            <button className="icon" aria-label="取消选择" onClick={() => setSelected([])}>
              <X />
            </button>
          </div>
        )}
        {!!deleting.length && (
          <Modal
            title={deleting.length === 1 ? "删除网页？" : "批量删除网页？"}
            close={() => setDeleting([])}
            busy={destroy.isPending}
          >
            <p>以下网页的所有版本将永久删除，链接也将失效。此操作无法撤销。</p>
            <ul className="delete-list">
              {deleting.map((site) => (
                <li key={site.site_id}>
                  <strong>
                    {site.title || site.slug}
                    {site.is_locked && "（已锁定）"}
                  </strong>
                  <p className="muted">{new URL(site.url).host}</p>
                </li>
              ))}
            </ul>
            <div className="buttons">
              <button className="btn" disabled={destroy.isPending} onClick={() => setDeleting([])}>
                取消
              </button>
              <button
                className="btn destructive"
                disabled={destroy.isPending}
                onClick={() => destroy.mutate(deleting)}
              >
                确认删除
              </button>
            </div>
          </Modal>
        )}
        <ErrorText error={destroy.error ?? sites.error} />
        <div className={filtered.length && view === "gallery" ? "gallery" : "card rows-card"}>
          {filtered.length > 0 ? (
            <>
              <div className="site-row column-labels">
                <input
                  type="checkbox"
                  checked={all}
                  title="选择前 10 项或取消选择"
                  aria-label="选择前 10 项或取消选择"
                  ref={(el) => {
                    if (el) el.indeterminate = !!selection.length && !all;
                  }}
                  onChange={() => setSelected(all || full ? [] : filtered.slice(0, batchLimit))}
                />
                <span>网页</span>
                <span>访问权限</span>
                <span>剩余时间</span>
                <span>文件</span>
                <span>更新时间</span>
                <span>操作</span>
              </div>
              <ul>
                {filtered.map((site) => {
                  const checked = selection.some((s) => s.site_id === site.site_id);
                  return (
                    <SiteRow
                      site={site}
                      view={view}
                      key={site.site_id}
                      now={now}
                      checked={checked}
                      limit={full}
                      toggle={() =>
                        setSelected(
                          checked
                            ? selection.filter((s) => s.site_id !== site.site_id)
                            : [...selection, site],
                        )
                      }
                      notify={setMessage}
                      setPanel={(panel) => setEditing({ site, panel })}
                      update={() => setUpdating(site)}
                      destroy={() => setDeleting([site])}
                    />
                  );
                })}
              </ul>
            </>
          ) : (
            <div className="empty" role="status">
              {sites.isPending ? (
                "正在加载…"
              ) : sites.isError ? (
                <button className="btn" onClick={() => sites.refetch()}>
                  重新加载分享
                </button>
              ) : filtering ? (
                <>
                  <Search size={30} strokeWidth={1.5} />
                  <h3>没有匹配的网页</h3>
                  <button
                    className="text-btn"
                    onClick={() => {
                      setSearch("");
                      setFilter("全部");
                    }}
                  >
                    清除搜索和筛选
                  </button>
                </>
              ) : (
                <>
                  <img src="/inbox.svg" alt="" width="94" height="72" />
                  <h3>还没有分享的网页</h3>
                  <p>发布第一个网页后，就能在这里复制链接、更新内容和查看历史版本。</p>
                </>
              )}
            </div>
          )}
        </div>
      </section>
    </>
  );
}
