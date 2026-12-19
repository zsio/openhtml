import { useRef, useState, type DragEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowUpFromLine,
  CheckCircle2,
  ExternalLink,
  FileArchive,
  FileCode2,
  Folder,
  FolderOpen,
  Info,
  LoaderCircle,
  Upload,
} from "lucide-react";
import type { Settings, Site } from "../../shared/types";
import { MIB, SLUG } from "../../shared/constants";
import { command, readCommand, sitesQuery, queryClient } from "../api-client";
import { fromDrop, fromPicker, pack, type UploadFile } from "../files";
import { SiteArt } from "./SiteArt";
import { CopyButton, dateText, ErrorText, Modal, sizeText, TtlOptions } from "./ui";

export function Uploader({
  settings,
  updating,
  close,
}: {
  settings: Settings;
  updating?: Site;
  close: () => void;
}) {
  const single = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<Error>();

  function select(next: UploadFile[]) {
    setFiles(next);
    setError(next.length ? undefined : new Error("文件夹是空的，请重新选择"));
  }
  function reset() {
    setFiles([]);
    setError(undefined);
    setDragging(false);
    close();
  }
  async function drop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    if (reading) return;
    setReading(true);
    try {
      select(await fromDrop(event.dataTransfer));
    } catch {
      setError(new Error("无法读取文件，请用按钮重新选择"));
    } finally {
      setReading(false);
    }
  }
  function picker(compact: boolean) {
    return (
      <div
        className={`dropzone ${compact ? "compact-drop" : "sky card"} ${dragging ? "dragging" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          if (event.dataTransfer.types.includes("Files")) setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false);
        }}
        onDrop={drop}
      >
        {compact ? (
          <h3>拖入新文件或文件夹</h3>
        ) : (
          <>
            <h1>分享你的网页</h1>
            <p>
              <span>把文件或文件夹拖到这里，即可</span>
              <span>上传即可</span>生成分享链接
            </p>
          </>
        )}
        <div className="choose">
          <button className="btn primary" disabled={reading} onClick={() => single.current?.click()}>
            <Upload size={17} />
            选择文件
          </button>
          <button className="btn" disabled={reading} onClick={() => folder.current?.click()}>
            <FolderOpen size={18} />
            选择文件夹
          </button>
        </div>
        <p className="formats">
          支持 HTML、ZIP、TAR、TAR.GZ<span>·</span>最大 {updating?.max_upload_mb ?? settings.max_upload_mb}{" "}
          MiB
        </p>
        {(reading || dragging) && (
          <div className="drop-overlay" role="status">
            {reading ? <LoaderCircle className="animate-spin" /> : <Upload />}
            {reading ? "正在读取文件…" : "松开即可添加"}
          </div>
        )}
      </div>
    );
  }
  return (
    <>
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
      {picker(false)}
      {!updating && <ErrorText error={error} />}
      {files.length > 0 ? (
        <PublishForm
          settings={settings}
          files={files}
          updating={updating}
          close={reset}
          chooseAgain={(directory) => (directory ? folder : single).current?.click()}
        />
      ) : (
        updating && (
          <Modal title="更新网页" close={reset} busy={reading}>
            <div className="break-all">
              <h3>{updating.title || updating.slug}</h3>
              <p className="muted">{updating.url}</p>
            </div>
            {picker(true)}
            <ErrorText error={error} />
            <p className="muted">确认更新后，已有链接会指向新版。默认沿用原访问权限和到期时间。</p>
          </Modal>
        )
      )}
    </>
  );
}

function PublishForm({
  settings,
  files,
  chooseAgain,
  updating,
  close,
}: {
  settings: Settings;
  files: UploadFile[];
  chooseAgain: (directory: boolean) => void;
  updating?: Site;
  close: () => void;
}) {
  const [slug, setSlug] = useState(updating?.slug ?? "");
  const [mode, setMode] = useState("");
  const [password, setPassword] = useState("");
  const [ttl, setTtl] = useState("");
  const [confirm, setConfirm] = useState<Site>();
  const local = location.hostname === "localhost";
  const sites = useQuery(sitesQuery);
  const features = useQuery({
    queryKey: ["capabilities"],
    queryFn: () => command<{ scan: string }>("capabilities"),
  });
  const invalidSlug = !!slug && !SLUG.test(slug);
  const existing = updating ?? sites.data?.find((item) => item.slug === slug);
  const upload = useMutation({
    gcTime: 0,
    mutationFn: async (confirmed: Site | undefined) => {
      const body = pack(files);
      const limit = confirmed?.max_upload_mb ?? settings.max_upload_mb;
      if (body.size > limit * MIB) throw new Error(`文件超过上传上限（${limit} MiB），请缩小后重试`);
      const capabilities = await command<{ actions: string[] }>("capabilities");
      if (
        !capabilities.actions.includes("publish.prepare") ||
        (mode && !capabilities.actions.includes("access.set"))
      )
        throw new Error("服务端尚未支持所需的发布方式");
      const target = confirmed
        ? { site_id: confirmed.site_id, if_revision: confirmed.revision, overwrite: true }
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
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["sites"] }),
    onSettled: () => setConfirm(undefined),
  });
  const first = files[0]!;
  const directory = first.path.includes("/");
  const SelectionIcon = directory ? Folder : first.path.match(/\.html?$/i) ? FileCode2 : FileArchive;
  const result = upload.data;
  if (result) {
    const info = [
      result.title,
      result.url,
      result.sharePassword && "访问密码 " + result.sharePassword,
      result.expires_at && "有效期至 " + dateText(result.expires_at),
    ]
      .filter(Boolean)
      .join("\n");
    return (
      <Modal
        title={upload.variables ? "网页已更新" : "发布成功"}
        close={close}
        lightDismiss={!result.sharePassword}
      >
        <div className="receipt" role="status">
          <span className="site-art">
            <SiteArt slug={result.slug} />
          </span>
          <div>
            <h3>{result.title || result.slug}</h3>
            <p className="muted">
              <CheckCircle2 size={15} />
              {result.protected ? (result.sharePassword ? "密码保护" : "沿用原密码") : "获得链接即可查看"}
              {" · "}
              {result.expires_at ? dateText(result.expires_at) + " 到期" : "永久有效"}
            </p>
          </div>
        </div>
        <div className="command result-link">
          <a href={result.url} target="_blank" rel="noreferrer">
            {result.url} <ExternalLink size={14} />
          </a>
          <CopyButton value={result.url} />
        </div>
        {result.sharePassword && (
          <div className="password-note">
            <p>访问密码仅显示一次，请妥善保存</p>
            <strong className="break-all select-all">{result.sharePassword}</strong>
          </div>
        )}
        <CopyButton
          label={result.sharePassword ? "复制分享信息（含密码）" : "复制分享信息"}
          variant="primary"
          value={info}
        />
      </Modal>
    );
  }
  return (
    <Modal title={existing ? "更新网页" : "发布网页"} close={close} busy={upload.isPending}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (invalidSlug || upload.isPending || existing?.is_locked || existing?.suspended) return;
          if (existing) setConfirm(existing);
          else upload.mutate(undefined);
        }}
      >
        <fieldset className="options" disabled={upload.isPending}>
          <div className="file-selection">
            <span className="tile">
              <SelectionIcon size={21} />
            </span>
            <div className="min-w-0">
              <h3 className="truncate" title={first.path}>
                {first.path.split("/")[0]}
              </h3>
              <p className="muted">
                {files.length} 个文件 · {sizeText(files.reduce((n, f) => n + f.file.size, 0))}
              </p>
            </div>
            <button
              type="button"
              className="text-btn ml-auto shrink-0"
              onClick={() => {
                upload.reset();
                chooseAgain(directory);
              }}
            >
              {directory ? "重选文件夹" : "重选文件"}
            </button>
          </div>
          {updating ? (
            <p className="break-all">
              更新后链接不变
              <br />
              <strong>{updating.url}</strong>
            </p>
          ) : (
            <div>
              <label htmlFor="slug">
                自定义网址 <span className="optional">选填</span>
              </label>
              <div className="field slug-field">
                {!local && settings.preview_prefix && <span>{settings.preview_prefix}</span>}
                <input
                  id="slug"
                  placeholder="自动生成"
                  value={slug}
                  maxLength={48}
                  aria-invalid={invalidSlug}
                  aria-describedby={invalidSlug ? "slug-error" : undefined}
                  title="2 至 48 位小写字母、数字或连字符，首尾不能是连字符"
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={(e) => {
                    if (upload.isError) upload.reset();
                    setSlug(e.target.value.toLowerCase());
                  }}
                />
                <span title={settings.base_domain}>.{local ? location.host : settings.base_domain}</span>
              </div>
              {invalidSlug && (
                <p className="error" id="slug-error">
                  请输入 2 至 48 位小写字母、数字或连字符，首尾不能是连字符。
                </p>
              )}
              {existing && <p className="muted">该网址已存在，需确认后才能更新。</p>}
            </div>
          )}
          <div className="publish-controls">
            <div>
              <label htmlFor="access">访问权限</label>
              <select
                id="access"
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value);
                  setPassword("");
                }}
              >
                <option value="">{existing?.protected ? "保留原密码" : "公开 · 获得链接即可查看"}</option>
                <option value="random">需要密码 · 随机生成</option>
                <option value="custom">需要密码 · 自己设置</option>
              </select>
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
          </div>
          {mode === "custom" && (
            <input
              aria-label="设置访问密码"
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={128}
              required
              placeholder="设置访问密码，至少 8 个字符"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
          <p className="notice muted">
            <Info size={15} />
            {features.data
              ? features.data.scan === "required"
                ? "已要求安全扫描。"
                : "未启用病毒扫描。"
              : "正在检查扫描设置。"}
            仅分享可信文件，图片和脚本请随网页上传。
          </p>
          <ErrorText error={upload.error ?? features.error} />
          <button
            className="btn primary"
            disabled={invalidSlug || upload.isPending || existing?.is_locked || existing?.suspended}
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
                    ? "更新网页"
                    : "发布并分享"}
          </button>
        </fieldset>
      </form>
      {confirm && (
        <Modal title="确认更新网页？" close={() => setConfirm(undefined)} busy={upload.isPending}>
          <div className="break-all">
            <strong>{confirm.url}</strong>
            <p className="muted">上次更新于 {dateText(confirm.updated_at, true)}</p>
          </div>
          <p>
            原链接将显示新版内容，超出保留上限的旧版本将被清理。
            {mode && confirm.protected ? "原访问密码将失效。" : ""}
          </p>
          <div className="buttons">
            <button className="btn" disabled={upload.isPending} onClick={() => setConfirm(undefined)}>
              取消
            </button>
            <button
              className="btn primary"
              disabled={upload.isPending}
              onClick={() => upload.mutate(confirm)}
            >
              {upload.isPending ? "正在更新…" : "确认更新"}
            </button>
          </div>
        </Modal>
      )}
    </Modal>
  );
}
