import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, Check, Copy, X } from "lucide-react";
import { TTLS, TTL_LABELS } from "../../shared/constants";

export function Brand() {
  return (
    <span className="brand">
      <img src="/mark.svg" alt="" width="32" height="32" />
      OpenHTML
    </span>
  );
}

export function ErrorText({ error }: { error?: Error | null }) {
  if (!error) return null;
  return (
    <p className="error" role="alert">
      <AlertCircle size={16} />
      {error.message}
    </p>
  );
}

export function CopyButton({ value, label = "复制链接" }: { value: string; label?: string }) {
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(""), 1800);
    return () => clearTimeout(timer);
  }, [feedback]);
  return (
    <button
      type="button"
      className="icon relative"
      title={feedback || label}
      aria-label={feedback || label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setFeedback("已复制");
        } catch {
          setFeedback("复制失败");
        }
      }}
    >
      {feedback === "已复制" ? <Check className="text-emerald-600" /> : <Copy />}
      {feedback && (
        <span role="status" className="tip">
          {feedback}
        </span>
      )}
    </button>
  );
}

export function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={close}
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="grid gap-5 p-6">
        <div className="flex items-center justify-between">
          <h2>{title}</h2>
          <button type="button" className="icon" onClick={close} aria-label="关闭">
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function TtlOptions() {
  return TTLS.map((ttl) => (
    <option key={ttl} value={ttl}>
      {TTL_LABELS[ttl]}
    </option>
  ));
}
export function sizeText(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  const unit = bytes >= 1024 ** 2 ? 2 : 1;
  return `${Number((bytes / 1024 ** unit).toFixed(1))} ${unit === 2 ? "MB" : "KB"}`;
}
export function dateText(time: number) {
  return new Date(time).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}
