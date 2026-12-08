import { useConfirm } from '../hooks/useConfirm';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { BookOpen, ChevronDown, ChevronLeft, Focus, Maximize2, MessageCircle, MoreHorizontal, Network, PanelRightOpen, RefreshCw, Search, Settings2, Sparkles } from 'lucide-react';
import type { TwinData } from '../hooks/useTwin';
import type { TwinApi } from '../lib/api';
import type {
  MemoryCandidate,
  MemoryConflict,
  MemoryGraph,
  MemoryNode,
  RelationshipFeedbackSummary,
  RelationshipReviewItem,
  RelationshipState,
} from '../lib/types';
import { useToast } from '../hooks/toastContext';
import type { GraphActions } from '../components/GraphCanvas';
import { PersonaPanel } from './PersonaPanel';
import { TwinOverview } from './TwinOverview';

const GraphCanvas = lazy(async () => {
  const module = await import('../components/GraphCanvas');
  return { default: module.GraphCanvas };
});

const MEMORY_SIDEBAR_KEY = 'lawliet-memory-sidebar-width';
const MEMORY_SIDEBAR_DEFAULT = 240;
const MEMORY_SIDEBAR_MIN = 200;
const MEMORY_SIDEBAR_MAX = 340;

function clampMemorySidebar(value: number): number {
  return Math.min(MEMORY_SIDEBAR_MAX, Math.max(MEMORY_SIDEBAR_MIN, Math.round(value)));
}

interface MemoryProps {
  data: TwinData;
  api: TwinApi;
  theme: 'light' | 'dark';
  onRefresh: () => void;
  onOpenSettings: () => void;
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

function feedbackTrendLabel(trend: string): string {
  if (trend === 'improving') return '改善';
  if (trend === 'declining') return '下降';
  if (trend === 'stable') return '稳定';
  if (trend === 'new') return '新反馈';
  return '样本不足';
}

function relationshipPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value * 100)));
}

function RelationshipColumn({
  title,
  state,
  inferred = false,
}: {
  title: string;
  state?: RelationshipState;
  inferred?: boolean;
}) {
  if (!state) {
    return (
      <div className="relationship-column empty">
        <div className="relationship-column-head">
          <span>{title}</span>
        </div>
        <p>暂无关系状态</p>
      </div>
    );
  }
  const metrics: Array<[string, number]> = [
    ['信任', state.dimensions.trust],
    ['亲近', state.dimensions.closeness],
    ['温度', state.dimensions.warmth],
    ['摩擦', state.dimensions.friction],
    ['正式', state.dimensions.formality],
    ['承诺谨慎', state.dimensions.commitment_caution],
  ];
  return (
    <div className={`relationship-column${inferred ? ' inferred' : ''}`}>
      <div className="relationship-column-head">
        <span>{title}</span>
        <strong>{relationshipPercent(state.confidence)}%</strong>
      </div>
      <div className="relationship-metrics">
        {metrics.map(([label, value]) => (
          <div className="relationship-metric" key={label}>
            <span>{label}</span>
            <div className="relationship-meter" aria-label={`${label} ${relationshipPercent(value)}%`}>
              <i style={{ width: `${relationshipPercent(value)}%` }} />
            </div>
            <b>{relationshipPercent(value)}</b>
          </div>
        ))}
      </div>
      <div className="relationship-meta">
        <span>{state.dimensions.address_form}</span>
        <span>{state.status === 'candidate' ? '推断' : '已确认'}</span>
      </div>
    </div>
  );
}

