import { useCallback, useEffect, useMemo, useState } from 'react';
import type { TwinData } from '../hooks/useTwin';
import type { TwinApi } from '../lib/api';
import type { MemoryGraph, MemoryNode } from '../lib/types';
import { useToast } from '../hooks/toastContext';

interface MemoryProps {
  data: TwinData;
  api: TwinApi;
  onRefresh: () => void;
}

function recency(node: MemoryNode): number {
  const value = node.properties?.last_message_at;
  if (typeof value !== 'string') return 0;
  const time = Date.parse(value);
  return Number.isNaN(time) ? 0 : time;
}

function shortLabel(value: string, max = 7): string {
  const text = value.replace(/^工作通知[:：]/, '通知:');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function formatDay(value: unknown): string {
  if (typeof value !== 'string') return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

export function Memory({ data, api, onRefresh }: MemoryProps) {
  const toast = useToast();
  const [graph, setGraph] = useState<MemoryGraph | null>(null);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [tab, setTab] = useState<'graph' | 'people' | 'groups'>('graph');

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

  const nodes = graph?.nodes ?? [];
  const owner = useMemo(() => nodes.find((node) => node.id === 'person:owner') ?? nodes[0], [nodes]);
  const people = useMemo(
    () => nodes.filter((node) => node.kind === 'person' && node.id !== owner?.id).sort((a, b) => recency(b) - recency(a)),
    [nodes, owner],
  );
  const groups = useMemo(
    () => nodes.filter((node) => node.kind === 'team').sort((a, b) => recency(b) - recency(a)),
    [nodes],
  );

  const satellites = useMemo(() => {
    const list = [
      ...people.slice(0, 8).map((node) => ({ node, ring: 0 })),
      ...groups.slice(0, 8).map((node) => ({ node, ring: 1 })),
    ];
    return list.map((item) => {
      const all = list;
      const ringItems = all.filter((entry) => entry.ring === item.ring);
      const ringIndex = ringItems.findIndex((entry) => entry.node.id === item.node.id);
      const angle = (-90 + ringIndex * (360 / Math.max(ringItems.length, 1)) + (item.ring === 1 ? 20 : 0)) * (Math.PI / 180);
      const radiusX = item.ring === 0 ? 150 : 235;
      const radiusY = item.ring === 0 ? 120 : 178;
      return {
        node: item.node,
        x: 380 + Math.cos(angle) * radiusX,
        y: 260 + Math.sin(angle) * radiusY,
        person: item.node.kind === 'person',
      };
    });
  }, [people, groups]);

  async function initialize() {
    if (importing) return;
    setImporting(true);
    try {
      const result = await api.initializeMemory();
      await loadGraph();
      onRefresh();
      toast(`已从钉钉会话生成记忆：${result.people} 人 · ${result.groups} 个群。`);
      setTab('graph');
    } catch (error) {
      toast(error instanceof Error ? error.message : '初始化失败');
    } finally {
      setImporting(false);
    }
  }

  return (
    <>
      <div className="page-toolbar stagger-in">
        <div className="tabs">
          <button className={`tab${tab === 'graph' ? ' active' : ''}`} type="button" onClick={() => setTab('graph')}>
            关系图
          </button>
          <button className={`tab${tab === 'people' ? ' active' : ''}`} type="button" onClick={() => setTab('people')}>
            人物 {people.length}
          </button>
          <button className={`tab${tab === 'groups' ? ' active' : ''}`} type="button" onClick={() => setTab('groups')}>
            群与项目 {groups.length}
          </button>
        </div>
        <button className="button small" type="button" onClick={initialize} disabled={importing}>
          {importing ? '正在读取钉钉会话…' : nodes.length ? '重新初始化' : '开始初始化'}
        </button>
      </div>

      {tab === 'graph' ? (
        <div className="memory-layout">
          <section className="panel graph-panel stagger-in">
            <div className="panel-header">
              <div>
                <h2>关系图</h2>
                <p>你和常用联系人、群聊的当前关系</p>
              </div>
              <span className="badge blue">
                {Math.max(nodes.length - 1, 0)} 节点 · {graph?.edges.length ?? 0} 关系
              </span>
            </div>
            <div className="graph-wrap">
              {loading ? (
                <div className="graph-empty"><div className="graph-empty-title">读取记忆图谱…</div></div>
              ) : nodes.length === 0 ? (
                <div className="graph-empty">
                  <div className="graph-empty-title">图谱还是空的</div>
                  <p>初始化会读取你的钉钉会话列表，提取联系人、群聊和最近活跃时间，生成基础关系图。不会发送任何消息。</p>
                  <button className="button primary" type="button" onClick={initialize} disabled={importing}>
                    {importing ? '正在读取…' : '开始初始化'}
                  </button>
                </div>
              ) : (
                <svg className="graph-svg" viewBox="0 0 760 520" role="img" aria-label="关系图">
                  {satellites.map((item) => (
                    <line
                      key={`edge-${item.node.id}`}
                      className={`graph-edge${item.person ? '' : ' sage'}`}
                      x1="380"
                      y1="260"
                      x2={item.x}
                      y2={item.y}
                    />
                  ))}
                  <g className="graph-node">
                    <circle className="node-core" cx="380" cy="260" r="46" />
                    <text x="380" y="257">我</text>
                    <text className="sub" x="380" y="275">分身</text>
                  </g>
                  {satellites.map((item) => (
                    <g className="graph-node" key={item.node.id}>
                      <circle
                        className={`node-bg${item.person ? '' : ' sage'}`}
                        cx={item.x}
                        cy={item.y}
                        r={item.person ? 30 : 26}
                      />
                      <text x={item.x} y={item.y + 4}>{shortLabel(item.node.label)}</text>
                    </g>
                  ))}
                </svg>
              )}
            </div>
            <div className="graph-legend">
              <span className="legend-item"><span className="legend-line" />单聊联系人</span>
              <span className="legend-item"><span className="legend-line sage" />群聊与项目</span>
              {graph?.imported_at ? (
                <span className="legend-item">导入于 {new Date(graph.imported_at).toLocaleString('zh-CN')}</span>
              ) : null}
            </div>
          </section>

          <section className="panel stagger-in">
            <div className="panel-header">
              <div>
                <h2>记忆收件箱</h2>
                <p>初始化结果先作为事实记忆</p>
              </div>
              <span className="badge sage">{nodes.length ? '已导入' : '待初始化'}</span>
            </div>
            {nodes.length === 0 ? (
              <div className="empty-state">
                <p>候选记忆会出现在这里：联系人、群聊、负责人变更和沟通风格。每条都附带来源，你确认后才写入长期记忆。</p>
              </div>
            ) : (
              <div className="inbox-list">
                <article className="inbox-card">
                  <div className="inbox-top">
                    <div className="inbox-title">钉钉会话结构</div>
                    <span className="badge sage">事实</span>
                  </div>
                  <div className="inbox-copy">{people.length} 个单聊联系人 · {groups.length} 个群聊</div>
                  <div className="inbox-evidence">来源：DWS 会话列表 · 只读导入 · 本地保存</div>
                  <div className="inbox-actions">
                    <button className="button small" type="button" onClick={() => setTab('people')}>查看人物</button>
                    <button className="button small" type="button" onClick={() => setTab('groups')}>查看群聊</button>
                  </div>
                </article>
                <article className="inbox-card">
                  <div className="inbox-top">
                    <div className="inbox-title">下一步：沟通风格</div>
                    <span className="badge neutral">v0.2</span>
                  </div>
                  <div className="inbox-copy">读取历史消息，提取对领导、同事和跨团队的说话方式。</div>
                  <div className="inbox-evidence">需要核心模型配置 · 只在本地计算</div>
                </article>
              </div>
            )}
          </section>
        </div>
      ) : (
        <section className="panel stagger-in">
          <div className="panel-header">
            <div>
              <h2>{tab === 'people' ? '人物' : '群与项目'}</h2>
              <p>按最近活跃时间排序</p>
            </div>
            <span className="badge neutral">{tab === 'people' ? people.length : groups.length} 条</span>
          </div>
          <div className="memory-entity-list">
            {(tab === 'people' ? people : groups).map((node) => (
              <div className="memory-entity" key={node.id}>
                <span className={`avatar-sm${node.kind === 'team' ? ' sage' : ''}`}>{node.label.slice(0, 1)}</span>
                <span className="memory-entity-main">
                  <span className="memory-entity-name">{node.label}</span>
                  <span className="memory-entity-meta">
                    {node.kind === 'team'
                      ? `${String(node.properties?.member_count ?? '-')} 人 · ${node.properties?.group_type ?? '群聊'}`
                      : '单聊联系人'}
                    {formatDay(node.properties?.last_message_at) ? ` · 最近 ${formatDay(node.properties?.last_message_at)}` : ''}
                  </span>
                </span>
                <span className={`badge ${node.kind === 'team' ? 'sage' : 'blue'}`}>
                  {node.kind === 'team' ? '群' : '人'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
