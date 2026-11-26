import type { ReactNode } from 'react';
import { AgentIcon, AuditIcon, DashboardIcon, MemoryIcon, MoonIcon, SunIcon, TasksIcon, ToolsIcon } from './Icons';

export type PageKey = 'dashboard' | 'tasks' | 'memory' | 'agents' | 'audit' | 'tools';

const PAGE_META: Record<PageKey, { eyebrow: string; title: string }> = {
  dashboard: { eyebrow: '今日概览', title: '状态首页' },
  tasks: { eyebrow: '任务中心', title: '任务与确认' },
  memory: { eyebrow: '长期记忆', title: '记忆与关系' },
  agents: { eyebrow: '执行层', title: 'Agent 与权限' },
  audit: { eyebrow: '可追溯性', title: '审计与设置' },
  tools: { eyebrow: '工具与数据', title: '工具' },
};

const NAV: Array<{ key: PageKey; label: string; icon: ReactNode }> = [
  { key: 'dashboard', label: '状态首页', icon: <DashboardIcon /> },
  { key: 'tasks', label: '任务与确认', icon: <TasksIcon /> },
  { key: 'memory', label: '记忆与关系', icon: <MemoryIcon /> },
  { key: 'agents', label: 'Agent 与权限', icon: <AgentIcon /> },
  { key: 'audit', label: '审计与设置', icon: <AuditIcon /> },
  { key: 'tools', label: '工具', icon: <ToolsIcon /> },
];

interface AppShellProps {
  page: PageKey;
  onNavigate: (page: PageKey) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  paused: boolean;
  onTogglePause: () => void;
  live: boolean;
  liveLabel: string;
  dwsReady: boolean;
  modelReady: boolean;
  children: ReactNode;
}

export function AppShell({
  page,
  onNavigate,
  theme,
  onToggleTheme,
  paused,
  onTogglePause,
  live,
  liveLabel,
  dwsReady,
  modelReady,
  children,
}: AppShellProps) {
  const meta = PAGE_META[page];
  return (
    <>
      <svg className="paper-grain" aria-hidden="true">
        <filter id="paperGrain">
          <feTurbulence type="fractalNoise" baseFrequency="0.72" numOctaves="3" stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
          <feComponentTransfer>
            <feFuncA type="linear" slope="0.34" />
          </feComponentTransfer>
        </filter>
        <rect width="100%" height="100%" filter="url(#paperGrain)" />
      </svg>
      <div className="wash wash-a" />
      <div className="wash wash-b" />
      <div className="app">
        <aside className="sidebar">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true" />
            <div>
              <div className="brand-name">Lawliet</div>
              <div className="brand-sub">钉钉数字分身</div>
            </div>
          </div>
          <nav className="nav" aria-label="主导航">
            {NAV.map((item) => (
              <button
                key={item.key}
                className={`nav-item${page === item.key ? ' active' : ''}`}
                type="button"
                aria-current={page === item.key ? 'page' : undefined}
                onClick={() => onNavigate(item.key)}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </nav>
          <div className="sidebar-status">
            <div className="status-title">
              <span className={`status-dot${paused ? ' paused' : ''}`} />
              <span>{paused ? '分身已暂停' : '分身运行中'}</span>
            </div>
            <div className="status-copy">
              只在本机运行
              <br />
              {dwsReady ? 'DWS 已连接' : 'DWS 待授权'} · {modelReady ? '核心模型已配置' : '核心模型待配置'}
            </div>
            <button className="button small" type="button" onClick={onTogglePause}>
              {paused ? '恢复分身' : '暂停分身'}
            </button>
          </div>
        </aside>

        <main className="main">
          <header className="topbar">
            <div>
              <span className="eyebrow">{meta.eyebrow}</span>
              <h1>{meta.title}</h1>
            </div>
            <div className="top-actions">
              <div className="live-pill">
                <span className={`status-dot${live ? '' : ' paused'}`} />
                {liveLabel}
              </div>
              <div className="avatar" aria-hidden="true">L</div>
              <button
                className="icon-btn theme-toggle"
                type="button"
                aria-label={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
                title={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
                onClick={onToggleTheme}
              >
                <SunIcon />
                <MoonIcon />
              </button>
            </div>
          </header>
          {children}
        </main>
      </div>
    </>
  );
}
