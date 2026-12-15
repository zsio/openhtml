import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Laptop, MonitorSmartphone } from "lucide-react";
import type { Device } from "../../shared/types";
import { api, devicesQuery, queryClient } from "../api-client";
import { Terminal } from "../components/Terminal";
import { dateText, ErrorText, Modal } from "../components/ui";

export function DevicesPage() {
  const devices = useQuery(devicesQuery);
  const [selected, select] = useState<Device>();
  const revoke = useMutation({
    mutationFn: (id: string) => api.devices[":id"].$delete({ param: { id } }),
    onSuccess: () => {
      select(undefined);
      return queryClient.invalidateQueries({ queryKey: ["devices"] });
    },
  });
  return (
    <>
      <div className="title-row">
        <h1>设备与凭证</h1>
        <Terminal />
      </div>
      <p className="muted mb-5">配对后，设备可以发布站点，并管理由它创建的站点。</p>
      <ErrorText error={devices.error} />
      <div className="card rows-card">
        <ul>
          {devices.data?.map((device) => (
            <li key={device.id} className="device-row">
              <span className="tile">
                <Laptop size={21} />
              </span>
              <div className="min-w-0">
                <h3 className="truncate">{device.name}</h3>
                <p className="muted truncate">{device.system}</p>
              </div>
              <div>
                <span className="muted">凭证前缀</span>
                <p>
                  <code>{device.token_prefix}</code>
                </p>
              </div>
              <div>
                <span className="muted">配对时间</span>
                <p>{dateText(device.created_at)}</p>
              </div>
              <div>
                <span className="muted">最后使用</span>
                <p>{device.last_used_at ? dateText(device.last_used_at) : "尚未使用"}</p>
              </div>
              <button
                className="btn danger"
                onClick={() => {
                  revoke.reset();
                  select(device);
                }}
              >
                吊销
              </button>
            </li>
          ))}
        </ul>
        {!devices.data?.length && (
          <div className="empty">
            <MonitorSmartphone size={34} strokeWidth={1.4} />
            {devices.isPending
              ? "正在加载…"
              : devices.error
                ? "未能获取设备"
                : "暂无已配对设备，请从「终端部署」复制配对命令"}
          </div>
        )}
      </div>
      {selected && (
        <Modal title="吊销设备凭证？" close={() => select(undefined)}>
          <p>
            设备 <strong className="break-all">{selected.name}</strong>{" "}
            需要重新配对才能发布。现有站点仍可访问。
          </p>
          <ErrorText error={revoke.error} />
          <div className="buttons">
            <button className="btn" onClick={() => select(undefined)}>
              取消
            </button>
            <button
              className="btn destructive"
              disabled={revoke.isPending}
              onClick={() => revoke.mutate(selected.id)}
            >
              确认吊销
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
