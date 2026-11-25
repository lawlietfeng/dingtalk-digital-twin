import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell, type PageKey } from './components/AppShell';
import { ToastProvider, useToast } from './components/Toast';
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

const CONNECTION_KEY = 'lawliet-connection';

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
  const [modelReady, setModelReady] = useState(() => Boolean(window.localStorage.getItem('lawliet-model-config')));
  const pageRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    const timer = window.setTimeout(() => revealPage(pageRef.current), 40);
    return () => window.clearTimeout(timer);
  }, [page, data.loading]);

  const openTask = useCallback((taskId: string) => {
    setSelectedTask(taskId);
    setPage('tasks');
  }, []);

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
      modelReady={modelReady}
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
        {page === 'memory' ? <Memory data={data} /> : null}
        {page === 'agents' ? <Agents data={data} /> : null}
        {page === 'audit' ? (
          <Audit
            data={data}
            connection={connection}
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
