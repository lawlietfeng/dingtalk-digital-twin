import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { TwinData } from '../hooks/useTwin';
import type { TwinApi } from '../lib/api';
import type { MemoryGraph, MemoryNode } from '../lib/types';
import { useToast } from '../hooks/toastContext';
import type { GraphActions } from '../components/GraphCanvas';
import { PersonaPanel } from './PersonaPanel';

const GraphCanvas = lazy(async () => {
  const module = await import('../components/GraphCanvas');
  return { default: module.GraphCanvas };
});

interface MemoryProps {
  data: TwinData;
  api: TwinApi;
  theme: 'light' | 'dark';
  onRefresh: () => void;
}

function recency(node: MemoryNode): number {
  const value = node.properties?.last_message_at;
  if (typeof value !== 'string') return 0;
  const time = Date.parse(value);
  return Number.isNaN(time) ? 0 : time;
}

function formatDay(value: unknown): string {
  if (typeof value !== 'string') return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

function formatFull(value: unknown): string {
  if (typeof value !== 'string') return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function Memory({ data, api, theme, onRefresh }: MemoryProps) {
  const toast = useToast();
  const [graph, setGraph] = useState<MemoryGraph | null>(null);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [filter, setFilter] = useState<'all' | 'person' | 'team'>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<MemoryNode | null>(null);
  const [actions, setActions] = useState<GraphActions | null>(null);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [view, setView] = useState<'graph' | 'persona'>('graph');

  const loadGraph = useCallback(async () => {
    try {
      const result = await api.memoryGraph();
      setGraph(result);
    } catch (error) {
      toast(error instanceof Error ? error.message : '读取记忆图谱失败');
    } finally {
      setLoading(false);
    }
  }, [api, toast]);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph, data.memory?.nodes]);

  const nodes = useMemo(() => graph?.nodes ?? [], [graph]);
  const edges = useMemo(() => graph?.edges ?? [], [graph]);
  const owner = useMemo(() => nodes.find((node) => node.id === 'person:owner'), [nodes]);
  const people = useMemo(
    () => nodes.filter((node) => node.kind === 'person' && node.id !== owner?.id).sort((a, b) => recency(b) - recency(a)),
    [nodes, owner],
  );
  const groups = useMemo(
    () => nodes.filter((node) => node.kind === 'team').sort((a, b) => recency(b) - recency(a)),
    [nodes],
  );

  const visibleNodes = useMemo(() => {
    let base = nodes;
    if (filter === 'person') base = nodes.filter((node) => node.kind === 'person');
    if (filter === 'team') base = nodes.filter((node) => node.kind === 'team');
    const keyword = query.trim().toLowerCase();
    if (keyword) base = base.filter((node) => node.label.toLowerCase().includes(keyword));
    if (owner && !base.some((node) => node.id === owner.id)) base = [owner, ...base];
    return base;
  }, [nodes, owner, filter, query]);

  const recentPeople = useMemo(() => people.slice(0, 5), [people]);

  async function initialize() {
    if (importing) return;
    setImporting(true);
    try {
      const result = await api.initializeMemory();
      await loadGraph();
      onRefresh();
      toast(`已生成记忆：${result.people} 人 · ${result.groups} 个群。`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '初始化失败');
    } finally {
      setImporting(false);
    }
  }

  const railStyle = { '--rail-width': inboxOpen ? '300px' : '76px' } as CSSProperties;

  return (
    <>
      {view === 'persona' ? (
        <PersonaPanel api={api} nodes={nodes} onBack={() => setView('graph')} />
      ) : (
    <div className="memory-workbench stagger-in" style={railStyle}>
      <section className="panel memory-graph-panel">
        <header className="memory-toolbar">
          <div className="memory-title">
            <h2>关系图</h2>
            <span className="badge neutral">{Math.max(nodes.length - 1, 0)} 节点</span>
          </div>

          <div className="segmented" role="tablist" aria-label="筛选关系">
            <button
              className={filter === 'all' ? 'active' : ''}
              type="button"
              role="tab"
              aria-selected={filter === 'all'}
              onClick={() => setFilter('all')}
            >
              全部 <span>{Math.max(nodes.length - 1, 0)}</span>
            </button>
            <button
              className={filter === 'person' ? 'active' : ''}
              type="button"
              role="tab"
              aria-selected={filter === 'person'}
              onClick={() => setFilter('person')}
            >
              人 <span>{people.length}</span>
            </button>
            <button
              className={filter === 'team' ? 'active' : ''}
              type="button"
              role="tab"
              aria-selected={filter === 'team'}
              onClick={() => setFilter('team')}
            >
              群 <span>{groups.length}</span>
            </button>
          </div>

          <div className="memory-tools">
            <button className="button small" type="button" onClick={() => setView('persona')}>
              人设
            </button>
            <label className="memory-search">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="11" cy="11" r="6.5" />
                <path d="m16 16 4.5 4.5" />
              </svg>
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索名字" aria-label="搜索名字" />
            </label>
            <button
              className="icon-btn"
              type="button"
              title="聚焦我"
              aria-label="聚焦我"
              onClick={() => actions?.focus('person:owner')}
            >
              <svg className="icon" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
              </svg>
            </button>
            <button
              className="icon-btn"
              type="button"
              title="显示全部"
              aria-label="显示全部"
              onClick={() => actions?.fit()}
            >
              <svg className="icon" viewBox="0 0 24 24">
                <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
              </svg>
            </button>
          </div>
        </header>

        <div className="memory-canvas">
          <Suspense fallback={<div className="canvas-loading">加载画布…</div>}>
            <GraphCanvas
              nodes={visibleNodes}
              edges={edges}
              theme={theme}
              selectedId={selected?.id ?? null}
              onSelect={setSelected}
              onReady={setActions}
            />
          </Suspense>

          {!loading && nodes.length === 0 ? (
            <div className="canvas-empty">
              <div className="canvas-empty-title">还没有记忆</div>
              <button className="button primary" type="button" onClick={initialize} disabled={importing}>
                {importing ? '正在读取…' : '从钉钉会话初始化'}
              </button>
            </div>
          ) : null}

          {loading ? <div className="canvas-loading">读取中…</div> : null}

          {selected ? (
            <aside className="node-drawer" aria-label="节点详情">
              <button className="drawer-close" type="button" aria-label="关闭" onClick={() => setSelected(null)}>
                ×
              </button>
              <span className={`badge ${selected.kind === 'team' ? 'sage' : 'blue'}`}>
                {selected.kind === 'team' ? '群聊' : '联系人'}
              </span>
              <h3>{selected.label}</h3>
              <div className="drawer-facts">
                <div>
                  <span>最近活跃</span>
                  <strong>{formatFull(selected.properties?.last_message_at)}</strong>
                </div>
                {selected.kind === 'team' ? (
                  <>
                    <div>
                      <span>成员</span>
                      <strong>{String(selected.properties?.member_count ?? '—')} 人</strong>
                    </div>
                    <div>
                      <span>类型</span>
                      <strong>{String(selected.properties?.group_type ?? '群聊')}</strong>
                    </div>
                  </>
                ) : (
                  <div>
                    <span>关系</span>
                    <strong>{selected.id === 'person:owner' ? '本人' : '单聊联系人'}</strong>
                  </div>
                )}
              </div>
            </aside>
          ) : null}
        </div>
      </section>

      <aside className={`panel memory-rail${inboxOpen ? ' open' : ''}`}>
        {inboxOpen ? (
          <>
            <header className="rail-header">
              <h2>收件箱</h2>
              <button className="text-link" type="button" onClick={() => setInboxOpen(false)}>
                收起
              </button>
            </header>
            <div className="rail-empty">
              <span className="badge neutral">0 条候选</span>
              <p>负责人变更、沟通风格这类关键变化会出现在这里。</p>
            </div>

            <div className="rail-section">
              <div className="rail-section-title">最近活跃</div>
              <div className="rail-people">
                {recentPeople.map((node) => (
                  <button className="rail-person" type="button" key={node.id} onClick={() => setSelected(node)}>
                    <span className="avatar-sm">{node.label.slice(0, 1)}</span>
                    <span className="rail-person-main">
                      <span className="rail-person-name">{node.label}</span>
                      <span className="rail-person-date">{formatDay(node.properties?.last_message_at)}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <button className="button small rail-action" type="button" onClick={initialize} disabled={importing}>
              {importing ? '正在读取…' : '重新读取会话'}
            </button>
          </>
        ) : (
          <button className="rail-collapsed" type="button" onClick={() => setInboxOpen(true)} aria-label="展开收件箱">
            <svg className="icon" viewBox="0 0 24 24">
              <path d="M4 6h16v12H4z" />
              <path d="M4 13h4l2 3h4l2-3h4" />
            </svg>
            <span>收件箱</span>
            <span className="rail-count">0</span>
          </button>
        )}
      </aside>
    </div>
      )}
    </>
  );
}
