import { ConfirmProvider } from './components/Confirm';
import { useConfirm } from './hooks/useConfirm';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AppShell, type PageKey } from './components/AppShell';
import { ToastProvider } from './components/Toast';
import { useToast } from './hooks/toastContext';
import { useTheme } from './hooks/useTheme';
import { useTwin } from './hooks/useTwin';
import { TwinApi } from './lib/api';
import { revealPage } from './lib/motion';
import type { BootstrapInfo, Connection, LoginResult, ProfileSummary } from './lib/types';
import { Agents } from './pages/Agents';
import { Audit } from './pages/Audit';
import { Connect } from './pages/Connect';
import { Dashboard } from './pages/Dashboard';
import { Memory } from './pages/Memory';
import { ProfileSetup } from './pages/ProfileSetup';
import { Tasks } from './pages/Tasks';
import { Tools } from './pages/Tools';

const CONNECTION_KEY = 'lawliet-connection';

const IS_TAURI = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function loadConnection(): Connection | null {
  try {
    const raw = window.localStorage.getItem(CONNECTION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Connection;
    if (parsed?.baseUrl && parsed?.token) return parsed;
  } catch {
    // 忽略损坏配置
  }
  return null;
}

export default function App() {
  return (
    <ToastProvider>
      <ConfirmProvider><Root /></ConfirmProvider>
    </ToastProvider>
  );
}

function Root() {
  const confirm = useConfirm();
  const toast = useToast();
  const { theme, toggle } = useTheme();
  const [connection, setConnection] = useState<Connection | null>(loadConnection);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [activeProfile, setActiveProfile] = useState<string | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [page, setPage] = useState<PageKey>('dashboard');
  const [selectedTask, setSelectedTask] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [resolving, setResolving] = useState(IS_TAURI);
  const [modelReady, setModelReady] = useState(() => Boolean(window.localStorage.getItem('lawliet-model-config')));
  const pageRef = useRef<HTMLDivElement>(null);
  const lastPending = useRef(0);

  const api = useMemo(() => (connection ? new TwinApi(connection.baseUrl, connection.token) : null), [connection]);
  const { data, refresh } = useTwin(api);

  useEffect(() => {
    if (connection) window.localStorage.setItem(CONNECTION_KEY, JSON.stringify(connection));
  }, [connection]);

  useEffect(() => {
    const handler = () => setModelReady(Boolean(window.localStorage.getItem('lawliet-model-config')));
    window.addEventListener('lawliet-model-changed', handler);
    return () => window.removeEventListener('lawliet-model-changed', handler);
  }, []);

  const refreshProfiles = useCallback(async () => {
    if (!IS_TAURI) return;
    try {
      const list = await invoke<ProfileSummary[]>('profiles_list');
      setProfiles(list);
      setProfileError(null);
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : String(error));
    }
  }, []);

  const applyBootstrap = useCallback(async (info: BootstrapInfo) => {
    setActiveProfile(info.profile);
    if (info.needsProfile || !info.profile) {
      setConnection(null);
      setResolving(false);
      return;
    }
    const candidate: Connection = { baseUrl: info.baseUrl, token: info.token };
    const probe = new TwinApi(candidate.baseUrl, candidate.token);
    for (let attempt = 0; attempt < 30; attempt += 1) {
      try {
        await probe.health();
        setConnection(candidate);
        setResolving(false);
        return;
      } catch {
        await new Promise((resolve) => window.setTimeout(resolve, 250));
      }
    }
    setConnectError('本地服务启动超时，请检查 38080 端口是否被占用。');
    setResolving(false);
  }, []);

  const reloadBootstrap = useCallback(async () => {
    if (!IS_TAURI) return;
    const info = await invoke<BootstrapInfo>('bootstrap');
    await applyBootstrap(info);
    await refreshProfiles();
  }, [applyBootstrap, refreshProfiles]);

  const lastEventKey = useRef('');
  useEffect(() => {
    const latest = data.events[0];
    if (!latest) return;
    const key = `${latest.type}:${latest.at}`;
    if (key === lastEventKey.current) return;
    lastEventKey.current = key;
    if (latest.type === 'persona.bootstrap.ready') {
      const payload = latest.payload as
        | { applied?: boolean; conversations?: number; messages?: number }
        | null;
      if (payload?.applied) {
        toast(`已根据 ${payload.conversations ?? 0} 个会话自动生成人设，可在记忆 → 人设中检查。`);
      } else {
        toast('人设草案已生成，请到记忆 → 人设中确认。');
      }
    }
    if (latest.type === 'persona.bootstrap.failed') {
      const payload = latest.payload as { error?: string } | null;
      toast(`人设生成失败：${payload?.error ?? '未知错误'}`);
    }
  }, [data.events, toast]);

  useEffect(() => {
    if (!IS_TAURI) return;
    let alive = true;
    void refreshProfiles();
    const run = async () => {
      try {
        const info = await invoke<BootstrapInfo>('bootstrap');
        if (!alive) return;
        await applyBootstrap(info);
        await refreshProfiles();
      } catch (error) {
        if (alive) {
          setProfileError(error instanceof Error ? error.message : String(error));
          setResolving(false);
        }
      }
    };
    void run();
    return () => {
      alive = false;
    };
  }, [applyBootstrap, refreshProfiles]);

  const pendingCount = data.tasks.filter((task) => task.state === 'awaiting_owner').length;

  useEffect(() => {
    if (!IS_TAURI) return;
    void invoke('set_pending_count', { count: pendingCount }).catch(() => {});
    if (pendingCount > lastPending.current && (data.status?.settings?.notifications ?? true)) {
      void invoke('notify_pending', {
        title: '有新的待确认消息',
        body: `${pendingCount} 个任务需要你确认`,
      }).catch(() => {});
    }
    lastPending.current = pendingCount;
  }, [pendingCount]);

  useEffect(() => {
    const timer = window.setTimeout(() => revealPage(pageRef.current), 40);
    return () => window.clearTimeout(timer);
  }, [page, data.loading]);

  const openTask = useCallback((taskId: string) => {
    setSelectedTask(taskId);
    setPage('tasks');
  }, []);

  async function switchProfile(profile: string) {
    setProfileBusy(true);
    setProfileError(null);
    try {
      const info = await invoke<BootstrapInfo>('profiles_switch', { profile });
      await applyBootstrap(info);
      await refreshProfiles();
      setPage('dashboard');
      setSelectedTask(null);
      toast('已切换企业。');
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : String(error));
    } finally {
      setProfileBusy(false);
    }
  }

  async function loginProfile(device: boolean) {
    setProfileBusy(true);
    setProfileError(null);
    try {
      const result = await invoke<LoginResult>('profiles_login', { device });
      setProfiles(result.profiles);
      if (result.currentProfile) {
        await reloadBootstrap();
        setPage('dashboard');
        setSelectedTask(null);
        toast('登录成功，已切换到新企业。');
      }
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : String(error));
    } finally {
      setProfileBusy(false);
    }
  }

  async function logoutProfile(profile: string) {
    setProfileBusy(true);
    setProfileError(null);
    try {
      const list = await invoke<ProfileSummary[]>('profiles_logout', { profile });
      setProfiles(list);
      setConnection(null);
      setActiveProfile(null);
      window.localStorage.removeItem(CONNECTION_KEY);
      toast('已退出该企业，本地数据仍保留。');
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : String(error));
    } finally {
      setProfileBusy(false);
    }
  }

  async function deleteProfile(profile: string) {
    const target = profiles.find((item) => item.profile === profile);
    const name = target ? `${target.corpName} / ${target.userName}` : profile;
    if (!await confirm(`确认删除 ${name} 的本地数据？该操作不可撤销，但不会删除钉钉账号本身。`)) {
      return;
    }
    setProfileBusy(true);
    setProfileError(null);
    try {
      await invoke('profiles_delete_data', { profile, confirm: true });
      if (profile === activeProfile) {
        setConnection(null);
        setActiveProfile(null);
        window.localStorage.removeItem(CONNECTION_KEY);
      }
      await refreshProfiles();
      toast('本地数据已删除。');
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : String(error));
    } finally {
      setProfileBusy(false);
    }
  }

  if (resolving) {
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
          <h1>正在启动本地服务</h1>
          <p className="connect-copy">首次启动会生成独立安装令牌，并选择上次活跃企业。通常只需要几秒。</p>
          <div className="startup-bar">
            <span />
          </div>
        </div>
      </div>
    );
  }

  if (!connection) {
    if (IS_TAURI) {
      return (
        <ProfileSetup
          profiles={profiles}
          busy={profileBusy}
          error={profileError || connectError}
          onSwitch={(profile) => void switchProfile(profile)}
          onLogin={(device) => void loginProfile(device)}
          onDelete={(profile) => void deleteProfile(profile)}
          onRefresh={() => void refreshProfiles()}
          onDwsInstalled={reloadBootstrap}
        />
      );
    }
    return (
      <Connect
        initial={null}
        error={connectError}
        onConnect={(next) => {
          setConnectError(null);
          setConnection(next);
        }}
      />
    );
  }

  if (IS_TAURI && data.error && !data.status) {
    return (
      <ProfileSetup
        profiles={profiles}
        busy={profileBusy}
        error={data.error}
        onSwitch={(profile) => void switchProfile(profile)}
        onLogin={(device) => void loginProfile(device)}
        onDelete={(profile) => void deleteProfile(profile)}
        onRefresh={() => void refreshProfiles()}
        onDwsInstalled={reloadBootstrap}
      />
    );
  }

  return (
    <AppShell
      page={page}
      onNavigate={setPage}
      theme={theme}
      onToggleTheme={toggle}
      paused={paused}
      onTogglePause={() => {
        setPaused((prev) => {
          toast(prev ? '分身已恢复。' : '分身已暂停，不会自动处理新消息。');
          return !prev;
        });
      }}
      live={data.connected}
      liveLabel={data.connected ? '实时连接' : '连接中断'}
      dwsReady={Boolean(data.status?.dws.authenticated)}
      modelReady={Boolean(data.status?.model?.configured) || modelReady}
      profiles={profiles}
      activeProfile={activeProfile}
      profileBusy={profileBusy}
      onSwitchProfile={(profile) => void switchProfile(profile)}
      onLoginProfile={(device) => void loginProfile(device)}
      onLogoutProfile={(profile) => void logoutProfile(profile)}
      onDeleteProfile={(profile) => void deleteProfile(profile)}
      onRefreshProfiles={() => void refreshProfiles()}
    >
      {data.error ? (
        <div className="inline-warning">
          部分数据读取失败：{data.error}
          <button className="text-link" type="button" onClick={() => void refresh()}>重试</button>
        </div>
      ) : null}

      <div ref={pageRef} key={page} className="page-body">
        {page === 'dashboard' ? <Dashboard data={data} onNavigate={setPage} onOpenTask={openTask} /> : null}
        {page === 'tasks' && api ? (
          <Tasks api={api} tasks={data.tasks} selectedId={selectedTask} onSelect={setSelectedTask} onRefresh={refresh} />
        ) : null}
        {page === 'memory' && api ? <Memory data={data} api={api} theme={theme} onRefresh={refresh} /> : null}
        {page === 'agents' && api ? <Agents data={data} api={api} /> : null}
        {page === 'tools' && api ? <Tools api={api} /> : null}
        {page === 'audit' && api ? (
          <Audit
            data={data}
            connection={connection}
            api={api}
            onRefresh={refresh}
            onDisconnect={() => {
              window.localStorage.removeItem(CONNECTION_KEY);
              setConnection(null);
                      setConnectError(null);
            }}
          />
        ) : null}
      </div>
    </AppShell>
  );
}
