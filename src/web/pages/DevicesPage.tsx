import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Laptop, MonitorSmartphone, Plus, ScanLine } from "lucide-react";
import type { Device } from "../../shared/types";
import { api, devicesQuery, parseResponse, queryClient } from "../api-client";
import { CopyButton, dateText, ErrorText, Modal } from "../components/ui";

export function DevicesPage() {
  const devices = useQuery(devicesQuery);
  const [selected, select] = useState<Device>();
  const [editor, edit] = useState<Device | "new">();
  const revoke = useMutation({
    mutationFn: (id: string) => api.devices[":id"].$delete({ param: { id } }),
    onSuccess: () => {
      select(undefined);
      return queryClient.invalidateQueries({ queryKey: ["devices"] });
    },
  });
  return (
    <>
      <div className="title-row device-title">
        <h1>设备管理</h1>
        <div className="flex flex-wrap gap-2">
          <a className="btn" href="/activate">
            <ScanLine size={16} />
            输入配对码
          </a>
          <button className="btn primary" onClick={() => edit("new")}>
            <Plus size={17} />
            创建 API Key
          </button>
        </div>
      </div>
      <p className="muted mb-5">设备和 API Key 可以发布网页，并管理自己创建的站点。</p>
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
                <span className="muted">创建时间</span>
                <p>{dateText(device.created_at)}</p>
              </div>
              <div>
                <span className="muted">最后使用</span>
                <p>{device.last_used_at ? dateText(device.last_used_at) : "尚未使用"}</p>
              </div>
              <div className="device-controls flex gap-2">
                <button className="btn" onClick={() => edit(device)}>
                  重命名
                </button>
                <button
                  className="btn danger"
                  onClick={() => {
                    revoke.reset();
                    select(device);
                  }}
                >
                  吊销
                </button>
              </div>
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
                : "暂无设备，点击「连接 AI 助手」开始配对"}
          </div>
        )}
      </div>
      {editor && <KeyEditor device={editor} close={() => edit(undefined)} />}
      {selected && (
        <Modal title="吊销访问凭证？" close={() => select(undefined)}>
          <p>
            设备 <strong className="break-all">{selected.name}</strong> 将失去访问权限。已发布的站点仍可访问。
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

function KeyEditor({ device, close }: { device: Device | "new"; close: () => void }) {
  const [token, setToken] = useState("");
  const save = useMutation({
    gcTime: 0,
    mutationFn: async (name: string) => {
      if (!name) throw new Error("请输入名称");
      if (device === "new") {
        const result = await parseResponse(api.devices.$post({ json: { name } }));
        setToken(result.token);
      } else {
        await api.devices[":id"].$patch({ param: { id: device.id }, json: { name } });
        close();
      }
      await queryClient.invalidateQueries({ queryKey: ["devices"] });
    },
  });
  return (
    <Modal
      title={token ? "保存 API Key" : device === "new" ? "创建 API Key" : "重命名"}
      close={close}
      busy={save.isPending}
      lightDismiss={!token}
    >
      {token ? (
        <>
          <p>完整密钥仅显示一次，请存入密码管理器。不要发送到聊天或放进网页。</p>
          <div className="command">
            <code className="break-all select-all">{token}</code>
            <CopyButton label="复制密钥" value={token} />
          </div>
          <button className="btn primary" onClick={close}>
            我已保存
          </button>
        </>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(String(new FormData(event.currentTarget).get("name")).trim());
          }}
        >
          <label htmlFor="key-name">名称</label>
          <input
            name="name"
            id="key-name"
            defaultValue={device === "new" ? "" : device.name}
            placeholder="例如，演示文稿发布助手"
            maxLength={80}
            required
          />
          {device === "new" && <p className="muted mt-3">只能发布网页和管理此密钥创建的站点。</p>}
          <ErrorText error={save.error} />
          <div className="buttons mt-4">
            <button className="btn" type="button" onClick={close}>
              取消
            </button>
            <button className="btn primary" disabled={save.isPending}>
              {device === "new" ? "创建" : "保存"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
