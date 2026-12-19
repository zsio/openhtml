import { useState } from "react";
import { CODE } from "../../shared/constants";
import { useParams, Link } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Laptop } from "lucide-react";
import { api, parseResponse, queryClient } from "../api-client";
import { ErrorText, dateText } from "../components/ui";

export function ApprovePage() {
  const { code } = useParams({ from: "/admin/approve/$code" });
  const endpoint = api.auth.device[":code"];
  const reject = useMutation({ mutationFn: () => endpoint.reject.$post({ param: { code } }) });
  const approve = useMutation({
    mutationFn: () => endpoint.approve.$post({ param: { code } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["devices"] }),
  });
  const { data, error, isPending } = useQuery({
    queryKey: ["pair", code],
    enabled: !approve.isSuccess && !reject.isSuccess,
    queryFn: () => parseResponse(endpoint.$get({ param: { code } })),
  });
  const done = approve.isSuccess || data?.approved_at;
  return (
    <section className="card approval">
      {reject.isSuccess ? (
        <>
          <h1>已拒绝配对</h1>
          <Link to="/devices">返回设备列表</Link>
        </>
      ) : done ? (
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
          <ErrorText error={error || approve.error || reject.error} />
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
              <p className="muted">授权后，这台设备可以发布网页并管理自己创建的站点。</p>
              <button
                className="btn"
                disabled={approve.isPending || reject.isPending}
                onClick={() => reject.mutate()}
              >
                拒绝
              </button>
              <button
                className="btn primary w-full"
                disabled={approve.isPending || reject.isPending}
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

export function ActivatePage() {
  const [invalid, setInvalid] = useState(false);
  return (
    <form
      className="card approval"
      onSubmit={(event) => {
        event.preventDefault();
        const raw = String(new FormData(event.currentTarget).get("code")).toUpperCase().replace(/[\s-]/g, "");
        const value = raw.slice(0, 4) + "-" + raw.slice(4);
        if (!CODE.test(value)) return setInvalid(true);
        location.assign("/approve/" + value);
      }}
    >
      <span className="tile">
        <Laptop size={24} />
      </span>
      <h1>连接新设备</h1>
      <label htmlFor="activation">输入设备上显示的 8 位配对码</label>
      <input
        id="activation"
        name="code"
        className="text-center uppercase"
        onChange={() => setInvalid(false)}
        maxLength={12}
        autoComplete="one-time-code"
        placeholder="ABCD-2345"
        required
      />
      {invalid && (
        <p className="error" role="alert">
          请检查配对码格式
        </p>
      )}
      <button className="btn primary">核对设备</button>
    </form>
  );
}
