import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowUpFromLine,
  CheckCircle2,
  ExternalLink,
  FileArchive,
  FileCode2,
  Folder,
  FolderOpen,
  LoaderCircle,
  X,
} from "lucide-react";
import type { Settings, Site } from "../../shared/types";
import { command, readCommand, sitesQuery, queryClient } from "../api-client";
import { fromDrop, fromPicker, pack, type UploadFile } from "../files";
import { CopyButton, ErrorText, sizeText, TtlOptions } from "./ui";

function DropIllustration() {
  return (
    <svg className="drop-art" viewBox="0 0 148 92" aria-hidden="true">
      <ellipse cx="74" cy="80" rx="54" ry="5" fill="#e8effc" />
      <g strokeWidth="1.5" strokeLinejoin="round">
        <g transform="translate(17 27) rotate(-15 25 25)">
          <rect x="1" y="3" width="47" height="49" rx="6" fill="#edf3ff" stroke="#b6cafa" />
          <path d="M8 14h18M8 21h25M8 28h18" stroke="#9ebaf2" strokeLinecap="round" strokeWidth="3" />
        </g>
        <g transform="translate(81 21) rotate(15 25 26)">
          <rect x="1" y="3" width="47" height="51" rx="6" fill="white" stroke="#b6cafa" />
          <rect x="8" y="12" width="32" height="25" rx="3" fill="#e4edff" />
          <path d="m9 34 9-9 7 6 6-7 8 10" fill="#adbef7" stroke="#adbef7" />
          <circle cx="18" cy="19" r="3" fill="#97aff3" />
        </g>
        <path d="M46 70V16q0-7 7-7h31l18 18v43q0 7-7 7H53q-7 0-7-7Z" fill="#fff" stroke="#7194ef" />
        <path d="M84 9v12q0 6 6 6h12" stroke="#7194ef" fill="#dae7ff" />
        <path
          d="m64 37-8 8 8 8m20-16 8 8-8 8m-7-21-6 26"
          fill="none"
          stroke="#3860dc"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <path d="M27 9v8m-4-4h8m85 1v6m-3-3h6" stroke="#86a6f9" strokeLinecap="round" />
      </g>
    </svg>
  );
}

