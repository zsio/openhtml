import { useParams, Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Laptop } from "lucide-react";
import { api, parseResponse, queryClient } from "../api-client";
import { ErrorText, dateText } from "../components/ui";

export function ApprovePage() {
  const { code } = useParams({ from: "/admin/approve/$code" });
  const endpoint = api.auth.device[":code"];
  const approve = useMutation({
    mutationFn: () => endpoint.approve.$post({ param: { code } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["devices"] }),
  });
  const { data, error, isPending } = useQuery({
    queryKey: ["pair", code],
    enabled: !approve.isSuccess,
    queryFn: () => parseResponse(endpoint.$get({ param: { code } })),
  });
  const done = approve.isSuccess || data?.approved_at;
  return (
    <section className="card approval">
      {done ? (
        <>
          <CheckCircle2 size={40} className="text-emerald-600" />
          <h1>已批准设备</h1>
          <p className="muted">请返回终端等待配对完成。</p>
          <Link className="text-btn" to="/devices">
            查看设备
          </Link>
        </>
      ) : (
        <>
          <span className="tile">
            <Laptop />
          </span>
          <h1>批准设备配对</h1>
          <p className="muted">请核对终端显示的配对码。仅批准由你发起的请求。</p>
          <strong className="pair-code">{code}</strong>
          {isPending && "正在核对请求…"}
          <ErrorText error={error || approve.error} />
          {data && (
            <>
              <dl>
                {[
                  ["设备名称", data.name],
                  ["系统", data.system || "未知"],
                  ["请求时间", dateText(data.created_at)],
                  ["到期时间", dateText(data.expires_at)],
                ].map(([key, value]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <button
                className="btn primary w-full"
                disabled={approve.isPending}
                onClick={() => approve.mutate()}
              >
                批准设备
              </button>
            </>
          )}
        </>
      )}
    </section>
  );
}
