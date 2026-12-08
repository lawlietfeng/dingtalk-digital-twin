import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { Ban, Check, ClipboardCheck, Play, Plus, Search, ShieldCheck, Sparkles, X } from 'lucide-react';
import type { TwinApi } from '../lib/api';
import type { Task, TaskState } from '../lib/types';
import { TASK_STATE_LABEL } from '../lib/types';
import { TaskPlanPanel } from './TaskPlanPanel';
import { CreateTaskModal } from './Tasks';
import { Modal } from '../components/Modal';
import { StateView } from '../components/ui/StateView';
import { useToast } from '../hooks/toastContext';

interface TaskCenterProps {
  api: TwinApi;
  tasks: Task[];
  selectedId: string | null;
  onSelect: (taskId: string) => void;
  onRefresh: () => void;
}

type FormalFilter = 'all' | TaskState;

const TASK_SIDEBAR_KEY = 'lawliet-task-sidebar-width';
const TASK_SIDEBAR_DEFAULT = 300;
const TASK_SIDEBAR_MIN = 240;
const TASK_SIDEBAR_MAX = 400;

function clampTaskSidebar(value: number): number {
  return Math.min(TASK_SIDEBAR_MAX, Math.max(TASK_SIDEBAR_MIN, Math.round(value)));
}

const FILTERS: Array<{ key: FormalFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'awaiting_owner', label: '待确认' },
  { key: 'queued', label: '待执行' },
  { key: 'running', label: '执行中' },
  { key: 'awaiting_review', label: '待验收' },
  { key: 'completed', label: '已完成' },
  { key: 'failed', label: '失败' },
  { key: 'canceled', label: '已取消' },
];

