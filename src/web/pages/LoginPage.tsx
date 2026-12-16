import { useState } from "react";
import { useSearch } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight, Eye, EyeOff, KeyRound } from "lucide-react";
import { api, parseResponse } from "../api-client";
import { Brand, ErrorText } from "../components/ui";

export function LoginPage() {
  const { next } = useSearch({ from: "/login" });
  const [visible, setVisible] = useState(false);
  const account = useQuery({
    queryKey: ["account-state"],
    staleTime: 0,
    queryFn: () => parseResponse(api.auth.state.$get()),
  });
  const setup = account.data?.state === "setup";
  const locked = account.data?.state === "locked";
  const login = useMutation({
    gcTime: 0,
    mutationFn: async (form: HTMLFormElement) => {
      const data = new FormData(form);
      const credentials = {
        username: String(data.get("username")).trim(),
        password: String(data.get("password")),
      };
      if (!credentials.username) throw new Error("请输入账号");
      if (!setup) return api.auth.login.$post({ json: credentials });
      if (credentials.password !== data.get("repeat")) throw new Error("两次密码不一致");
      return api.auth.setup.$post({ json: { ...credentials, code: String(data.get("code")).trim() } });
    },
    onSuccess: () => location.replace(next),
    onError: () => {
      if (setup) void account.refetch();
    },
  });
  return (
    <main className="center login">
      <form
        className="card login-card"
        onSubmit={(event) => {
          event.preventDefault();
          login.mutate(event.currentTarget);
        }}
      >
        <Brand />
        <h1>{setup || locked ? "初始化管理台" : "登录管理台"}</h1>
        <ErrorText error={account.error} />
        {account.isPending ? (
          <p role="status">正在检查账号…</p>
        ) : locked || account.error ? (
          <>
            {locked && (
              <p className="muted">请让部署者生成一次性初始化码，再刷新此页。已有站点不会被清除。</p>
            )}
            <button type="button" className="btn mt-5" onClick={() => account.refetch()}>
              刷新
            </button>
          </>
        ) : (
          <>
            <p className="muted">
              {setup
                ? "设置管理员账号和密码。初始化码由部署者提供，仅可使用一次。"
                : next.startsWith("/approve/") || next === "/activate"
                  ? "登录后核对配对码并授权设备。"
                  : "使用管理员账号管理分享的网页。"}
            </p>
            {setup && (
              <>
                <label className="mt-5" htmlFor="code">
                  初始化码
                </label>
                <input
                  id="code"
                  name="code"
                  autoComplete="one-time-code"
                  type="password"
                  required
                  maxLength={128}
                />
              </>
            )}
            <label className="mt-5" htmlFor="username">
              管理员账号
            </label>
            <input id="username" name="username" autoComplete="username" required maxLength={64} />
            <label className="mt-4" htmlFor="password">
              密码
            </label>
            <div className="field">
              <KeyRound size={17} />
              <input
                id="password"
                name="password"
                required
                minLength={setup ? 12 : 1}
                maxLength={128}
                type={visible ? "text" : "password"}
                autoComplete={setup ? "new-password" : "current-password"}
                placeholder={setup ? "至少 12 个字符" : ""}
              />
              <button
                className="icon"
                type="button"
                aria-label={visible ? "隐藏密码" : "显示密码"}
                onClick={() => setVisible(!visible)}
              >
                {visible ? <EyeOff /> : <Eye />}
              </button>
            </div>
            {setup && (
              <>
                <label className="mt-4" htmlFor="repeat">
                  确认密码
                </label>
                <input
                  id="repeat"
                  name="repeat"
                  type="password"
                  required
                  maxLength={128}
                  autoComplete="new-password"
                />
              </>
            )}
            <ErrorText error={login.error} />
            <button className="btn primary w-full mt-5" disabled={login.isPending}>
              {login.isPending ? "正在验证…" : setup ? "创建管理员账号" : "登录"}
              <ArrowRight size={17} />
            </button>
          </>
        )}
      </form>
      <span className="instance">
        <i />
        {location.host}
      </span>
    </main>
  );
}
