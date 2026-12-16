import { createRootRoute, createRoute, createRouter, Outlet, redirect } from "@tanstack/react-router";
import { Layout } from "./components/Layout";
import { LoginPage } from "./pages/LoginPage";
import { DashboardPage } from "./pages/DashboardPage";
import { DevicesPage } from "./pages/DevicesPage";
import { SettingsPage } from "./pages/SettingsPage";
import { ActivatePage, ApprovePage } from "./pages/ApprovePage";

const root = createRootRoute({
  component: Outlet,
  notFoundComponent: () => (
    <main className="center">
      <h1>找不到页面</h1>
      <a href="/">返回站点管理</a>
    </main>
  ),
  errorComponent: () => (
    <main className="center">
      <h1>暂时无法连接管理台</h1>
      <button className="btn" onClick={() => location.reload()}>
        重试
      </button>
    </main>
  ),
});
const login = createRoute({
  getParentRoute: () => root,
  path: "/login",
  component: LoginPage,
  validateSearch: (params: Record<string, unknown>) => {
    const next = String(params.next ?? "/");
    return {
      next: /^\/(?:devices|settings|activate|approve\/[A-Z2-9]{4}-[A-Z2-9]{4})?$/.test(next) ? next : "/",
    };
  },
});
const loggedIn = createRoute({
  getParentRoute: () => root,
  id: "admin",
  component: Layout,
  beforeLoad: async ({ location }) => {
    const response = await fetch("/api/auth/session");
    if (response.status === 401)
      throw redirect({ to: "/login", search: { next: location.pathname }, replace: true });
    if (!response.ok) throw new Error("会话验证失败");
  },
});
const dashboard = createRoute({ getParentRoute: () => loggedIn, path: "/", component: DashboardPage });
const devices = createRoute({ getParentRoute: () => loggedIn, path: "/devices", component: DevicesPage });
const settings = createRoute({ getParentRoute: () => loggedIn, path: "/settings", component: SettingsPage });
const activate = createRoute({ getParentRoute: () => loggedIn, path: "/activate", component: ActivatePage });
const approve = createRoute({
  getParentRoute: () => loggedIn,
  path: "/approve/$code",
  component: ApprovePage,
});
export const router = createRouter({
  routeTree: root.addChildren([
    login,
    loggedIn.addChildren([dashboard, devices, settings, activate, approve]),
  ]),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