export function Uploader({ settings }: { settings: Settings }) {
  const single = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<Error>();
  const [slug, setSlug] = useState("");
  const [mode, setMode] = useState("");
  const [password, setPassword] = useState("");
  const [ttl, setTtl] = useState("");
  const local = location.hostname === "localhost";
  const sites = useQuery(sitesQuery);
  const features = useQuery({
    queryKey: ["capabilities"],
    queryFn: () => command<{ scan: string }>("capabilities"),
  });
  const existing = sites.data?.find((item) => item.slug === slug);
  const upload = useMutation({
    gcTime: 0,
    mutationFn: async () => {
      const capabilities = await command<{ actions: string[] }>("capabilities");
      if (
        !capabilities.actions.includes("publish.prepare") ||
        (mode && !capabilities.actions.includes("access.set"))
      )
        throw new Error("服务端尚未支持所需的发布方式");
      const target = existing
        ? { site_id: existing.site_id, if_revision: existing.revision, overwrite: true }
        : { slug: slug || undefined };
      const access =
        mode === "custom"
          ? { mode: "password", password }
          : mode === "random"
            ? { mode: "password", generate: true }
            : undefined;
      const prep = await command<{ upload_id: string; generated_password?: string }>("publish.prepare", {
        ...target,
        changes: { ttl: ttl || undefined, access },
      });
      const body = pack(files);
      const result = await fetch("/_deploy", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "X-Upload-Id": prep.upload_id },
        body,
      }).catch(() => null);
      const outcome =
        result && result.status < 500
          ? await readCommand<{ status: string; site: Site }>(result)
          : await command<{ status: string; site: Site; current: boolean }>("publish.status", {
              upload_id: prep.upload_id,
            });
      if ("current" in outcome && !outcome.current) throw new Error("发布状态已变化，请刷新核对");
      if (outcome.status !== "published") throw new Error("尚未发布，请稍后查看");
      return {
        ...outcome.site,
        sharePassword: prep.generated_password ?? (mode === "custom" ? password : undefined),
      };
    },
    onSuccess: async () => {
      setFiles([]);
      setMode("");
      setPassword("");
      setSlug("");
      setTtl("");
      await queryClient.invalidateQueries({ queryKey: ["sites"] });
    },
  });
  function select(next: UploadFile[]) {
    setFiles(next);
    setError(next.length ? undefined : new Error("文件夹是空的，请重新选择"));
    upload.reset();
  }
  const first = files[0];
  const directory = first?.path.includes("/");
  const SelectionIcon = directory ? Folder : first?.path.match(/\.html?$/i) ? FileCode2 : FileArchive;
  return (
    <>
      <form
        className="card upload"
        onSubmit={(e) => {
          e.preventDefault();
          if (first) {
            if (
              existing &&
              !window.confirm(
                `确认更新 ${existing.url}？上次更新时间 ${new Date(existing.updated_at).toLocaleString()}。旧版本将按保留上限清理。`,
              )
            )
              return;
            upload.mutate();
          } else single.current?.click();
        }}
      >
        <div
          className={`dropzone ${dragging ? "dragging" : ""}`}
          onDragOver={(event) => {
            event.preventDefault();
            if (!upload.isPending) setDragging(true);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false);
          }}
          onDrop={async (event) => {
            event.preventDefault();
            setDragging(false);
            if (upload.isPending) return;
            try {
              select(await fromDrop(event.dataTransfer));
            } catch {
              setError(new Error("无法读取文件夹，请用下方按钮选择"));
            }
          }}
        >
          <input
            ref={single}
            hidden
            type="file"
            accept=".html,.htm,.zip,.tar,.tar.gz,.tgz"
            onChange={(e) => {
              if (e.target.files?.length) select(fromPicker(e.target.files));
              e.target.value = "";
            }}
          />
          <input
            ref={(el) => {
              folder.current = el;
              el?.setAttribute("webkitdirectory", "");
            }}
            hidden
            type="file"
            multiple
            onChange={(e) => {
              if (e.target.files?.length) select(fromPicker(e.target.files));
              e.target.value = "";
            }}
          />
          {first ? (
            <>
              <SelectionIcon size={46} className="text-blue-600 mb-3" strokeWidth={1.4} />
              <h3 className="break-all">{first.path.split("/")[0]}</h3>
              <p className="muted">
                {files.length} 个文件 · {sizeText(files.reduce((n, f) => n + f.file.size, 0))}
              </p>
              <button
                type="button"
                className="text-btn mt-4"
                onClick={() => selectReset()}
                disabled={upload.isPending}
              >
                <X size={15} />
                移除
              </button>
            </>
          ) : (
            <>
              <DropIllustration />
              <h3>{dragging ? "松开即可添加" : "拖放文件或文件夹到这里"}</h3>
              <p className="muted">支持 HTML、ZIP、TAR.GZ 和静态网站目录</p>
              <div className="flex gap-5 mt-4 items-center">
                <button type="button" className="text-btn" onClick={() => single.current?.click()}>
                  <FileCode2 size={16} />
                  选择文件
                </button>
                <span className="divider" />
                <button type="button" className="text-btn" onClick={() => folder.current?.click()}>
                  <FolderOpen size={16} />
                  选择文件夹
                </button>
              </div>
            </>
          )}
        </div>
        <fieldset className="options" disabled={upload.isPending}>
          <div>
            <label htmlFor="slug">
              自定义网址 <span className="optional">选填</span>
            </label>
            <div className="field slug-field">
              {!local && <span>{settings.preview_prefix}</span>}
              <input
                id="slug"
                placeholder="自动生成"
                value={slug}
                maxLength={48}
                autoCapitalize="none"
                spellCheck={false}
                onChange={(e) => setSlug(e.target.value.toLowerCase())}
              />
              <span title={settings.base_domain}>.{local ? location.hostname : settings.base_domain}</span>
            </div>
          </div>
          <div>
            <label htmlFor="ttl">有效期</label>
            <select
              id="ttl"
              value={ttl || (existing ? "" : settings.default_ttl)}
              onChange={(e) => setTtl(e.target.value)}
            >
              {existing && <option value="">沿用原到期时间</option>}
              <TtlOptions />
            </select>
          </div>
          <div className="col-span-full">
            <label htmlFor="access">访问权限</label>
            <select
              id="access"
              value={mode}
              onChange={(e) => {
                setMode(e.target.value);
                setPassword("");
              }}
            >
              <option value="">{existing?.protected ? "保留原密码" : "获得链接即可查看"}</option>
              <option value="random">需要密码 · 随机生成</option>
              <option value="custom">需要密码 · 自己设置</option>
            </select>
            {mode === "custom" && (
              <input
                aria-label="设置访问密码"
                type="password"
                autoComplete="new-password"
                className="mt-2"
                minLength={8}
                maxLength={128}
                required
                placeholder="至少 8 个字符"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            )}
          </div>
          <button
            className="btn primary"
            disabled={!first || upload.isPending || existing?.is_locked || existing?.suspended}
          >
            {upload.isPending ? (
              <LoaderCircle size={17} className="animate-spin" />
            ) : (
              <ArrowUpFromLine size={17} />
            )}
            {upload.isPending
              ? "正在发布…"
              : existing?.is_locked
                ? "已锁定"
                : existing?.suspended
                  ? "已停用"
                  : existing
                    ? "确认更新网页"
                    : "发布并分享"}
          </button>
        </fieldset>
      </form>
      <p className="muted mt-2">
        {features.data?.scan === "required" ? "已要求安全扫描" : "未启用病毒扫描"} ·
        仅分享可信文件，图片和脚本请随网页上传。
      </p>
      <ErrorText error={error ?? upload.error ?? features.error} />
      {upload.data && (
        <div className="success">
          <CheckCircle2 size={17} />
          已发布
          <a href={upload.data.url} target="_blank" rel="noreferrer">
            {upload.data.url}
            <ExternalLink size={14} />
          </a>
          {upload.data.sharePassword && (
            <span className="break-all">
              访问密码 <strong>{upload.data.sharePassword}</strong>（仅显示一次）
            </span>
          )}
          {upload.data.protected && !upload.data.sharePassword && <span>沿用原密码</span>}
          <span>
            {upload.data.expires_at ? new Date(upload.data.expires_at).toLocaleString() + " 到期" : "永久"}
          </span>
          <CopyButton
            label="复制分享信息"
            value={[
              upload.data.title,
              upload.data.url,
              upload.data.sharePassword && "访问密码 " + upload.data.sharePassword,
              upload.data.expires_at && "有效期至 " + new Date(upload.data.expires_at).toLocaleString(),
            ]
              .filter(Boolean)
              .join("\n")}
          />
          <button className="icon ml-auto" onClick={upload.reset} aria-label="关闭提示">
            <X />
          </button>
        </div>
      )}
    </>
  );
  function selectReset() {
    setFiles([]);
    setError(undefined);
    upload.reset();
  }
}
