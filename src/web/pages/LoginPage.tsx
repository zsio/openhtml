import { useState } from "react";
import { useSearch } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Eye, EyeOff, KeyRound } from "lucide-react";
import { api } from "../api-client";
import { Brand, ErrorText } from "../components/ui";

export function LoginPage() {
  const { next } = useSearch({ from: "/login" });
  const [visible, setVisible] = useState(false);
  const login = useMutation({
    mutationFn: (token: string) => api.auth.login.$post({ json: { token } }),
    onSuccess: () => location.replace(next),
  });
  return (
    <main className="center login">
      <form
        className="card login-card"
        onSubmit={(event) => {
          event.preventDefault();
          login.mutate(String(new FormData(event.currentTarget).get("token")));
        }}
      >
        <Brand />
        <h1>登录管理台</h1>
        <p className="muted">
          {next.startsWith("/approve/")
            ? "登录后即可核对配对码并批准设备。"
            : "输入管理员密钥，管理你的静态站点。"}
        </p>
        <label htmlFor="token" className="mt-7">
          管理员密钥
        </label>
        <div className="field">
          <KeyRound size={17} />
          <input
            id="token"
            name="token"
            required
            type={visible ? "text" : "password"}
            placeholder="ADMIN_TOKEN"
            autoComplete="current-password"
          />
          <button
            className="icon"
            type="button"
            aria-label={visible ? "隐藏密钥" : "显示密钥"}
            onClick={() => setVisible(!visible)}
          >
            {visible ? <EyeOff /> : <Eye />}
          </button>
        </div>
        <ErrorText error={login.error} />
        <button className="btn primary w-full mt-5" disabled={login.isPending}>
          {login.isPending ? "正在登录…" : "登录"}
          <ArrowRight size={17} />
        </button>
      </form>
      <span className="instance">
        <i />
        {location.host}
      </span>
    </main>
  );
}
