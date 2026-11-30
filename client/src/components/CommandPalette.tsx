import { commandShortcut, pageShortcut } from '../lib/desktop';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Moon, Pause, Play, Search, Sun } from 'lucide-react';
import type { PageKey } from './AppShell';
import { AgentIcon, AuditIcon, DashboardIcon, MemoryIcon, TasksIcon, ToolsIcon } from './Icons';

interface CommandPaletteProps {
  onClose: () => void;
  onNavigate: (page: PageKey) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  paused: boolean;
  onTogglePause: () => void;
}

interface CommandItem {
  id: string;
  group: '导航' | '操作';
  label: string;
  hint?: string;
  shortcut?: string;
  icon: ReactNode;
  run: () => void;
}

export function CommandPalette({
  onClose,
  onNavigate,
  theme,
  onToggleTheme,
  paused,
  onTogglePause,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const items: CommandItem[] = useMemo(() => [
    { id: 'dashboard', group: '导航', label: '首页', hint: '工作台', shortcut: pageShortcut(1), icon: <DashboardIcon />, run: () => onNavigate('dashboard') },
    { id: 'tasks', group: '导航', label: '任务', hint: '任务与确认', shortcut: pageShortcut(2), icon: <TasksIcon />, run: () => onNavigate('tasks') },
    { id: 'memory', group: '导航', label: '记忆', hint: '记忆与关系', shortcut: pageShortcut(3), icon: <MemoryIcon />, run: () => onNavigate('memory') },
    { id: 'agents', group: '导航', label: '智能体', hint: '智能体与权限', shortcut: pageShortcut(4), icon: <AgentIcon />, run: () => onNavigate('agents') },
    { id: 'audit', group: '导航', label: '审计', hint: '审计与设置', shortcut: pageShortcut(5), icon: <AuditIcon />, run: () => onNavigate('audit') },
    { id: 'tools', group: '导航', label: '工具', hint: '工具与数据', shortcut: pageShortcut(6), icon: <ToolsIcon />, run: () => onNavigate('tools') },
    {
      id: 'pause',
      group: '操作',
      label: paused ? '恢复分身' : '暂停分身',
      hint: paused ? '开始处理新消息' : '停止自动处理新消息',
      icon: paused ? <Play /> : <Pause />,
      run: onTogglePause,
    },
    {
      id: 'theme',
      group: '操作',
      label: theme === 'dark' ? '切换到浅色主题' : '切换到深色主题',
      icon: theme === 'dark' ? <Sun /> : <Moon />,
      run: onToggleTheme,
    },
  ], [onNavigate, onTogglePause, onToggleTheme, paused, theme]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return items;
    return items.filter((item) => `${item.label} ${item.hint ?? ''}`.toLowerCase().includes(needle));
  }, [items, query]);

  const activeIndex = filtered.length ? Math.min(cursor, filtered.length - 1) : 0;

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, []);

  function run(item: CommandItem | undefined) {
    if (!item) return;
    item.run();
    onClose();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setCursor((value) => (filtered.length ? (value + 1) % filtered.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setCursor((value) => (filtered.length ? (value - 1 + filtered.length) % filtered.length : 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(filtered[activeIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  }

  let lastGroup = '';
  return (
    <div className="command-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="command-search">
          <Search className="icon" size={17} strokeWidth={1.8} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setCursor(0);
            }}
            placeholder="搜索页面或操作"
            aria-label="搜索页面或操作"
          />
          <kbd>Esc</kbd>
        </div>
        <div className="command-list" role="listbox">
          {filtered.length === 0 ? (
            <div className="command-empty">没有匹配的命令</div>
          ) : filtered.map((item, index) => {
            const showGroup = item.group !== lastGroup;
            lastGroup = item.group;
            return (
              <div key={item.id}>
                {showGroup ? <div className="command-group">{item.group}</div> : null}
                <button
                  className={`command-item${index === activeIndex ? ' active' : ''}`}
                  type="button"
                  role="option"
                  aria-selected={index === activeIndex}
                  onMouseEnter={() => setCursor(index)}
                  onClick={() => run(item)}
                >
                  <span className="command-icon">{item.icon}</span>
                  <span className="command-copy">
                    <span className="command-label">{item.label}</span>
                    {item.hint ? <span className="command-hint">{item.hint}</span> : null}
                  </span>
                  {item.shortcut ? <kbd>{item.shortcut}</kbd> : null}
                </button>
              </div>
            );
          })}
        </div>
        <footer className="command-footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
          <span><kbd>Enter</kbd> 执行</span>
          <span><kbd>{commandShortcut}</kbd> 打开</span>
        </footer>
      </section>
    </div>
  );
}
