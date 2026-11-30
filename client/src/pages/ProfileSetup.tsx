import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Download } from 'lucide-react';
import type { ProfileSummary } from '../lib/types';

interface ProfileSetupProps {
  profiles: ProfileSummary[];
  busy: boolean;
  error: string | null;
  onSwitch: (profile: string) => void;
  onLogin: (device: boolean) => void;
  onDelete: (profile: string) => void;
  onRefresh: () => void;
  onDwsInstalled: () => Promise<void>;
}

export function ProfileSetup({
  profiles,
  busy,
  error,
  onSwitch,
  onLogin,
  onDelete,
  onRefresh,
  onDwsInstalled,
}: ProfileSetupProps) {
  const [output, setOutput] = useState<string[]>([]);
  const [deviceMode, setDeviceMode] = useState(false);
  const [dwsInstalled, setDwsInstalled] = useState<boolean | null>(null);
  const [dwsBusy, setDwsBusy] = useState(false);
  const [dwsError, setDwsError] = useState<string | null>(null);

  useEffect(() => {
    void invoke<boolean>('dws_is_installed')
      .then(setDwsInstalled)
      .catch((error: unknown) => {
        setDwsInstalled(false);
        setDwsError(error instanceof Error ? error.message : String(error));
      });
  }, []);

  useEffect(() => {
    let alive = true;
    const unlisten = listen<{ stream: string; line: string }>('dws-login-output', (event) => {
      if (!alive) return;
      setOutput((prev) => [...prev, event.payload.line].slice(-100));
    });
    return () => {
      alive = false;
      void unlisten.then((fn) => fn());
    };
  }, []);

  function login(device: boolean) {
    setDeviceMode(device);
    setOutput([]);
    onLogin(device);
  }

  async function installDws() {
    if (dwsBusy) return;
    setDwsBusy(true);
    setDwsError(null);
    try {
      await invoke('dws_install');
      await onDwsInstalled();
      setDwsInstalled(true);
    } catch (error) {
      setDwsError(error instanceof Error ? error.message : String(error));
    } finally {
      setDwsBusy(false);
    }
  }

  return (
    <div className="connect-shell">
      <div className="wash wash-a" />
      <div className="wash wash-b" />
      <div className="profile-setup-card">
        <div className="brand connect-brand">
          <div className="brand-mark" aria-hidden="true" />
          <div>
            <div className="brand-name">Lawliet</div>
            <div className="brand-sub">选择企业账号 · 单活切换</div>
          </div>
        </div>

        <div className="profile-setup-head">
          <div>
            <h1>{dwsInstalled === false ? '安装 DWS' : '选择企业'}</h1>
            {dwsInstalled === true ? <p>同一时间只运行一个企业。切换会停止旧企业监听，数据按登录账号隔离。</p> : null}
          </div>
          {dwsInstalled === true ? (
            <button className="button small" type="button" onClick={onRefresh} disabled={busy}>刷新列表</button>
          ) : null}
        </div>

        {dwsError ? <div className="connect-error" role="alert">{dwsError}</div> : null}
        {dwsInstalled === null ? <div className="empty-state" role="status">正在检测 DWS…</div> : null}
        {dwsInstalled === false ? (
          <div className="profile-login-box">
            <div>
              <p>安装后即可登录钉钉企业账号。</p>
            </div>
            <button className="button primary" type="button" onClick={() => void installDws()} disabled={dwsBusy}>
              <Download size={14} strokeWidth={1.8} />
              {dwsBusy ? '下载并安装中…' : '下载并安装 DWS'}
            </button>
          </div>
        ) : null}

        {dwsInstalled === true ? (
          <>
            {error ? <div className="connect-error">{error}</div> : null}
            <div className="profile-list">
              {profiles.length === 0 ? (
                <div className="empty-state">还没有登录企业。请先在下方登录钉钉。</div>
              ) : (
                profiles.map((profile) => (
                  <div className={`profile-row${profile.active ? ' active' : ''}`} key={profile.profile}>
                    <div className="profile-row-main">
                      <div className="profile-row-title">
                        {profile.corpName || profile.corpId}
                        <span className={`badge ${profile.status === 'active' ? 'sage' : 'neutral'}`}>
                          {profile.status === 'active' ? '已登录' : '已退出'}
                        </span>
                        {profile.active ? <span className="badge blue">当前</span> : null}
                      </div>
                      <div className="profile-row-meta">
                        {profile.userName || profile.userId} · {profile.profile}
                      </div>
                      <div className="profile-row-meta">
                        待确认 {profile.pendingCount} · {profile.localData ? '有本地数据' : '无本地数据'}
                      </div>
                    </div>
                    <div className="profile-row-actions">
                      {profile.status === 'active' ? (
                        <button
                          className="button small primary"
                          type="button"
                          disabled={busy || profile.active}
                          onClick={() => onSwitch(profile.profile)}
                        >
                          {profile.active ? '正在使用' : '切换'}
                        </button>
                      ) : (
                        <button className="button small" type="button" disabled={busy} onClick={() => login(false)}>
                          重新登录
                        </button>
                      )}
                      {profile.localData ? (
                        <button className="button small ghost" type="button" disabled={busy} onClick={() => onDelete(profile.profile)}>
                          删除数据
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="profile-login-box">
              <div>
                <h2>登录新企业</h2>
                <p>默认打开系统浏览器完成授权。无浏览器环境可使用设备码。</p>
              </div>
              <div className="profile-login-actions">
                <button className="button primary" type="button" disabled={busy || dwsBusy} onClick={() => login(false)}>
                  {busy && !deviceMode ? '等待授权…' : '浏览器登录'}
                </button>
                <button className="button" type="button" disabled={busy || dwsBusy} onClick={() => login(true)}>
                  {busy && deviceMode ? '等待授权…' : '设备码登录'}
                </button>
              </div>
            </div>

            {output.length > 0 ? (
              <pre className="profile-login-output">{output.join('\n')}</pre>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
