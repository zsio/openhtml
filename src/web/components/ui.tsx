import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, Check, Copy, X } from "lucide-react";
import { TTLS, TTL_LABELS } from "../../shared/constants";

export function Brand() {
  return (
    <span className="brand">
      <img src="/mark.svg" alt="" width="35" height="35" />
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

export function CopyButton({
  value,
  label = "复制链接",
  variant = "icon",
}: {
  value: string;
  label?: string;
  variant?: "icon" | "primary" | "compact" | "text";
}) {
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(""), 1800);
    return () => clearTimeout(timer);
  }, [feedback]);
  return (
    <button
      type="button"
      className={`relative ${feedback ? "has-feedback" : ""} ${variant === "text" ? "text-btn" : variant === "icon" ? "icon" : "btn " + variant}`}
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
      {feedback === "已复制" ? <Check size={16} /> : <Copy size={16} />}
      {variant !== "icon" && <span aria-live="polite">{feedback || label}</span>}
      {variant === "icon" && feedback && (
        <span role="status" className="tip">
          {feedback}
        </span>
      )}
    </button>
  );
}

export function Dropdown({
  label,
  trigger,
  className = "icon",
  children,
}: {
  label: string;
  trigger: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);
  function close() {
    setOpen(false);
    button.current?.focus();
  }
  return (
    <div
      ref={root}
      className="dropdown"
      onKeyDown={(e) => {
        if (open && e.key === "Escape") close();
      }}
    >
      <button
        type="button"
        ref={button}
        className={className}
        title={label}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {trigger}
      </button>
      {open && (
        <div
          id={id}
          className="menu card"
          onClick={(event) => {
            if ((event.target as Element).closest("button, a")) close();
          }}
          ref={(el) => {
            if (!el) return;
            const bounds = button.current!.getBoundingClientRect();
            el.classList.toggle(
              "above",
              innerHeight - bounds.bottom < el.offsetHeight + 10 && bounds.top > innerHeight - bounds.bottom,
            );
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function Modal({
  title,
  children,
  close,
  busy = false,
  lightDismiss = true,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  busy?: boolean;
  lightDismiss?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        if (!busy) close();
      }}
      aria-label={title}
      onClick={(e) => {
        if (lightDismiss && !busy && e.target === e.currentTarget) close();
      }}
    >
      <div className="modal-body">
        <div className="flex items-center justify-between">
          <h2>{title}</h2>
          <button type="button" className="icon" disabled={busy} onClick={close} aria-label="关闭">
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function useConfirmation() {
  const [question, setQuestion] = useState<{
    title: string;
    detail: string;
    action: string;
    destructive: boolean;
    resolve: (confirmed: boolean) => void;
  }>();
  function ask(title: string, detail: string, action: string, destructive = false) {
    return new Promise<boolean>((resolve) => setQuestion({ title, detail, action, destructive, resolve }));
  }
  function answer(confirmed: boolean) {
    question?.resolve(confirmed);
    setQuestion(undefined);
  }
  const confirmation = question && (
    <Modal title={question.title} close={() => answer(false)}>
      <p>{question.detail}</p>
      <div className="buttons">
        <button className="btn" type="button" onClick={() => answer(false)}>
          取消
        </button>
        <button
          className={question.destructive ? "btn destructive" : "btn primary"}
          type="button"
          onClick={() => answer(true)}
        >
          {question.action}
        </button>
      </div>
    </Modal>
  );
  return { ask, confirmation };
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
export function dateText(time: number, seconds = false) {
  return new Date(time).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: seconds ? "2-digit" : undefined,
    hour12: false,
  });
}
