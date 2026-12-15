import { useState } from "react";
import { Terminal as Prompt } from "lucide-react";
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
  const [owner, setOwner] = useState("");
  return (
    <>
      <button className="btn secondary" onClick={() => setOpen(true)}>
        <Prompt size={17} />
        终端部署
      </button>
      {open && (
        <Modal title="终端部署" close={() => setOpen(false)}>
          <div>
            <h3>配对这台电脑</h3>
            <p className="muted">在终端运行命令，然后在浏览器中核对配对码。</p>
            <Command command={`curl -fsSL ${location.origin}/auth/setup | sh`} />
          </div>
          <div>
            <h3>发布静态目录</h3>
            <Command command={'tar -czf - -C ./dist . | curl -K "$HOME/.config/openhtml/curlrc" -T -'} />
          </div>
          <div>
            <h3>安装全局 AI Skill</h3>
            <p className="muted">默认从 OpenHTML 仓库根目录安装。也可填写 GitHub 仓库所有者，从远端安装。</p>
            <input
              className="mt-3"
              value={owner}
              aria-label="GitHub 仓库所有者"
              placeholder="GitHub 用户或组织名（选填）"
              onChange={(e) => setOwner(e.target.value.replace(/[^a-zA-Z0-9-]/g, ""))}
            />
            <Command command={`npx skills add ${owner ? owner + "/openhtml" : "./skills/openhtml"} -g`} />
          </div>
        </Modal>
      )}
    </>
  );
}
