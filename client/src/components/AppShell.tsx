import { commandShortcut, isMac, pageShortcut } from '../lib/desktop';
import { useEffect, useState, type ReactNode } from 'react';
import { Pause, Play, Search, Wifi, WifiOff } from 'lucide-react';
import type { ProfileSummary } from '../lib/types';
import { CommandPalette } from './CommandPalette';
import { AgentIcon, AuditIcon, DashboardIcon, MemoryIcon, MoonIcon, SunIcon, TasksIcon, ToolsIcon } from './Icons';

export type PageKey = 'dashboard' | 'tasks' | 'memory' | 'agents' | 'audit' | 'tools';

const PAGE_META: Record<PageKey, { eyebrow: string; title: string }> = {
  dashboard: { eyebrow: '今日概览', title: '工作台' },
  tasks: { eyebrow: '任务中心', title: '任务与确认' },
  memory: { eyebrow: '长期记忆', title: '记忆与关系' },
  agents: { eyebrow: '执行层', title: '智能体与权限' },
  audit: { eyebrow: '可追溯性', title: '审计与设置' },
  tools: { eyebrow: '工具与数据', title: '工具' },
};

const NAV: Array<{ key: PageKey; label: string; icon: ReactNode }> = [
  { key: 'dashboard', label: '首页', icon: <DashboardIcon /> },
  { key: 'tasks', label: '任务', icon: <TasksIcon /> },
  { key: 'memory', label: '记忆', icon: <MemoryIcon /> },
  { key: 'agents', label: '智能体', icon: <AgentIcon /> },
  { key: 'audit', label: '审计', icon: <AuditIcon /> },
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
  profiles: ProfileSummary[];
  activeProfile: string | null;
  profileBusy: boolean;
  onSwitchProfile: (profile: string) => void;
  onLoginProfile: (device: boolean) => void;
  onLogoutProfile: (profile: string) => void;
  onDeleteProfile: (profile: string) => void;
  onRefreshProfiles: () => void;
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
  profiles,
  activeProfile,
  profileBusy,
  onSwitchProfile,
  onLoginProfile,
  onLogoutProfile,
  onDeleteProfile,
  onRefreshProfiles,
  children,
}: AppShellProps) {
  const meta = PAGE_META[page];
  const active = profiles.find((profile) => profile.profile === activeProfile) ?? profiles.find((profile) => profile.active);
  const activeNav = NAV.find((item) => item.key === page) ?? NAV[0];
  const [commandOpen, setCommandOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('.modal[aria-modal="true"]')) return;
      if ((isMac ? event.metaKey : event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandOpen((open) => !open);
        return;
      }
      const pageModifier = isMac ? event.metaKey && !event.altKey : event.altKey && !event.metaKey;
      if (pageModifier && !event.ctrlKey && !event.shiftKey && /^Digit[1-6]$/.test(event.code)) {
        const target = NAV[Number(event.code.slice(-1)) - 1];
        if (target) {
          event.preventDefault();
          onNavigate(target.key);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onNavigate]);

  return (
    <>
      <div className="app">
        <aside className="activity-rail" aria-label="主功能">
          <div className="rail-brand" title="Lawliet">
            <div className="brand-mark" aria-hidden="true">L</div>
          </div>
          <nav className="rail-nav">
            {NAV.map((item, index) => (
              <button
                key={item.key}
                className={`rail-button${page === item.key ? ' active' : ''}`}
                type="button"
                aria-current={page === item.key ? 'page' : undefined}
                aria-label={item.label}
                aria-keyshortcuts={`${isMac ? 'Meta' : 'Alt'}+${index + 1}`}
                title={`${PAGE_META[item.key].title} · ${pageShortcut(index + 1)}`}
                onClick={() => onNavigate(item.key)}
              >
                <span className="rail-icon">{item.icon}</span>
                <span className="rail-tooltip">{item.label}</span>
              </button>
            ))}
          </nav>
          <div className="rail-spacer" />
          <button
            className="rail-button rail-theme"
            type="button"
            aria-label={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
            title={theme === 'dark' ? '切换浅色主题' : '切换深色主题'}
            onClick={onToggleTheme}
          >
            <span className="rail-icon"><SunIcon /><MoonIcon /></span>
            <span className="rail-tooltip">主题</span>
          </button>
          <div className="rail-avatar" title={active?.userName || active?.corpName || '当前账号'}>
            {(active?.userName || active?.corpName || 'L').slice(0, 1)}
          </div>
        </aside>

        <div className="workspace-shell">
          <header className="workspace-topbar">
            <div className="workspace-breadcrumb">
              <span className="workspace-breadcrumb-icon">{activeNav.icon}</span>
              <span className="workspace-breadcrumb-title">{meta.title}</span>
              <span className="workspace-breadcrumb-sub">{meta.eyebrow}</span>
            </div>
            <div className="workspace-actions">
              <button
                className="icon-btn command-icon-btn"
                type="button"
                aria-label="搜索或跳转"
                title={`搜索或跳转 (${commandShortcut})`}
                onClick={() => setCommandOpen(true)}
              >
                <Search size={15} strokeWidth={1.8} />
              </button>
              <button
                className={`status-chip${!live ? ' offline' : paused ? ' paused' : ''}`}
                type="button"
                aria-label={!live ? '连接中断，点击切换分身状态' : paused ? '分身已暂停，点击恢复' : '分身运行中，点击暂停'}
                title={`${liveLabel} · ${paused ? '分身已暂停' : '分身运行中'} · ${dwsReady ? 'DWS 已连接' : 'DWS 待授权'} · ${modelReady ? '模型已配置' : '模型待配置'}`}
                onClick={onTogglePause}
              >
                <span className="status-chip-dot" />
                {live ? <Wifi size={13} strokeWidth={1.8} /> : <WifiOff size={13} strokeWidth={1.8} />}
                <span>{!live ? '离线' : paused ? '已暂停' : '运行中'}</span>
                {live ? (paused ? <Play size={12} strokeWidth={1.8} /> : <Pause size={12} strokeWidth={1.8} />) : null}
              </button>

              <div className="profile-menu" tabIndex={0} aria-label="企业账号">
                <button className="avatar profile-menu-trigger" type="button" aria-haspopup="menu" aria-label="打开企业账号菜单">
                  {(active?.userName || active?.corpName || 'L').slice(0, 1)}
                </button>
                <div className="profile-menu-panel" role="menu">
                  <div className="profile-menu-head">
                    <div>
                      <div className="profile-menu-title">{active?.corpName || '当前企业'}</div>
                      <div className="profile-menu-sub">{active?.userName || active?.profile || '未选择企业'}</div>
                    </div>
                    <button className="link-button" type="button" onClick={onRefreshProfiles} disabled={profileBusy}>
                      刷新
                    </button>
                  </div>
                  <div className="profile-menu-list">
                    {profiles.length === 0 ? <div className="profile-menu-empty">还没有登录企业</div> : null}
                    {profiles.map((profile) => (
                      <div className={`profile-menu-item${profile.active ? ' active' : ''}`} key={profile.profile}>
                        <div className="profile-menu-item-main">
                          <span className="profile-menu-item-name">
                            {profile.corpName || profile.corpId}
                            {profile.status !== 'active' ? <span className="profile-menu-state">已退出</span> : null}
                          </span>
                          <span className="profile-menu-item-meta">
                            {profile.userName || profile.userId}
                            {profile.pendingCount > 0 ? ` · ${profile.pendingCount} 条待确认` : ''}
                          </span>
                        </div>
                        <div className="profile-menu-item-actions">
                          {profile.status === 'active' ? (
                            <button
                              className="link-button"
                              type="button"
                              disabled={profileBusy || profile.active}
                              onClick={() => onSwitchProfile(profile.profile)}
                            >
                              {profile.active ? '使用中' : '切换'}
                            </button>
                          ) : (
                            <button className="link-button" type="button" disabled={profileBusy} onClick={() => onLoginProfile(false)}>
                              重新登录
                            </button>
                          )}
                          {profile.active ? (
                            <button className="link-button danger" type="button" disabled={profileBusy} onClick={() => onLogoutProfile(profile.profile)}>
                              退出
                            </button>
                          ) : null}
                          {profile.localData ? (
                            <button className="link-button danger" type="button" disabled={profileBusy} onClick={() => onDeleteProfile(profile.profile)}>
                              删数据
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="profile-menu-footer">
                    <button className="button small primary" type="button" disabled={profileBusy} onClick={() => onLoginProfile(false)}>
                      登录新企业
                    </button>
                    <button className="link-button" type="button" disabled={profileBusy} onClick={() => onLoginProfile(true)}>
                      设备码登录
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </header>

          <main className={`main page-${page}`}>
            {page !== 'tasks' && page !== 'memory' ? (
              <header className="page-head">
                <h1>{meta.title}</h1>
                <span className="eyebrow">{meta.eyebrow}</span>
              </header>
            ) : null}
            {children}
          </main>
        </div>
      </div>
      {commandOpen ? (
        <CommandPalette
          onClose={() => setCommandOpen(false)}
          onNavigate={onNavigate}
          theme={theme}
          onToggleTheme={onToggleTheme}
          paused={paused}
          onTogglePause={onTogglePause}
        />
      ) : null}
    </>
  );
}
