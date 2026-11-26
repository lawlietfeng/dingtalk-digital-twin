import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AppShell, type PageKey } from './components/AppShell';
import { ToastProvider } from './components/Toast';
import { useToast } from './hooks/toastContext';
import { useTheme } from './hooks/useTheme';
import { useTwin } from './hooks/useTwin';
import { TwinApi } from './lib/api';
import { revealPage } from './lib/motion';
import type { Connection } from './lib/types';
import { Agents } from './pages/Agents';
import { Audit } from './pages/Audit';
import { Connect } from './pages/Connect';
import { Dashboard } from './pages/Dashboard';
import { Memory } from './pages/Memory';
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
      <Root />
    </ToastProvider>
  );
}

function Root() {
  const toast = useToast();
  const { theme, toggle } = useTheme();
  const [connection, setConnection] = useState<Connection | null>(loadConnection);
  const [connectError, setConnectError] = useState<string | null>(null);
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
    const run = async () => {
      try {
        const info = await invoke<{ base_url: string; token: string }>('bootstrap');
        const candidate: Connection = { baseUrl: info.base_url, token: info.token };
        const probe = new TwinApi(candidate.baseUrl, candidate.token);
        for (let attempt = 0; attempt < 24; attempt += 1) {
          if (!alive) return;
          try {
            await probe.health();
            if (!alive) return;
            setConnection(candidate);
            setResolving(false);
            return;
          } catch {
            await new Promise((resolve) => window.setTimeout(resolve, 500));
          }
        }
        if (alive) {
          setConnectError('本地服务启动超时，请检查 38080 端口是否被占用。');
          setResolving(false);
        }
      } catch (error) {
        if (alive) {
          setConnectError(error instanceof Error ? error.message : '无法启动本地服务');
          setResolving(false);
        }
      }
    };
    void run();
    return () => {
      alive = false;
    };
  }, []);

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
          <p className="connect-copy">首次启动会生成独立安装令牌，并在本机启动服务。通常只需要几秒。</p>
          <div className="startup-bar">
            <span />
          </div>
        </div>
      </div>
    );
  }

  if (!connection) {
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

  if (data.error && !data.status) {
    return (
      <Connect
        initial={connection}
        error={data.error}
        onConnect={(next) => {
          setConnectError(null);
          setConnection(next);
        }}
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
    >
      {data.error ? (
        <div className="inline-warning">
          部分数据读取失败：{data.error}
          <button className="text-link" type="button" onClick={() => void refresh()}>重试</button>
        </div>
      ) : null}

      <div ref={pageRef} key={page}>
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
