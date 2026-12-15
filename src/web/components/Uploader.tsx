import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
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
import type { Settings } from "../../shared/types";
import { api, parseResponse, queryClient } from "../api-client";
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
  const [ttl, setTtl] = useState("");
  const local = location.hostname === "localhost";
  const upload = useMutation({
    mutationFn: () =>
      parseResponse(
        api.sites.$put(
          {
            query: { slug: slug || undefined, ttl: ttl || settings.default_ttl },
          },
          { init: { body: pack(files) } },
        ),
      ),
    onSuccess: async () => {
      setFiles([]);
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
          if (first) upload.mutate();
          else single.current?.click();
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
              子域名 <span className="optional">选填</span>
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
            <select id="ttl" value={ttl || settings.default_ttl} onChange={(e) => setTtl(e.target.value)}>
              <TtlOptions />
            </select>
          </div>
          <button className="btn primary" disabled={!first || upload.isPending}>
            {upload.isPending ? (
              <LoaderCircle size={17} className="animate-spin" />
            ) : (
              <ArrowUpFromLine size={17} />
            )}
            {upload.isPending ? "正在发布…" : "发布站点"}
          </button>
        </fieldset>
      </form>
      <ErrorText error={error ?? upload.error} />
      {upload.data && (
        <div className="success">
          <CheckCircle2 size={17} />
          已发布
          <a href={upload.data.url} target="_blank" rel="noreferrer">
            {upload.data.url}
            <ExternalLink size={14} />
          </a>
          <CopyButton value={upload.data.url} />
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
