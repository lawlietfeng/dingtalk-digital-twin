import { commandShortcut, pageShortcut } from '../lib/desktop';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Moon, Pause, Play, Search, Sun } from 'lucide-react';
import type { PageKey } from './AppShell';
import { DashboardIcon, MemoryIcon, TasksIcon, ToolsIcon } from './Icons';
import { Inbox } from 'lucide-react';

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
    { id: 'dashboard', group: '导航', label: '今天', hint: '待你处理与今日概览', shortcut: pageShortcut(1), icon: <DashboardIcon />, run: () => onNavigate('dashboard') },
    { id: 'inbox', group: '导航', label: '收件箱', hint: '消息、草稿、跟进与观察', shortcut: pageShortcut(2), icon: <Inbox />, run: () => onNavigate('inbox') },
    { id: 'tasks', group: '导航', label: '任务', hint: '正式任务、计划与执行', shortcut: pageShortcut(3), icon: <TasksIcon />, run: () => onNavigate('tasks') },
    { id: 'memory', group: '导航', label: '我的表达', hint: '人设、关系与校准', shortcut: pageShortcut(4), icon: <MemoryIcon />, run: () => onNavigate('memory') },
    { id: 'automation', group: '导航', label: '自动化', hint: '自动回复、模型、工具与审计', shortcut: pageShortcut(5), icon: <ToolsIcon />, run: () => onNavigate('automation') },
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
