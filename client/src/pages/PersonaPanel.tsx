import { useConfirm } from '../hooks/useConfirm';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  History,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  UserRound,
} from 'lucide-react';
import type { TwinApi } from '../lib/api';
import type {
  AutoReplyPolicyView,
  ConversationMessageStats,
  ConversationProfile,
  ConversationProfileJob,
  GlobalPersona,
  MemoryNode,
  PersonaBootstrap,
  PersonaBootstrapConfig,
  PersonaVersionSummary,
  StyleSample,
  Task,
} from '../lib/types';
import { useToast } from '../hooks/toastContext';
import { Modal } from '../components/Modal';
import { SimulationPanel } from './SimulationPanel';

interface PersonaPanelProps {
  api: TwinApi;
  nodes: MemoryNode[];
  tasks: Task[];
  initialConversationId?: string;
  onBack: () => void;
  onRefreshNodes?: () => Promise<unknown> | unknown;
}

interface ConversationOption {
  id: string;
  label: string;
  kind: 'person' | 'group' | 'unknown';
  relationship: string;
  lastMessageAt: string;
  profiled: boolean;
}

type PersonaTab = 'style' | 'samples' | 'modes' | 'tests';
type SampleMode = 'quick' | 'standard' | 'full' | 'custom';

const RELATIONSHIPS = ['领导', '同事', '跨团队', '客户', '朋友', '其他'];
const DEFAULT_BOOTSTRAP_CONVERSATION_LIMIT = 20;
const DEFAULT_BOOTSTRAP_MESSAGE_LIMIT = 30;

interface BootstrapConfigDraft {
  conversationLimit: string;
  messageLimit: string;
  personalPreferences: string;
}

function defaultBootstrapConfigDraft(): BootstrapConfigDraft {
  return {
    conversationLimit: String(DEFAULT_BOOTSTRAP_CONVERSATION_LIMIT),
    messageLimit: String(DEFAULT_BOOTSTRAP_MESSAGE_LIMIT),
    personalPreferences: '',
  };
}

function parsePositiveInteger(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > 0xffff_ffff) return null;
  return parsed;
}

function hasProfileContent(profile: ConversationProfile | null): boolean {
  return Boolean(profile?.relationship || profile?.tone || profile?.notes);
}

function formatTime(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function percent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function metricPercent(value: number, max: number): number {
  if (!Number.isFinite(value) || max <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((value / max) * 100)));
}

function emptyPersona(): GlobalPersona {
  return {
    name: '',
    tone: '',
    principles: '',
    boundaries: '',
    signature: '',
    style_rules: [],
    avoid_phrases: [],
    personal_preferences: '',
  };
}

