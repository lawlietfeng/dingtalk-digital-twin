import { useCallback, useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { TwinApi } from '../lib/api';
import { DELIVERABLE_LABEL, RISK_LABEL, TASK_STATE_LABEL, type DeliverableType, type Observation, type RiskLevel, type Task, type TaskState } from '../lib/types';
import { Modal } from '../components/Modal';
import { useToast } from '../hooks/toastContext';

interface TasksProps {
  api: TwinApi;
  tasks: Task[];
  selectedId: string | null;
  onSelect: (taskId: string) => void;
  onRefresh: () => void;
}

type Filter = 'all' | TaskState | 'observations';

const FILTERS: Array<{ key: Filter; label: string; match: (task: Task) => boolean }> = [
  { key: 'all', label: '全部', match: () => true },
  { key: 'awaiting_owner', label: '待确认', match: (task) => task.state === 'awaiting_owner' },
  { key: 'running', label: '执行中', match: (task) => task.state === 'running' || task.state === 'queued' },
  { key: 'awaiting_review', label: '待验收', match: (task) => task.state === 'awaiting_review' },
  { key: 'completed', label: '已完成', match: (task) => task.state === 'completed' },
  { key: 'observations', label: '观察', match: () => false },
];

function badgeClass(task: Task): string {
  if (task.state === 'completed') return 'sage';
  if (task.state === 'failed') return 'blue';
  if (task.risk_level === 'l2' || task.risk_level === 'l3' || task.risk_level === 'l4') return 'blue';
  return 'neutral';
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

export function Tasks({ api, tasks, selectedId, onSelect, onRefresh }: TasksProps) {
  const toast = useToast();
  const [filter, setFilter] = useState<Filter>('awaiting_owner');
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [executePrompt, setExecutePrompt] = useState('');
  const [sandbox, setSandbox] = useState<'read_only' | 'workspace_write' | 'danger_full_access'>('workspace_write');
  const [dangerOpen, setDangerOpen] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [draftMeta, setDraftMeta] = useState<{ model: string; contextMessages: number; styleSamples: number } | null>(null);
  const [observations, setObservations] = useState<Observation[]>([]);
  const [obsLoading, setObsLoading] = useState(false);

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

  const filtered = useMemo(() => {
    const entry = FILTERS.find((item) => item.key === filter) ?? FILTERS[0];
    return tasks.filter(entry.match);
  }, [tasks, filter]);

  const selected = useMemo(() => tasks.find((task) => task.task_id === selectedId) ?? filtered[0] ?? null, [tasks, filtered, selectedId]);

  useEffect(() => {
    if (!selectedId && filtered[0]) onSelect(filtered[0].task_id);
  }, [filtered, selectedId, onSelect]);

  useEffect(() => {
    const draft = selected?.metadata?.draft;
    setReplyText(typeof draft === 'string' ? draft : '');
    setDraftMeta(null);
    setExecutePrompt(selected ? `${selected.objective}` : '');
  }, [selected?.task_id, selected?.metadata?.draft]);

  const draftStatus =
    selected && typeof selected.metadata?.draft_status === 'string'
      ? selected.metadata.draft_status
      : null;
  const autoDraftMeta =
    draftStatus === 'ready' && selected
      ? {
          model: String(selected.metadata?.draft_model ?? ''),
          contextMessages: Number(selected.metadata?.draft_context_messages ?? 0),
          styleSamples: Number(selected.metadata?.draft_style_samples ?? 0),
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

  async function generateDraft() {
    if (!selected || drafting) return;
    setDrafting(true);
    try {
      const result = await api.draftReply(selected.task_id);
      setReplyText(result.draft);
      setDraftMeta({
        model: result.model,
        contextMessages: result.contextMessages,
        styleSamples: result.styleSamples,
      });
      toast(`草稿已生成：${result.contextMessages} 条上下文，${result.styleSamples} 条语气样本。`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '生成草稿失败');
    } finally {
      setDrafting(false);
    }
  }
  async function sendReply() {
    if (!selected || !replyText.trim() || busy) return;
    setBusy(true);
    try {
      const result = await api.reply(selected.task_id, replyText.trim());
      toast(result.autoVerified ? '已发送并回读，低风险任务已自动验收。' : '已发送并回读，任务进入待验收。');
      setReplyText('');
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '发送失败');
    } finally {
      setBusy(false);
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
  async function execute() {
    if (!selected || !executePrompt.trim() || busy) return;
    setBusy(true);
    try {
      await api.execute(selected.task_id, executePrompt.trim(), sandbox);
      toast('Agent 已执行，任务进入待验收。');
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '执行失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-toolbar stagger-in">
        <div className="tabs">
          {FILTERS.map((item) => {
            const count = tasks.filter(item.match).length;
            return (
              <button
                key={item.key}
                className={`tab${filter === item.key ? ' active' : ''}`}
                type="button"
                onClick={() => setFilter(item.key)}
              >
                {item.label} {count}
              </button>
            );
          })}
        </div>
        <button className="button small" type="button" onClick={() => setCreateOpen(true)}>
          新建任务
        </button>
      </div>

      <div className="task-layout">
        <section className="panel stagger-in">
          <div className="panel-header">
            <div>
              <h2>任务队列</h2>
            </div>
            <span className="badge neutral">共 {filter === 'observations' ? observations.length : filtered.length} 条</span>
          </div>
          <div className="task-list">
            {filter === 'observations' ? (
              obsLoading ? (
                <div className="empty-state">读取观察…</div>
              ) : observations.length === 0 ? (
                <div className="empty-state">暂无观察项。群聊里与你相关但没有直接找你的消息会出现在这里。</div>
              ) : (
                observations.map((obs) => (
                  <article className="observation-card" key={obs.id}>
                    <div className="observation-head">
                      <span className="badge neutral">{obs.reason}</span>
                      <span className="task-meta">
                        {obs.conversation_name} · {obs.sender} · {formatTime(obs.created_at)}
                      </span>
                    </div>
                    <div className="observation-content">{obs.content}</div>
                    <div className="detail-actions">
                      <button className="button small primary" type="button" onClick={() => promoteObservation(obs.id)}>
                        转为任务
                      </button>
                      <button className="button small" type="button" onClick={() => dismissObservation(obs.id)}>
                        忽略
                      </button>
                    </div>
                  </article>
                ))
              )
            ) : filtered.length === 0 ? (
              <div className="empty-state">这个筛选下暂无任务。收到钉钉消息后，需要你确认的事项会出现在这里。</div>
            ) : (
              filtered.map((task) => (
                <button
                  key={task.task_id}
                  className={`task-row${selected?.task_id === task.task_id ? ' active' : ''}`}
                  type="button"
                  onClick={() => onSelect(task.task_id)}
                >
                  <span>
                    <span className="task-title">{task.title}</span>
                    <span className="task-meta">
                      {displayTaskSender(task)} · {DELIVERABLE_LABEL[task.deliverable_type]} · {formatTime(task.updated_at)}
                    </span>
                  </span>
                  <span className="task-side">
                    {task.metadata?.draft_status === 'ready' ? <span className="badge sage">草稿</span> : null}
                    <span className={`badge ${badgeClass(task)}`}>{TASK_STATE_LABEL[task.state]}</span>
                    <span className="task-meta">{RISK_LABEL[task.risk_level]}</span>
                  </span>
                </button>
              ))
            )}
          </div>
        </section>

        <aside className="panel task-detail stagger-in">
          {!selected ? (
            <div className="empty-state">选择左侧任务查看详情。</div>
          ) : (
            <>
              <div className="detail-head">
                <div>
                  <div className="meta-id">{selected.task_id}</div>
                  <h2>{selected.title}</h2>
                </div>
                <span className={`badge ${badgeClass(selected)}`}>{TASK_STATE_LABEL[selected.state]}</span>
              </div>

              <div className="detail-meta">
                <div>
                  <div className="meta-label">发起人</div>
                  <div className="meta-value">{displayTaskSender(selected)}</div>
                </div>
                <div>
                  <div className="meta-label">交付物</div>
                  <div className="meta-value">{DELIVERABLE_LABEL[selected.deliverable_type]}</div>
                </div>
                <div>
                  <div className="meta-label">更新时间</div>
                  <div className="meta-value">{formatTime(selected.updated_at)}</div>
                </div>
                <div>
                  <div className="meta-label">风险</div>
                  <div className="meta-value">{RISK_LABEL[selected.risk_level]}</div>
                </div>
              </div>

              <div className="detail-block">
                <h3>目标</h3>
                <div className="markdown-body">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {selected.objective || '未填写目标。'}
                  </ReactMarkdown>
                </div>
              </div>

              {typeof selected.metadata?.last_message === 'string' &&
              selected.metadata.last_message !== selected.objective &&
              Number(selected.metadata?.message_count ?? 0) > 1 ? (
                <div className="detail-block">
                  <h3>
                    最新消息 <span className="badge neutral">{String(selected.metadata.message_count)} 条</span>
                  </h3>
                  <div className="markdown-body">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {String(selected.metadata.last_message)}
                    </ReactMarkdown>
                  </div>
                </div>
              ) : null}

              <div className="detail-block risk-block">
                <h3>风险与边界</h3>
                <p>
                  {selected.risk_level === 'l0' || selected.risk_level === 'l1'
                    ? '低风险：按策略执行，结果进入待验收。'
                    : selected.risk_level === 'l2'
                      ? '中风险：发送或写入前必须由你确认。'
                      : '高风险：不会自动对外执行，必须由你本人接手。'}
                </p>
              </div>

              {typeof selected.metadata?.media_path === 'string' && selected.metadata.media_path ? (
                <div className="detail-block">
                  <h3>附件</h3>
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
                      href={api.mediaUrl(String(selected.metadata.media_path))}
                      target="_blank"
                      rel="noreferrer"
                    >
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
              {replyContext(selected) && selected.state !== 'completed' && selected.state !== 'canceled' && selected.state !== 'failed' ? (
                <div className="detail-block">
                  <h3>代我回复</h3>
                  <p>发送前会先标记已读；低风险任务发送成功后自动验收。对方看到的是你本人。</p>
                  <textarea
                    className="field-area"
                    rows={4}
                    value={replyText}
                    placeholder="输入回复内容…"
                    onChange={(event) => setReplyText(event.target.value)}
                  />
                  {draftStatus === 'generating' ? (
                    <div className="draft-meta">
                      <span className="badge neutral">AI 正在生成草稿…</span>
                    </div>
                  ) : null}
                  {shownDraftMeta ? (
                    <div className="draft-meta">
                      <span className="badge blue">AI 草稿</span>
                      <span>{shownDraftMeta.model}</span>
                      <span>{shownDraftMeta.contextMessages} 条上下文</span>
                      <span>{shownDraftMeta.styleSamples} 条语气样本</span>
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
                      {drafting ? '生成中…' : shownDraftMeta ? '重新生成' : '生成草稿'}
                    </button>
                    <button className="button primary" type="button" disabled={busy || !replyText.trim()} onClick={sendReply}>
                      发送并回读
                    </button>
                  </div>
                </div>
              ) : null}

              {selected.state === 'completed' && selected.metadata?.auto_verified === true ? (
                <div className="detail-actions">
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
                    撤销验收
                  </button>
                </div>
              ) : null}
              {selected.deliverable_type !== 'message_draft' && selected.state !== 'completed' && selected.state !== 'canceled' ? (
                <div className="detail-block">
                  <h3>交给 Agent 执行</h3>
                  <p>默认在隔离工作区执行。完全访问是高级选项，需要二次确认。</p>
                  <textarea
                    className="field-area"
                    rows={4}
                    value={executePrompt}
                    onChange={(event) => setExecutePrompt(event.target.value)}
                  />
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
                    <button className="button primary" type="button" disabled={busy || !executePrompt.trim()} onClick={execute}>
                      开始执行
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="detail-actions">
                {selected.state === 'awaiting_owner' ? (
                  <>
                    <button className="button primary" type="button" disabled={busy} onClick={() => run('approve')}>
                      批准并排队
                    </button>
                    <button className="button" type="button" disabled={busy} onClick={() => run('reject')}>
                      拒绝
                    </button>
                  </>
                ) : null}
                {selected.state === 'queued' ? (
                  <button className="button primary" type="button" disabled={busy} onClick={() => run('start')}>
                    开始执行
                  </button>
                ) : null}
                {selected.state === 'running' ? (
                  <button className="button primary" type="button" disabled={busy} onClick={() => run('submit')}>
                    提交验收
                  </button>
                ) : null}
                {selected.state === 'awaiting_review' ? (
                  <>
                    <button className="button primary" type="button" disabled={busy} onClick={() => run('verify')}>
                      验收通过
                    </button>
                    <button className="button" type="button" disabled={busy} onClick={() => run('reject')}>
                      驳回
                    </button>
                  </>
                ) : null}
                {(selected.state === 'proposed' || selected.state === 'queued' || selected.state === 'running') && (
                  <button className="button ghost" type="button" disabled={busy} onClick={() => run('cancel')}>
                    取消任务
                  </button>
                )}
              </div>
            </>
          )}
        </aside>
      </div>

      <CreateTaskModal
        open={createOpen}
        api={api}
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
        <p>完全访问允许 Agent 读取任意目录并执行系统命令。它只对当前任务生效，任务结束后自动收回。</p>
      </Modal>
    </>
  );
}

function actionLabel(action: string): string {
  const labels: Record<string, string> = {
    approve: '批准并排队',
    start: '开始执行',
    submit: '提交验收',
    verify: '验收通过',
    reject: '拒绝',
    cancel: '取消任务',
  };
  return labels[action] ?? action;
}

function CreateTaskModal({ open, api, onClose, onCreated }: { open: boolean; api: TwinApi; onClose: () => void; onCreated: () => void }) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [objective, setObjective] = useState('');
  const [deliverable, setDeliverable] = useState<DeliverableType>('message_draft');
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
