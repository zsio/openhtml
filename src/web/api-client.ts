import { QueryClient, queryOptions } from "@tanstack/react-query";
import { hc, parseResponse } from "hono/client";
import type { Api } from "../worker/routes/api";

export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 15000 } },
});

export const api = hc<Api>("/api", {
  async fetch(input: RequestInfo | URL, init?: RequestInit) {
    const response = await fetch(input, init);
    if (!response.ok) {
      if (response.status === 401 && location.pathname !== "/login") {
        location.replace("/login?next=" + encodeURIComponent(location.pathname));
      }
      const error = await response.json().catch(() => null);
      throw new Error(error?.error || `请求失败 (${response.status})`);
    }
    return response;
  },
});

export const settingsQuery = queryOptions({
  queryKey: ["settings"],
  queryFn: () => parseResponse(api.settings.$get()),
});
export const sitesQuery = queryOptions({
  queryKey: ["sites"],
  queryFn: () => parseResponse(api.sites.$get()),
  refetchInterval: 30000,
});
export const devicesQuery = queryOptions({
  queryKey: ["devices"],
  queryFn: () => parseResponse(api.devices.$get()),
});
export { parseResponse };

export async function command<T>(action: string, options: object = {}): Promise<T> {
  const result = await fetch("/_deploy", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, ...options }),
  });
  return readCommand<T>(result);
}
export async function readCommand<T>(result: Response): Promise<T> {
  const payload = await result.json().catch(() => null);
  if (!result.ok || payload?.contract !== 1) throw new Error(payload?.error ?? "请求失败，请刷新后重试");
  return payload.data;
}