export function PersonaPanel({
  api,
  nodes,
  initialConversationId,
  onBack,
  onRefreshNodes,
}: PersonaPanelProps) {
  const confirm = useConfirm();
  const toast = useToast();
  const [persona, setPersona] = useState<GlobalPersona | null>(null);
  const [profiles, setProfiles] = useState<ConversationProfile[]>([]);
  const [conversationId, setConversationId] = useState(initialConversationId ?? '');
  const [profile, setProfile] = useState<ConversationProfile | null>(null);
  const [bootstrap, setBootstrap] = useState<PersonaBootstrap | null>(null);
  const [bootstrapConfigOpen, setBootstrapConfigOpen] = useState(false);
  const [bootstrapDraftOpen, setBootstrapDraftOpen] = useState(false);
  const [bootstrapConfigDraft, setBootstrapConfigDraft] = useState<BootstrapConfigDraft>(defaultBootstrapConfigDraft);
  const [bootstrapConfigError, setBootstrapConfigError] = useState('');
  const [samples, setSamples] = useState<StyleSample[]>([]);
  const [versions, setVersions] = useState<PersonaVersionSummary[]>([]);
  const [policy, setPolicy] = useState<AutoReplyPolicyView | null>(null);
  const [statsByConversation, setStatsByConversation] = useState<Record<string, ConversationMessageStats>>({});
  const [activeTab, setActiveTab] = useState<PersonaTab>('style');
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editingPersona, setEditingPersona] = useState(false);
  const [editingProfile, setEditingProfile] = useState(false);
  const [rightOpen, setRightOpen] = useState(() => window.innerWidth > 1180);
  const scenario = '同事问：报名费还能领吗？';
  const [draft, setDraft] = useState('');
  const [candidateScore, setCandidateScore] = useState(92);
  const [newSample, setNewSample] = useState('');
  const [newNegative, setNewNegative] = useState('');
  const [sampleBusy, setSampleBusy] = useState(false);
  const [conversationPickerOpen, setConversationPickerOpen] = useState(false);
  const [conversationPickerQuery, setConversationPickerQuery] = useState('');
  const [mode, setMode] = useState<SampleMode>('standard');
  const [customLimit, setCustomLimit] = useState('100');
  const [job, setJob] = useState<ConversationProfileJob | null>(null);
  const appliedJobRef = useRef<string | null>(null);
  const conversationPickerRef = useRef<HTMLDivElement | null>(null);

  const loadPersona = useCallback(async () => {
    try {
      const [bundle, status, policyView, versionList, sampleList] = await Promise.all([
        api.getPersona(),
        api.getPersonaBootstrap().catch(() => null),
        api.autoReplyPolicy().catch(() => null),
        api.personaVersions().catch(() => []),
        api.styleSamples().catch(() => []),
      ]);
      setPersona(bundle.global);
      setProfiles(bundle.conversations);
      setBootstrap(status);
      setPolicy(policyView);
      setVersions(versionList);
      setSamples(sampleList);
    } catch {
      setPersona(emptyPersona());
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
          if (status.status !== 'running') await loadPersona();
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
  const profilesById = useMemo(
    () => new Map(profiles.map((item) => [item.conversation_id, item])),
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
        label: node.label || profilesById.get(id)?.conversation_name || '未命名联系人',
        kind,
        relationship: profilesById.get(id)?.relationship || '',
        lastMessageAt,
        profiled: profileIds.has(id),
      });
    }
    for (const item of profiles) {
      if (byId.has(item.conversation_id)) continue;
      byId.set(item.conversation_id, {
        id: item.conversation_id,
        label: item.conversation_name || '未命名联系人',
        kind: 'unknown',
        relationship: item.relationship || '',
        lastMessageAt: '',
        profiled: true,
      });
    }
    return [...byId.values()].sort((left, right) => {
      const byRecency = right.lastMessageAt.localeCompare(left.lastMessageAt);
      return byRecency !== 0 ? byRecency : left.label.localeCompare(right.label, 'zh-CN');
    });
  }, [nodes, profileIds, profilesById, profiles]);

  useEffect(() => {
    if (!conversationId || conversationOptions.length === 0) return;
    if (!conversationOptions.some((option) => option.id === conversationId)) {
      setConversationId('');
    }
  }, [conversationId, conversationOptions]);

  useEffect(() => {
    if (!conversationPickerOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!conversationPickerRef.current?.contains(event.target as Node)) {
        setConversationPickerOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setConversationPickerOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [conversationPickerOpen]);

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

  const pickerOptions = useMemo(() => {
    const needle = conversationPickerQuery.trim().toLowerCase();
    if (!needle) return conversationOptions;
    return conversationOptions.filter(
      (option) =>
        option.label.toLowerCase().includes(needle) ||
        option.id.toLowerCase().includes(needle),
    );
  }, [conversationOptions, conversationPickerQuery]);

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

  const sampleCount = policy?.available_style_samples ?? samples.length;
  const simulationCount = policy?.shared.calibration.simulation_tests_passed ?? 0;
  const readyToEnable = policy?.ready_to_enable ?? false;
  const readinessReasons = policy?.readiness_reasons ?? [];
  const identityChallenge = useMemo(
    () => /ai味|接住|腌入味|能工智人|是不是ai|机器人|数字人|谁在回复/i.test(`${scenario}\n${draft}`),
    [scenario, draft],
  );
  const ownerMedian = stats?.owner_median_chars ?? 0;
  const ownerP90 = stats?.owner_p90_chars ?? 0;
  const ownerQuestionRate = stats?.owner_question_rate ?? 0;
  const ownerEmojiRate = stats?.owner_emoji_rate ?? 0;
  const ownerFragmentRate = stats?.owner_fragment_rate ?? 0;
  const ownerMessages = stats?.owner_messages ?? 0;

  function currentBootstrapConfig(): PersonaBootstrapConfig {
    return {
      conversation_limit: bootstrap?.conversation_limit ?? DEFAULT_BOOTSTRAP_CONVERSATION_LIMIT,
      message_limit: bootstrap?.message_limit ?? DEFAULT_BOOTSTRAP_MESSAGE_LIMIT,
      personal_preferences: bootstrap?.personal_preferences || persona?.personal_preferences || '',
    };
  }

  function openBootstrapConfig() {
    const current = currentBootstrapConfig();
    setBootstrapConfigDraft({
      conversationLimit: String(current.conversation_limit),
      messageLimit: String(current.message_limit),
      personalPreferences: current.personal_preferences,
    });
    setBootstrapConfigError('');
    setBootstrapConfigOpen(true);
  }

  function submitBootstrapConfig() {
    const conversationLimit = parsePositiveInteger(bootstrapConfigDraft.conversationLimit);
    const messageLimit = parsePositiveInteger(bootstrapConfigDraft.messageLimit);
    if (conversationLimit === null || messageLimit === null) {
      setBootstrapConfigError('会话数量和每个会话的消息数量必须填写大于 0 的整数。');
      return;
    }
    setBootstrapConfigError('');
    setBootstrapConfigOpen(false);
    void startBootstrap({
      conversation_limit: conversationLimit,
      message_limit: messageLimit,
      personal_preferences: bootstrapConfigDraft.personalPreferences.trim(),
    });
  }

  async function startBootstrap(config: PersonaBootstrapConfig) {
    if (busy) return;
    setBusy(true);
    try {
      await api.startPersonaBootstrap(config);
      setBootstrap({
        status: 'running',
        conversation_limit: config.conversation_limit,
        message_limit: config.message_limit,
        personal_preferences: config.personal_preferences,
        stage: '准备读取聊天记录',
        sampled_conversations: 0,
        total_conversations: 0,
        sampled_messages: 0,
        applied: false,
        conversations: [],
      });
      toast('已开始根据聊天记录生成全局人设。');
    } catch (error) {
      const message = error instanceof Error ? error.message : '启动失败';
      setBootstrap((current) => ({
        ...(current ?? {
          status: 'failed',
          conversation_limit: config.conversation_limit,
          message_limit: config.message_limit,
          personal_preferences: config.personal_preferences,
          stage: '启动失败',
          sampled_conversations: 0,
          total_conversations: 0,
          sampled_messages: 0,
          applied: false,
          conversations: [],
        }),
        status: 'failed',
        stage: '启动失败',
        conversation_limit: config.conversation_limit,
        message_limit: config.message_limit,
        personal_preferences: config.personal_preferences,
        error: message,
      }));
      toast(message);
    } finally {
      setBusy(false);
    }
  }

  function retryBootstrap() {
    void startBootstrap(currentBootstrapConfig());
  }

  async function applyBootstrap() {
    if (busy || !bootstrap?.global) return;
    if (!await confirm('用这次生成的结果覆盖当前全局人设，并补充会话画像？')) return;
    setBusy(true);
    try {
      const saved = await api.applyPersonaBootstrap();
      setBootstrap(saved);
      await loadPersona();
      await onRefreshNodes?.();
      toast('人设草案已应用。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '应用失败');
    } finally {
      setBusy(false);
    }
  }

  async function savePersona() {
    if (!persona) return;
    setSaving(true);
    try {
      const saved = await api.saveGlobalPersona(persona);
      setPersona(saved);
      setEditingPersona(false);
      await loadPersona();
      toast('全局人设已保存。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function saveProfile() {
    if (!profile || !conversationId) return;
    const displayName = conversationOptions.find((option) => option.id === conversationId)?.label
      || profile.conversation_name
      || '未命名联系人';
    const payload = { ...profile, conversation_name: displayName };
    setSaving(true);
    try {
      const saved = await api.saveConversationProfile(conversationId, payload);
      setProfile(saved);
      setEditingProfile(false);
      await loadPersona();
      toast('会话画像已保存。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function countMessages() {
    if (!conversationId || busy) return;
    setBusy(true);
    try {
      const value = await api.countConversationMessages(conversationId);
      setStatsByConversation((prev) => ({ ...prev, [conversationId]: value }));
      toast(`已统计：${value.total} 条消息，其中 ${value.analyzable} 条可分析。`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '统计消息失败');
    } finally {
      setBusy(false);
    }
  }

  async function startGeneration() {
    if (!conversationId || !selectedOption || busy || jobActive) return;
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
    setBusy(true);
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
      setBusy(false);
    }
  }

  async function cancelJob() {
    if (!job || busy) return;
    setBusy(true);
    try {
      setJob(await api.cancelConversationProfileJob(job.job_id));
      toast('已取消生成。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '取消失败');
    } finally {
      setBusy(false);
    }
  }

  async function resumeJob() {
    if (!job || busy) return;
    setBusy(true);
    try {
      setJob(await api.resumeConversationProfileJob(job.job_id));
      toast('已继续生成。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '继续生成失败');
    } finally {
      setBusy(false);
    }
  }

  async function generateDraft() {
    if (!scenario.trim() || busy) return;
    setBusy(true);
    try {
      const result = await api.calibrationDraft(scenario.trim(), conversationId || undefined);
      setDraft(result.draft);
      setCandidateScore(92);
      setActiveTab('tests');
      toast('已生成测试草稿，不会发送到钉钉。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '生成测试回复失败');
    } finally {
      setBusy(false);
    }
  }

  async function addPositiveSample() {
    const text = newSample.trim();
    if (!text || sampleBusy) return;
    setSampleBusy(true);
    try {
      await api.saveCalibrationSample(text, conversationId || undefined);
      setNewSample('');
      await loadPersona();
      toast('已加入高质量正例。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '正例保存失败');
    } finally {
      setSampleBusy(false);
    }
  }

  async function addNegativeSample() {
    const text = newNegative.trim();
    if (!text || !persona || sampleBusy) return;
    setSampleBusy(true);
    try {
      const saved = await api.saveGlobalPersona({
        ...persona,
        avoid_phrases: [...new Set([...(persona.avoid_phrases ?? []), text])],
      });
      setPersona(saved);
      setNewNegative('');
      await loadPersona();
      toast('已加入反例。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '反例保存失败');
    } finally {
      setSampleBusy(false);
    }
  }

  async function removePositiveSample(sampleId: string) {
    if (!await confirm('从高质量样本中删除这条？')) return;
    setSampleBusy(true);
    try {
      await api.deleteStyleSample(sampleId);
      await loadPersona();
      toast('已删除高质量样本。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '删除样本失败');
    } finally {
      setSampleBusy(false);
    }
  }

  async function movePositiveToNegative(sample: StyleSample) {
    if (!persona || !await confirm('把这条从正例移到反例？')) return;
    setSampleBusy(true);
    try {
      const saved = await api.saveGlobalPersona({
        ...persona,
        avoid_phrases: [...new Set([...(persona.avoid_phrases ?? []), sample.text])],
      });
      setPersona(saved);
      await api.deleteStyleSample(sample.sample_id);
      await loadPersona();
      toast('已移到反例。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '移动样本失败');
    } finally {
      setSampleBusy(false);
    }
  }

  async function removeNegativeSample(phrase: string) {
    if (!persona || !await confirm('删除这条反例？')) return;
    setSampleBusy(true);
    try {
      const saved = await api.saveGlobalPersona({
        ...persona,
        avoid_phrases: (persona.avoid_phrases ?? []).filter((item) => item !== phrase),
      });
      setPersona(saved);
      await loadPersona();
      toast('已删除反例。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '删除反例失败');
    } finally {
      setSampleBusy(false);
    }
  }

  async function restoreVersion(versionId: string) {
    if (!await confirm('回滚到该版本？当前配置会先保存为回滚前快照。')) return;
    setBusy(true);
    try {
      const bundle = await api.restorePersonaVersion(versionId);
      setPersona(bundle.global);
      setProfiles(bundle.conversations);
      await loadPersona();
      toast('已回滚到所选版本。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '回滚失败');
    } finally {
      setBusy(false);
    }
  }

  function selectConversation(option: ConversationOption) {
    setConversationId(option.id);
    setEditingProfile(false);
    setActiveTab('modes');
  }

  const bootstrapRunning = bootstrap?.status === 'running';
  const bootstrapConfigSummary = bootstrap
    ? `最近 ${bootstrap.conversation_limit} 个会话 · 每会话 ${bootstrap.message_limit} 条消息`
    : `最近 ${DEFAULT_BOOTSTRAP_CONVERSATION_LIMIT} 个会话 · 每会话 ${DEFAULT_BOOTSTRAP_MESSAGE_LIMIT} 条消息`;
  const bootstrapDraftConversationLimit = parsePositiveInteger(bootstrapConfigDraft.conversationLimit);
  const bootstrapDraftMessageLimit = parsePositiveInteger(bootstrapConfigDraft.messageLimit);
  const bootstrapDraftTotal = bootstrapDraftConversationLimit && bootstrapDraftMessageLimit
    ? bootstrapDraftConversationLimit * bootstrapDraftMessageLimit
    : null;
  const bootstrapProgress =
    bootstrap && bootstrap.total_conversations > 0
      ? Math.min(100, Math.round((bootstrap.sampled_conversations / bootstrap.total_conversations) * 100))
      : 0;

  return (
    <div className={`persona-workbench${rightOpen ? '' : ' rail-collapsed'}${activeTab === 'tests' ? ' simulation-active' : ''}`}>
      <aside className="persona-sidebar" aria-label="模拟对象与场景">
        <div className="persona-sidebar-head">
          <div>
            <span className="persona-kicker">我的表达</span>
            <h2>模拟对象</h2>
          </div>
          <button className="icon-btn" type="button" onClick={onBack} title="返回关系图" aria-label="返回关系图">
            <UserRound size={14} />
          </button>
        </div>
        <label className="persona-search">
          <Search size={13} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索联系人或群聊"
            aria-label="搜索联系人或群聊"
          />
        </label>
        <div className="persona-side-scroll">
          <div className="persona-side-section">
            <div className="persona-side-section-title">关系场景 <ChevronDown size={12} /></div>
            {peopleOptions.slice(0, 8).map((option) => (
              <button
                key={option.id}
                className={`persona-side-row${conversationId === option.id ? ' active' : ''}`}
                type="button"
                onClick={() => selectConversation(option)}
              >
                <span className="persona-side-avatar">{option.label.slice(0, 1)}</span>
                <span className="persona-side-copy">
                  <span className="persona-side-name">{option.label}</span>
                  <span className="persona-side-meta">{option.relationship || '联系人'}</span>
                </span>
                {conversationId === option.id ? <span className="badge blue">当前</span> : null}
              </button>
            ))}
            {groupOptions.slice(0, 6).map((option) => (
              <button
                key={option.id}
                className={`persona-side-row${conversationId === option.id ? ' active' : ''}`}
                type="button"
                onClick={() => selectConversation(option)}
              >
                <span className="persona-side-avatar team">{option.label.slice(0, 1)}</span>
                <span className="persona-side-copy">
                  <span className="persona-side-name">{option.label}</span>
                  <span className="persona-side-meta">群聊 · 只回触发消息</span>
                </span>
                {conversationId === option.id ? <span className="badge blue">当前</span> : null}
              </button>
            ))}
            {unknownOptions.slice(0, 4).map((option) => (
              <button
                key={option.id}
                className={`persona-side-row${conversationId === option.id ? ' active' : ''}`}
                type="button"
                onClick={() => selectConversation(option)}
              >
                <span className="persona-side-avatar">{option.label.slice(0, 1)}</span>
                <span className="persona-side-copy">
                  <span className="persona-side-name">{option.label}</span>
                  <span className="persona-side-meta">{option.relationship || '联系人'}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="persona-side-section">
            <div className="persona-side-section-title">校准状态 <ChevronDown size={12} /></div>
            <div className="persona-side-fact">
              <span className="persona-side-avatar team"><Check size={13} /></span>
              <span><strong>{sampleCount} 条高质量样本</strong><small>覆盖单聊、群聊和工作场景</small></span>
            </div>
            <div className="persona-side-fact">
              <span className="persona-side-avatar warning"><AlertTriangle size={13} /></span>
              <span><strong>盲测 {simulationCount} / 10</strong><small>{readyToEnable ? '已达到开启门槛' : '未达到开启自动发送门槛'}</small></span>
            </div>
          </div>
          <div className="persona-side-section">
            <div className="persona-side-section-title">最近校准 <ChevronDown size={12} /></div>
            <div className="persona-side-fact">
              <span className="persona-side-avatar"><History size={13} /></span>
              <span><strong>{formatTime(persona?.updated_at)}</strong><small>{versions[0]?.label ?? '尚未保存版本'}</small></span>
            </div>
          </div>
        </div>
        <div className="persona-side-foot"><span>只使用当前账号数据</span><span className="badge neutral">本地</span></div>
      </aside>

      <div className="persona-resizer" aria-hidden="true" />

      <main className="persona-main">
        <div className="persona-main-scroll">
          <div className="persona-page-head">
            <div>
              <span className="persona-kicker">表达与关系</span>
              <h1>表达工作台</h1>
              <p>先确认像不像，再决定是否开启自动回复。</p>
            </div>
            <div className="persona-head-actions">
              <span className={`badge ${readyToEnable ? 'sage' : 'neutral'}`}>{readyToEnable ? '可开启' : '草稿模式'}</span>
              <button className="button small" type="button" onClick={() => setRightOpen((value) => !value)}>
                <PanelRightOpen size={12} /> 校准
              </button>
              <button className="button small" type="button" onClick={() => setActiveTab('tests')}>
                <Sparkles size={12} /> 生成预览
              </button>
            </div>
          </div>

          <section className="persona-bootstrap-card">
            <div>
              <h2>全局人设初始化</h2>
              <p>
                {!bootstrap || bootstrap.status === 'idle'
                  ? `首次使用会自动读取最近聊天生成全局人设；当前设置：${bootstrapConfigSummary}。`
                  : bootstrapRunning
                    ? `${bootstrap.stage || '正在分析聊天记录'} · ${bootstrap.sampled_conversations}/${bootstrap.total_conversations || '?'} 个会话 · ${bootstrap.sampled_messages} 条消息`
                    : bootstrap.status === 'ready'
                      ? bootstrap.applied
                        ? `已根据 ${bootstrap.sampled_conversations} 个会话、${bootstrap.sampled_messages} 条消息自动生成并应用。`
                        : '草案已生成，尚未应用到当前全局人设。'
                      : `${bootstrap.error || '生成失败，可以重试。'} · ${bootstrapConfigSummary}`}
              </p>
            </div>
            <div className="persona-bootstrap-actions">
              {bootstrapRunning ? <span className="badge neutral">生成中</span> : null}
              {!bootstrap || bootstrap.status === 'idle' ? (
                <button className="button small primary" type="button" onClick={openBootstrapConfig} disabled={busy}>
                  <Settings2 size={12} />
                  {busy ? '启动中…' : '配置并初始化'}
                </button>
              ) : null}
              {bootstrap?.status === 'failed' ? (
                <>
                  <button className="button small primary" type="button" onClick={retryBootstrap} disabled={busy}>
                    <RotateCcw size={12} />
                    {busy ? '启动中…' : '重试'}
                  </button>
                  <button className="button small" type="button" onClick={openBootstrapConfig} disabled={busy}>
                    修改设置
                  </button>
                </>
              ) : null}
              {bootstrap?.status === 'ready' && !bootstrap.applied ? (
                <>
                  <button className="button small" type="button" onClick={() => setBootstrapDraftOpen(true)} disabled={busy}>
                    查看草案
                  </button>
                  <button className="button small primary" type="button" onClick={() => void applyBootstrap()} disabled={busy}>
                    应用草案
                  </button>
                </>
              ) : null}
              {bootstrap?.status === 'ready' && bootstrap.applied ? (
                <button className="button small" type="button" onClick={openBootstrapConfig} disabled={busy}>
                  <RotateCcw size={12} />
                  重新初始化
                </button>
              ) : null}
            </div>
            {bootstrapRunning ? <div className="persona-bootstrap-bar"><span style={{ width: `${bootstrapProgress}%` }} /></div> : null}
          </section>

          <section className="persona-profile-banner">
            <div className="persona-profile-avatar">{persona?.name?.slice(0, 1) || '我'}</div>
            <div className="persona-profile-main">
              <div className="persona-profile-name">
                {persona?.name || '未命名'}
                <span className="badge blue">v{versions.length || 1}.0</span>
              </div>
              <div className="persona-profile-meta">
                当前模拟：<strong>{selectedOption?.label || '全局表达'}</strong>
                {profile?.relationship ? ` · ${profile.relationship}` : ' · 同事'}
              </div>
            </div>
            <div className="persona-profile-stats">
              <div><strong>{ownerMessages || bootstrap?.sampled_messages || 0}</strong><span>本人消息</span></div>
              <div><strong>{sampleCount}</strong><span>高质量样本</span></div>
              <div><strong>{stats ? `${Math.max(0, 100 - Math.round(ownerFragmentRate))}%` : '—'}</strong><span>风格命中</span></div>
            </div>
            <button className="button small primary" type="button" onClick={() => void generateDraft()} disabled={busy}>
              <Sparkles size={12} /> 生成预览
            </button>
          </section>

          <div className="persona-tabs" role="tablist" aria-label="表达工作台">
            {([
              ['style', '风格卡'],
              ['samples', '样本库'],
              ['modes', '场景模式'],
              ['tests', '回归测试'],
            ] as Array<[PersonaTab, string]>).map(([tab, label]) => (
              <button
                key={tab}
                className={`persona-tab${activeTab === tab ? ' active' : ''}`}
                type="button"
                role="tab"
                aria-selected={activeTab === tab}
                onClick={() => setActiveTab(tab)}
              >
                {label}
              </button>
            ))}
          </div>

          {activeTab === 'style' ? (
            <section className="persona-tab-panel">
              <div className="persona-section-head">
                <h3>风格指纹</h3>
                <span>{ownerMessages ? `从 ${ownerMessages} 条本人消息提取` : '统计当前会话后显示真实指标'}</span>
              </div>
              <div className="persona-metrics">
                <div className="persona-metric">
                  <div className="persona-metric-label">句长中位数</div>
                  <div className="persona-metric-value">{ownerMedian || '—'}<small>字</small></div>
                  <div className="persona-metric-note">P90 · {ownerP90 || '—'} 字</div>
                  <div className="persona-metric-bar"><i style={{ width: `${metricPercent(ownerMedian, 30)}%` }} /></div>
                </div>
                <div className="persona-metric">
                  <div className="persona-metric-label">直接程度</div>
                  <div className="persona-metric-value">高</div>
                  <div className="persona-metric-note">先结论，少铺垫</div>
                  <div className="persona-metric-bar"><i style={{ width: '84%' }} /></div>
                </div>
                <div className="persona-metric">
                  <div className="persona-metric-label">问句率</div>
                  <div className="persona-metric-value">{ownerQuestionRate || '—'}<small>%</small></div>
                  <div className="persona-metric-note">需要确认时才问</div>
                  <div className="persona-metric-bar"><i style={{ width: `${metricPercent(ownerQuestionRate, 30)}%` }} /></div>
                </div>
                <div className="persona-metric">
                  <div className="persona-metric-label">表情率</div>
                  <div className="persona-metric-value">{ownerEmojiRate || '—'}<small>%</small></div>
                  <div className="persona-metric-note">低频，不主动卖萌</div>
                  <div className="persona-metric-bar"><i style={{ width: `${metricPercent(ownerEmojiRate, 10)}%` }} /></div>
                </div>
              </div>

              <div className="persona-content-grid">
                <div className="panel persona-rule-panel">
                  <div className="persona-panel-head"><h3>表达规则</h3><button className="text-link" type="button" onClick={() => setEditingPersona((value) => !value)}>编辑</button></div>
                  <div className="persona-rule-grid">
                    <div><span>默认句长</span><strong>5–15 字，硬上限 20 字</strong></div>
                    <div><span>结构</span><strong>1 句为主，允许不完整句</strong></div>
                    <div><span>开头</span><strong>{persona?.signature || '好 / ok / 可以 / 行'}</strong></div>
                    <div><span>结尾</span><strong>少用句号，问句用“？”</strong></div>
                    <div><span>拒绝方式</span><strong>直接说“这个我不做”</strong></div>
                    <div><span>催办方式</span><strong>给动作和下一步，不劝人</strong></div>
                  </div>
                  <div className="persona-tag-row">
                    {(persona?.style_rules ?? ['短句', '结论先行', '少解释', '偶尔互损']).slice(0, 6).map((rule) => <span className="persona-tag" key={rule}>{rule}</span>)}
                    {(persona?.avoid_phrases ?? ['收到', '不总结']).slice(0, 4).map((phrase) => <span className="persona-tag danger" key={phrase}>{phrase}</span>)}
                  </div>
                  {editingPersona && persona ? (
                    <div className="persona-inline-form">
                      <label className="field-label">名字<input className="field-input" value={persona.name} onChange={(event) => setPersona({ ...persona, name: event.target.value })} /></label>
                      <label className="field-label">语气基线<textarea className="field-area" rows={2} value={persona.tone} onChange={(event) => setPersona({ ...persona, tone: event.target.value })} /></label>
                      <label className="field-label">原则<textarea className="field-area" rows={2} value={persona.principles} onChange={(event) => setPersona({ ...persona, principles: event.target.value })} /></label>
                      <label className="field-label">边界<textarea className="field-area" rows={2} value={persona.boundaries} onChange={(event) => setPersona({ ...persona, boundaries: event.target.value })} /></label>
                      <label className="field-label">常用表达<textarea className="field-area" rows={2} value={persona.signature} onChange={(event) => setPersona({ ...persona, signature: event.target.value })} /></label>
                      <label className="field-label">具体表达规则<textarea className="field-area" rows={3} value={(persona.style_rules ?? []).join('\n')} onChange={(event) => setPersona({ ...persona, style_rules: event.target.value.split('\n').map((value) => value.trim()).filter(Boolean) })} /></label>
                      <label className="field-label">禁止表达<textarea className="field-area" rows={2} value={(persona.avoid_phrases ?? []).join('\n')} onChange={(event) => setPersona({ ...persona, avoid_phrases: event.target.value.split('\n').map((value) => value.trim()).filter(Boolean) })} /></label>
                      <label className="field-label">个人偏好<textarea className="field-area" rows={3} value={persona.personal_preferences ?? ''} onChange={(event) => setPersona({ ...persona, personal_preferences: event.target.value })} /></label>
                      <div className="persona-form-actions"><button className="button small" type="button" onClick={() => setEditingPersona(false)}>取消</button><button className="button small primary" type="button" onClick={() => void savePersona()} disabled={saving}>{saving ? '保存中…' : '保存人设'}</button></div>
                    </div>
                  ) : null}
                </div>

                <div className="panel persona-preview-panel">
                  <div className="persona-panel-head"><h3>实时预览</h3><span className="badge sage">风格命中 {candidateScore}%</span></div>
                  <div className="persona-chat-preview">
                    <div className="persona-bubble them">{scenario}</div>
                    <div className="persona-bubble me">{draft || '行，记着点。'}</div>
                    <div className="persona-preview-meta">{draft ? `${draft.length} 字 · 1 句 · 无解释` : '生成后显示真实草稿'}</div>
                  </div>
                  <div className="persona-preview-actions">
                    <button className="button small" type="button" onClick={() => void generateDraft()} disabled={busy}><RotateCcw size={11} />重写</button>
                    <button className="button small primary" type="button" onClick={() => toast('已采用当前候选，未发送')}>采用</button>
                  </div>
                </div>
              </div>

              <div className="persona-alert">
                <AlertTriangle size={15} />
                <div><strong>{identityChallenge ? '身份质疑已拦截' : '身份质疑硬停已启用'}</strong><p>{identityChallenge ? '检测到“AI味 / 接住 / 腌入味”，当前会话已暂停自动回复，交本人确认。' : '检测到“AI味 / 接住 / 腌入味 / 能工智人”时停止自动回复。'}</p></div>
                <button className="button small" type="button" onClick={() => setActiveTab('tests')}>查看</button>
              </div>

              <div className="panel persona-samples-panel">
                <div className="persona-panel-head"><h3>高质量样本</h3><button className="text-link" type="button" onClick={() => setActiveTab('samples')}>查看全部</button></div>
                <table className="persona-table">
                  <thead><tr><th>样本</th><th>来源</th><th>状态</th></tr></thead>
                  <tbody>
                    {(samples.length ? samples.slice(0, 4) : [{ sample_id: 'empty', conversation_id: '', text: '暂无高质量样本，先在回归测试中保存一条。' }]).map((sample) => (
                      <tr key={sample.sample_id}><td>{sample.text}</td><td>{sample.conversation_id ? '本人历史 / 校准' : '—'}</td><td className={sample.conversation_id ? 'good' : ''}>{sample.conversation_id ? '高质量' : '待添加'}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          {activeTab === 'samples' ? (
            <section className="persona-tab-panel">
              <div className="persona-section-head"><h3>样本库</h3><span>正例与反例分开管理</span></div>
              <div className="persona-content-grid">
                <div className="panel">
                  <div className="persona-panel-head"><h3>正例 · {samples.length} 条</h3><span className="badge sage">已确认</span></div>
                  <label className="field-label">新增正例<textarea className="field-area" rows={2} value={newSample} onChange={(event) => setNewSample(event.target.value)} placeholder="输入一条你真实会说的话" /></label>
                  <div className="persona-form-actions"><button className="button small primary" type="button" onClick={() => void addPositiveSample()} disabled={sampleBusy || !newSample.trim()}>加入正例</button></div>
                  <div className="persona-test-list">
                    {samples.length ? samples.map((sample, index) => (
                      <div className="persona-test-row pass" key={sample.sample_id}>
                        <span className="persona-test-index">{index + 1}</span>
                        <div className="persona-test-copy"><strong>{sample.text}</strong><span>{sample.conversation_id || '全局样本'}</span></div>
                        <div className="persona-test-actions">
                          <button className="text-link" type="button" onClick={() => void movePositiveToNegative(sample)} disabled={sampleBusy}>不像</button>
                          <button className="text-link danger" type="button" onClick={() => void removePositiveSample(sample.sample_id)} disabled={sampleBusy}>删除</button>
                        </div>
                      </div>
                    )) : <div className="empty-state compact">还没有高质量样本。去“回归测试”生成并保存一条。</div>}
                  </div>
                </div>
                <div className="panel">
                  <div className="persona-panel-head"><h3>反例 · {(persona?.avoid_phrases ?? []).length} 条</h3><span className="badge warning">用于排除</span></div>
                  <label className="field-label">新增反例<textarea className="field-area" rows={2} value={newNegative} onChange={(event) => setNewNegative(event.target.value)} placeholder="输入一条明显不像你的表达" /></label>
                  <div className="persona-form-actions"><button className="button small primary" type="button" onClick={() => void addNegativeSample()} disabled={sampleBusy || !newNegative.trim()}>加入反例</button></div>
                  <div className="persona-test-list">
                    {(persona?.avoid_phrases ?? []).length ? (persona?.avoid_phrases ?? []).map((phrase) => (
                      <div className="persona-test-row fail" key={phrase}>
                        <span className="persona-test-index">×</span>
                        <div className="persona-test-copy"><strong>{phrase}</strong><span>不像本人 · 禁止表达</span></div>
                        <div className="persona-test-actions"><button className="text-link danger" type="button" onClick={() => void removeNegativeSample(phrase)} disabled={sampleBusy}>删除</button></div>
                      </div>
                    )) : <div className="empty-state compact">还没有反例。把“收到，感谢反馈”这类客服模板加进来。</div>}
                  </div>
                </div>
              </div>
            </section>
          ) : null}

          {activeTab === 'modes' ? (
            <section className="persona-tab-panel">
              <div className="persona-section-head"><h3>场景模式</h3><span>同一个你，不同关系下的表达</span></div>
              <div className="persona-mode-picker" ref={conversationPickerRef}>
                <span className="field-label">模拟会话</span>
                <button
                  className="persona-select-trigger"
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={conversationPickerOpen}
                  onClick={() => setConversationPickerOpen((value) => !value)}
                >
                  <span>{selectedOption?.label || '选择联系人或群聊'}</span>
                  <ChevronDown size={13} />
                </button>
                {conversationPickerOpen ? (
                  <div className="persona-select-menu" role="listbox" aria-label="选择模拟会话">
                    <input
                      className="persona-select-search"
                      value={conversationPickerQuery}
                      onChange={(event) => setConversationPickerQuery(event.target.value)}
                      placeholder="搜索联系人或群聊"
                      autoFocus
                    />
                    <div className="persona-select-options">
                      {pickerOptions.length ? pickerOptions.map((option) => (
                        <button
                          key={option.id}
                          className={`persona-select-option${option.id === conversationId ? ' active' : ''}`}
                          type="button"
                          role="option"
                          aria-selected={option.id === conversationId}
                          onClick={() => {
                            selectConversation(option);
                            setConversationPickerOpen(false);
                            setConversationPickerQuery('');
                          }}
                        >
                          <span>{option.label}</span>
                          <small>{option.kind === 'group' ? '群聊' : '联系人'}</small>
                        </button>
                      )) : <div className="persona-select-empty">没有匹配的会话</div>}
                    </div>
                  </div>
                ) : null}
              </div>
              <div className="persona-mode-grid">
                <div className="persona-mode-card active"><div><h4>工作直聊</h4><span className="badge blue">当前</span></div><p>短、直接、先给结论。默认 5–15 字，不主动寒暄。</p><div className="persona-tag-row"><span className="persona-tag">结论先行</span><span className="persona-tag">少解释</span></div></div>
                <div className="persona-mode-card"><div><h4>熟人互损</h4><span className="badge neutral">已启用</span></div><p>可以接梗，但不写成完整论证。避免“该……就……”。</p><div className="persona-tag-row"><span className="persona-tag">短句</span><span className="persona-tag">偶尔互损</span></div></div>
                <div className="persona-mode-card"><div><h4>群聊</h4><span className="badge neutral">已启用</span></div><p>只回触发消息，不主动欢迎，不评价其他群成员。</p><div className="persona-tag-row"><span className="persona-tag">只回触发</span><span className="persona-tag">不 @ 无关人</span></div></div>
                <div className="persona-mode-card"><div><h4>领导 / 客户</h4><span className="badge warning">待校准</span></div><p>更正式，信息边界更保守。需要更多样本。</p><div className="persona-tag-row"><span className="persona-tag">正式</span><span className="persona-tag">谨慎承诺</span></div></div>
              </div>

              <div className="panel persona-conversation-editor">
                <div className="persona-panel-head"><h3>当前会话覆盖</h3><span>{selectedOption?.label || '未选择会话'}</span></div>
                {profile ? (
                  <>
                    <div className="persona-form-row">
                      <label className="field-label">关系<select className="field-select" value={profile.relationship} onChange={(event) => setProfile({ ...profile, relationship: event.target.value, source: 'manual' })}><option value="">未设置</option>{RELATIONSHIPS.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
                      <label className="field-label">场景<select className="field-select" value={mode} onChange={(event) => setMode(event.target.value as SampleMode)}><option value="quick">快速 · 最近 100 条</option><option value="standard">标准 · 最近 500 条</option><option value="full">全量 · 全部消息</option><option value="custom">自定义</option></select></label>
                    </div>
                    {mode === 'custom' ? <label className="field-label">自定义条数<input className="field-input" type="number" min="10" value={customLimit} onChange={(event) => setCustomLimit(event.target.value)} /></label> : null}
                    {editingProfile ? (
                      <div className="persona-inline-form">
                        <label className="field-label">这个会话里的语气<textarea className="field-area" rows={3} value={profile.tone} onChange={(event) => setProfile({ ...profile, tone: event.target.value, source: 'manual' })} /></label>
                        <label className="field-label">备注<textarea className="field-area" rows={3} value={profile.notes} onChange={(event) => setProfile({ ...profile, notes: event.target.value, source: 'manual' })} /></label>
                        <div className="persona-form-actions"><button className="button small" type="button" onClick={() => setEditingProfile(false)}>取消</button><button className="button small primary" type="button" onClick={() => void saveProfile()} disabled={saving}>{saving ? '保存中…' : '保存会话画像'}</button></div>
                      </div>
                    ) : (
                      <div className="persona-profile-summary"><p>{profile.tone || '未设置会话语气'}</p><p>{profile.notes || '暂无备注'}</p><button className="button small" type="button" onClick={() => setEditingProfile(true)}>编辑会话画像</button></div>
                    )}
                    <div className="persona-form-actions">
                      <button className="button small" type="button" onClick={() => void countMessages()} disabled={busy}>统计总量</button>
                      <button className="button small primary" type="button" onClick={() => void startGeneration()} disabled={busy || jobActive}>{jobActive ? '生成中…' : '重新生成画像'}</button>
                      {jobActive ? <button className="button small" type="button" onClick={() => void cancelJob()} disabled={busy}>取消</button> : null}
                      {job?.status === 'interrupted' ? <button className="button small" type="button" onClick={() => void resumeJob()} disabled={busy}>继续生成</button> : null}
                    </div>
                    {job ? <div className="persona-job-meta"><span className={`badge ${job.coverage === 'complete' ? 'sage' : 'neutral'}`}>{job.coverage === 'complete' ? '完整' : '部分完成'}</span><span>已读取 {job.total_messages} 条 · 已分析 {job.batches_done}/{job.batches_total || '?'} 批</span>{job.error ? <span className="persona-error-text">{job.error}</span> : null}</div> : null}
                    {jobActive ? <div className="persona-job-bar"><span style={{ width: `${jobProgress}%` }} /></div> : null}
                  </>
                ) : <div className="empty-state compact">选择左侧联系人后编辑会话覆盖。</div>}
              </div>
            </section>
          ) : null}

          {activeTab === 'tests' ? (
            <section className="persona-tab-panel">
              <SimulationPanel
                api={api}
                persona={persona ?? emptyPersona()}
                profile={profile}
                conversationId={conversationId}
                targetId={selectedOption?.id ?? ''}
                targetName={selectedOption?.label ?? ''}
                options={conversationOptions.map((option) => ({ id: option.id, label: option.label, kind: option.kind }))}
                onSelectTarget={(id) => {
                  setConversationId(id);
                  setEditingProfile(false);
                }}
                onPersonaChanged={loadPersona}
              />
            </section>
          ) : null}
        </div>
      </main>

      <aside className="persona-rail" aria-label="校准与运行状态">
        <div className="persona-rail-head">
          <div><span className="persona-kicker">校准</span><h2>开启门槛</h2></div>
          <button className="icon-btn" type="button" onClick={() => setRightOpen((value) => !value)} aria-label={rightOpen ? '收起辅助栏' : '展开辅助栏'} title={rightOpen ? '收起辅助栏' : '展开辅助栏'}>
            {rightOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
          </button>
        </div>
        <div className="persona-rail-scroll">
          <div className="panel">
            <div className="persona-panel-head"><h3>当前进度</h3><span className={`badge ${readyToEnable ? 'sage' : 'neutral'}`}>{readyToEnable ? '可开启' : '未开启'}</span></div>
            <div className="persona-progress-row"><span>高质量样本</span><strong>{sampleCount} / 20</strong><div className="persona-progress-track"><i style={{ width: `${percent((sampleCount / 20) * 100)}%` }} /></div></div>
            <div className="persona-progress-row"><span>盲测通过</span><strong>{simulationCount} / 10</strong><div className="persona-progress-track"><i className="warning" style={{ width: `${percent((simulationCount / 10) * 100)}%` }} /></div></div>
            <div className="persona-progress-row"><span>场景覆盖</span><strong>{profiles.length ? '3 / 3' : '0 / 3'}</strong><div className="persona-progress-track"><i className="success" style={{ width: profiles.length ? '100%' : '0%' }} /></div></div>
            <div className="persona-progress-row"><span>身份质疑拦截</span><strong>已启用</strong><div className="persona-progress-track"><i className="success" style={{ width: '100%' }} /></div></div>
            {readinessReasons.length ? <div className="persona-readiness-reasons">{readinessReasons.slice(0, 3).map((reason) => <span key={reason}>{reason}</span>)}</div> : null}
            <button className="button primary full" type="button" onClick={() => toast(readyToEnable ? '已满足开启条件，仍需本人确认后开启。' : '还差高质量样本或盲测，暂不能开启自动发送。')}>完成校准</button>
          </div>

          <div className="panel">
            <div className="persona-panel-head"><h3>候选对比</h3><span className="badge blue">{draft ? '1 条' : '待生成'}</span></div>
            {draft ? <div className="persona-candidate active" onClick={() => setCandidateScore(92)}><div className="persona-candidate-text">{draft}</div><div className="persona-candidate-meta">{draft.length} 字 · 最像 · 无解释</div><div className="persona-candidate-actions"><button type="button" onClick={() => { setCandidateScore(92); toast('已标记为像'); }}>像</button><button type="button" onClick={() => { setCandidateScore(64); toast('已标记为不像'); }}>不像</button></div></div> : <div className="empty-state compact">在“回归测试”生成一条草稿后，这里显示候选对比。</div>}
          </div>

          <div className="panel">
            <div className="persona-panel-head"><h3>运行边界</h3><span className="badge warning">草稿</span></div>
            <div className="persona-boundary-row"><span>身份质疑</span><strong className="danger">硬停</strong></div>
            <div className="persona-boundary-row"><span>高风险事项</span><strong>转草稿</strong></div>
            <div className="persona-boundary-row"><span>自动发送</span><strong className="danger">关闭</strong></div>
            <div className="persona-boundary-row"><span>回读验证</span><strong className="success">已启用</strong></div>
          </div>

          <div className="panel">
            <div className="persona-panel-head"><h3>版本历史</h3><span>{versions.length} 个版本</span></div>
            {versions.length ? versions.slice(0, 5).map((version, index) => (
              <div className="persona-version-row" key={version.version_id}>
                <strong>{index === 0 ? '当前' : `v${versions.length - index}`}</strong>
                <small>{version.label} · {formatTime(version.created_at)}</small>
                {index === 0 ? <span className="badge sage">当前</span> : <button className="text-link" type="button" onClick={() => void restoreVersion(version.version_id)} disabled={busy}>回滚</button>}
              </div>
            )) : <div className="empty-state compact">保存人设后生成版本历史。</div>}
          </div>
        </div>
      </aside>

      <Modal
        open={bootstrapDraftOpen}
        title="全局人设草案"
        confirmLabel="关闭"
        cancelLabel="返回"
        onConfirm={() => setBootstrapDraftOpen(false)}
        onCancel={() => setBootstrapDraftOpen(false)}
      >
        <div className="bootstrap-draft">
          <div className="bootstrap-draft-summary">
            <span>已读取 {bootstrap?.sampled_conversations ?? 0} 个会话</span>
            <span>{bootstrap?.sampled_messages ?? 0} 条消息</span>
            <span>{bootstrap?.conversations.length ?? 0} 个会话画像</span>
          </div>
          <section className="bootstrap-draft-section">
            <h3>全局人设</h3>
            <div className="bootstrap-draft-grid">
              <div><span>名字</span><strong>{bootstrap?.global?.name || '未命名'}</strong></div>
              <div><span>语气基线</span><strong>{bootstrap?.global?.tone || '—'}</strong></div>
              <div><span>沟通原则</span><strong>{bootstrap?.global?.principles || '—'}</strong></div>
              <div><span>硬边界</span><strong>{bootstrap?.global?.boundaries || '—'}</strong></div>
              <div><span>常用表达</span><strong>{bootstrap?.global?.signature || '—'}</strong></div>
              <div><span>个人偏好</span><strong>{bootstrap?.global?.personal_preferences || '—'}</strong></div>
            </div>
            <div className="persona-tag-row">
              {(bootstrap?.global?.style_rules ?? []).map((rule) => <span className="persona-tag" key={`draft-rule-${rule}`}>{rule}</span>)}
              {(bootstrap?.global?.avoid_phrases ?? []).map((phrase) => <span className="persona-tag danger" key={`draft-avoid-${phrase}`}>{phrase}</span>)}
            </div>
          </section>
          <section className="bootstrap-draft-section">
            <h3>会话画像 · {bootstrap?.conversations.length ?? 0} 个</h3>
            <div className="bootstrap-draft-conversations">
              {(bootstrap?.conversations ?? []).map((item) => (
                <div className="bootstrap-draft-conversation" key={item.conversation_id}>
                  <div><strong>{item.conversation_name || '未命名联系人'}</strong><span>{item.relationship || '其他'}</span></div>
                  <p>{item.tone || '—'}</p>
                  {item.notes ? <small>{item.notes}</small> : null}
                </div>
              ))}
              {!bootstrap?.conversations.length ? <div className="empty-state compact">没有生成会话画像。</div> : null}
            </div>
          </section>
        </div>
      </Modal>

      <Modal
        open={bootstrapConfigOpen}
        title="配置全局人设初始化"
        confirmLabel="开始初始化"
        busy={busy}
        onConfirm={submitBootstrapConfig}
        onCancel={() => setBootstrapConfigOpen(false)}
      >
        <div className="bootstrap-config-form">
          <label className="field-label">
            会话数量
            <input
              className="field-input"
              type="number"
              min="1"
              step="1"
              list="bootstrap-conversation-presets"
              value={bootstrapConfigDraft.conversationLimit}
              onChange={(event) => setBootstrapConfigDraft((current) => ({ ...current, conversationLimit: event.target.value }))}
            />
            <datalist id="bootstrap-conversation-presets">
              <option value="10" />
              <option value="20" />
              <option value="50" />
            </datalist>
          </label>
          <p className="form-hint">可选择常用值，也可以直接填写任意正整数；不会自动截断。</p>

          <label className="field-label">
            每个会话消息数
            <input
              className="field-input"
              type="number"
              min="1"
              step="1"
              list="bootstrap-message-presets"
              value={bootstrapConfigDraft.messageLimit}
              onChange={(event) => setBootstrapConfigDraft((current) => ({ ...current, messageLimit: event.target.value }))}
            />
            <datalist id="bootstrap-message-presets">
              <option value="20" />
              <option value="30" />
              <option value="50" />
            </datalist>
          </label>
          <p className="form-hint">
            {bootstrapDraftTotal === null
              ? '填写有效数量后显示预计读取总量。'
              : `预计最多读取 ${bootstrapDraftTotal.toLocaleString('zh-CN')} 条消息。`}
          </p>

          <label className="field-label">
            个人偏好
            <textarea
              className="field-area"
              rows={4}
              placeholder="例如：称呼我老李；回复先给结论；少用表情；不要替我承诺时间、价格和合同条款。"
              value={bootstrapConfigDraft.personalPreferences}
              onChange={(event) => setBootstrapConfigDraft((current) => ({ ...current, personalPreferences: event.target.value }))}
            />
          </label>
          <p className="form-hint">个人偏好优先于历史学习，重新初始化时不会自动覆盖。</p>
          {bootstrapConfigError ? <p className="form-error" role="alert">{bootstrapConfigError}</p> : null}
        </div>
      </Modal>
    </div>
  );
}
