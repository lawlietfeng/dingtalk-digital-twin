import { useState } from 'react';
import { TwinApi } from '../lib/api';
import type { Connection } from '../lib/types';

interface ConnectProps {
  initial: Connection | null;
  error: string | null;
  onConnect: (connection: Connection) => void;
}

export function Connect({ initial, error, onConnect }: ConnectProps) {
  const [baseUrl, setBaseUrl] = useState(initial?.baseUrl ?? 'http://127.0.0.1:38080');
  const [token, setToken] = useState(initial?.token ?? 'dev-token');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(error);

  async function connect() {
    setBusy(true);
    setMessage(null);
    try {
      const api = new TwinApi(baseUrl.trim(), token.trim());
      await api.health();
      onConnect({ baseUrl: baseUrl.trim(), token: token.trim() });
    } catch (err) {
      setMessage(err instanceof Error ? err.message : '无法连接本地服务');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="connect-shell">
      <div className="wash wash-a" />
      <div className="wash wash-b" />
      <div className="connect-card">
        <div className="brand connect-brand">
          <div className="brand-mark" aria-hidden="true" />
          <div>
            <div className="brand-name">Lawliet</div>
            <div className="brand-sub">钉钉数字分身 · 开发者预览版</div>
          </div>
        </div>

        <h1>连接你的本地服务</h1>
        <p className="connect-copy">
          客户端只通过回环地址连接本机服务。令牌在安装时生成，用于阻止其他本机程序调用。
        </p>

        <label className="field-label">
          服务地址
          <input className="field-input" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} />
        </label>
        <label className="field-label">
          安装令牌
          <input className="field-input" type="password" value={token} onChange={(event) => setToken(event.target.value)} />
        </label>

        {message ? <div className="connect-error">{message}</div> : null}

        <button className="button primary connect-button" type="button" onClick={connect} disabled={busy}>
          {busy ? '连接中…' : '测试连接并进入'}
        </button>

        <details className="connect-help">
          <summary>服务端还没启动？</summary>
          <p>在项目目录运行：</p>
          <code>
            cargo run -p twin-service -- --bind 127.0.0.1:38080 --token dev-token --dws-bin "C:\Users\Administrator\AppData\Roaming\npm\node_modules\dingtalk-workspace-cli\vendor\dws.exe"
          </code>
          <p>首次使用需要先完成钉钉授权：</p>
          <code>dws auth login --device</code>
        </details>
      </div>
    </div>
  );
}
