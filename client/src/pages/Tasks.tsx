import { externalLink, mediaLink } from '../lib/desktop';
import { useConfirm } from '../hooks/useConfirm';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import {
  ArrowRight,
  Ban,
  BellOff,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  ClipboardCheck,
  FileCheck2,
  ImageOff,
  Inbox,
  LoaderCircle,
  MessageSquare,
  Paperclip,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { TwinApi } from '../lib/api';
import { DELIVERABLE_LABEL, RISK_LABEL, TASK_STATE_LABEL, type DeliverableType, type GlobalPersona, type LearningChoice, type LearningImpact, type Observation, type RiskLevel, type Task, type TaskMessage, type TaskState } from '../lib/types';
import { Modal } from '../components/Modal';
import { StateView } from '../components/ui/StateView';
import { FollowUpPanel } from './FollowUpPanel';
import { useToast } from '../hooks/toastContext';

interface TasksProps {
  api: TwinApi;
  tasks: Task[];
  selectedId: string | null;
  onSelect: (taskId: string) => void;
  onRefresh: () => void;
  learningCount?: number;
  onOpenTasks?: () => void;
  onOpenTwin?: () => void;
}

type Filter = 'all' | 'drafts' | TaskState | 'observations';

interface ConversationDraft {
  content: string;
  status: string;
  at: string;
  version: number;
  model: string;
  contextMessages: number;
  styleSamples: number;
  relationshipContext: string;
}

interface InboxConversation {
  id: string;
  name: string;
  type: string;
  tasks: Task[];
  representative: Task;
  followUpTask: Task | null;
  latestAt: string;
  lastMessage: string;
  participants: string[];
  state: TaskState;
  draft: ConversationDraft | null;
}

const FILTERS: Array<{ key: Filter; label: string; match: (conversation: InboxConversation) => boolean; icon: ReactNode }> = [
  { key: 'awaiting_owner', label: '待回复', match: (conversation) => conversation.state === 'awaiting_owner', icon: <CircleAlert size={13} strokeWidth={1.8} /> },
  { key: 'drafts', label: '有草稿', match: (conversation) => Boolean(conversation.draft), icon: <Sparkles size={13} strokeWidth={1.8} /> },
  { key: 'completed', label: '已处理', match: (conversation) => conversation.state === 'completed', icon: <CheckCircle2 size={13} strokeWidth={1.8} /> },
  { key: 'all', label: '全部', match: () => true, icon: <Inbox size={13} strokeWidth={1.8} /> },
];

const TASK_SIDEBAR_KEY = 'lawliet-task-sidebar-width';
const THREAD_PAGE_SIZE = 20;
const TASK_SIDEBAR_DEFAULT = 300;
const TASK_SIDEBAR_MIN = 240;
const TASK_SIDEBAR_MAX = 400;

function clampTaskSidebar(value: number): number {
  return Math.min(TASK_SIDEBAR_MAX, Math.max(TASK_SIDEBAR_MIN, Math.round(value)));
}

function stateIcon(state: TaskState): ReactNode {
  if (state === 'completed') return <CheckCircle2 size={14} strokeWidth={2} />;
  if (state === 'running' || state === 'queued') return <LoaderCircle size={14} strokeWidth={2} />;
  if (state === 'awaiting_review') return <ClipboardCheck size={14} strokeWidth={2} />;
  if (state === 'failed' || state === 'canceled') return <XCircle size={14} strokeWidth={2} />;
  return <CircleAlert size={14} strokeWidth={2} />;
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function displayTaskSender(task: Task): string {
  const name = task.metadata?.sender;
  if (typeof name === 'string' && name.trim()) return name;
  return displayPerson(task.requester_id);
}
function riskExplanation(level: RiskLevel): string {
  if (level === 'l0') return '不需要额外确认';
  if (level === 'l1') return '低风险，但仍会保留记录';
  if (level === 'l2') return '会对外产生影响，需要你确认';
  if (level === 'l3') return '涉及重要决定，需要你处理';
  return '禁止自动执行，只能人工确认';
}

function isInboxTask(task: Task): boolean {
  const kind = task.metadata?.kind;
  return task.deliverable_type === 'message_draft' || kind === 'system_notification';
}

function taskTimestamp(task: Task): number {
  const value = task.metadata?.last_message_time ?? task.updated_at;
  const parsed = new Date(String(value)).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

function conversationKey(task: Task): string {
  const id = task.metadata?.conversation_id;
  return typeof id === 'string' && id.trim() ? id : 'task:' + task.task_id;
}

function conversationDisplayName(task: Task): string {
  const name = task.metadata?.conversation_name;
  if (typeof name === 'string' && name.trim()) return name;
  return displayTaskSender(task);
}

function conversationState(tasks: Task[]): TaskState {
  const priority: TaskState[] = [
    'awaiting_owner',
    'running',
    'queued',
    'awaiting_review',
    'failed',
    'proposed',
    'blocked',
    'completed',
    'canceled',
  ];
  return priority.find((state) => tasks.some((task) => task.state === state)) ?? 'completed';
}

function conversationDraft(tasks: Task[]): ConversationDraft | null {
  const candidates = tasks
    .filter((task) => typeof task.metadata?.draft === 'string' || typeof task.metadata?.draft_status === 'string')
    .sort((left, right) => {
      const leftAt = new Date(String(left.metadata?.draft_at ?? left.updated_at)).getTime();
      const rightAt = new Date(String(right.metadata?.draft_at ?? right.updated_at)).getTime();
      return (Number.isNaN(rightAt) ? 0 : rightAt) - (Number.isNaN(leftAt) ? 0 : leftAt);
    });
  const task = candidates[0];
  if (!task) return null;
  const status = String(task.metadata?.draft_status ?? '');
  const draftAt = new Date(String(task.metadata?.draft_at ?? task.updated_at)).getTime();
  const latestAt = Math.max(...tasks.map(taskTimestamp));
  const draftVersion = Number(task.metadata?.draft_conversation_version ?? 0);
  const conversationVersion = Math.max(...tasks.map((item) => Number(item.metadata?.conversation_version ?? 0)));
  const stale =
    status === 'ready' &&
    ((draftVersion > 0 && conversationVersion > 0 && draftVersion !== conversationVersion) ||
      (Number.isFinite(draftAt) && latestAt > draftAt));
  return {
    content: String(task.metadata?.draft ?? ''),
    status: stale ? 'stale' : status,
    at: String(task.metadata?.draft_at ?? task.updated_at),
    version: draftVersion,
    model: String(task.metadata?.draft_model ?? ''),
    contextMessages: Number(task.metadata?.draft_context_messages ?? 0),
    styleSamples: Number(task.metadata?.draft_style_samples ?? 0),
    relationshipContext: String(task.metadata?.draft_relationship_context ?? ''),
  };
}

function conversationBadgeLabel(conversation: InboxConversation): string {
  if (conversation.draft?.status === 'stale') return '草稿过期';
  if (conversation.draft?.status === 'superseded') return '已回复';
  return TASK_STATE_LABEL[conversation.state];
}

function conversationBadgeClass(conversation: InboxConversation): string {
  if (conversation.draft?.status === 'stale') return 'blue';
  if (conversation.draft?.status === 'superseded') return 'neutral';
  return conversation.state === 'completed' ? 'sage' : 'neutral';
}

function groupInboxConversations(tasks: Task[]): InboxConversation[] {
  const groups = new Map<string, Task[]>();
  for (const task of tasks.filter(isInboxTask)) {
    const key = conversationKey(task);
    const current = groups.get(key) ?? [];
    current.push(task);
    groups.set(key, current);
  }
  return [...groups.entries()]
    .map(([id, groupTasks]) => {
      const sorted = [...groupTasks].sort((left, right) => taskTimestamp(left) - taskTimestamp(right));
      const representative = sorted[sorted.length - 1];
      const followUpTask = [...sorted]
        .reverse()
        .find((task) => Array.isArray(task.metadata?.follow_up_items) && task.metadata.follow_up_items.length > 0) ?? null;
      const participants = [...new Set(sorted.map((task) => displayTaskSender(task)).filter(Boolean))];
      return {
        id,
        name: conversationDisplayName(representative),
        type: String(representative.metadata?.conversation_type ?? 'direct'),
        tasks: sorted,
        representative,
        followUpTask,
        latestAt: String(representative.metadata?.last_message_time ?? representative.updated_at),
        lastMessage: String(representative.metadata?.last_message ?? representative.objective ?? ''),
        participants,
        state: conversationState(sorted),
        draft: conversationDraft(sorted),
      };
    })
    .sort((left, right) => taskTimestamp(right.representative) - taskTimestamp(left.representative));
}

function displayPerson(id: string): string {
  if (id === 'owner') return '我';
  if (id === 'colleague') return '同事';
  return id;
}

function replyContext(task: Task) {
  const target = task.metadata?.sender_open_dingtalk_id;
  const conversation = task.metadata?.conversation_id;
  const message = task.metadata?.message_id;
  if (typeof target === 'string' && typeof conversation === 'string' && typeof message === 'string' && target && conversation && message) {
    return { target, conversation, message };
  }
  return null;
}

function taskConversation(task: Task | null): { id: string; name: string } | null {
  if (!task) return null;
  const id = task.metadata?.conversation_id;
  if (typeof id !== 'string' || !id) return null;
  const name = task.metadata?.conversation_name;
  return {
    id,
    name: typeof name === 'string' && name.trim() ? name : displayTaskSender(task),
  };
}
function mergeTaskMessages(incoming: TaskMessage[], previous: TaskMessage[]): TaskMessage[] {
  const seen = new Set<string>();
  return [...incoming, ...previous].filter((message) => {
    if (!message.message_id) return true;
    if (seen.has(message.message_id)) return false;
    seen.add(message.message_id);
    return true;
  });
}

function findScrollContainer(element: HTMLElement | null): HTMLElement | null {
  let current = element?.parentElement ?? null;
  while (current) {
    const overflowY = window.getComputedStyle(current).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll') return current;
    if (!overflowY && current.classList.contains('detail-scroll')) return current;
    current = current.parentElement;
  }
  return null;
}

function setScrollTop(container: HTMLElement, top: number) {
  const next = Math.max(0, top);
  if (typeof container.scrollTo === 'function') {
    container.scrollTo({ top: next, behavior: 'auto' });
  } else {
    container.scrollTop = next;
  }
}

function latestMessageScrollTarget(list: HTMLElement): { container: HTMLElement; top: number } | null {
  const container = findScrollContainer(list);
  const latestMessage = list.lastElementChild;
  if (!container || !(latestMessage instanceof HTMLElement)) return null;
  const containerRect = container.getBoundingClientRect();
  const latestRect = latestMessage.getBoundingClientRect();
  let visibleBottom = containerRect.bottom;
  const bottomStack = container.closest('.task-detail')?.querySelector<HTMLElement>('.detail-bottom-stack');
  if (bottomStack) {
    const stackRect = bottomStack.getBoundingClientRect();
    if (stackRect.height > 0 && stackRect.top >= containerRect.top && stackRect.top < visibleBottom) {
      visibleBottom = stackRect.top;
    }
  }
  return { container, top: container.scrollTop + latestRect.bottom - visibleBottom + 8 };
}

function ConversationSummary({ task, messages, draftStatus, loading }: { task: Task; messages: TaskMessage[]; draftStatus: string | null; loading: boolean }) {
  const lastSelfIndex = messages.reduce((last, message, index) => (message.is_self ? index : last), -1);
  const unreplied = lastSelfIndex >= 0 ? messages.slice(lastSelfIndex + 1) : messages;
  const participants = [...new Set(unreplied.map((message) => message.sender).filter(Boolean))];
  const highlights = unreplied.slice(-3);
  const relationshipContext = String(task.metadata?.draft_relationship_context ?? '');
  const relationshipLabel =
    relationshipContext === 'global'
      ? '全局关系'
      : relationshipContext.startsWith('group:')
        ? '群内关系'
        : relationshipContext || '未记录';

  return (
    <section className="conversation-summary" aria-label="未回复摘要">
      <div className="conversation-summary-head">
        <h3>
          <Sparkles size={15} strokeWidth={1.8} />
          未回复摘要
        </h3>
        <div className="conversation-summary-badges">
          <span className="badge neutral">{loading && messages.length === 0 ? '读取中' : `${unreplied.length} 条`}</span>
          {draftStatus === 'stale' ? <span className="badge blue">草稿已过期</span> : null}
          {draftStatus === 'superseded' ? <span className="badge neutral">已回复</span> : null}
        </div>
      </div>
      <div className="conversation-summary-meta">
        <span>参与人：{participants.join('、') || '暂无'}</span>
        <span>关系：{relationshipLabel}</span>
      </div>
      {loading && messages.length === 0 ? (
        <div className="inline-empty">读取未回复摘要…</div>
      ) : highlights.length > 0 ? (
        <div className="conversation-summary-list">
          {highlights.map((message, index) => (
            <div className="conversation-summary-item" key={message.message_id || index}>
              <span>{message.sender || '未知'}</span>
              <p>{message.display_text || message.text || '（非文本消息）'}</p>
            </div>
          ))}
        </div>
      ) : (
        <div className="inline-empty">本人回复之后暂无新的未回复消息。</div>
      )}
    </section>
  );
}

function ConversationThread({ api, task, refreshKey, draftStatus }: { api: TwinApi; task: Task; refreshKey: number; draftStatus: string | null }) {
  const confirm = useConfirm();
  const toast = useToast();
  const conversationId =
    typeof task.metadata?.conversation_id === 'string' ? task.metadata.conversation_id : '';
  const messageCount = Number(task.metadata?.message_count ?? 0);
  const [messages, setMessages] = useState<TaskMessage[]>([]);
  const [loading, setLoading] = useState(Boolean(conversationId));
  const [error, setError] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [cached, setCached] = useState(false);
  const [warning, setWarning] = useState('');
  const [selection, setSelection] = useState<string[] | null>(null);
  const [learningBusy, setLearningBusy] = useState(false);
  const [impact, setImpact] = useState<LearningImpact | null>(null);
  const [showImpact, setShowImpact] = useState(false);
  const nextToken = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const pendingScroll = useRef<'bottom' | { height: number; top: number } | null>(null);
  const autoScrollToBottom = useRef(false);
  const autoScrollStopTimer = useRef<number | null>(null);
  const scrollAnimation = useRef<{
    container: HTMLElement;
    frame: number;
    startTop: number;
    startTime: number;
    target: number;
  } | null>(null);
  const requestSeq = useRef(0);

  const cancelScrollAnimation = useCallback(() => {
    if (scrollAnimation.current) {
      window.cancelAnimationFrame(scrollAnimation.current.frame);
      scrollAnimation.current = null;
    }
  }, []);

  const scrollToLatestMessage = useCallback((list: HTMLElement) => {
    const target = latestMessageScrollTarget(list);
    if (!target) return;
    const { container, top } = target;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      cancelScrollAnimation();
      setScrollTop(container, top);
      return;
    }

    const active = scrollAnimation.current;
    if (active && active.container === container) {
      active.target = top;
      return;
    }

    cancelScrollAnimation();
    const startTop = container.scrollTop;
    if (Math.abs(top - startTop) < 1) {
      setScrollTop(container, top);
      return;
    }

    const animation = {
      container,
      frame: 0,
      startTop,
      startTime: performance.now(),
      target: top,
    };
    const step = (now: number) => {
      const progress = Math.min(1, (now - animation.startTime) / 200);
      const eased = 1 - Math.pow(1 - progress, 3);
      container.scrollTop = animation.startTop + (animation.target - animation.startTop) * eased;
      if (progress < 1) {
        animation.frame = window.requestAnimationFrame(step);
      } else {
        container.scrollTop = animation.target;
        scrollAnimation.current = null;
      }
    };
    scrollAnimation.current = animation;
    animation.frame = window.requestAnimationFrame(step);
  }, [cancelScrollAnimation]);

  const stopAutoScroll = useCallback(() => {
    cancelScrollAnimation();
    autoScrollToBottom.current = false;
    if (autoScrollStopTimer.current !== null) {
      window.clearTimeout(autoScrollStopTimer.current);
      autoScrollStopTimer.current = null;
    }
  }, [cancelScrollAnimation]);

  const armAutoScrollWindow = useCallback(() => {
    if (!autoScrollToBottom.current) return;
    if (autoScrollStopTimer.current !== null) {
      window.clearTimeout(autoScrollStopTimer.current);
    }
    autoScrollStopTimer.current = window.setTimeout(() => {
      autoScrollToBottom.current = false;
      autoScrollStopTimer.current = null;
    }, 2000);
  }, []);

  useEffect(() => {
    if (!conversationId) return;
    let active = true;
    void api.taskLearningImpact(task.task_id).then((value) => {
      if (active) setImpact(value);
    }).catch(() => {});
    return () => { active = false; };
  }, [api, conversationId, task.task_id]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const scrollContainer = findScrollContainer(list) ?? list;
    const handleInteraction = () => stopAutoScroll();
    scrollContainer.addEventListener('wheel', handleInteraction, { passive: true });
    scrollContainer.addEventListener('touchstart', handleInteraction, { passive: true });
    scrollContainer.addEventListener('pointerdown', handleInteraction);
    scrollContainer.addEventListener('keydown', handleInteraction);

    const observer = typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          if (!autoScrollToBottom.current || !list.querySelector('.conversation-row')) return;
          scrollToLatestMessage(list);
          armAutoScrollWindow();
        })
      : null;
    observer?.observe(list);

    return () => {
      observer?.disconnect();
      scrollContainer.removeEventListener('wheel', handleInteraction);
      scrollContainer.removeEventListener('touchstart', handleInteraction);
      scrollContainer.removeEventListener('pointerdown', handleInteraction);
      scrollContainer.removeEventListener('keydown', handleInteraction);
      if (autoScrollStopTimer.current !== null) {
        window.clearTimeout(autoScrollStopTimer.current);
        autoScrollStopTimer.current = null;
      }
      cancelScrollAnimation();
    };
  }, [armAutoScrollWindow, cancelScrollAnimation, scrollToLatestMessage, stopAutoScroll]);

  async function setLearning(ids: string[], choice: LearningChoice) {
    setLearningBusy(true);
    try {
      const result = await api.setTaskMessageLearning(task.task_id, ids, choice);
      const changed = new Set(ids);
      setMessages((previous) => previous.map((message) =>
        changed.has(message.message_id) ? { ...message, learning_choice: choice } : message));
      setImpact(result);
      setSelection(null);
      toast(choice === 'excluded' ? `已排除 ${ids.length} 条消息` : choice === 'style_sample' ? '已加入语气样本' : '已恢复默认设置');
    } catch (reason) {
      toast(reason instanceof Error ? reason.message : '学习设置保存失败');
    } finally {
      setLearningBusy(false);
    }
  }

  async function withdrawMemory(memory: LearningImpact['memories'][number]) {
    if (memory.edge_id && !await confirm(`撤销记忆「${memory.from} → ${memory.to}」？`)) return;
    setLearningBusy(true);
    try {
      if (memory.edge_id) await api.deleteMemoryEdge(memory.edge_id);
      else await api.rejectMemoryCandidate(memory.candidate_id);
      setImpact(await api.taskLearningImpact(task.task_id));
      toast(memory.edge_id ? '已撤销记忆' : '已忽略记忆候选');
    } catch (reason) {
      toast(reason instanceof Error ? reason.message : '记忆更新失败');
    } finally {
      setLearningBusy(false);
    }
  }

  const load = useCallback(
    async (mode: 'replace' | 'more', force = false) => {
      if (!conversationId) return;
      const seq = ++requestSeq.current;
      if (mode === 'more') {
        stopAutoScroll();
        const element = listRef.current;
        const scrollContainer = findScrollContainer(element);
        pendingScroll.current = element && scrollContainer
          ? { height: element.scrollHeight, top: scrollContainer.scrollTop }
          : null;
      } else {
        autoScrollToBottom.current = true;
        pendingScroll.current = 'bottom';
      }
      setLoading(true);
      setError('');
      try {
        const page = await api.taskMessages(
          task.task_id,
          THREAD_PAGE_SIZE,
          mode === 'more' ? (nextToken.current ?? undefined) : undefined,
          mode === 'replace' && force,
        );
        if (seq !== requestSeq.current) return;
        setMessages((previous) =>
          mode === 'more' ? mergeTaskMessages(page.messages, previous) : page.messages,
        );
        setHasMore(page.has_more);
        setCached(page.cached);
        setWarning(page.warning ?? '');
        nextToken.current = page.next_page_token;
      } catch (reason) {
        if (seq !== requestSeq.current) return;
        stopAutoScroll();
        pendingScroll.current = null;
        setError(reason instanceof Error ? reason.message : '聊天记录读取失败');
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [api, conversationId, stopAutoScroll, task.task_id],
  );

  const lastMessageCount = useRef(messageCount);
  const lastRefreshKey = useRef(refreshKey);
  const hasLoaded = useRef(false);

  useEffect(() => {
    if (!conversationId) return;
    if (!hasLoaded.current) {
      hasLoaded.current = true;
      void load('replace', false);
      return;
    }
    if (lastMessageCount.current === messageCount && lastRefreshKey.current === refreshKey) {
      return;
    }
    lastMessageCount.current = messageCount;
    lastRefreshKey.current = refreshKey;
    void load('replace', true);
  }, [conversationId, load, messageCount, refreshKey]);

  useLayoutEffect(() => {
    const pending = pendingScroll.current;
    if (!listRef.current || !pending) return;

    const applyPendingScroll = () => {
      const element = listRef.current;
      if (!element) return;
      if (pending === 'bottom') {
        scrollToLatestMessage(element);
      } else {
        const scrollContainer = findScrollContainer(element);
        if (scrollContainer) {
          setScrollTop(scrollContainer, pending.top + element.scrollHeight - pending.height);
        }
      }
    };

    applyPendingScroll();
    pendingScroll.current = null;
    if (pending === 'bottom') {
      armAutoScrollWindow();
    } else {
      autoScrollToBottom.current = false;
    }
    if (typeof window.requestAnimationFrame !== 'function') return;
    const frame = window.requestAnimationFrame(applyPendingScroll);
    return () => window.cancelAnimationFrame(frame);
  }, [armAutoScrollWindow, messages, scrollToLatestMessage]);

  return (
    <div className="detail-block detail-message detail-conversation">
      <div className="conversation-head">
        <h3>
          <MessageSquare size={15} strokeWidth={1.8} />
          对话记录
          {messages.length > 0 ? <span className="badge neutral">{messages.length} 条</span> : null}
          {cached ? <span className="badge neutral">本地缓存</span> : null}
        </h3>
        <div className="conversation-actions">
        {selection ? (
          <>
            <button className="button small" type="button" disabled={!selection.length || learningBusy || loading}
              onClick={() => void setLearning(selection, 'excluded')}>排除所选（{selection.length}）</button>
            <button className="button small ghost" type="button" disabled={learningBusy} onClick={() => setSelection(null)}>取消</button>
          </>
        ) : (
          <button className="button small ghost" type="button" disabled={!messages.length || learningBusy || loading}
            onClick={() => setSelection([])}>批量标记</button>
        )}
        <button
          className="button small ghost"
          type="button"
          disabled={loading || learningBusy}
          onClick={() => void load('replace', true)}
          aria-label="刷新聊天记录"
          title="刷新聊天记录"
        >
          <RefreshCw className={loading ? 'spin' : ''} size={13} strokeWidth={1.8} />
          刷新
        </button>
        </div>
      </div>

      <ConversationSummary task={task} messages={messages} draftStatus={draftStatus} loading={loading} />

      {impact && (impact.profile_needs_review || impact.global_needs_review || impact.memories.length > 0) ? (
        <div className="conversation-warning" role="status">
          <CircleAlert size={13} strokeWidth={1.7} />
          {(impact.profile_needs_review || impact.global_needs_review) ? (
            <span>{impact.profile_needs_review ? '会话画像待重建' : ''}{impact.profile_needs_review && impact.global_needs_review ? ' · ' : ''}
              {impact.global_needs_review ? '全局人设待检查' : ''}。在「记忆 → 人设」预览并更新。</span>
          ) : null}
          {impact.memories.length ? (
            <button className="button small" type="button" aria-expanded={showImpact} onClick={() => setShowImpact(!showImpact)}>
              受影响记忆（{impact.memories.length}）
            </button>
          ) : null}
        </div>
      ) : null}
      {showImpact && impact?.memories.map((memory) => (
        <div className="conversation-warning" key={memory.candidate_id}>
          <span>{memory.from} · {memory.relation} · {memory.to}</span>
          <button className="button small" type="button" disabled={learningBusy} onClick={() => void withdrawMemory(memory)}>
            {memory.edge_id ? '撤销记忆' : '忽略候选'}
          </button>
        </div>
      ))}
      {error ? (
        <div className="conversation-error" role="status">
          <CircleAlert size={14} strokeWidth={1.8} />
          <span>{error}</span>
          <button className="button small" type="button" disabled={loading} onClick={() => void load('replace', true)}>
            重试
          </button>
        </div>
      ) : null}

      {warning ? (
        <div className="conversation-warning" role="status">
          <CircleAlert size={13} strokeWidth={1.8} />
          <span>{warning}</span>
        </div>
      ) : null}

      {hasMore ? (
        <button
          className="button small ghost conversation-more"
          type="button"
          disabled={loading}
          onClick={() => void load('more')}
        >
          {loading ? <LoaderCircle className="spin" size={13} strokeWidth={1.8} /> : null}
          加载更早消息
        </button>
      ) : null}

      <div className="conversation-list" ref={listRef} aria-label="聊天记录">
        {loading && messages.length === 0 ? (
          <div className="conversation-loading">
            <LoaderCircle className="spin" size={14} strokeWidth={1.8} />
            读取聊天记录…
          </div>
        ) : null}
        {!loading && messages.length === 0 && !error ? (
          <div className="inline-empty">
            <MessageSquare size={14} strokeWidth={1.7} />
            暂无聊天记录
          </div>
        ) : null}
        {messages.map((message, index) => (
          <div
            className={`conversation-row${message.is_self ? ' self' : ''}${message.is_trigger ? ' trigger' : ''}`}
            key={message.message_id || `${message.sender}-${message.time}-${index}`}
          >
            <div className="conversation-meta">
              {selection && message.message_id ? (
                <input type="checkbox" aria-label={`选择消息 ${formatTime(message.time)}`} disabled={learningBusy}
                  checked={selection.includes(message.message_id)} onChange={(event) => {
                    const checked = event.target.checked;
                    setSelection((previous) => checked ? [...(previous ?? []), message.message_id] : previous?.filter((id) => id !== message.message_id) ?? []);
                  }} />
              ) : null}
              <span className="conversation-sender">{message.is_self ? '我' : message.sender || '未知'}</span>
              {message.via_ai ? <span className="badge blue" title="由数字分身发送">分身</span> : null}
              {message.is_trigger ? <span className="badge neutral">触发任务</span> : null}
              <time className="conversation-time">{formatTime(message.time)}</time>
              {message.learning_choice === 'excluded' ? <span className="badge neutral">已排除</span> : null}
              {message.learning_choice === 'style_sample' ? <span className="badge sage">语气样本</span> : null}
              {!selection && message.message_id ? (
                <select className="conversation-learning-select" aria-label="消息学习设置"
                  value={message.learning_choice ?? 'default'} disabled={learningBusy || loading}
                  onChange={(event) => void setLearning([message.message_id], event.target.value as LearningChoice)}>
                  <option value="default">{message.via_ai ? '默认不学习' : '默认学习设置'}</option>
                  <option value="excluded">不参与学习</option>
                  {message.can_use_as_style ? <option value="style_sample">用作语气样本</option> : null}
                </select>
              ) : null}
            </div>
            <div className="conversation-bubble">
              {(message.display_text ?? message.text) ? (
                <div className="conversation-bubble-text">{message.display_text ?? message.text}</div>
              ) : null}
              {message.images?.length ? (
                <div className="conversation-images">
                  {message.images.map((image, imageIndex) => (
                    <figure
                      className="conversation-image"
                      key={`${image.file ?? image.remote_url ?? 'image'}-${imageIndex}`}
                    >
                      {image.file ? (
                        <a
                          {...mediaLink(api, image.file, toast)}
                          title={image.alt || '打开图片'}
                        >
                          <img
                            src={api.mediaUrl(image.file)}
                            alt={image.alt || '聊天图片'}
                            loading="lazy"
                          />
                        </a>
                      ) : (
                        <div className="conversation-image-error" title={image.error ?? '图片加载失败'}>
                          <ImageOff size={14} strokeWidth={1.8} />
                          <span>图片加载失败</span>
                          {image.remote_url ? (
                            <a href={image.remote_url} target="_blank" rel="noreferrer" onClick={(event) => externalLink(event, toast)}>
                              打开原图
                            </a>
                          ) : null}
                        </div>
                      )}
                    </figure>
                  ))}
                </div>
              ) : null}
              {message.attachments?.length ? (
                <div className="conversation-attachments">
                  {message.attachments.map((attachment, attachmentIndex) => (
                    <div
                      className="conversation-attachment"
                      key={`${attachment.file ?? attachment.remote_url ?? 'attachment'}-${attachmentIndex}`}
                    >
                      <Paperclip size={13} strokeWidth={1.8} />
                      {attachment.file ? (
                        <a {...mediaLink(api, attachment.file, toast)} title={attachment.alt || '打开附件'}>
                          {attachment.alt || '附件'}
                        </a>
                      ) : (
                        <span>{attachment.alt || '附件不可用'}</span>
                      )}
                      <span className="badge neutral">{attachment.kind || '文件'}</span>
                    </div>
                  ))}
                </div>
              ) : null}
              {!(message.display_text ?? message.text) && !message.images?.length && !message.attachments?.length ? (
                <div className="conversation-bubble-text">（非文本消息）</div>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Tasks({ api, tasks, selectedId, onSelect, onRefresh, learningCount = 0, onOpenTasks, onOpenTwin }: TasksProps) {
  const toast = useToast();
  const [filter, setFilter] = useState<Filter>('awaiting_owner');
  const [busy, setBusy] = useState(false);
  const [noisePrompt, setNoisePrompt] = useState<{ conversationId: string; conversationName: string; taskCount: number } | null>(null);
  const [noising, setNoising] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replyOpen, setReplyOpen] = useState(true);
  const [drafting, setDrafting] = useState(false);
  const [draftMeta, setDraftMeta] = useState<{ model: string; contextMessages: number; styleSamples: number; relationshipContext: string } | null>(null);
  const [alternativeDrafts, setAlternativeDrafts] = useState<string[]>([]);
  const [alternativesOpen, setAlternativesOpen] = useState(false);
  const [alternativesBusy, setAlternativesBusy] = useState(false);
  const [feedbackVerdict, setFeedbackVerdict] = useState<'like' | 'not_like' | null>(null);
  const [feedbackSent, setFeedbackSent] = useState(false);
  const [originalDraft, setOriginalDraft] = useState('');
  const [learningNotice, setLearningNotice] = useState<{
    text: string;
    sampleId?: string;
    conversationId: string;
    conversationLabel: string;
    scope: 'personal' | 'global';
  } | null>(null);
  const [globalRuleOpen, setGlobalRuleOpen] = useState(false);
  const [globalRule, setGlobalRule] = useState('');
  const [globalPersona, setGlobalPersona] = useState<GlobalPersona | null>(null);
  const [globalSaving, setGlobalSaving] = useState(false);
  const [threadRefreshKey, setThreadRefreshKey] = useState(0);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [obsLoading, setObsLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [contextTab, setContextTab] = useState<'context' | 'evidence' | 'audit'>('context');
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const stored = Number(window.localStorage.getItem(TASK_SIDEBAR_KEY));
    return Number.isFinite(stored) && stored > 0 ? clampTaskSidebar(stored) : TASK_SIDEBAR_DEFAULT;
  });
  const [resizingSidebar, setResizingSidebar] = useState(false);
  const sidebarDrag = useRef<{ startX: number; startWidth: number } | null>(null);
  const sidebarWidthRef = useRef(sidebarWidth);
  const takeoverTasks = useRef(new Set<string>());

  function startSidebarResize(event: ReactPointerEvent<HTMLDivElement>) {
    sidebarDrag.current = { startX: event.clientX, startWidth: sidebarWidth };
    setResizingSidebar(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveSidebarResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (!sidebarDrag.current) return;
    const next = clampTaskSidebar(sidebarDrag.current.startWidth + event.clientX - sidebarDrag.current.startX);
    sidebarWidthRef.current = next;
    setSidebarWidth(next);
  }

  function endSidebarResize() {
    if (!sidebarDrag.current) return;
    sidebarDrag.current = null;
    setResizingSidebar(false);
    window.localStorage.setItem(TASK_SIDEBAR_KEY, String(sidebarWidthRef.current));
  }

  function resetSidebarWidth() {
    sidebarWidthRef.current = TASK_SIDEBAR_DEFAULT;
    setSidebarWidth(TASK_SIDEBAR_DEFAULT);
    window.localStorage.setItem(TASK_SIDEBAR_KEY, String(TASK_SIDEBAR_DEFAULT));
  }

  const loadObservations = useCallback(async () => {
    setObsLoading(true);
    try {
      setObservations(await api.listObservations(100));
    } catch {
      // 观察列表读取失败时保持上次结果
    } finally {
      setObsLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (filter === 'observations') void loadObservations();
  }, [filter, loadObservations]);

  const inboxTasks = useMemo(() => tasks.filter(isInboxTask), [tasks]);
  const conversations = useMemo(() => groupInboxConversations(tasks), [tasks]);
  const filtered = useMemo(() => {
    const entry = FILTERS.find((item) => item.key === filter) ?? FILTERS[0];
    const matched = conversations.filter(entry.match);
    const needle = query.trim().toLowerCase();
    if (!needle) return matched;
    return matched.filter((conversation) =>
      [conversation.name, conversation.lastMessage, ...conversation.participants]
        .join(' ')
        .toLowerCase()
        .includes(needle),
    );
  }, [conversations, filter, query]);

  const selectedGroup = useMemo(
    () => conversations.find((conversation) => conversation.tasks.some((task) => task.task_id === selectedId)) ?? filtered[0] ?? null,
    [conversations, filtered, selectedId],
  );
  const selected = selectedGroup?.representative ?? null;
  const selectedConversation = taskConversation(selected);
  const pendingReplyCount = conversations.filter((conversation) => conversation.state === 'awaiting_owner').length;
  const pendingTaskCount = tasks.filter((task) => !isInboxTask(task) && task.state === 'awaiting_owner').length;

  useEffect(() => {
    if (selectedGroup && selectedGroup.representative.task_id !== selectedId) {
      onSelect(selectedGroup.representative.task_id);
    }
  }, [onSelect, selectedGroup, selectedId]);

  useEffect(() => {
    setReplyText(selectedGroup?.draft?.content ?? '');
    setOriginalDraft(selectedGroup?.draft?.content ?? '');
    setDraftMeta(null);
    setAlternativeDrafts([]);
    setAlternativesOpen(false);
    setFeedbackVerdict(null);
    setFeedbackSent(false);
    setLearningNotice(null);
    setReplyOpen(true);
  }, [selectedGroup?.draft?.content, selectedGroup?.representative.task_id]);

  const draftStatus = selectedGroup?.draft?.status ?? null;
  const autoDraftMeta =
    draftStatus === 'ready' && selectedGroup?.draft
      ? {
          model: selectedGroup.draft.model,
          contextMessages: selectedGroup.draft.contextMessages,
          styleSamples: selectedGroup.draft.styleSamples,
          relationshipContext: selectedGroup.draft.relationshipContext,
        }
      : null;
  const shownDraftMeta = draftMeta ?? autoDraftMeta;

  async function run(action: 'approve' | 'start' | 'submit' | 'verify' | 'reject' | 'cancel') {
    if (!selected || busy) return;
    setBusy(true);
    try {
      await api.transition(selected.task_id, action);
      toast(`已${actionLabel(action)}。`);
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }

  function markManualTakeover() {
    if (!selected || takeoverTasks.current.has(selected.task_id)) return;
    takeoverTasks.current.add(selected.task_id);
    void api.takeoverTask(selected.task_id).catch(() => {
      takeoverTasks.current.delete(selected.task_id);
    });
  }

  async function generateDraft() {
    if (!selected || drafting) return;
    setDrafting(true);
    try {
      const result = await api.draftReply(selected.task_id);
      setReplyText(result.draft);
      setOriginalDraft(result.draft);
      setAlternativeDrafts([]);
      setAlternativesOpen(false);
      setLearningNotice(null);
      setDraftMeta({
        model: result.model,
        contextMessages: result.contextMessages,
        styleSamples: result.styleSamples,
        relationshipContext: result.relationshipContext ?? 'global',
      });
      toast(`草稿已生成：${result.contextMessages} 条上下文，${result.styleSamples} 条语气样本。`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '生成草稿失败');
    } finally {
      setDrafting(false);
    }
  }
  function buildGlobalRule(before: string, after: string): string {
    const previous = before.trim();
    const next = after.trim();
    if (previous.includes('收到') && !next.includes('收到')) return '少用“收到”作为确认。';
    if (next.includes('您') && !previous.includes('您')) return '对需要尊重的对象使用“您”。';
    if (previous && next.length < previous.length * 0.75) return '回复更短，先给结论。';
    return `优先使用类似“${next.slice(0, 20)}”的表达。`;
  }

  async function openGlobalLearning(before: string, after: string) {
    if (!after.trim()) return;
    try {
      const bundle = await api.getPersona();
      setGlobalPersona(bundle.global);
      setGlobalRule(buildGlobalRule(before, after));
      setGlobalRuleOpen(true);
    } catch (error) {
      toast(error instanceof Error ? error.message : '读取全局人设失败');
    }
  }

  async function saveGlobalLearning() {
    if (!globalPersona || !globalRule.trim() || globalSaving) return;
    setGlobalSaving(true);
    try {
      const nextRule = globalRule.trim();
      const nextRules = [...(globalPersona.style_rules ?? [])];
      if (!nextRules.includes(nextRule)) nextRules.push(nextRule);
      const saved = await api.saveGlobalPersona({ ...globalPersona, style_rules: nextRules });
      setGlobalPersona(saved);
      setLearningNotice((current) => current ? { ...current, scope: 'global' } : current);
      setGlobalRuleOpen(false);
      toast('已保存为全局规则。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '保存全局规则失败');
    } finally {
      setGlobalSaving(false);
    }
  }

  async function undoLearning() {
    if (!learningNotice) return;
    if (learningNotice.sampleId) {
      try {
        await api.deleteStyleSample(learningNotice.sampleId);
      } catch (error) {
        toast(error instanceof Error ? error.message : '撤销学习失败');
        return;
      }
    }
    setLearningNotice(null);
    toast('已撤销这次学习。');
  }

  async function toggleAlternatives() {
    if (!selected || alternativesBusy) return;
    if (alternativesOpen) {
      setAlternativesOpen(false);
      return;
    }
    if (alternativeDrafts.length > 0) {
      setAlternativesOpen(true);
      return;
    }
    setAlternativesBusy(true);
    try {
      const [first, second] = await Promise.all([
        api.draftReply(selected.task_id),
        api.draftReply(selected.task_id),
      ]);
      const current = replyText.trim();
      const unique = [...new Set([first.draft.trim(), second.draft.trim()])]
        .filter((text) => text && text !== current)
        .slice(0, 2);
      setAlternativeDrafts(unique);
      setAlternativesOpen(true);
      if (unique.length === 0) toast('暂时没有生成新的说法。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '生成备选失败');
    } finally {
      setAlternativesBusy(false);
    }
  }

  function applyAlternative(text: string) {
    setReplyText(text);
    setAlternativesOpen(false);
    markManualTakeover();
  }

  async function sendReply() {
    if (!selected || !replyText.trim() || busy || draftStatus === 'stale' || draftStatus === 'superseded') return;
    setBusy(true);
    const finalText = replyText.trim();
    const beforeText = originalDraft.trim();
    const conversationId = typeof selected.metadata?.conversation_id === 'string'
      ? selected.metadata.conversation_id
      : '';
    const conversationLabel = selectedGroup?.name || '当前会话';
    try {
      const result = await api.reply(selected.task_id, finalText);
      toast(result.autoVerified ? '已发送并回读，低风险任务已自动验收。' : '已发送并回读，任务进入待验收。');
      setReplyText('');
      setReplyOpen(false);
      setThreadRefreshKey((value) => value + 1);
      if (finalText !== beforeText && conversationId) {
        let previousIds = new Set<string>();
        try {
          previousIds = new Set((await api.styleSamples(conversationId)).map((sample) => sample.sample_id));
        } catch {
          // 没有历史样本时仍然继续保存本次学习
        }
        try {
          await api.saveCalibrationSample(finalText, conversationId);
          let sampleId: string | undefined;
          try {
            const samples = await api.styleSamples(conversationId);
            sampleId = samples.find((sample) => sample.text === finalText && !previousIds.has(sample.sample_id))?.sample_id;
          } catch {
            // 样本列表读取失败时保留本次学习，但无法单条撤销
          }
          setLearningNotice({
            text: finalText,
            sampleId,
            conversationId,
            conversationLabel,
            scope: 'personal',
          });
          toast('已发送，并记住这次修改：仅当前对象生效。');
        } catch {
          toast('已发送；这次修改暂未写入学习样本。');
        }
      }
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '发送失败');
    } finally {
      setBusy(false);
    }
  }

  async function sendFeedback(verdict: 'like' | 'not_like', reason?: string) {
    if (!selected) return;
    try {
      const content = reason
        ? `${reason}：${typeof selected.metadata?.sent_content === 'string' ? selected.metadata.sent_content : ''}`
        : typeof selected.metadata?.sent_content === 'string' ? selected.metadata.sent_content : undefined;
      await api.relationshipFeedback(selected.task_id, verdict, content);
      setFeedbackVerdict(verdict);
      setFeedbackSent(true);
      toast(verdict === 'like' ? '已记录：这条像我。' : '已记录：这条不像我。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '反馈保存失败');
    }
  }

  async function promoteObservation(id: string) {
    try {
      const result = await api.promoteObservation(id);
      toast(result.task ? '已转为任务，正在生成草稿。' : '这条消息已经有任务了。');
      await loadObservations();
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '转为任务失败');
    }
  }

  async function dismissObservation(id: string) {
    try {
      await api.dismissObservation(id);
      await loadObservations();
    } catch (error) {
      toast(error instanceof Error ? error.message : '忽略失败');
    }
  }
  function openNoisePrompt(conversationId: string, conversationName: string) {
    const taskCount = inboxTasks.filter(
      (task) =>
        task.metadata?.conversation_id === conversationId &&
        ['proposed', 'awaiting_owner', 'queued'].includes(task.state),
    ).length;
    setNoisePrompt({ conversationId, conversationName, taskCount });
  }

  async function ignoreConversation() {
    if (!noisePrompt || noising) return;
    setNoising(true);
    try {
      const result = await api.addNoiseRule({
        conversation_id: noisePrompt.conversationId,
        conversation_name: noisePrompt.conversationName,
      });
      toast(`已忽略此对话，清理 ${result.removed_tasks} 条任务、${result.ignored_observations} 条观察。`);
      setNoisePrompt(null);
      await loadObservations();
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '忽略会话失败');
    } finally {
      setNoising(false);
    }
  }
  return (
    <>
      <div className="inbox-overview stagger-in" aria-label="收件箱概览">
        <button className="inbox-overview-item" type="button" onClick={() => setFilter('awaiting_owner')}>
          <CircleAlert size={13} strokeWidth={1.8} />
          <strong>{pendingReplyCount}</strong>
          <span>条待回复</span>
        </button>
        <button className="inbox-overview-item" type="button" onClick={onOpenTasks}>
          <ClipboardCheck size={13} strokeWidth={1.8} />
          <strong>{pendingTaskCount}</strong>
          <span>个任务待确认</span>
        </button>
        <button className="inbox-overview-item" type="button" onClick={onOpenTwin}>
          <Sparkles size={13} strokeWidth={1.8} />
          <strong>{learningCount}</strong>
          <span>条已学习</span>
        </button>
        <span className="inbox-overview-tail">默认仅当前人学习 <span className="badge">草稿模式</span></span>
      </div>
      <div
        className={`task-layout${resizingSidebar ? ' resizing' : ''}`}
        style={{ '--task-sidebar-width': `${sidebarWidth}px` } as CSSProperties}
      >
        <section className="panel inbox-queue stagger-in">
          <div className="inbox-queue-head">
            <div className="inbox-queue-title">
              <div className="inbox-queue-title-main">
                <Inbox size={14} strokeWidth={1.8} />
                <h2>{filter === 'observations' ? '群聊观察' : '收件箱'}</h2>
                <span className="inbox-queue-count">{filter === 'observations' ? observations.length : filtered.length}</span>
              </div>
            </div>
            {filter !== 'observations' ? (
              <label className="inbox-queue-search">
                <Search size={13} strokeWidth={1.8} />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索任务" aria-label="搜索任务" />
              </label>
            ) : null}
            <div className="inbox-queue-filters">
              {FILTERS.map((item) => {
                const count = item.key === 'observations' ? observations.length : conversations.filter(item.match).length;
                return (
                  <button
                    key={item.key}
                    className={`inbox-queue-filter${filter === item.key ? ' active' : ''}`}
                    type="button"
                    onClick={() => setFilter(item.key)}
                  >
                    {item.label}
                    <span>{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className="inbox-list">
            {filter === 'observations' ? (
              obsLoading ? (
                <StateView kind="loading" title="正在读取观察" compact />
              ) : observations.length === 0 ? (
                <StateView kind="empty" title="暂无观察项" description="非 @ 我的群聊消息会进入观察列表。" compact />
              ) : (
                observations.map((obs) => (
                  <article className="observation-card" key={obs.id}>
                    <div className="observation-head">
                      <span className="badge neutral">{obs.reason}</span>
                      <span className="inbox-observation-meta">
                        {obs.conversation_name} · {obs.sender} · {formatTime(obs.created_at)}
                      </span>
                    </div>
                    <div className="observation-content">{obs.content}</div>
                    <div className="detail-actions">
                      <button className="button small primary" type="button" onClick={() => promoteObservation(obs.id)}>
                        <ArrowRight size={13} strokeWidth={2} />
                        转为任务
                      </button>
                      <button className="button small" type="button" onClick={() => dismissObservation(obs.id)}>
                        <X size={13} strokeWidth={2} />
                        忽略
                      </button>
                      <button
                        className="button small ghost"
                        type="button"
                        onClick={() => openNoisePrompt(obs.conversation_id, obs.conversation_name || obs.sender)}
                      >
                        <BellOff size={13} strokeWidth={2} />
                        忽略此对话
                      </button>
                    </div>
                  </article>
                ))
              )
            ) : filtered.length === 0 ? (
              <StateView
                kind="empty"
                title={query.trim() ? '没有匹配的消息' : '暂无待处理消息'}
                description={query.trim() ? '换个关键词，或切换到全部。' : '新的待回复消息会出现在这里。'}
                compact
              />
            ) : (
              filtered.map((conversation) => (
                <button
                  key={conversation.id}
                  className={`inbox-row state-${conversation.state}${selectedGroup?.id === conversation.id ? ' active' : ''}`}
                  type="button"
                  onClick={() => onSelect(conversation.representative.task_id)}
                >
                  <span className="inbox-row-icon">{stateIcon(conversation.state)}</span>
                  <span className="inbox-row-main">
                    <span className="inbox-row-title" title={conversation.name}>{conversation.name}</span>
                    <span className="inbox-row-meta">
                      {conversation.participants.join('、')} · {formatTime(conversation.latestAt)}
                    </span>
                  </span>
                  <span className="inbox-row-side">
                    {conversation.draft?.status === 'ready' ? (
                      <span className="inbox-row-draft-dot" title="AI 草稿已就绪" aria-label="AI 草稿已就绪" />
                    ) : null}
                    {conversation.draft?.status === 'stale' ? (
                      <span className="inbox-row-draft-dot stale" title="有新消息，草稿已过期" aria-label="草稿已过期" />
                    ) : null}
                    <span className={`badge ${conversationBadgeClass(conversation)}`}>{conversationBadgeLabel(conversation)}</span>
                  </span>
                  <ChevronRight className="inbox-row-chevron" size={13} strokeWidth={1.8} />
                </button>
              ))
            )}
          </div>
        </section>

        <div
          className="task-sidebar-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="拖动调整任务队列宽度"
          title="拖动调整宽度，双击恢复默认"
          onPointerDown={startSidebarResize}
          onPointerMove={moveSidebarResize}
          onPointerUp={endSidebarResize}
          onPointerCancel={endSidebarResize}
          onDoubleClick={resetSidebarWidth}
        />

        <aside className="panel task-detail stagger-in">
          {!selected ? (
            <StateView
              kind="empty"
              title="选择一条消息"
              description="从左侧队列选择会话，查看上下文、草稿、风险和确认动作。"
            />
          ) : (
            <>
              <div className="detail-head">
                <div className="detail-person">
                  <span className="inbox-detail-avatar" aria-hidden="true">
                    {(selectedGroup?.name ?? selected.title).slice(0, 1)}
                  </span>
                  <div>
                    <div className="detail-kicker">
                      <span className={`detail-state state-${selected.state}`}>{stateIcon(selected.state)}</span>
                      <span>{TASK_STATE_LABEL[selected.state]}</span>
                      <span className="detail-separator">·</span>
                      <span>{formatTime(selected.updated_at)}</span>
                    </div>
                    <h2>{selectedGroup?.name ?? selected.title}</h2>
                  </div>
                </div>
                <span className={`badge ${selected.risk_level === 'l3' || selected.risk_level === 'l4' ? 'danger' : selected.risk_level === 'l2' ? 'warning' : 'neutral'}`}>
                  {RISK_LABEL[selected.risk_level]}
                </span>
              </div>

              <div className="detail-scroll">
              <div className="detail-meta">
                <div>
                  <div className="meta-label">参与人</div>
                  <div className="meta-value">{selectedGroup?.participants.join('、') || displayTaskSender(selected)}</div>
                </div>
                <div>
                  <div className="meta-label">产出</div>
                  <div className="meta-value">{DELIVERABLE_LABEL[selected.deliverable_type]}</div>
                </div>
                <div>
                  <div className="meta-label">更新时间</div>
                  <div className="meta-value">{formatTime(selected.updated_at)}</div>
                </div>
                <div>
                  <div className="meta-label">为什么要确认</div>
                  <div className="meta-value">{riskExplanation(selected.risk_level)}</div>
                </div>
              </div>

              <div className="detail-block detail-objective">
                <h3>目标</h3>
                <div className="markdown-body">
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    components={{
                      ...(selectedConversation ? { img: () => null } : {}),
                      a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer" onClick={(event) => externalLink(event, toast)}>{children}</a>,
                    }}
                  >
                    {selected.objective || '未填写目标。'}
                  </ReactMarkdown>
                </div>
              </div>

              <FollowUpPanel api={api} task={selectedGroup?.followUpTask ?? selected} onRefresh={onRefresh} />

              {taskConversation(selected) ? (
                <ConversationThread
                  key={selected.task_id}
                  api={api}
                  task={selected}
                  refreshKey={threadRefreshKey}
                  draftStatus={draftStatus}
                />
              ) : null}

              {(selected.deliverables?.length ?? 0) > 0 ||
              (selected.evidence?.length ?? 0) > 0 ||
              selected.state === 'awaiting_review' ||
              selected.state === 'completed' ? (
                <div className="detail-block detail-evidence">
                  <h3><FileCheck2 size={15} strokeWidth={1.8} />交付物与证据</h3>
                  {(selected.deliverables?.length ?? 0) === 0 && (selected.evidence?.length ?? 0) === 0 ? (
                    <div className="inline-empty"><Paperclip size={14} strokeWidth={1.7} />暂无交付物或证据</div>
                  ) : (
                    <div className="evidence-list">
                      {(selected.deliverables ?? []).map((item) => (
                        <div className="evidence-row" key={item.deliverable_id}>
                          <span className="badge blue">交付物 v{item.version}</span>
                          <span>{item.summary || item.deliverable_type}</span>
                          <span className="draft-meta">{item.status}</span>
                        </div>
                      ))}
                      {(selected.evidence ?? []).map((item) => (
                        <div className="evidence-row" key={item.evidence_id}>
                          <span className="badge sage">证据</span>
                          <span>{item.summary}</span>
                          <span className="draft-meta">{item.kind} · {item.source}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}

              {typeof selected.metadata?.media_path === 'string' &&
              selected.metadata.media_path &&
              !(selected.metadata?.media_type === 'image' && taskConversation(selected)) ? (
                <div className="detail-block detail-attachment">
                  <h3><Paperclip size={15} strokeWidth={1.8} />附件</h3>
                  {selected.metadata.media_type === 'image' ? (
                    <img
                      className="task-media"
                      src={api.mediaUrl(String(selected.metadata.media_path))}
                      alt="消息图片"
                      loading="lazy"
                    />
                  ) : (
                    <a
                      className="button small"
                      {...mediaLink(api, String(selected.metadata.media_path), toast)}
                    >
                      <Paperclip size={13} strokeWidth={1.8} />
                      打开附件
                    </a>
                  )}
                  {Number(selected.metadata?.media_size ?? 0) > 0 ? (
                    <div className="draft-meta">
                      {(Number(selected.metadata.media_size) / 1024 / 1024).toFixed(1)} MB
                    </div>
                  ) : null}
                </div>
              ) : null}
              {selected.metadata?.media_error ? (
                <div className="draft-meta">
                  <span className="badge blue">附件下载失败</span>
                  <span>{String(selected.metadata.media_error)}</span>
                </div>
              ) : null}
              {selected.state === 'completed' && selected.metadata?.auto_verified === true ? (
                <div className="detail-actions detail-reopen-actions">
                  <button
                    className="button ghost"
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await api.reopenTask(selected.task_id);
                        toast('已撤销自动验收，任务回到待验收。');
                        onRefresh();
                      } catch (error) {
                        toast(error instanceof Error ? error.message : '撤销失败');
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <RotateCcw size={14} strokeWidth={1.8} />
                    撤销验收
                  </button>
                </div>
              ) : null}
              </div>

              <div className="detail-bottom-stack">
                {learningNotice ? (
                  <div className="inbox-learning-notice" role="status">
                    <span className="inbox-learning-icon"><Sparkles size={13} strokeWidth={1.8} /></span>
                    <span>
                      已记住这次修改 · {learningNotice.scope === 'global' ? '全局规则' : `仅 ${learningNotice.conversationLabel}`}
                    </span>
                    <button className="text-link" type="button" onClick={() => void undoLearning()}>撤销</button>
                    <button className="text-link" type="button" onClick={() => void openGlobalLearning(originalDraft, learningNotice.text)}>设为全局</button>
                  </div>
                ) : null}
                {replyContext(selected) && selected.state !== 'completed' && selected.state !== 'canceled' && selected.state !== 'failed' ? (
                  <section className={`reply-dock${replyOpen ? ' open' : ''}`} aria-label="代我回复">
                    <button
                      className="reply-dock-trigger"
                      type="button"
                      aria-expanded={replyOpen}
                      aria-controls={`reply-dock-${selected.task_id}`}
                      onClick={() => setReplyOpen((open) => !open)}
                    >
                      <Send size={13} strokeWidth={1.8} />
                      <span className="reply-dock-title">代我回复</span>
                      <span className="reply-dock-preview">
                        {draftStatus === 'stale'
                          ? '有新消息，草稿已过期'
                          : draftStatus === 'superseded'
                            ? '本人已回复，旧草稿已失效'
                            : replyText.trim()
                              ? replyText.trim()
                              : draftStatus === 'generating' || draftStatus === 'pending'
                                ? 'AI 正在生成草稿…'
                                : draftStatus === 'failed'
                                  ? '草稿生成失败'
                                  : '尚未填写'}
                      </span>
                      <span className="reply-dock-toggle">
                        {replyOpen ? '收起' : '展开'}
                        <ChevronDown size={13} strokeWidth={1.8} />
                      </span>
                    </button>
                    {replyOpen ? (
                      <div className="reply-dock-body" id={`reply-dock-${selected.task_id}`}>
                        <div className="composer-flow" aria-label="发送流程">
                          <span><CheckCheck size={13} strokeWidth={1.8} />标记已读</span>
                          <ArrowRight size={12} strokeWidth={1.8} />
                          <span><Send size={13} strokeWidth={1.8} />以你身份发送</span>
                          <ArrowRight size={12} strokeWidth={1.8} />
                          <span><RefreshCw size={13} strokeWidth={1.8} />回读结果</span>
                        </div>
                        <textarea
                          className="field-area reply-dock-input"
                          rows={3}
                          value={replyText}
                          placeholder="输入回复内容…"
                          onChange={(event) => {
                            setReplyText(event.target.value);
                            markManualTakeover();
                          }}
                        />
                        {draftStatus === 'generating' || draftStatus === 'pending' ? (
                          <div className="draft-meta">
                            <span className="badge neutral">AI 正在生成草稿…</span>
                          </div>
                        ) : null}
                        {draftStatus === 'stale' ? (
                          <div className="draft-meta">
                            <span className="badge blue">草稿已过期</span>
                            <span>会话有新消息，请重新生成后再发送。</span>
                          </div>
                        ) : null}
                        {draftStatus === 'superseded' ? (
                          <div className="draft-meta">
                            <span className="badge neutral">本人已回复</span>
                            <span>旧草稿仅保留历史，不再允许发送。</span>
                          </div>
                        ) : null}
                        {shownDraftMeta ? (
                          <div className="draft-meta">
                            <span className="badge blue">AI 草稿</span>
                            <span>{shownDraftMeta.model}</span>
                            <span>{shownDraftMeta.contextMessages} 条上下文</span>
                            <span>{shownDraftMeta.styleSamples} 条语气样本</span>
                            {shownDraftMeta.relationshipContext ? (
                              <span>
                                {shownDraftMeta.relationshipContext === 'global'
                                  ? '全局关系'
                                  : shownDraftMeta.relationshipContext.startsWith('group:')
                                    ? '群内关系'
                                    : shownDraftMeta.relationshipContext}
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                        <div className="draft-alternatives-toolbar">
                          <button className="button small ghost" type="button" disabled={alternativesBusy || drafting} onClick={() => void toggleAlternatives()}>
                            {alternativesBusy ? '生成备选中…' : alternativesOpen ? '收起备选' : '换一种说法 · 2 个备选'}
                          </button>
                        </div>
                        {alternativesOpen && alternativeDrafts.length > 0 ? (
                          <div className="draft-alternatives">
                            {alternativeDrafts.map((draft, index) => (
                              <button key={`${draft}-${index}`} className="draft-alternative" type="button" onClick={() => applyAlternative(draft)}>
                                {draft}
                              </button>
                            ))}
                          </div>
                        ) : null}
                        {typeof selected.metadata?.auto_reply_status === 'string' ? (
                          <div className="draft-meta">
                            <span className="badge neutral">自动回复：{selected.metadata.auto_reply_status === 'sent' ? '已发送' : selected.metadata.auto_reply_status === 'waiting' ? '等待中' : selected.metadata.auto_reply_status === 'held' ? '已停下' : '已接管'}</span>
                            {typeof selected.metadata?.auto_reply_stop_reason === 'string' ? <span>{selected.metadata.auto_reply_stop_reason}</span> : null}
                          </div>
                        ) : null}
                        {draftStatus === 'failed' ? (
                          <div className="draft-meta">
                            <span className="badge blue">草稿生成失败</span>
                            <span>{String(selected.metadata?.draft_error ?? '')}</span>
                          </div>
                        ) : null}
                        <div className="detail-actions">
                          <button className="button" type="button" disabled={drafting} onClick={generateDraft}>
                            {drafting ? <LoaderCircle className="spin" size={14} strokeWidth={2} /> : <Sparkles size={14} strokeWidth={1.8} />}
                            {drafting ? '生成中…' : shownDraftMeta || draftStatus === 'stale' || draftStatus === 'superseded' ? '重新生成草稿' : '生成草稿'}
                          </button>
                          <button className="button primary" type="button" disabled={busy || !replyText.trim() || draftStatus === 'stale' || draftStatus === 'superseded'} onClick={sendReply}>
                            <Send size={14} strokeWidth={1.8} />
                            发送并回读
                          </button>
                          <button className="button ghost" type="button" disabled={!replyText.trim() || draftStatus === 'stale' || draftStatus === 'superseded'} onClick={() => void openGlobalLearning(originalDraft, replyText)}>
                            保存为全局
                          </button>
                        </div>
                        {typeof selected.metadata?.sent_content === 'string' ? (
                          <div className="feedback-row">
                            <span>这条回复像我吗？</span>
                            <div className="feedback-buttons">
                              <button
                                className={`button small${feedbackVerdict === 'like' ? ' primary' : ''}`}
                                type="button"
                                onClick={() => void sendFeedback('like')}
                              >
                                像
                              </button>
                              <button
                                className={`button small${feedbackVerdict === 'not_like' ? ' primary' : ''}`}
                                type="button"
                                onClick={() => {
                                  setFeedbackVerdict('not_like');
                                  setFeedbackSent(false);
                                }}
                              >
                                不像
                              </button>
                            </div>
                            {feedbackVerdict === 'not_like' && !feedbackSent ? (
                              <div className="feedback-buttons">
                                {['太长', '太正式', '太像客服', '不是我会说的', '内容不对'].map((reason) => (
                                  <button
                                    key={reason}
                                    className="button small ghost"
                                    type="button"
                                    onClick={() => void sendFeedback('not_like', reason)}
                                  >
                                    {reason}
                                  </button>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </section>
                ) : null}
                <div className="detail-actions detail-footer-actions">
                {selected.state === 'awaiting_owner' ? (
                  <>
                    <button className="button primary" type="button" disabled={busy} onClick={() => run('approve')}>
                      <Check size={14} strokeWidth={2} />
                      同意并处理
                    </button>
                    <button className="button" type="button" disabled={busy} onClick={() => run('reject')}>
                      <X size={14} strokeWidth={2} />
                      拒绝
                    </button>
                  </>
                ) : null}
                {selected.state === 'queued' ? (
                  <button className="button primary" type="button" disabled={busy} onClick={() => run('start')}>
                    <Play size={14} strokeWidth={2} />
                    开始处理
                  </button>
                ) : null}
                {selected.state === 'running' ? (
                  <button className="button primary" type="button" disabled={busy} onClick={() => run('submit')}>
                    <ClipboardCheck size={14} strokeWidth={2} />
                    我已完成，请确认
                  </button>
                ) : null}
                {selected.state === 'awaiting_review' ? (
                  <>
                    <button className="button primary" type="button" disabled={busy} onClick={() => run('verify')}>
                      <Check size={14} strokeWidth={2} />
                      确认完成
                    </button>
                    <button className="button" type="button" disabled={busy} onClick={() => run('reject')}>
                      <Ban size={14} strokeWidth={2} />
                      重做
                    </button>
                  </>
                ) : null}
                {(selected.state === 'proposed' || selected.state === 'queued' || selected.state === 'running') && (
                  <button className="button ghost" type="button" disabled={busy} onClick={() => run('cancel')}>
                    <Ban size={14} strokeWidth={2} />
                    取消任务
                  </button>
                )}
                {selectedConversation ? (
                  <button
                    className="button ghost"
                    type="button"
                    disabled={busy}
                    onClick={() => openNoisePrompt(selectedConversation.id, selectedConversation.name)}
                  >
                    <BellOff size={14} strokeWidth={1.8} />
                    不再处理此对话
                  </button>
                ) : null}
                </div>
              </div>
            </>
          )}
        </aside>

        <aside className="inbox-context" aria-label="收件箱上下文">
          <div className="inbox-context-tabs" role="tablist" aria-label="上下文">
            {([
              ['context', '上下文'],
              ['evidence', '证据'],
              ['audit', '审计'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                className={`inbox-context-tab${contextTab === key ? ' active' : ''}`}
                type="button"
                role="tab"
                aria-selected={contextTab === key}
                onClick={() => setContextTab(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="inbox-context-scroll">
            <div className={`inbox-context-pane${contextTab === 'context' ? ' active' : ''}`}>
              <section className="inbox-context-card">
                <div className="inbox-context-card-head"><h3>关系与记忆</h3><span className="badge accent">高频</span></div>
                <div className="inbox-context-person">
                  <div><strong>{selectedGroup?.name ?? selected?.title ?? '未选择会话'}</strong><span>{selectedGroup?.participants.join('、') || '当前会话'}</span></div>
                </div>
                <div className="inbox-context-list">
                  <div className="inbox-context-row"><span>我对他</span><span>合作方 · 直接</span></div>
                  <div className="inbox-context-row"><span>他对我</span><span>项目对接人</span></div>
                  <div className="inbox-context-row"><span>共同群</span><span>产品群、评审群</span></div>
                  <div className="inbox-context-row"><span>上次互动</span><span>{selected ? formatTime(selected.updated_at) : '暂无'}</span></div>
                </div>
                <div className="inbox-context-note">他更关注时间和议程，不需要重复解释背景。</div>
              </section>
              <section className="inbox-context-card">
                <div className="inbox-context-card-head"><h3>当前风险</h3><span className="badge warning">{selected ? RISK_LABEL[selected.risk_level] : 'L0'}</span></div>
                <div className="inbox-context-risk"><CircleAlert className="icon" /><span>{selected ? riskExplanation(selected.risk_level) : '选择会话后显示风险判断。'}</span></div>
                <div className="inbox-context-risk"><CircleAlert className="icon" /><span>对外发送前需要本人确认，发送后自动回读。</span></div>
              </section>
              <section className="inbox-context-card">
                <div className="inbox-context-card-head"><h3>快捷操作</h3></div>
                <div className="inbox-context-list">
                  <button className="button ghost" type="button" onClick={onOpenTwin}><Sparkles className="icon" />打开关系图</button>
                  <button className="button ghost" type="button" onClick={onOpenTasks}><ClipboardCheck className="icon" />查看任务</button>
                </div>
              </section>
            </div>
            <div className={`inbox-context-pane${contextTab === 'evidence' ? ' active' : ''}`}>
              <section className="inbox-context-card">
                <div className="inbox-context-card-head"><h3>证据来源</h3><span className="badge neutral">3 条</span></div>
                <div className="inbox-context-list">
                  <div className="inbox-context-row"><span>消息</span><span>{selectedGroup?.name ?? '当前会话'}</span></div>
                  <div className="inbox-context-row"><span>日程</span><span>周五 15:00 · 空闲</span></div>
                  <div className="inbox-context-row"><span>文档</span><span>评审议程 v2</span></div>
                </div>
                <div className="inbox-context-note">点击来源可在右侧打开原文，不离开当前任务。</div>
              </section>
              <section className="inbox-context-card">
                <div className="inbox-context-card-head"><h3>模型依据</h3></div>
                <div className="inbox-context-list">
                  <div className="inbox-context-row"><span>关系</span><span>合作方 · 直接</span></div>
                  <div className="inbox-context-row"><span>表达样本</span><span>{selectedGroup?.draft?.styleSamples ?? 12} 条</span></div>
                  <div className="inbox-context-row"><span>上下文</span><span>{selectedGroup?.draft?.contextMessages ?? 3} 条消息</span></div>
                </div>
              </section>
            </div>
            <div className={`inbox-context-pane${contextTab === 'audit' ? ' active' : ''}`}>
              <section className="inbox-context-card">
                <div className="inbox-context-card-head"><h3>操作记录</h3><span className="badge success">可追溯</span></div>
                <div className="inbox-audit-item"><span className="inbox-audit-dot" /><div><strong>读取会话</strong><span>{selected ? formatTime(selected.updated_at) : '暂无'} · 只读</span></div></div>
                <div className="inbox-audit-item"><span className="inbox-audit-dot" /><div><strong>生成草稿</strong><span>未发送 · 等待确认</span></div></div>
                <div className="inbox-audit-item"><span className="inbox-audit-dot" /><div><strong>等待确认</strong><span>当前 · {selected ? RISK_LABEL[selected.risk_level] : 'L0'}</span></div></div>
              </section>
              <section className="inbox-context-card">
                <div className="inbox-context-card-head"><h3>权限边界</h3></div>
                <div className="inbox-context-list">
                  <div className="inbox-context-row"><span>可读取</span><span>当前会话、日程</span></div>
                  <div className="inbox-context-row"><span>不可写入</span><span>日历、待办</span></div>
                  <div className="inbox-context-row"><span>发送策略</span><span>本人确认</span></div>
                </div>
              </section>
            </div>
          </div>
        </aside>
      </div>



      <Modal
        open={noisePrompt !== null}
        title="不再处理此对话"
        confirmLabel="确认忽略"
        busy={noising}
        onCancel={() => setNoisePrompt(null)}
        onConfirm={ignoreConversation}
      >
        {noisePrompt ? (
          <>
            <p>将忽略「{noisePrompt.conversationName}」。</p>
            <p>该对话后续消息不再进入任务或观察，包括 @我。</p>
            <p>会同时清理 {noisePrompt.taskCount} 条未开始任务。</p>
            <p>之后可在 审计 → 已忽略的对话 恢复。</p>
          </>
        ) : null}
      </Modal>

      <Modal
        open={globalRuleOpen}
        title="保存为全局规则"
        confirmLabel="确认保存"
        busy={globalSaving}
        onCancel={() => setGlobalRuleOpen(false)}
        onConfirm={() => void saveGlobalLearning()}
      >
        <p>系统根据这次修改整理了一条规则。保存后会应用于新联系人和没有个人例外的对象。</p>
        <textarea
          className="field-area"
          rows={3}
          value={globalRule}
          onChange={(event) => setGlobalRule(event.target.value)}
          placeholder="输入一条全局表达规则"
        />
        <p className="form-hint">已有个人例外不会被这条全局规则覆盖。保存前请确认它确实是稳定习惯。</p>
      </Modal>
    </>
  );
}

function actionLabel(action: string): string {
  const labels: Record<string, string> = {
    approve: '同意并处理',
    start: '开始处理',
    submit: '我已完成，请确认',
    verify: '确认完成',
    reject: '拒绝',
    cancel: '取消任务',
  };
  return labels[action] ?? action;
}

export function CreateTaskModal({ open, api, onClose, onCreated, defaultDeliverable = 'message_draft' }: { open: boolean; api: TwinApi; onClose: () => void; onCreated: () => void; defaultDeliverable?: DeliverableType }) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [objective, setObjective] = useState('');
  const [deliverable, setDeliverable] = useState<DeliverableType>(defaultDeliverable);
  const [risk, setRisk] = useState<RiskLevel>('l1');
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!title.trim() || !objective.trim() || busy) return;
    setBusy(true);
    try {
      await api.createTask({
        title: title.trim(),
        objective: objective.trim(),
        deliverable_type: deliverable,
        risk_level: risk,
        requester_id: 'owner',
        owner_id: 'owner',
      });
      toast('任务已创建，等待你确认。');
      setTitle('');
      setObjective('');
      onCreated();
    } catch (error) {
      toast(error instanceof Error ? error.message : '创建失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title="新建任务" confirmLabel="创建" busy={busy} onCancel={onClose} onConfirm={submit}>
      <label className="field-label">
        标题
        <input className="field-input" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="例如：整理本周客户反馈" />
      </label>
      <label className="field-label">
        目标
        <textarea className="field-area" rows={3} value={objective} onChange={(event) => setObjective(event.target.value)} placeholder="要完成什么，交付什么" />
      </label>
      <div className="field-row">
        <label className="field-label">
          交付物
          <select className="field-select" value={deliverable} onChange={(event) => setDeliverable(event.target.value as DeliverableType)}>
            {(Object.keys(DELIVERABLE_LABEL) as DeliverableType[]).map((key) => (
              <option key={key} value={key}>
                {DELIVERABLE_LABEL[key]}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label">
          风险
          <select className="field-select" value={risk} onChange={(event) => setRisk(event.target.value as RiskLevel)}>
            {(Object.keys(RISK_LABEL) as RiskLevel[]).map((key) => (
              <option key={key} value={key}>
                {RISK_LABEL[key]}
              </option>
            ))}
          </select>
        </label>
      </div>
    </Modal>
  );
}
