import { useConfirm } from '../hooks/useConfirm';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Search, Sparkles, X } from 'lucide-react';
import type { TwinApi } from '../lib/api';
import type {
  ConversationMessageStats,
  ConversationProfile,
  ConversationProfileJob,
  GlobalPersona,
  MemoryNode,
  PersonaBootstrap,
} from '../lib/types';
import { useToast } from '../hooks/toastContext';

interface PersonaPanelProps {
  api: TwinApi;
  nodes: MemoryNode[];
  initialConversationId?: string;
  onBack: () => void;
  onRefreshNodes?: () => Promise<unknown> | unknown;
}

interface ConversationOption {
  id: string;
  label: string;
  kind: 'person' | 'group' | 'unknown';
  lastMessageAt: string;
  profiled: boolean;
}

const RELATIONSHIPS = ['领导', '同事', '跨团队', '客户', '朋友', '其他'];
const PROFILE_CHUNK_SIZE = 120;

function hasProfileContent(profile: ConversationProfile | null): boolean {
  return Boolean(profile?.relationship || profile?.tone || profile?.notes);
}

export function PersonaPanel({ api, nodes, initialConversationId, onBack, onRefreshNodes }: PersonaPanelProps) {
  const confirm = useConfirm();
  const toast = useToast();
  const [persona, setPersona] = useState<GlobalPersona | null>(null);
  const [profiles, setProfiles] = useState<ConversationProfile[]>([]);
  const [conversationId, setConversationId] = useState(initialConversationId ?? '');
  const [profile, setProfile] = useState<ConversationProfile | null>(null);
  const [saving, setSaving] = useState(false);
  const [bootstrap, setBootstrap] = useState<PersonaBootstrap | null>(null);
  const [bootBusy, setBootBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [refreshingNodes, setRefreshingNodes] = useState(false);
  const [statsByConversation, setStatsByConversation] = useState<Record<string, ConversationMessageStats>>({});
  const [statsBusy, setStatsBusy] = useState(false);
  const [mode, setMode] = useState<'quick' | 'standard' | 'full' | 'custom'>('standard');
  const [customLimit, setCustomLimit] = useState('100');
  const [job, setJob] = useState<ConversationProfileJob | null>(null);
  const [jobBusy, setJobBusy] = useState(false);
  const appliedJobRef = useRef<string | null>(null);

  const loadPersona = useCallback(async () => {
    try {
      const [bundle, status] = await Promise.all([
        api.getPersona(),
        api.getPersonaBootstrap().catch(() => null),
      ]);
      setPersona(bundle.global);
      setProfiles(bundle.conversations);
      if (status) setBootstrap(status);
    } catch {
      setPersona({ name: '', tone: '', principles: '', boundaries: '', signature: '' });
    }
  }, [api]);

  useEffect(() => {
    void loadPersona();
  }, [loadPersona]);

  useEffect(() => {
    if (initialConversationId) setConversationId(initialConversationId);
  }, [initialConversationId]);

  useEffect(() => {
    if (bootstrap?.status !== 'running') return;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const status = await api.getPersonaBootstrap();
          setBootstrap(status);
          if (status.status !== 'running') {
            await loadPersona();
          }
        } catch {
          // 轮询失败时保持当前状态
        }
      })();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [bootstrap?.status, api, loadPersona]);

  useEffect(() => {
    if (!conversationId) {
      setProfile(null);
      setJob(null);
      return;
    }
    let active = true;
    setProfile(null);
    void api.getConversationProfile(conversationId)
      .then((value) => {
        if (active) setProfile(value);
      })
      .catch(() => {
        if (active) setProfile(null);
      });
    void api.latestConversationProfileJob(conversationId)
      .then((value) => {
        if (active) setJob(value);
      })
      .catch(() => {
        if (active) setJob(null);
      });
    return () => {
      active = false;
    };
  }, [conversationId, api]);

  useEffect(() => {
    if (!job || !['queued', 'running'].includes(job.status)) return;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          setJob(await api.getConversationProfileJob(job.job_id));
        } catch {
          // 轮询失败时保持当前进度
        }
      })();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [job?.job_id, job?.status, api]);

  useEffect(() => {
    if (!job || job.status !== 'ready' || !job.result || job.conversation_id !== conversationId) return;
    if (appliedJobRef.current === job.job_id) return;
    if (hasProfileContent(profile)) return;
    appliedJobRef.current = job.job_id;
    setProfile(job.result);
    toast('AI 草案已生成，请确认后保存。');
  }, [job?.job_id, job?.status, job?.conversation_id, job?.result, conversationId, profile, toast]);

  const profileIds = useMemo(
    () => new Set(profiles.map((item) => item.conversation_id)),
    [profiles],
  );

  const conversationOptions = useMemo<ConversationOption[]>(() => {
    const byId = new Map<string, ConversationOption>();
    for (const node of nodes) {
      const id = node.properties?.conversation_id;
      if (typeof id !== 'string' || !id) continue;
      if (byId.has(id)) continue;
      const kind = node.kind === 'team' ? 'group' : 'person';
      const lastMessageAt =
        typeof node.properties?.last_message_at === 'string' ? node.properties.last_message_at : '';
      byId.set(id, {
        id,
        label: node.label || '未命名会话',
        kind,
        lastMessageAt,
        profiled: profileIds.has(id),
      });
    }
    for (const item of profiles) {
      if (byId.has(item.conversation_id)) continue;
      byId.set(item.conversation_id, {
        id: item.conversation_id,
        label: `已保存画像 · ${item.conversation_id.slice(0, 8)}`,
        kind: 'unknown',
        lastMessageAt: '',
        profiled: true,
      });
    }
    return [...byId.values()].sort((left, right) => {
      const byRecency = right.lastMessageAt.localeCompare(left.lastMessageAt);
      return byRecency !== 0 ? byRecency : left.label.localeCompare(right.label, 'zh-CN');
    });
  }, [nodes, profileIds, profiles]);

  useEffect(() => {
    if (!conversationId || conversationOptions.length === 0) return;
    if (!conversationOptions.some((option) => option.id === conversationId)) {
      setConversationId('');
    }
  }, [conversationId, conversationOptions]);
  const filteredOptions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matched = needle
      ? conversationOptions.filter(
          (option) =>
            option.label.toLowerCase().includes(needle) ||
            option.id.toLowerCase().includes(needle),
        )
      : conversationOptions;
    const selected = conversationOptions.find((option) => option.id === conversationId);
    if (selected && !matched.some((option) => option.id === selected.id)) {
      return [selected, ...matched];
    }
    return matched;
  }, [conversationId, conversationOptions, query]);

  const peopleOptions = filteredOptions.filter((option) => option.kind === 'person');
  const groupOptions = filteredOptions.filter((option) => option.kind === 'group');
  const unknownOptions = filteredOptions.filter((option) => option.kind === 'unknown');
  const selectedOption = conversationOptions.find((option) => option.id === conversationId) ?? null;
  const stats = conversationId ? statsByConversation[conversationId] : undefined;
  const jobActive = job?.status === 'queued' || job?.status === 'running';
  const jobProgress =
    job && job.batches_total > 0
      ? Math.min(100, Math.round((job.batches_done / job.batches_total) * 100))
      : job && job.total_messages > 0
        ? 8
        : 0;

  async function startBootstrap() {
    if (bootBusy) return;
    setBootBusy(true);
    try {
      await api.startPersonaBootstrap();
      setBootstrap((prev) => ({
        ...(prev ?? {}),
        status: 'running',
        stage: '准备读取聊天记录',
        sampled_conversations: 0,
        total_conversations: 0,
        sampled_messages: 0,
        applied: false,
        conversations: [],
      }));
      toast('已开始根据聊天记录生成全局人设。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '启动失败');
    } finally {
      setBootBusy(false);
    }
  }

  async function applyBootstrap() {
    if (bootBusy || !bootstrap?.global) return;
    if (!await confirm('用这次生成的结果覆盖当前全局人设，并补充会话画像？')) return;
    setBootBusy(true);
    try {
      const saved = await api.applyPersonaBootstrap();
      setBootstrap(saved);
      await loadPersona();
      toast('人设草案已应用。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '应用失败');
    } finally {
      setBootBusy(false);
    }
  }

  async function savePersona() {
    if (!persona) return;
    setSaving(true);
    try {
      const saved = await api.saveGlobalPersona(persona);
      setPersona(saved);
      toast('全局人设已保存。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function saveProfile() {
    if (!profile || !conversationId) return;
    setSaving(true);
    try {
      const saved = await api.saveConversationProfile(conversationId, profile);
      setProfile(saved);
      setProfiles((prev) => {
        const rest = prev.filter((item) => item.conversation_id !== saved.conversation_id);
        return [...rest, saved];
      });
      toast('会话画像已保存。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function countMessages() {
    if (!conversationId || statsBusy) return;
    setStatsBusy(true);
    try {
      const value = await api.countConversationMessages(conversationId);
      setStatsByConversation((prev) => ({ ...prev, [conversationId]: value }));
      toast(`已统计：${value.total} 条消息，其中 ${value.analyzable} 条可分析。`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '统计消息失败');
    } finally {
      setStatsBusy(false);
    }
  }

  async function refreshConversations() {
    if (!onRefreshNodes || refreshingNodes) return;
    setRefreshingNodes(true);
    try {
      await onRefreshNodes();
      await loadPersona();
      toast('会话列表已刷新。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '刷新会话失败');
    } finally {
      setRefreshingNodes(false);
    }
  }

  async function applyJobDraft() {
    if (!job?.result || job.conversation_id !== conversationId) return;
    if (hasProfileContent(profile) && !await confirm('用 AI 草案覆盖当前表单内容？不会自动保存。')) {
      return;
    }
    setProfile(job.result);
    appliedJobRef.current = job.job_id;
    toast('AI 草案已填入，请确认后保存。');
  }

  async function startGeneration() {
    if (!conversationId || !selectedOption || jobBusy || jobActive) return;
    const custom = Number(customLimit);
    if (mode === 'custom') {
      if (!Number.isFinite(custom) || custom < 10) {
        toast('自定义条数至少为 10。');
        return;
      }
      if (stats && custom > stats.total) {
        toast(`最多只能填 ${stats.total} 条。`);
        return;
      }
    }
    const scope = mode === 'full'
      ? '将分析 DWS 当前可读取的全部消息，可能需要几分钟。'
      : mode === 'custom' && custom >= 1000
        ? `将分析最近 ${custom} 条消息，预计 ${Math.ceil(custom / PROFILE_CHUNK_SIZE)} 个批次。`
        : '';
    if ((scope || hasProfileContent(profile)) && !await confirm(`${scope}新画像将作为草案生成，保存前可先预览。继续生成？`)) {
      return;
    }
    setJobBusy(true);
    try {
      const created = await api.startConversationProfileJob({
        conversation_id: conversationId,
        conversation_name: selectedOption.label,
        conversation_kind: selectedOption.kind === 'group' ? 'group' : 'person',
        mode,
        limit: mode === 'custom' ? custom : undefined,
      });
      appliedJobRef.current = null;
      setJob(await api.getConversationProfileJob(created.job_id));
      toast('已开始生成会话画像。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '启动生成失败');
    } finally {
      setJobBusy(false);
    }
  }

  async function cancelJob() {
    if (!job || jobBusy) return;
    setJobBusy(true);
    try {
      setJob(await api.cancelConversationProfileJob(job.job_id));
      toast('已取消生成。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '取消失败');
    } finally {
      setJobBusy(false);
    }
  }

  async function resumeJob() {
    if (!job || jobBusy) return;
    setJobBusy(true);
    try {
      setJob(await api.resumeConversationProfileJob(job.job_id));
      toast('已继续生成。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '继续生成失败');
    } finally {
      setJobBusy(false);
    }
  }

  const bootstrapRunning = bootstrap?.status === 'running';
  const bootstrapProgress =
    bootstrap && bootstrap.total_conversations > 0
      ? Math.min(100, Math.round((bootstrap.sampled_conversations / bootstrap.total_conversations) * 100))
      : 0;

  return (
    <div className="persona-layout stagger-in">
      <section className="panel persona-bootstrap">
        <div className="persona-bootstrap-main">
          <div>
            <h2>全局人设初始化</h2>
            {!bootstrap || bootstrap.status === 'idle' ? (
              <p>首次使用会自动读取最近聊天生成全局人设；现在也可以手动开始。</p>
            ) : bootstrapRunning ? (
              <p>
                {bootstrap.stage || '正在分析聊天记录'}
                {bootstrap.total_conversations > 0
                  ? ` · ${bootstrap.sampled_conversations}/${bootstrap.total_conversations} 个会话 · ${bootstrap.sampled_messages} 条消息`
                  : ''}
              </p>
            ) : bootstrap.status === 'ready' ? (
              <p>
                {bootstrap.applied
                  ? `已根据 ${bootstrap.sampled_conversations} 个会话、${bootstrap.sampled_messages} 条消息自动生成并应用。`
                  : '草案已生成，尚未应用到当前全局人设。'}
              </p>
            ) : (
              <p>{bootstrap.error || '生成失败，可以重试。'}</p>
            )}
          </div>
          <div className="persona-bootstrap-actions">
            {bootstrapRunning ? <span className="badge neutral">生成中</span> : null}
            {!bootstrap || bootstrap.status === 'idle' ? (
              <button className="button small primary" type="button" onClick={startBootstrap} disabled={bootBusy}>
                {bootBusy ? '启动中…' : '从聊天记录生成'}
              </button>
            ) : null}
            {bootstrap?.status === 'failed' ? (
              <button className="button small primary" type="button" onClick={startBootstrap} disabled={bootBusy}>
                {bootBusy ? '启动中…' : '重试'}
              </button>
            ) : null}
            {bootstrap?.status === 'ready' && !bootstrap.applied ? (
              <button className="button small primary" type="button" onClick={applyBootstrap} disabled={bootBusy}>
                {bootBusy ? '应用中…' : '应用草案'}
              </button>
            ) : null}
          </div>
        </div>
        {bootstrapRunning ? (
          <div className="persona-bootstrap-bar">
            <span style={{ width: `${bootstrapProgress}%` }} />
          </div>
        ) : null}
      </section>

      <section className="panel">
        <header className="memory-toolbar">
          <div className="memory-title">
            <h2>全局人设</h2>
            <span className="badge neutral">统一语气</span>
          </div>
          <div className="memory-tools">
            <button className="button small" type="button" onClick={onBack}>
              返回关系图
            </button>
            <button className="button small primary" type="button" onClick={savePersona} disabled={saving || !persona}>
              {saving ? '保存中…' : '保存'}
            </button>
          </div>
        </header>
        {persona ? (
          <div className="persona-form">
            <label className="field-label">
              名字
              <input
                className="field-input"
                value={persona.name}
                placeholder="你的名字"
                onChange={(event) => setPersona({ ...persona, name: event.target.value })}
              />
            </label>
            <label className="field-label">
              语气基线
              <textarea
                className="field-area"
                rows={3}
                value={persona.tone}
                placeholder="例如：简洁、直接、先结论后背景"
                onChange={(event) => setPersona({ ...persona, tone: event.target.value })}
              />
            </label>
            <label className="field-label">
              原则
              <textarea
                className="field-area"
                rows={3}
                value={persona.principles}
                placeholder="例如：务实、对结果负责、不空话"
                onChange={(event) => setPersona({ ...persona, principles: event.target.value })}
              />
            </label>
            <label className="field-label">
              边界
              <textarea
                className="field-area"
                rows={3}
                value={persona.boundaries}
                placeholder="例如：不承诺时间、价格和合同条款"
                onChange={(event) => setPersona({ ...persona, boundaries: event.target.value })}
              />
            </label>
            <label className="field-label">
              常用表达
              <textarea
                className="field-area"
                rows={2}
                value={persona.signature}
                placeholder="例如：我看一下，稍后回你"
                onChange={(event) => setPersona({ ...persona, signature: event.target.value })}
              />
            </label>
          </div>
        ) : (
          <div className="empty-state">读取人设…</div>
        )}
      </section>

      <section className="panel persona-conversation-panel">
        <header className="memory-toolbar">
          <div className="memory-title">
            <h2>会话画像</h2>
            <span className="badge neutral">可选 {conversationOptions.length} · 已画像 {profiles.length}</span>
          </div>
          <button className="button small" type="button" onClick={refreshConversations} disabled={refreshingNodes || !onRefreshNodes}>
            <RefreshCw size={13} strokeWidth={1.8} />
            {refreshingNodes ? '刷新中…' : '重新读取会话'}
          </button>
        </header>

        <div className="persona-conversation-picker">
          <label className="queue-search persona-search">
            <Search size={13} strokeWidth={1.8} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索联系人或群聊"
              aria-label="搜索联系人或群聊"
            />
            {query ? (
              <button className="icon-btn" type="button" aria-label="清空搜索" onClick={() => setQuery('')}>
                <X size={12} strokeWidth={2} />
              </button>
            ) : null}
          </label>
          <select
            className="field-select"
            value={conversationId}
            onChange={(event) => setConversationId(event.target.value)}
          >
            <option value="">选择一个人或群</option>
            {peopleOptions.length > 0 ? (
              <optgroup label={`联系人（${peopleOptions.length}）`}>
                {peopleOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}{option.profiled ? ' · 已画像' : ''}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {groupOptions.length > 0 ? (
              <optgroup label={`群聊（${groupOptions.length}）`}>
                {groupOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}{option.profiled ? ' · 已画像' : ''}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {unknownOptions.length > 0 ? (
              <optgroup label={`其他（${unknownOptions.length}）`}>
                {unknownOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}{option.profiled ? ' · 已画像' : ''}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </div>

        {selectedOption ? (
          <div className="persona-selected-head">
            <span className={`badge ${selectedOption.kind === 'group' ? 'sage' : selectedOption.kind === 'unknown' ? 'neutral' : 'blue'}`}>
              {selectedOption.kind === 'group' ? '群聊' : selectedOption.kind === 'unknown' ? '类型未知' : '联系人'}
            </span>
            <strong>{selectedOption.label}</strong>
            <span className={`badge ${selectedOption.profiled ? 'sage' : 'neutral'}`}>
              {selectedOption.profiled ? '已画像' : '未设置'}
            </span>
          </div>
        ) : null}

        <div className="persona-generate-bar">
          <label className="field-label">
            取样范围
            <select className="field-select" value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}>
              <option value="quick">快速 · 最近 100 条</option>
              <option value="standard">标准 · 最近 500 条</option>
              <option value="full">全量 · DWS 可读取的全部消息</option>
              <option value="custom">自定义</option>
            </select>
          </label>
          {mode === 'custom' ? (
            <label className="field-label">
              自定义条数
              <input
                className="field-input"
                type="number"
                min={10}
                max={stats?.total}
                value={customLimit}
                onChange={(event) => setCustomLimit(event.target.value)}
              />
            </label>
          ) : null}
          <button className="button small" type="button" onClick={countMessages} disabled={!conversationId || statsBusy}>
            {statsBusy ? '统计中…' : '统计总量'}
          </button>
          <button
            className="button small primary"
            type="button"
            onClick={startGeneration}
            disabled={!selectedOption || jobBusy || jobActive}
          >
            <Sparkles size={13} strokeWidth={1.8} />
            {jobBusy ? '启动中…' : jobActive ? '生成中…' : '重新生成'}
          </button>
        </div>

        {stats ? (
          <div className="persona-stats">
            <span>总消息 {stats.total} 条</span>
            <span>可分析 {stats.analyzable} 条</span>
            <span className={`badge ${stats.complete && !stats.partial ? 'sage' : 'neutral'}`}>
              {stats.complete && !stats.partial ? '完整' : '可能不完整'}
            </span>
          </div>
        ) : (
          <div className="persona-stats muted">点“统计总量”可查看该会话最多能填多少条。</div>
        )}

        {job ? (
          <div className={`persona-job status-${job.status}`}>
            <div className="persona-job-head">
              <span className="badge blue">{job.stage || '生成中'}</span>
              <span className="draft-meta">
                已读取 {job.total_messages} 条 · 已分析 {job.batches_done}/{job.batches_total || '?'} 批
                {job.batches_failed > 0 ? ` · ${job.batches_failed} 批失败` : ''}
              </span>
              {jobActive ? (
                <button className="button small ghost" type="button" onClick={cancelJob} disabled={jobBusy}>
                  取消
                </button>
              ) : null}
              {job.status === 'interrupted' ? (
                <button className="button small primary" type="button" onClick={resumeJob} disabled={jobBusy}>
                  继续生成
                </button>
              ) : null}
              {job.status === 'ready' && job.result ? (
                <button className="button small" type="button" onClick={applyJobDraft}>
                  填入表单
                </button>
              ) : null}
            </div>
            {jobActive ? (
              <div className="persona-job-bar">
                <span style={{ width: `${jobProgress}%` }} />
              </div>
            ) : null}
            {job.status === 'ready' && job.result ? (
              <div className="persona-job-meta">
                <span className={`badge ${job.coverage === 'complete' ? 'sage' : 'neutral'}`}>
                  {job.coverage === 'complete' ? '完整' : '部分完成'}
                </span>
                <span>{job.analyzable_messages} 条可分析消息</span>
                <span>{job.batches_done} 个成功批次</span>
                {job.model ? <span>{job.model}</span> : null}
              </div>
            ) : null}
            {job.error ? <div className="persona-job-error">{job.error}</div> : null}
          </div>
        ) : null}

        {profile ? (
          <div className="persona-form">
            {profile.learning_review_required ? (
              <div className="persona-job-error" role="status">部分消息已排除或来源无法追溯。生成新画像并预览后保存。</div>
            ) : null}
            {profile.source === 'ai' ? (
              <div className="persona-ai-meta">
                <span className="badge blue">AI 生成</span>
                <span className={`badge ${profile.coverage === 'complete' ? 'sage' : 'neutral'}`}>
                  {profile.coverage === 'complete' ? '完整' : '部分完成'}
                </span>
                <span>{profile.message_count ?? 0} 条消息</span>
                <span>{profile.batch_count ?? 0} 批</span>
                {profile.model ? <span>{profile.model}</span> : null}
              </div>
            ) : null}
            <label className="field-label">
              关系
              <select
                className="field-select"
                value={profile.relationship}
                onChange={(event) => setProfile({ ...profile, relationship: event.target.value, source: 'manual' })}
              >
                <option value="">未设置</option>
                {RELATIONSHIPS.map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <label className="field-label">
              这个会话里的语气
              <textarea
                className="field-area"
                rows={3}
                value={profile.tone}
                placeholder="留空则使用全局人设"
                onChange={(event) => setProfile({ ...profile, tone: event.target.value, source: 'manual' })}
              />
            </label>
            <label className="field-label">
              备注
              <textarea
                className="field-area"
                rows={3}
                value={profile.notes}
                placeholder="例如：他是产品负责人，先给结论；不要催进度"
                onChange={(event) => setProfile({ ...profile, notes: event.target.value, source: 'manual' })}
              />
            </label>
            <button className="button primary" type="button" onClick={saveProfile} disabled={saving || (profile.source === 'ai' && profile.learning_review_required)}>
              {saving ? '保存中…' : '保存会话画像'}
            </button>
          </div>
        ) : conversationId ? (
          <div className="empty-state">读取中…</div>
        ) : (
          <div className="empty-state">选择会话后编辑。</div>
        )}
      </section>
    </div>
  );
}
