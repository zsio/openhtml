import { useEffect } from "react";
import { Link, Outlet, useLocation } from "@tanstack/react-router";
import { Globe, Laptop, LogOut, Settings2 } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { api, queryClient } from "../api-client";
import { Brand, ErrorText } from "./ui";

const navigation = [
  { to: "/", icon: Globe, label: "站点" },
  { to: "/devices", icon: Laptop, label: "设备" },
  { to: "/settings", icon: Settings2, label: "设置" },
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
          <nav>
            {navigation.map(({ to, icon: Icon, label }) => (
              <Link key={to} to={to} activeOptions={{ exact: true }} activeProps={{ className: "active" }}>
                <Icon size={17} />
                {label}
              </Link>
            ))}
          </nav>
          <div className="account">
            <span className="instance">
              <i />
              {location.host}
            </span>
            <button className="icon" title="退出登录" aria-label="退出登录" onClick={() => logout.mutate()}>
              <LogOut />
            </button>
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
