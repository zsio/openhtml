import { INSTALL } from "../../shared/constants";
import { useState } from "react";
import { Sparkles } from "lucide-react";
import { CopyButton, Modal } from "./ui";

function Command({ command }: { command: string }) {
  return (
    <div className="command">
      <code>{command}</code>
      <CopyButton value={command} label="复制命令" />
    </div>
  );
}

export function Terminal() {
  const [open, setOpen] = useState(false);
  const prompt = `请从 https://github.com/zsio/openhtml 安装 openhtml Skill，已安装就复用。检查这台设备是否已连接 ${location.origin}。如需配对，请发我激活链接和配对码，等我批准后验证。只连接，不发布网页。`;
  return (
    <>
      <button className="btn secondary" onClick={() => setOpen(true)}>
        <Sparkles size={17} />
        连接 AI 助手
      </button>
      {open && (
        <Modal title="连接 AI 助手" close={() => setOpen(false)}>
          <div>
            <h3>把这段话发给 AI 助手</h3>
            <div className="command">
              <span className="select-all text-sm">{prompt}</span>
            </div>
            <div className="mt-3">
              <CopyButton value={prompt} label="复制连接说明" variant="primary" />
            </div>
            <p className="muted mt-3">
              收到配对码后，打开激活链接，核对设备名称和配对码。请在 10 分钟内批准，别把密码发给助手。
            </p>
          </div>
          <details>
            <summary className="cursor-pointer">手动安装和配对命令</summary>
            <div className="grid gap-5 mt-4">
              <div>
                <h3>安装 OpenHTML Skill</h3>
                <Command command={INSTALL} />
              </div>
              <div>
                <h3>配对这台电脑</h3>
                <Command command={`curl -qfsS ${location.origin}/auth/setup | sh`} />
              </div>
              <div>
                <h3>分享公开网页</h3>
                <p className="muted">需要密码时请使用管理台或新版 Skill。</p>
                <Command
                  command={'tar -czf - -C ./dist . | curl -q -K "$HOME/.config/openhtml/curlrc" -T -'}
                />
              </div>
            </div>
          </details>
        </Modal>
      )}
    </>
  );
}
