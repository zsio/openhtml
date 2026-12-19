import { useEffect } from "react";
import { Link, Outlet, useLocation } from "@tanstack/react-router";
import { ChevronDown, LogOut } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { api, queryClient } from "../api-client";
import { Brand, Dropdown, ErrorText } from "./ui";
import { Terminal } from "./Terminal";

const navigation = [
  { to: "/", label: "工作台" },
  { to: "/devices", label: "设备管理" },
  { to: "/settings", label: "系统设置" },
] as const;

export function Layout() {
  const pathname = useLocation({ select: (l) => l.pathname });
  useEffect(() => {
    document.title = (navigation.find((n) => n.to === pathname)?.label ?? "批准设备") + " · OpenHTML";
  }, [pathname]);
  const logout = useMutation({
    mutationFn: () => api.auth.logout.$post(),
    onSuccess: () => {
      queryClient.clear();
      location.replace("/login");
    },
  });
  return (
    <>
      <header className="topbar">
        <div className="wrap bar-content">
          <Link to="/" aria-label="OpenHTML 首页">
            <Brand />
          </Link>
          <nav aria-label="主导航">
            {navigation.map(({ to, label }) => (
              <Link key={to} to={to} activeOptions={{ exact: true }} activeProps={{ className: "active" }}>
                {label}
              </Link>
            ))}
          </nav>
          <div className="account">
            <Terminal />
            <span className="divider" />
            <Dropdown
              label="管理员菜单"
              className="profile"
              trigger={
                <>
                  <span className="avatar" aria-hidden="true" />
                  <ChevronDown size={15} />
                </>
              }
            >
              <div className="profile-name">
                管理员<p className="muted break-all">{location.host}</p>
              </div>
              <hr />
              <button disabled={logout.isPending} onClick={() => logout.mutate()}>
                <LogOut />
                退出登录
              </button>
            </Dropdown>
          </div>
        </div>
      </header>
      <main className="wrap page">
        <ErrorText error={logout.error} />
        <Outlet />
      </main>
    </>
  );
}