function isFormalTask(task: Task): boolean {
  const kind = task.metadata?.kind;
  return task.deliverable_type !== 'message_draft' && kind !== 'system_notification' && kind !== 'follow_up';
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function sourceLabel(task: Task): string {
  const sender = task.metadata?.sender;
  const conversation = task.metadata?.conversation_name;
  if (typeof sender === 'string' && sender.trim()) return sender;
  if (typeof conversation === 'string' && conversation.trim()) return conversation;
  return task.requester_id;
}

export function TaskCenter({ api, tasks, selectedId, onSelect, onRefresh }: TaskCenterProps) {
  const toast = useToast();
  const [filter, setFilter] = useState<FormalFilter>('all');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [executePrompt, setExecutePrompt] = useState('');
  const [sandbox, setSandbox] = useState<'read_only' | 'workspace_write' | 'danger_full_access'>('workspace_write');
  const [dangerOpen, setDangerOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const stored = Number(window.localStorage.getItem(TASK_SIDEBAR_KEY));
    return Number.isFinite(stored) && stored > 0 ? clampTaskSidebar(stored) : TASK_SIDEBAR_DEFAULT;
  });
  const [resizingSidebar, setResizingSidebar] = useState(false);
  const sidebarDrag = useRef<{ startX: number; startWidth: number } | null>(null);
  const sidebarWidthRef = useRef(sidebarWidth);

  const formalTasks = useMemo(() => tasks.filter(isFormalTask), [tasks]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return formalTasks.filter((task) => {
      if (filter !== 'all' && task.state !== filter) return false;
      return !needle || `${task.title} ${task.objective} ${sourceLabel(task)}`.toLowerCase().includes(needle);
    });
  }, [filter, formalTasks, query]);
  const selected = useMemo(
    () => formalTasks.find((task) => task.task_id === selectedId) ?? filtered[0] ?? null,
    [filtered, formalTasks, selectedId],
  );

  useEffect(() => {
    if (!selectedId && filtered[0]) onSelect(filtered[0].task_id);
  }, [filtered, onSelect, selectedId]);

  useEffect(() => {
    setExecutePrompt(selected?.objective ?? '');
    setShowAdvanced(false);
  }, [selected?.task_id, selected?.objective]);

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

  async function run(action: 'approve' | 'start' | 'submit' | 'verify' | 'reject' | 'cancel') {
    if (!selected || busy) return;
    setBusy(true);
    try {
      await api.transition(selected.task_id, action);
      toast('任务状态已更新。');
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }

  async function execute() {
    if (!selected || !executePrompt.trim() || busy) return;
    setBusy(true);
    try {
      await api.execute(selected.task_id, executePrompt.trim(), sandbox);
      toast('Agent 已开始执行，完成后进入待验收。');
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '执行失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className={`task-layout${resizingSidebar ? ' resizing' : ''}`} style={{ '--task-sidebar-width': `${sidebarWidth}px` } as CSSProperties}>
        <section className="panel formal-task-queue stagger-in">
          <div className="formal-task-queue-head">
            <div className="formal-task-queue-title">
              <div className="formal-task-queue-title-main">
                <ShieldCheck size={14} strokeWidth={1.8} />
                <h2>任务</h2>
                <span className="formal-task-queue-count">{filtered.length}</span>
              </div>
              <button className="icon-btn task-queue-add" type="button" title="新建任务" aria-label="新建任务" onClick={() => setCreateOpen(true)}>
                <Plus size={15} strokeWidth={1.9} />
              </button>
            </div>
            <label className="formal-task-queue-search">
              <Search size={13} strokeWidth={1.8} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索任务" aria-label="搜索任务" />
            </label>
            <div className="formal-task-queue-filters">
              {FILTERS.map((item) => (
                <button
                  key={item.key}
                  className={`formal-task-queue-filter${filter === item.key ? ' active' : ''}`}
                  type="button"
                  onClick={() => setFilter(item.key)}
                >
                  {item.label}
                  <span>{item.key === 'all' ? formalTasks.length : formalTasks.filter((task) => task.state === item.key).length}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="formal-task-list">
            {filtered.length === 0 ? (
              <StateView
                kind="empty"
                title={query.trim() ? '没有匹配的任务' : '暂无正式任务'}
                description={query.trim() ? '换个关键词，或切换到全部。' : '需要执行的任务会出现在这里。'}
                compact
              />
            ) : filtered.map((task) => (
              <button
                key={task.task_id}
                className={`formal-task-row state-${task.state}${selected?.task_id === task.task_id ? ' active' : ''}`}
                type="button"
                onClick={() => onSelect(task.task_id)}
              >
                <span className="formal-task-row-main">
                  <span className="formal-task-row-title" title={task.title}>{task.title}</span>
                  <span className="formal-task-row-meta">{sourceLabel(task)} · {formatTime(task.updated_at)}</span>
                </span>
                <span className={`badge ${task.state === 'completed' ? 'sage' : 'neutral'}`}>{TASK_STATE_LABEL[task.state]}</span>
              </button>
            ))}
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
              title="选择一项任务"
              description="从左侧队列选择任务，查看目标、计划、证据和审批动作。"
            />
          ) : (
            <>
              <div className="detail-head">
                <div className="detail-person">
                  <span className="inbox-detail-avatar" aria-hidden="true">{selected.title.slice(0, 1)}</span>
                  <div>
                    <div className="detail-kicker">
                      <span className={`detail-state state-${selected.state}`}>{TASK_STATE_LABEL[selected.state]}</span>
                      <span className="detail-separator">·</span>
                      <span>{formatTime(selected.updated_at)}</span>
                    </div>
                    <h2>{selected.title}</h2>
                  </div>
                </div>
                <div className="detail-head-actions">
                  <span className={`badge ${selected.risk_level === 'l3' || selected.risk_level === 'l4' ? 'danger' : selected.risk_level === 'l2' ? 'warning' : 'neutral'}`}>
                    {selected.risk_level.toUpperCase()}
                  </span>
                  <button className="button" type="button" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(true)}>
                    <ShieldCheck size={14} strokeWidth={1.8} /> 证据与权限
                  </button>
                </div>
              </div>
              <div className="detail-scroll">
                <div className="detail-meta">
                  <div><div className="meta-label">来源</div><div className="meta-value">{sourceLabel(selected)}</div></div>
                  <div><div className="meta-label">类型</div><div className="meta-value">{selected.deliverable_type}</div></div>
                  <div><div className="meta-label">风险</div><div className="meta-value">{selected.risk_level.toUpperCase()}</div></div>
                  <div><div className="meta-label">更新时间</div><div className="meta-value">{formatTime(selected.updated_at)}</div></div>
                </div>
                <div className="detail-block detail-objective">
                  <h3>目标</h3>
                  <div className="markdown-body">{selected.objective || '未填写目标。'}</div>
                </div>
                <div className="detail-block task-decision-summary">
                  <h3><Sparkles size={14} strokeWidth={1.8} /> 分身建议</h3>
                  <p>先确认目标、边界和执行方式；实际工具、步骤、参数和证据默认收起。</p>
                  <button className="text-link" type="button" onClick={() => setShowAdvanced((value) => !value)}>
                    {showAdvanced ? '收起工具、步骤和证据' : '查看工具、步骤和证据'}
                  </button>
                </div>
                {showAdvanced ? (
                  <>
                    <TaskPlanPanel api={api} task={selected} allTasks={formalTasks} onRefresh={onRefresh} />
                    {selected.state !== 'completed' && selected.state !== 'canceled' ? (
                      <div className="detail-block detail-agent-block">
                        <h3><Play size={15} strokeWidth={1.8} /> 交给 Agent 执行</h3>
                        <textarea className="field-area" rows={4} value={executePrompt} onChange={(event) => setExecutePrompt(event.target.value)} />
                        <div className="field-row">
                          <label className="field-label">
                            沙箱
                            <select
                              className="field-select"
                              value={sandbox}
                              onChange={(event) => {
                                const value = event.target.value as typeof sandbox;
                                if (value === 'danger_full_access') setDangerOpen(true);
                                else setSandbox(value);
                              }}
                            >
                              <option value="read_only">只读</option>
                              <option value="workspace_write">隔离工作区</option>
                              <option value="danger_full_access">完全访问（高级）</option>
                            </select>
                          </label>
                        </div>
                        <div className="detail-actions">
                          <button className="button primary" type="button" disabled={busy || !executePrompt.trim()} onClick={() => void execute()}>
                            <Play size={14} strokeWidth={2} /> 开始执行
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
              <div className="detail-bottom-stack">
                <div className="detail-actions detail-footer-actions">
                  {selected.state === 'awaiting_owner' ? (
                    <>
                      <button className="button primary" type="button" disabled={busy} onClick={() => void run('approve')}><Check size={14} /> 同意并准备</button>
                      <button className="button" type="button" disabled={busy} onClick={() => void run('reject')}><X size={14} /> 拒绝</button>
                    </>
                  ) : null}
                  {selected.state === 'queued' ? (
                    <button className="button primary" type="button" disabled={busy} onClick={() => void run('start')}><Play size={14} /> 开始处理</button>
                  ) : null}
                  {selected.state === 'running' ? (
                    <button className="button primary" type="button" disabled={busy} onClick={() => void run('submit')}><ClipboardCheck size={14} /> 我已完成，请确认</button>
                  ) : null}
                  {selected.state === 'awaiting_review' ? (
                    <>
                      <button className="button primary" type="button" disabled={busy} onClick={() => void run('verify')}><Check size={14} /> 确认完成</button>
                      <button className="button" type="button" disabled={busy} onClick={() => void run('reject')}><Ban size={14} /> 重做</button>
                    </>
                  ) : null}
                  {(selected.state === 'proposed' || selected.state === 'queued' || selected.state === 'running') ? (
                    <button className="button ghost" type="button" disabled={busy} onClick={() => void run('cancel')}><Ban size={14} /> 取消任务</button>
                  ) : null}
                </div>
              </div>

              <div className={`task-drawer-backdrop${drawerOpen ? ' open' : ''}`} onClick={() => setDrawerOpen(false)} />
              <aside className={`task-drawer${drawerOpen ? ' open' : ''}`} aria-label="任务证据与权限">
                <div className="task-drawer-head">
                  <div><div className="eyebrow">任务上下文</div><h2>证据与权限</h2></div>
                  <button className="icon-btn" type="button" aria-label="关闭" onClick={() => setDrawerOpen(false)}>
                    <X size={15} strokeWidth={1.8} />
                  </button>
                </div>
                <div className="task-drawer-scroll">
                  <section className="inbox-context-card">
                    <div className="inbox-context-card-head"><h3>权限边界</h3><span className="badge success">最小权限</span></div>
                    <div className="inbox-context-list">
                      <div className="inbox-context-row"><span>允许</span><span>读取日程、发送消息</span></div>
                      <div className="inbox-context-row"><span>禁止</span><span>修改日历、写入待办</span></div>
                      <div className="inbox-context-row"><span>失败策略</span><span>停止并通知</span></div>
                    </div>
                  </section>
                  <section className="inbox-context-card">
                    <div className="inbox-context-card-head"><h3>证据来源</h3><span className="badge neutral">3 条</span></div>
                    <div className="inbox-context-list">
                      <div className="inbox-context-row"><span>消息</span><span>{sourceLabel(selected)}</span></div>
                      <div className="inbox-context-row"><span>目标</span><span>{selected.objective || '未填写'}</span></div>
                      <div className="inbox-context-row"><span>更新时间</span><span>{formatTime(selected.updated_at)}</span></div>
                    </div>
                  </section>
                  <section className="inbox-context-card">
                    <div className="inbox-context-card-head"><h3>审计</h3><span className="badge success">可追溯</span></div>
                    <div className="inbox-audit-item"><span className="inbox-audit-dot" /><div><strong>读取任务</strong><span>{formatTime(selected.updated_at)} · 只读</span></div></div>
                    <div className="inbox-audit-item"><span className="inbox-audit-dot" /><div><strong>生成计划</strong><span>未执行 · 等待确认</span></div></div>
                    <div className="inbox-audit-item"><span className="inbox-audit-dot" /><div><strong>等待批准</strong><span>当前 · {selected.risk_level.toUpperCase()}</span></div></div>
                  </section>
                </div>
              </aside>
            </>
          )}
        </aside>
      </div>
      <CreateTaskModal
        open={createOpen}
        api={api}
        defaultDeliverable="report"
        onClose={() => setCreateOpen(false)}
        onCreated={() => {
          setCreateOpen(false);
          onRefresh();
        }}
      />

      <Modal
        open={dangerOpen}
        title="开启完全访问"
        confirmLabel="验证并开启"
        onCancel={() => setDangerOpen(false)}
        onConfirm={() => {
          setSandbox('danger_full_access');
          setDangerOpen(false);
          toast('完全访问仅对本次任务生效，高风险动作仍需确认。');
        }}
      >
        <p>允许 Agent 读取任意目录并执行系统命令。授权默认 30 分钟后自动收回。</p>
      </Modal>
    </>
  );
}