export function Memory({ data, api, theme, onRefresh, onOpenSettings }: MemoryProps) {
  const confirm = useConfirm();
  const toast = useToast();
  const [graph, setGraph] = useState<MemoryGraph | null>(null);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [filter, setFilter] = useState<'all' | 'person' | 'team'>('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<MemoryNode | null>(null);
  const [actions, setActions] = useState<GraphActions | null>(null);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [peopleOpen, setPeopleOpen] = useState(true);
  const [groupsOpen, setGroupsOpen] = useState(true);
  const [openRailSection, setOpenRailSection] = useState<'relationships' | 'candidates' | 'conflicts' | 'recent' | null>('relationships');
  const [view, setView] = useState<'overview' | 'graph' | 'persona'>('overview');
  const [navCollapsed, setNavCollapsed] = useState(() => window.localStorage.getItem('lawliet-ui-nav-collapsed') === 'true');
  const [moreOpen, setMoreOpen] = useState(false);
  const [graphView, setGraphView] = useState<'owner' | 'all' | 'selected'>('owner');
  const [candidates, setCandidates] = useState<MemoryCandidate[]>([]);
  const [conflicts, setConflicts] = useState<MemoryConflict[]>([]);
  const [relationshipReview, setRelationshipReview] = useState<RelationshipReviewItem[]>([]);
  const [feedbackSummary, setFeedbackSummary] = useState<RelationshipFeedbackSummary | null>(null);
  const [graphStats, setGraphStats] = useState<{ visibleNodes: number; visibleEdges: number; hiddenSharedEdges: number } | null>(null);
  const [learning, setLearning] = useState(false);
  const [askId, setAskId] = useState('Q1');
  const [askBusy, setAskBusy] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [memberListLimit, setMemberListLimit] = useState(20);
  const [editingRelationship, setEditingRelationship] = useState(false);
  const [savingRelationship, setSavingRelationship] = useState(false);
  const [relationshipContext, setRelationshipContext] = useState('global');
  const [relationshipDraft, setRelationshipDraft] = useState({
    trust: 0.5,
    closeness: 0.5,
    friction: 0.1,
    commitment_caution: 0.65,
    address_form: '你',
    note: '',
  });
  const [listWidth, setListWidth] = useState(() => {
    const stored = Number(window.localStorage.getItem(MEMORY_SIDEBAR_KEY));
    return Number.isFinite(stored) && stored > 0 ? clampMemorySidebar(stored) : MEMORY_SIDEBAR_DEFAULT;
  });
  const [resizingList, setResizingList] = useState(false);
  const listDrag = useRef<{ startX: number; startWidth: number } | null>(null);
  const listWidthRef = useRef(listWidth);

  function toggleRailSection(section: 'relationships' | 'candidates' | 'conflicts' | 'recent') {
    setOpenRailSection((current) => (current === section ? null : section));
  }
  function startListResize(event: ReactPointerEvent<HTMLDivElement>) {
    listDrag.current = { startX: event.clientX, startWidth: listWidth };
    setResizingList(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveListResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (!listDrag.current) return;
    const next = clampMemorySidebar(listDrag.current.startWidth + event.clientX - listDrag.current.startX);
    listWidthRef.current = next;
    setListWidth(next);
  }

  function endListResize() {
    if (!listDrag.current) return;
    listDrag.current = null;
    setResizingList(false);
    window.localStorage.setItem(MEMORY_SIDEBAR_KEY, String(listWidthRef.current));
  }

  function resetListWidth() {
    listWidthRef.current = MEMORY_SIDEBAR_DEFAULT;
    setListWidth(MEMORY_SIDEBAR_DEFAULT);
    window.localStorage.setItem(MEMORY_SIDEBAR_KEY, String(MEMORY_SIDEBAR_DEFAULT));
  }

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
    window.localStorage.setItem('lawliet-ui-nav-collapsed', String(navCollapsed));
  }, [navCollapsed]);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph, data.memory?.nodes]);

  const loadCandidates = useCallback(async () => {
    try {
      setCandidates(await api.memoryCandidates('pending'));
    } catch {
      setCandidates([]);
    }
  }, [api]);

  useEffect(() => {
    void loadCandidates();
  }, [loadCandidates]);

  const loadConflicts = useCallback(async () => {
    try {
      setConflicts(await api.memoryConflicts('open'));
    } catch {
      setConflicts([]);
    }
  }, [api]);

  useEffect(() => {
    void loadConflicts();
  }, [loadConflicts]);

  const loadRelationshipReview = useCallback(async () => {
    try {
      const [review, summary] = await Promise.all([
        api.relationshipReview(),
        api.relationshipFeedbackSummary(),
      ]);
      setRelationshipReview(review);
      setFeedbackSummary(summary);
    } catch {
      setRelationshipReview([]);
      setFeedbackSummary(null);
    }
  }, [api]);

  useEffect(() => {
    void loadRelationshipReview();
  }, [loadRelationshipReview, data.memory?.nodes]);

  useEffect(() => {
    if (inboxOpen) {
      void loadRelationshipReview();
    }
  }, [inboxOpen, loadRelationshipReview]);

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

  const relationshipStates = useMemo(() => graph?.relationship_states ?? [], [graph]);
  const relationshipFor = useCallback(
    (observerId: string, targetId: string, contextId = 'global') => {
      const scoped = relationshipStates.find(
        (state) => state.observer_id === observerId && state.target_id === targetId && state.context_id === contextId,
      );
      if (scoped) return scoped;
      if (contextId === 'global') return undefined;
      return relationshipStates.find(
        (state) => state.observer_id === observerId && state.target_id === targetId && state.context_id === 'global',
      );
    },
    [relationshipStates],
  );

  const selectedRelationshipMine =
    selected && selected.kind === 'person' && selected.id !== 'person:owner'
      ? relationshipFor('person:owner', selected.id, relationshipContext)
      : undefined;
  const selectedRelationshipTheirs =
    selected && selected.kind === 'person' && selected.id !== 'person:owner'
      ? relationshipFor(selected.id, 'person:owner', relationshipContext)
      : undefined;
  const selectedSharedGroups = useMemo(() => {
    if (!selected || selected.kind !== 'person' || !owner || selected.id === owner.id) return [];
    const ownerGroups = new Set(
      edges
        .filter((edge) => edge.relation === 'member_of' && edge.from === owner.id)
        .map((edge) => edge.to),
    );
    return nodes
      .filter(
        (node) =>
          node.kind === 'team' &&
          ownerGroups.has(node.id) &&
          edges.some((edge) => edge.relation === 'member_of' && edge.from === selected.id && edge.to === node.id),
      )
      .sort((left, right) => left.label.localeCompare(right.label, 'zh-CN'));
  }, [nodes, edges, owner, selected]);
  const selectedGroupAvailableMemberTotal = useMemo(() => {
    if (!selected || selected.kind !== 'team') return 0;
    return edges.filter(
      (edge) => edge.relation === 'member_of' && edge.to === selected.id && edge.from !== 'person:owner',
    ).length;
  }, [selected, edges]);
  const selectedGroupMemberTotal = useMemo(() => {
    if (!selected || selected.kind !== 'team') return 0;
    return Math.max(Number(selected.properties?.member_count ?? 0), selectedGroupAvailableMemberTotal);
  }, [selected, selectedGroupAvailableMemberTotal]);
  const selectedGroupMembers = useMemo(() => {
    if (!selected || selected.kind !== 'team') return [];
    const byId = new Map(nodes.map((node) => [node.id, node]));
    return edges
      .filter((edge) => edge.relation === 'member_of' && edge.to === selected.id && edge.from !== 'person:owner')
      .map((edge) => byId.get(edge.from))
      .filter((node): node is MemoryNode => Boolean(node && node.kind === 'person'))
      .sort((left, right) => {
        const leftTime = Date.parse(String(left.properties?.last_message_at ?? '')) || 0;
        const rightTime = Date.parse(String(right.properties?.last_message_at ?? '')) || 0;
        return rightTime - leftTime;
      })
      .slice(0, memberListLimit);
  }, [selected, nodes, edges, memberListLimit]);

  const hasContextOverride =
    relationshipContext !== 'global' &&
    relationshipStates.some(
      (state) =>
        state.observer_id === 'person:owner' &&
        state.target_id === selected?.id &&
        state.context_id === relationshipContext,
    );

  useEffect(() => {
    setEditingRelationship(false);
    setRelationshipContext('global');
    setDetailOpen(Boolean(selected));
    setMemberListLimit(20);
  }, [selected?.id]);

  function beginRelationshipEdit() {
    const dimensions = selectedRelationshipMine?.dimensions;
    setRelationshipDraft({
      trust: dimensions?.trust ?? 0.5,
      closeness: dimensions?.closeness ?? 0.5,
      friction: dimensions?.friction ?? 0.1,
      commitment_caution: dimensions?.commitment_caution ?? 0.65,
      address_form: dimensions?.address_form ?? '你',
      note: '',
    });
    setEditingRelationship(true);
  }

  async function saveRelationship() {
    if (!selected || savingRelationship) return;
    setSavingRelationship(true);
    try {
      await api.updateRelationship(selected.id, {
        trust: relationshipDraft.trust,
        closeness: relationshipDraft.closeness,
        friction: relationshipDraft.friction,
        commitment_caution: relationshipDraft.commitment_caution,
        address_form: relationshipDraft.address_form,
      }, relationshipDraft.note, relationshipContext);
      await loadGraph();
      setEditingRelationship(false);
      toast('关系状态已修正。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '关系修正失败');
    } finally {
      setSavingRelationship(false);
    }
  }

  const recentPeople = useMemo(() => people.slice(0, 5), [people]);
  const listedPeople = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return keyword ? people.filter((node) => node.label.toLowerCase().includes(keyword)) : people;
  }, [people, query]);
  const listedGroups = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return keyword ? groups.filter((node) => node.label.toLowerCase().includes(keyword)) : groups;
  }, [groups, query]);

  async function askCoreMemory() {
    const needsEntity = ['Q3', 'Q4', 'Q6', 'Q7', 'Q10'].includes(askId);
    if (needsEntity && !selected) {
      toast('请先在关系图中选择一个节点。');
      return;
    }
    setAskBusy(true);
    try {
      const result = await api.memoryAsk(askId, selected?.id);
      setGraph({
        nodes: result.nodes,
        edges: result.edges,
        conflicts: result.conflicts,
        relationship_states: result.relationship_states ?? graph?.relationship_states ?? [],
        imported_at: graph?.imported_at ?? null,
      });
      toast(`${result.title}：${result.nodes.length} 个节点，${result.edges.length} 条关系。`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '核心查询失败');
    } finally {
      setAskBusy(false);
    }
  }

  async function learnFromChat() {
    if (learning) return;
    setLearning(true);
    try {
      const result = await api.learnMemory();
      await loadCandidates();
      toast(`学习完成：${result.conversations} 个会话、${result.messages} 条消息，新增 ${result.created.length} 条候选。`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '从聊天学习失败');
    } finally {
      setLearning(false);
    }
  }

  async function deepSearch() {
    const keyword = query.trim();
    if (!keyword) {
      toast('请输入要查询的关键词。');
      return;
    }
    try {
      const result = await api.memoryQuery(keyword);
      setGraph({
        nodes: result.nodes,
        edges: result.edges,
        relationship_states: graph?.relationship_states ?? [],
        imported_at: graph?.imported_at ?? null,
      });
      toast(`找到 ${result.nodes.length} 个节点、${result.edges.length} 条关系。`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '记忆查询失败');
    }
  }

  async function deleteSelectedNode() {
    if (!selected) return;
    if (!await confirm(`确认删除 ${selected.label} 及其关系？该操作不可撤销。`)) return;
    try {
      await api.deleteMemoryNode(selected.id);
      setSelected(null);
      await loadGraph();
      onRefresh();
      toast('记忆节点已删除。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '删除记忆节点失败');
    }
  }

  async function resolveConflict(conflict: MemoryConflict, decision: 'keep_left' | 'keep_right' | 'keep_both') {
    try {
      await api.resolveMemoryConflict(conflict.conflict_id, decision);
      await Promise.all([loadGraph(), loadConflicts()]);
      toast('记忆冲突已处理。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '处理记忆冲突失败');
    }
  }

  async function confirmCandidate(candidate: MemoryCandidate) {
    try {
      await api.confirmMemoryCandidate(candidate.candidate_id);
      await Promise.all([loadGraph(), loadCandidates()]);
      onRefresh();
      toast('记忆候选已确认并写入关系图。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '确认记忆失败');
    }
  }

  async function rejectCandidate(candidate: MemoryCandidate) {
    try {
      await api.rejectMemoryCandidate(candidate.candidate_id);
      await loadCandidates();
      toast('记忆候选已忽略。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '忽略记忆失败');
    }
  }

  async function initialize() {
    if (importing) return;
    setImporting(true);
    toast('正在读取会话和群成员，首次可能需要 1-2 分钟。');
    try {
      const result = await api.initializeMemory();
      await loadGraph();
      onRefresh();
      const failed = (result.memberFailures ?? 0) + (result.directFailures ?? 0);
      toast(`已生成记忆：${result.people} 人 · ${result.groups} 个群 · ${result.relationshipStates ?? 0} 条关系状态${failed ? ` · ${failed} 个会话读取失败` : ''}。`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '初始化失败');
    } finally {
      setImporting(false);
    }
  }

  const railStyle = {
    '--rail-width': inboxOpen ? '300px' : '48px',
    '--memory-list-width': `${listWidth}px`,
  } as CSSProperties;

  return (
    <>
      {view === 'overview' ? (
        <div className={`twin-v2-layout${navCollapsed ? ' collapsed' : ''}`}>
          <aside className="subnav" aria-label="分身导航">
            <div className="subnav-head">
              <div className="subnav-title">分身</div>
              <button
                className="nav-collapse"
                type="button"
                aria-expanded={!navCollapsed}
                aria-label={navCollapsed ? '展开分身菜单' : '收起分身菜单'}
                title={navCollapsed ? '展开分身菜单' : '收起分身菜单'}
                onClick={() => setNavCollapsed((value) => !value)}
              >
                <ChevronLeft className="icon" />
              </button>
            </div>
            <button className="subnav-item active" type="button" title="习惯与记录" onClick={() => setView('overview')}>
              <BookOpen className="icon" /><span className="nav-label">习惯与记录</span>
            </button>
            <button className="subnav-item" type="button" title="表达校准" onClick={() => setView('persona')}>
              <Sparkles className="icon" /><span className="nav-label">表达校准</span>
            </button>
            <button className="subnav-item" type="button" title="关系图" onClick={() => setView('graph')}>
              <Network className="icon" /><span className="nav-label">关系图</span>
            </button>
            <button className="subnav-item" type="button" title="运行设置" onClick={onOpenSettings}>
              <Settings2 className="icon" /><span className="nav-label">运行设置</span>
            </button>
          </aside>
          <div className="twin-v2-main">
            <TwinOverview
              api={api}
              nodes={nodes}
              onOpenAdvanced={() => setView('persona')}
              onOpenGraph={() => setView('graph')}
              onOpenSettings={onOpenSettings}
            />
          </div>
        </div>
      ) : view === 'persona' ? (
        <div className="persona-view">
          <PersonaPanel
            api={api}
            nodes={nodes}
            tasks={data.tasks}
            initialConversationId={typeof selected?.properties?.conversation_id === 'string' ? selected.properties.conversation_id : ''}
            onRefreshNodes={initialize}
            onBack={() => setView('overview')}
          />
        </div>
      ) : (
    <div className={`memory-workbench stagger-in${resizingList ? ' resizing' : ''}`} style={railStyle}>
      <aside className="panel memory-side-list">
        <div className="memory-list-head">
          <div>
            <span className="memory-list-kicker">关系</span>
            <h2>联系人与群</h2>
          </div>
          <button className="icon-btn" type="button" title="重新读取会话" aria-label="重新读取会话" onClick={initialize} disabled={importing}>
            <RefreshCw size={14} strokeWidth={1.8} />
          </button>
        </div>
        <label className="queue-search memory-list-search">
          <Search size={13} strokeWidth={1.8} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索人或群" aria-label="搜索人或群" />
        </label>
        <div className="memory-list-scroll">
          <div className={`memory-list-section${peopleOpen ? ' open' : ''}`}>
            <button
              className={`memory-list-section-title${peopleOpen ? ' open' : ''}`}
              type="button"
              onClick={() => setPeopleOpen((open) => !open)}
              aria-expanded={peopleOpen}
            >
              <span className="memory-list-section-label">联系人 <span className="memory-list-section-count">{listedPeople.length}</span></span>
              <ChevronDown size={12} strokeWidth={1.8} />
            </button>
            <div className="memory-list-section-body">
              <div className="memory-list-section-inner">
                {listedPeople.slice(0, 50).map((node) => (
                  <button
                    key={node.id}
                    className={`memory-list-row${selected?.id === node.id ? ' active' : ''}`}
                    type="button"
                    onClick={() => {
                      setSelected(node);
                      setFilter('person');
                    }}
                  >
                    <span className="memory-list-avatar">{node.label.slice(0, 1)}</span>
                    <span className="memory-list-copy">
                      <span className="memory-list-name">{node.label}</span>
                      <span className="memory-list-meta">{formatDay(node.properties?.last_message_at) || '最近活跃'}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className={`memory-list-section${groupsOpen ? ' open' : ''}`}>
            <button
              className={`memory-list-section-title${groupsOpen ? ' open' : ''}`}
              type="button"
              onClick={() => setGroupsOpen((open) => !open)}
              aria-expanded={groupsOpen}
            >
              <span className="memory-list-section-label">群聊 <span className="memory-list-section-count">{listedGroups.length}</span></span>
              <ChevronDown size={12} strokeWidth={1.8} />
            </button>
            <div className="memory-list-section-body">
              <div className="memory-list-section-inner">
                {listedGroups.slice(0, 30).map((node) => (
                  <button
                    key={node.id}
                    className={`memory-list-row${selected?.id === node.id ? ' active' : ''}`}
                    type="button"
                    onClick={() => {
                      setSelected(node);
                      setFilter('team');
                    }}
                  >
                    <span className="memory-list-avatar team">{node.label.slice(0, 1)}</span>
                    <span className="memory-list-copy">
                      <span className="memory-list-name">{node.label}</span>
                      <span className="memory-list-meta">{formatDay(node.properties?.last_message_at) || '群聊'}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
          {listedPeople.length === 0 && listedGroups.length === 0 ? (
            <div className="empty-state compact">{nodes.length === 0 ? '还没有记忆' : '没有匹配的关系'}</div>
          ) : null}
        </div>
        <div className="memory-list-footer">
          <span>{Math.max(nodes.length - 1, 0)} 节点</span>
          <span>{edges.length} 关系</span>
        </div>
      </aside>

      <div
        className="memory-side-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="拖动调整关系列表宽度"
        title="拖动调整宽度，双击恢复默认"
        onPointerDown={startListResize}
        onPointerMove={moveListResize}
        onPointerUp={endListResize}
        onPointerCancel={endListResize}
        onDoubleClick={resetListWidth}
      />

      <section className="panel memory-graph-panel">
        <header className="memory-toolbar">
          <div className="memory-title">
            <h2>关系图</h2>
            <span className="badge neutral">
              {graphStats
                ? `显示 ${graphStats.visibleNodes} / ${nodes.length}`
                : `${Math.max(nodes.length - 1, 0)} 节点`}
            </span>
          </div>

          <div className="segmented" role="tablist" aria-label="关系视角">
            <button
              className={graphView === 'owner' ? 'active' : ''}
              type="button"
              role="tab"
              aria-selected={graphView === 'owner'}
              onClick={() => setGraphView('owner')}
            >
              我的
            </button>
            <button
              className={graphView === 'all' ? 'active' : ''}
              type="button"
              role="tab"
              aria-selected={graphView === 'all'}
              onClick={() => setGraphView('all')}
            >
              全图
            </button>
            <button
              className={graphView === 'selected' ? 'active' : ''}
              type="button"
              role="tab"
              aria-selected={graphView === 'selected'}
              onClick={() => {
                if (!selected) {
                  toast('请先在关系图或左侧列表选择一个节点。');
                  return;
                }
                setGraphView('selected');
              }}
            >
              选中
            </button>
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
            <button className="button small" type="button" onClick={() => setView('overview')}>
              <Sparkles size={13} strokeWidth={1.8} />
              分身总览
            </button>
            <button className="icon-btn" type="button" title="刷新关系图" aria-label="刷新关系图" onClick={() => void loadGraph()}>
              <RefreshCw className="icon" size={15} strokeWidth={1.7} />
            </button>
            <button
              className="icon-btn"
              type="button"
              title="聚焦我"
              aria-label="聚焦我"
              onClick={() => actions?.focus('person:owner')}
            >
              <Focus className="icon" size={15} strokeWidth={1.7} />
            </button>
            {selected && !detailOpen ? (
              <button
                className="icon-btn"
                type="button"
                title="显示详情"
                aria-label="显示详情"
                onClick={() => setDetailOpen(true)}
              >
                <PanelRightOpen className="icon" size={15} strokeWidth={1.7} />
              </button>
            ) : null}
            <button
              className="icon-btn"
              type="button"
              title="显示全部"
              aria-label="显示全部"
              onClick={() => actions?.fit()}
            >
              <Maximize2 className="icon" size={15} strokeWidth={1.7} />
            </button>
            <div className="memory-more">
              <button
                className="icon-btn"
                type="button"
                title="更多关系图操作"
                aria-label="更多关系图操作"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen((open) => !open)}
              >
                <MoreHorizontal className="icon" size={15} strokeWidth={1.7} />
              </button>
              {moreOpen ? (
                <div className="memory-more-menu" role="menu">
                  <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); void deepSearch(); }}>
                    <Search className="icon" size={13} strokeWidth={1.8} /> 深度查询
                  </button>
                  <button type="button" role="menuitem" disabled={learning} onClick={() => { setMoreOpen(false); void learnFromChat(); }}>
                    <MessageCircle className="icon" size={13} strokeWidth={1.8} /> {learning ? '学习中…' : '从聊天学习'}
                  </button>
                  <div className="memory-more-separator" />
                  <div className="memory-more-label">记忆检查</div>
                  <select className="field-select ask-select" value={askId} onChange={(event) => setAskId(event.target.value)}>
                    <option value="Q1">Q1 我是谁</option>
                    <option value="Q2">Q2 我负责什么</option>
                    <option value="Q3">Q3 谁负责</option>
                    <option value="Q4">Q4 找谁</option>
                    <option value="Q5">Q5 工作伙伴</option>
                    <option value="Q6">Q6 怎么说话</option>
                    <option value="Q7">Q7 背景</option>
                    <option value="Q8">Q8 承诺</option>
                    <option value="Q9">Q9 最近变化</option>
                    <option value="Q10">Q10 可信度</option>
                  </select>
                  <button className="button small" type="button" disabled={askBusy} onClick={() => { setMoreOpen(false); void askCoreMemory(); }}>
                    <Sparkles className="icon" size={13} strokeWidth={1.8} /> {askBusy ? '查询中…' : '核心查询'}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <div className="memory-canvas">
          <Suspense fallback={<div className="canvas-loading">加载画布…</div>}>
            <GraphCanvas
              nodes={nodes}
              edges={edges}
              relationshipStates={relationshipStates}
              theme={theme}
              view={graphView}
              filter={filter}
              selectedId={selected?.id ?? null}
              onSelect={(node) => {
                setSelected(node);
                setDetailOpen(Boolean(node));
              }}
              onOpenGroup={(node) => {
                setSelected(node);
                setGraphView('selected');
                setDetailOpen(false);
              }}
              onShowAllGroups={() => setFilter('team')}
              onStats={setGraphStats}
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

          {selected && detailOpen ? (
            <aside className="node-drawer" aria-label="节点详情">
              <button className="drawer-close" type="button" aria-label="关闭" onClick={() => setDetailOpen(false)}>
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
                    <button
                      className="button small ghost"
                      type="button"
                      onClick={() => {
                        actions?.expandGroup(selected.id);
                        setGraphView('selected');
                        setDetailOpen(false);
                      }}
                    >
                      查看群成员
                    </button>
                  </>
                ) : (
                  <div>
                    <span>关系</span>
                    <strong>{selected.id === 'person:owner' ? '本人' : '单聊联系人'}</strong>
                  </div>
                )}
              </div>
              {selected.kind === 'team' && selectedGroupMembers.length > 0 ? (
                <div className="drawer-member-list">
                  <div className="drawer-member-head">
                    <span>重点成员</span>
                    <span>
                      {selectedGroupMembers.length} / {selectedGroupMemberTotal || '—'}
                    </span>
                  </div>
                  <div className="drawer-member-chips">
                    {selectedGroupMembers.map((member) => (
                      <button key={member.id} type="button" onClick={() => setSelected(member)}>
                        {member.label}
                      </button>
                    ))}
                  </div>
                  {memberListLimit < selectedGroupAvailableMemberTotal ? (
                    <button
                      className="text-link drawer-member-more"
                      type="button"
                      onClick={() => setMemberListLimit((current) => current + 20)}
                    >
                      加载更多成员
                    </button>
                  ) : selectedGroupAvailableMemberTotal > 0 &&
                    selectedGroupAvailableMemberTotal < selectedGroupMemberTotal ? (
                    <span className="drawer-member-note">
                      当前快照已读取 {selectedGroupAvailableMemberTotal} 名成员
                    </span>
                  ) : null}
                </div>
              ) : null}
              {selected.kind === 'person' && selected.id !== 'person:owner' ? (
                <div className="relationship-card">
                  <div className="relationship-card-head">
                    <span>关系状态</span>
                    <div className="relationship-card-actions">
                      <select
                        className="field-select relationship-context-select"
                        value={relationshipContext}
                        onChange={(event) => {
                          setRelationshipContext(event.target.value);
                          setEditingRelationship(false);
                        }}
                        aria-label="关系上下文"
                      >
                        <option value="global">全局关系</option>
                        {selectedSharedGroups.map((group) => {
                          const conversationId = String(group.properties?.conversation_id ?? '');
                          if (!conversationId) return null;
                          return (
                            <option key={group.id} value={`group:${conversationId}`}>
                              {group.label}
                            </option>
                          );
                        })}
                      </select>
                      <span className="badge neutral">
                        {relationshipContext === 'global' ? '结构推断' : hasContextOverride ? '群内覆盖' : '沿用全局'}
                      </span>
                      <button className="text-link" type="button" onClick={beginRelationshipEdit}>
                        修正
                      </button>
                    </div>
                  </div>
                  <div className="relationship-grid">
                    <RelationshipColumn title="我对他" state={selectedRelationshipMine} />
                    <RelationshipColumn title="他对我（推断）" state={selectedRelationshipTheirs} inferred />
                  </div>
                  {editingRelationship ? (
                    <div className="relationship-editor">
                      <label>
                        <span>信任</span>
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.05"
                          value={relationshipDraft.trust}
                          onChange={(event) =>
                            setRelationshipDraft((draft) => ({ ...draft, trust: Number(event.target.value) }))
                          }
                        />
                        <b>{Math.round(relationshipDraft.trust * 100)}</b>
                      </label>
                      <label>
                        <span>亲近</span>
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.05"
                          value={relationshipDraft.closeness}
                          onChange={(event) =>
                            setRelationshipDraft((draft) => ({ ...draft, closeness: Number(event.target.value) }))
                          }
                        />
                        <b>{Math.round(relationshipDraft.closeness * 100)}</b>
                      </label>
                      <label>
                        <span>摩擦</span>
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.05"
                          value={relationshipDraft.friction}
                          onChange={(event) =>
                            setRelationshipDraft((draft) => ({ ...draft, friction: Number(event.target.value) }))
                          }
                        />
                        <b>{Math.round(relationshipDraft.friction * 100)}</b>
                      </label>
                      <label>
                        <span>承诺谨慎</span>
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.05"
                          value={relationshipDraft.commitment_caution}
                          onChange={(event) =>
                            setRelationshipDraft((draft) => ({
                              ...draft,
                              commitment_caution: Number(event.target.value),
                            }))
                          }
                        />
                        <b>{Math.round(relationshipDraft.commitment_caution * 100)}</b>
                      </label>
                      <label className="relationship-editor-text">
                        <span>称呼</span>
                        <input
                          className="field-input"
                          value={relationshipDraft.address_form}
                          onChange={(event) =>
                            setRelationshipDraft((draft) => ({ ...draft, address_form: event.target.value }))
                          }
                        />
                      </label>
                      <label className="relationship-editor-text">
                        <span>备注</span>
                        <input
                          className="field-input"
                          placeholder="可选，例如：最近项目有摩擦"
                          value={relationshipDraft.note}
                          onChange={(event) =>
                            setRelationshipDraft((draft) => ({ ...draft, note: event.target.value }))
                          }
                        />
                      </label>
                      <div className="relationship-editor-actions">
                        <button className="button small ghost" type="button" onClick={() => setEditingRelationship(false)}>
                          取消
                        </button>
                        <button className="button small primary" type="button" onClick={() => void saveRelationship()} disabled={savingRelationship}>
                          {savingRelationship ? '保存中…' : '保存修正'}
                        </button>
                      </div>
                    </div>
                  ) : null}
                  <div className="relationship-evidence">
                    {(selectedRelationshipMine?.evidence ?? selectedRelationshipTheirs?.evidence ?? [])
                      .slice(0, 3)
                      .map((item) => (
                        <span key={item}>{item}</span>
                      ))}
                  </div>
                </div>
              ) : null}
              <button className="button small ghost drawer-delete" type="button" onClick={() => void deleteSelectedNode()}>
                删除节点
              </button>
            </aside>
          ) : null}
        </div>
      </section>

      <aside className={`panel memory-rail${inboxOpen ? ' open' : ''}`}>
        {inboxOpen ? (
          <div className="rail-open">
            <header className="rail-header">
              <h2>收件箱</h2>
              <button className="text-link" type="button" onClick={() => setInboxOpen(false)}>
                收起
              </button>
            </header>
            <div className="rail-scroll">
              <section className={`rail-group${openRailSection === 'relationships' ? ' open' : ''}`}>
                <button
                  className="rail-group-head"
                  type="button"
                  onClick={() => toggleRailSection('relationships')}
                  aria-expanded={openRailSection === 'relationships'}
                >
                  <span>关系待确认 <span className="badge neutral">{relationshipReview.length}</span></span>
                  <ChevronDown size={14} strokeWidth={1.8} />
                </button>
                <div className="rail-group-body">
                  <div className="rail-group-inner">
                    {feedbackSummary && feedbackSummary.total > 0 ? (
                      <div className="rail-empty compact">
                        最近反馈：像 {feedbackSummary.like} / 不像 {feedbackSummary.not_like} · 趋势：{feedbackTrendLabel(feedbackSummary.trend)}
                      </div>
                    ) : null}
                    <div className="candidate-list">
                      {relationshipReview.length === 0 ? (
                        <div className="rail-empty compact">没有待确认关系。</div>
                      ) : relationshipReview.map((item) => {
                        const node = nodes.find((entry) => entry.id === item.state.target_id);
                        return (
                          <article className="candidate-card" key={item.state.id}>
                            <div className="candidate-head">
                              <span className="badge blue">关系</span>
                              <span className="candidate-head-main">{node?.label ?? item.state.target_id}</span>
                              <span className="candidate-confidence">{relationshipPercent(item.state.confidence)}%</span>
                            </div>
                            <div className="candidate-meta">{item.reasons.join(' · ')}</div>
                            <div className="candidate-actions">
                              <button
                                className="button small primary"
                                type="button"
                                onClick={() => {
                                  if (!node) return;
                                  setSelected(node);
                                  setGraphView('selected');
                                  setInboxOpen(false);
                                }}
                              >
                                查看并修正
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>

              <section className={`rail-group${openRailSection === 'candidates' ? ' open' : ''}`}>
                <button
                  className="rail-group-head"
                  type="button"
                  onClick={() => toggleRailSection('candidates')}
                  aria-expanded={openRailSection === 'candidates'}
                >
                  <span>候选 <span className="badge neutral">{candidates.length}</span></span>
                  <ChevronDown size={14} strokeWidth={1.8} />
                </button>
                <div className="rail-group-body">
                  <div className="rail-group-inner">
                    <div className="candidate-list">
                      {candidates.length === 0 ? (
                        <div className="rail-empty">
                          <span className="badge neutral">0 条候选</span>
                          <p>负责人变更、沟通风格这类关键变化会出现在这里。</p>
                        </div>
                      ) : (
                        candidates.map((candidate) => (
                          <article className="candidate-card" key={candidate.candidate_id}>
                            <div className="candidate-head">
                              <span className="badge blue">候选</span>
                              <span className="candidate-head-main" title={candidate.relation}>{candidate.relation}</span>
                              <span className="candidate-confidence">{Math.round(candidate.confidence * 100)}%</span>
                            </div>
                            <div className="candidate-path" title={`${candidate.from_node.label} → ${candidate.to_node.label}`}>
                              {candidate.from_node.label} → {candidate.to_node.label}
                            </div>
                            <div className="candidate-actions">
                              <button className="button small primary" type="button" onClick={() => void confirmCandidate(candidate)}>确认</button>
                              <button className="button small ghost" type="button" onClick={() => void rejectCandidate(candidate)}>忽略</button>
                            </div>
                          </article>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </section>

              <section className={`rail-group${openRailSection === 'conflicts' ? ' open' : ''}`}>
                <button
                  className="rail-group-head"
                  type="button"
                  onClick={() => toggleRailSection('conflicts')}
                  aria-expanded={openRailSection === 'conflicts'}
                >
                  <span>记忆冲突 <span className="badge neutral">{conflicts.length}</span></span>
                  <ChevronDown size={14} strokeWidth={1.8} />
                </button>
                <div className="rail-group-body">
                  <div className="rail-group-inner">
                    <div className="candidate-list">
                      {conflicts.length === 0 ? (
                        <div className="rail-empty compact">没有未处理冲突。</div>
                      ) : conflicts.map((conflict) => (
                        <article className="candidate-card" key={conflict.conflict_id}>
                          <div className="candidate-head">
                            <span className="badge blue">冲突</span>
                            <span>{conflict.severity}</span>
                          </div>
                          <div className="candidate-meta" title={`${conflict.left_edge_id} ↔ ${conflict.right_edge_id}`}>{conflict.left_edge_id} ↔ {conflict.right_edge_id}</div>
                          <div className="candidate-actions">
                            <button className="button small" type="button" onClick={() => void resolveConflict(conflict, 'keep_left')}>保留左</button>
                            <button className="button small" type="button" onClick={() => void resolveConflict(conflict, 'keep_right')}>保留右</button>
                            <button className="button small ghost" type="button" onClick={() => void resolveConflict(conflict, 'keep_both')}>都保留</button>
                          </div>
                        </article>
                      ))}
                    </div>
                  </div>
                </div>
              </section>

              <section className={`rail-group${openRailSection === 'recent' ? ' open' : ''}`}>
                <button
                  className="rail-group-head"
                  type="button"
                  onClick={() => toggleRailSection('recent')}
                  aria-expanded={openRailSection === 'recent'}
                >
                  <span>最近活跃 <span className="badge neutral">{recentPeople.length}</span></span>
                  <ChevronDown size={14} strokeWidth={1.8} />
                </button>
                <div className="rail-group-body">
                  <div className="rail-group-inner">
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
                </div>
              </section>
            </div>
            <button className="button small rail-action" type="button" onClick={initialize} disabled={importing}>
              {importing ? '正在读取…' : '重新读取会话'}
            </button>
          </div>
        ) : (
          <button className="rail-collapsed" type="button" onClick={() => setInboxOpen(true)} aria-label="展开收件箱">
            <svg className="icon" viewBox="0 0 24 24">
              <path d="M4 6h16v12H4z" />
              <path d="M4 13h4l2 3h4l2-3h4" />
            </svg>
            <span>收件箱</span>
            <span className="rail-count">{relationshipReview.length + candidates.length + conflicts.length}</span>
          </button>
        )}
      </aside>
    </div>
      )}
    </>
  );
}
