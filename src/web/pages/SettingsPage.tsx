import { useState } from "react";
import { PolicyForm } from "../components/SiteOptions";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Save, Globe, HardDrive, KeyRound } from "lucide-react";
import { MAX_ZIP_MB } from "../../shared/constants";
import type { Settings } from "../../shared/types";
import { api, parseResponse, queryClient, settingsQuery } from "../api-client";
import { ErrorText, TtlOptions } from "../components/ui";

function Form({ values }: { values: Settings }) {
  const save = useMutation({
    mutationFn: (json: Settings) => parseResponse(api.settings.$put({ json })),
    onSuccess: async ({ host }) => {
      if (location.hostname !== "localhost" && host !== location.hostname) {
        location.replace(`https://${host}/settings`);
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
      await queryClient.invalidateQueries({ queryKey: ["policy"] });
      await queryClient.invalidateQueries({ queryKey: ["sites"] });
    },
  });
  return (
    <form
      className="card config"
      onChange={() => save.reset()}
      onSubmit={(event) => {
        event.preventDefault();
        const fields = Object.fromEntries(new FormData(event.currentTarget));
        save.mutate({
          base_domain: String(fields.base_domain).trim().toLowerCase(),
          admin_subdomain: String(fields.admin_subdomain).trim().toLowerCase(),
          preview_prefix: String(fields.preview_prefix).trim().toLowerCase(),
          default_ttl: fields.default_ttl as Settings["default_ttl"],
          max_upload_mb: Number(fields.max_upload_mb),
        });
      }}
    >
      <section>
        <h2>域名</h2>
        <p className="muted">更改域名前请先配置 DNS 和 Worker 路由。管理地址变更后需重新登录并配对设备。</p>
        <div className="two-col">
          <div>
            <label htmlFor="base_domain">根域名</label>
            <input
              id="base_domain"
              name="base_domain"
              defaultValue={values.base_domain}
              required
              maxLength={189}
            />
          </div>
          <div>
            <label htmlFor="admin_subdomain">管理台子域名</label>
            <input
              id="admin_subdomain"
              name="admin_subdomain"
              defaultValue={values.admin_subdomain}
              required
              maxLength={63}
            />
          </div>
        </div>
        <label htmlFor="preview_prefix">预览子域名前缀</label>
        <div className="field">
          <input
            id="preview_prefix"
            name="preview_prefix"
            placeholder="无前缀"
            defaultValue={values.preview_prefix}
            maxLength={15}
          />
          <span>demo.{values.base_domain}</span>
        </div>
        <p className="muted">
          留空可直接使用站点名。修改前缀会改变所有线上预览链接。
          {location.hostname === "localhost" && "本地预览始终使用 demo.localhost。"}
        </p>
      </section>
      <section>
        <h2>发布默认值</h2>
        <div className="two-col">
          <div>
            <label htmlFor="default_ttl">默认有效期</label>
            <select id="default_ttl" name="default_ttl" defaultValue={values.default_ttl}>
              <TtlOptions />
            </select>
          </div>
          <div>
            <label htmlFor="max_upload_mb">上传上限（MiB）</label>
            <input
              id="max_upload_mb"
              name="max_upload_mb"
              type="number"
              min={1}
              max={MAX_ZIP_MB}
              defaultValue={values.max_upload_mb}
              required
            />
          </div>
        </div>
        <p className="muted">可设为 1–{MAX_ZIP_MB} MiB。压缩包还需满足解包上限。</p>
      </section>
      <footer>
        <ErrorText error={save.error} />
        {save.isSuccess && (
          <span role="status">
            <CheckCircle2 size={17} />
            设置已保存
          </span>
        )}
        <button className="btn primary" disabled={save.isPending}>
          <Save size={16} />
          保存设置
        </button>
      </footer>
    </form>
  );
}
export function SettingsPage() {
  const settings = useQuery(settingsQuery);
  const [panel, setPanel] = useState("general");
  const sections = [
    { id: "general", icon: Globe, name: "域名与发布" },
    { id: "policy", icon: HardDrive, name: "资源管理" },
    { id: "account", icon: KeyRound, name: "账号安全" },
  ];
  return (
    <>
      <h1 className="mb-6">系统设置</h1>
      <div className="settings-layout">
        <div role="group" aria-label="设置分类" className="settings-sections">
          {sections.map(({ id, icon: Icon, name }) => (
            <button key={id} aria-pressed={panel === id} onClick={() => setPanel(id)}>
              <Icon size={17} />
              {name}
            </button>
          ))}
        </div>
        <div hidden={panel !== "general"}>
          <ErrorText error={settings.error} />
          {settings.data && <Form values={settings.data} />}
        </div>
        <div hidden={panel !== "policy"}>
          <PolicyForm />
        </div>
        {panel === "account" && <PasswordForm />}
      </div>
    </>
  );
}

function PasswordForm() {
  const save = useMutation({
    gcTime: 0,
    mutationFn: async (form: HTMLFormElement) => {
      const data = new FormData(form);
      const password = String(data.get("password"));
      if (password !== data.get("repeat")) throw new Error("两次密码不一致");
      return api.auth.password.$post({ json: { current: String(data.get("current")), password } });
    },
    onSuccess: () => location.replace("/login"),
  });
  return (
    <form
      className="card config p-5 sm:p-7"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(e.currentTarget);
      }}
    >
      <h2>修改管理员密码</h2>
      <p className="muted">所有网页会话将退出登录，已授权的设备和 API Key 继续有效。</p>
      <label htmlFor="current" className="mt-4">
        当前密码
      </label>
      <input id="current" name="current" required type="password" autoComplete="current-password" />
      <label htmlFor="new-password" className="mt-4">
        新密码
      </label>
      <input
        id="new-password"
        name="password"
        required
        type="password"
        minLength={12}
        maxLength={128}
        placeholder="至少 12 个字符"
        autoComplete="new-password"
      />
      <label htmlFor="repeat" className="mt-4">
        确认新密码
      </label>
      <input id="repeat" name="repeat" required type="password" autoComplete="new-password" />
      <ErrorText error={save.error} />
      <button className="btn primary mt-4" disabled={save.isPending}>
        修改密码并重新登录
      </button>
    </form>
  );
}
