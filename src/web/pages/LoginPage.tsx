import { useState } from "react";
import { useSearch } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowRight, Eye, EyeOff, KeyRound, UserRound } from "lucide-react";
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

  const login = useMutation({
    gcTime: 0,
    mutationFn: async (form: HTMLFormElement) => {
      const data = new FormData(form);
      const credentials = {
        username: String(data.get("username")).trim(),
        password: String(data.get("password")),
      };
      if (!credentials.username) throw new Error("请输入账号");
      const endpoint = setup ? api.auth.setup : api.auth.login;
      return endpoint.$post({ json: credentials });
    },
    onSuccess: () => location.replace(next),
    onError: () => {
      if (setup) void account.refetch();
    },
  });
  return (
    <main className="center login">
      <div className="login-frame card">
        <div className="login-art sky">
          <Brand />
          <div>
            <h2>一个链接，分享你的网页</h2>
            <p>让演示、报告和互动课件在浏览器里打开。</p>
          </div>
        </div>
        <form
          className="login-card"
          onSubmit={(event) => {
            event.preventDefault();
            login.mutate(event.currentTarget);
          }}
        >
          <h1>{setup ? "创建管理员账号" : "登录管理台"}</h1>
          <ErrorText error={account.error} />
          {account.isPending ? (
            <p role="status">正在检查账号…</p>
          ) : account.error ? (
            <button type="button" className="btn mt-5" onClick={() => account.refetch()}>
              刷新
            </button>
          ) : (
            <>
              <p className="muted">
                {setup
                  ? "设置用户名和密码，今后用它们登录管理台。"
                  : next.startsWith("/approve/") || next === "/activate"
                    ? "登录后核对配对码并授权设备。"
                    : "使用管理员账号管理分享的网页。"}
              </p>
              <label className="mt-5" htmlFor="username">
                用户名
              </label>
              <div className="field">
                <UserRound size={17} />
                <input
                  id="username"
                  name="username"
                  autoComplete="username"
                  placeholder="输入用户名"
                  required
                  maxLength={64}
                />
              </div>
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
                  placeholder={setup ? "至少 12 个字符" : "输入密码"}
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
              <ErrorText error={login.error} />
              <button className="btn primary w-full mt-5" disabled={login.isPending}>
                {login.isPending ? "正在验证…" : setup ? "创建并登录" : "登录"}
                <ArrowRight size={17} />
              </button>
            </>
          )}
        </form>
      </div>
      <span className="instance">
        <i />
        {location.host}
      </span>
    </main>
  );
}
