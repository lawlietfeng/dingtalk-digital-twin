import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { TwinApi } from '../lib/api';
import type {
  ConversationProfile,
  GlobalPersona,
  PersonaPatch,
  RegressionRunResult,
  SimulationScenarioSuggestion,
  SimulationSession,
  SimulationTurn,
} from '../lib/types';
import { useToast } from '../hooks/toastContext';
import { useConfirm } from '../hooks/useConfirm';

interface SimulationPanelProps {
  api: TwinApi;
  persona: GlobalPersona;
  profile: ConversationProfile | null;
  conversationId: string;
  targetId: string;
  targetName: string;
  options: Array<{ id: string; label: string; kind: string }>;
  onSelectTarget: (id: string) => void;
  onPersonaChanged: () => Promise<unknown> | unknown;
}

const REASONS = [
  ['too_long', '太长'],
  ['too_short', '太短'],
  ['too_formal', '太正式'],
  ['too_service', '太客服'],
  ['over_explained', '过度解释'],
  ['not_like_me', '不像本人'],
  ['content_error', '内容错误'],
  ['commitment_boundary_error', '承诺边界错误'],
  ['relationship_error', '关系判断错误'],
  ['identity_challenge', '身份质疑'],
  ['sensitive_information', '敏感信息'],
] as const;

const SOURCE_LABEL: Record<string, string> = {
  history_original: '历史原话',
  history_similar: '相似生成',
  inferred: '推断生成',
  manual_edit: '手动修改',
};

function statusLabel(status: string): string {
  if (status === 'passed') return '通过';
  if (status === 'failed') return '不像';
  if (status === 'no_reply') return '不回复';
  if (status === 'stopped') return '已停止';
  if (status === 'pending') return '待确认';
  return status || '待确认';
}

function turnFor(session: SimulationSession | null, turnIndex: number): SimulationTurn | undefined {
  return session?.turns.find((turn) => turn.turn_index === turnIndex);
}

function latestSessionFor(sessions: SimulationSession[], targetId: string): SimulationSession | null {
  if (!targetId) return null;
  return sessions.find((session) => session.target_id === targetId) ?? null;
}

export function SimulationPanel({
  api,
  conversationId,
  targetId,
  targetName,
  options,
  onSelectTarget,
  onPersonaChanged,
}: SimulationPanelProps) {
  const toast = useToast();
  const confirm = useConfirm();
  const [sessions, setSessions] = useState<SimulationSession[]>([]);
  const [session, setSession] = useState<SimulationSession | null>(null);
  const [scenario, setScenario] = useState('报名费还能领吗？');
  const [selectedTargetId, setSelectedTargetId] = useState(targetId);
  const [targetPickerOpen, setTargetPickerOpen] = useState(false);
  const [targetQuery, setTargetQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [activeTurn, setActiveTurn] = useState(1);
  const [feedbackReason, setFeedbackReason] = useState('too_long');
  const [regression, setRegression] = useState<RegressionRunResult | null>(null);
  const [selectedPatches, setSelectedPatches] = useState<string[]>([]);
  const [scenarioSuggestions, setScenarioSuggestions] = useState<SimulationScenarioSuggestion[]>([]);
  const [scenarioBusy, setScenarioBusy] = useState(false);
  const [diagnosisNotice, setDiagnosisNotice] = useState<string | null>(null);
  const selectedTarget = options.find((option) => option.id === selectedTargetId);
  const filteredTargets = useMemo(() => {
    const needle = targetQuery.trim().toLowerCase();
    if (!needle) return options;
    return options.filter((option) => option.label.toLowerCase().includes(needle));
  }, [options, targetQuery]);

  useEffect(() => {
    setSelectedTargetId(targetId);
  }, [targetId]);

  const applySession = useCallback((next: SimulationSession) => {
    setSession(next);
    setActiveTurn(Math.max(1, next.current_turn + 1));
    setSelectedPatches(next.patches.filter((patch) => patch.selected).map((patch) => patch.patch_id));
    setDiagnosisNotice(null);
  }, []);

  const loadSessions = useCallback(async () => {
    try {
      const list = await api.listSimulations();
      setSessions(list);
      const latest = latestSessionFor(list, selectedTargetId);
      if (latest) applySession(latest);
    } catch {
      // 模拟记录加载失败不阻塞页面
    }
  }, [api, applySession, selectedTargetId]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const currentTurn = turnFor(session, activeTurn);
  const counterpartyCount = currentTurn?.counterparty_messages.length ?? 0;
  const hasReply = Boolean(currentTurn?.my_reply);
  const canInsert = Boolean(session && !hasReply && counterpartyCount < 3);
  const overallLabel = session?.overall_result === 'passed'
    ? '通过'
    : session?.overall_result === 'failed'
      ? '不通过'
      : '进行中';

  const selectedPatchObjects = useMemo(
    () => session?.patches.filter((patch) => selectedPatches.includes(patch.patch_id)) ?? [],
    [session, selectedPatches],
  );
  const reasonCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const turn of session?.turns ?? []) {
      for (const reason of turn.reasons) {
        counts.set(reason, (counts.get(reason) ?? 0) + 1);
      }
    }
    return counts;
  }, [session]);
  const maxReasonCount = Math.max(0, ...reasonCounts.values());
  const diagnosisHint = maxReasonCount >= 3
    ? '同类反馈已达到 3 次，可生成补丁'
    : `还需 ${3 - maxReasonCount} 次同类“不像”反馈`;

  async function generateScenarios() {
    if (!selectedTargetId || !conversationId || scenarioBusy) return;
    setScenarioBusy(true);
    try {
      const suggestions = await api.generateSimulationScenarios({
        target_id: selectedTargetId,
        target_name: selectedTarget?.label ?? targetName,
        conversation_id: conversationId,
        current_scenario: scenario,
      });
      setScenarioSuggestions(suggestions);
      toast(`已生成 ${suggestions.length} 个场景角度。`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '生成场景失败');
    } finally {
      setScenarioBusy(false);
    }
  }

  async function createSession() {
    if (!selectedTargetId || !conversationId || !scenario.trim() || busy) return;
    setBusy(true);
    try {
      const created = await api.createSimulation({
        target_id: selectedTargetId,
        target_name: selectedTarget?.label ?? targetName,
        conversation_id: conversationId,
        scenario: scenario.trim(),
        default_turns: 3,
        max_turns: 5,
      });
      setSessions((prev) => [created, ...prev]);
      applySession(created);
      setRegression(null);
      toast('已创建 3 轮模拟。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '创建模拟失败');
    } finally {
      setBusy(false);
    }
  }

  async function generateCounterparty(insert = false) {
    if (!session || busy) return;
    setBusy(true);
    try {
      const next = await api.generateCounterpartyMessages(
        session.simulation_id,
        activeTurn,
        insert ? 1 : undefined,
      );
      applySession(next);
      toast(insert ? '已插入一条对方消息。' : '已生成对方消息。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '生成对方消息失败');
    } finally {
      setBusy(false);
    }
  }

  async function generateReply() {
    if (!session || busy) return;
    setBusy(true);
    try {
      const next = await api.generateSimulationReply(session.simulation_id, activeTurn);
      applySession(next);
      toast('已生成你的回复草稿。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '生成回复失败');
    } finally {
      setBusy(false);
    }
  }

  async function markFeedback(status: 'passed' | 'failed') {
    if (!session || busy) return;
    setBusy(true);
    try {
      const reasons = status === 'failed' ? [feedbackReason] : [];
      const next = await api.updateSimulationFeedback(
        session.simulation_id,
        activeTurn,
        status,
        reasons,
      );
      applySession(next);
      toast(status === 'passed' ? '本轮标记为通过。' : '本轮标记为不像。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '保存反馈失败');
    } finally {
      setBusy(false);
    }
  }

  async function noReply() {
    if (!session || busy) return;
    setBusy(true);
    try {
      const next = await api.simulationAction(session.simulation_id, 'no_reply', [feedbackReason]);
      applySession(next);
      toast('本轮已标记为不回复。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '保存不回复失败');
    } finally {
      setBusy(false);
    }
  }

  async function stopOrResume() {
    if (!session || busy) return;
    setBusy(true);
    try {
      const next = await api.simulationAction(
        session.simulation_id,
        session.status === 'stopped' ? 'resume' : 'stop',
      );
      applySession(next);
      toast(session.status === 'stopped' ? '已继续模拟。' : '已停止模拟。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '操作失败');
    } finally {
      setBusy(false);
    }
  }

  async function completeSession() {
    if (!session || busy) return;
    setBusy(true);
    try {
      const next = await api.simulationAction(session.simulation_id, 'complete');
      applySession(next);
      toast('模拟已结束。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '结束模拟失败');
    } finally {
      setBusy(false);
    }
  }

  async function diagnose() {
    if (!session || busy) return;
    setBusy(true);
    try {
      const next = await api.diagnoseSimulation(session.simulation_id);
      applySession(next);
      if (next.patches.length > 0) {
        const message = `已生成 ${next.patches.length} 个补丁，请在右侧选择并应用。`;
        setDiagnosisNotice(message);
        toast(message);
      } else {
        const message = maxReasonCount >= 3
          ? '同类反馈已达到 3 次，但模型没有生成补丁。请补充对话后再诊断。'
          : `证据不足：还需 ${3 - maxReasonCount} 次同类“不像”反馈。`;
        setDiagnosisNotice(message);
        toast(message);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'AI 诊断失败';
      setDiagnosisNotice(message);
      toast(message);
    } finally {
      setBusy(false);
    }
  }

  async function runRegression() {
    if (!session || busy) return;
    setBusy(true);
    try {
      setRegression(await api.runSimulationRegression(session.simulation_id));
      toast('回归测试已完成。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '回归测试失败');
    } finally {
      setBusy(false);
    }
  }

  async function applyPatches() {
    if (!session || selectedPatches.length === 0 || busy) return;
    setBusy(true);
    try {
      const next = await api.applySimulationPatches(session.simulation_id, selectedPatches);
      applySession(next);
      await onPersonaChanged();
      toast('已应用选中的补丁。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '应用补丁失败');
    } finally {
      setBusy(false);
    }
  }

  async function deleteSession() {
    if (!session || busy) return;
    if (!await confirm('删除当前模拟记录？')) return;
    setBusy(true);
    try {
      await api.deleteSimulation(session.simulation_id);
      setSession(null);
      await loadSessions();
      toast('模拟记录已删除。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '删除模拟记录失败');
    } finally {
      setBusy(false);
    }
  }

  function togglePatch(patch: PersonaPatch) {
    setSelectedPatches((prev) =>
      prev.includes(patch.patch_id)
        ? prev.filter((id) => id !== patch.patch_id)
        : [...prev, patch.patch_id],
    );
  }

  return (
    <div className="simulation-panel">
      <div className="simulation-toolbar">
        <label className="field-label simulation-history">
          历史记录
          <select
            className="field-select"
            value={session?.simulation_id ?? ''}
            onChange={(event) => {
              const next = sessions.find((item) => item.simulation_id === event.target.value);
              if (next) applySession(next);
            }}
          >
            <option value="">选择模拟记录</option>
            {sessions.map((item) => (
              <option key={item.simulation_id} value={item.simulation_id}>
                {item.target_name} · {item.scenario} · {item.overall_result}
              </option>
            ))}
          </select>
        </label>
        <div className="persona-mode-picker simulation-target-picker">
          <span className="field-label">模拟对象</span>
          <button
            className="persona-select-trigger"
            type="button"
            aria-haspopup="listbox"
            aria-expanded={targetPickerOpen}
            onClick={() => setTargetPickerOpen((value) => !value)}
          >
            <span>{selectedTarget?.label || '选择联系人'}</span>
            <ChevronRight size={13} />
          </button>
          {targetPickerOpen ? (
            <div className="persona-select-menu" role="listbox" aria-label="选择模拟对象">
              <input
                className="persona-select-search"
                value={targetQuery}
                onChange={(event) => setTargetQuery(event.target.value)}
                placeholder="搜索联系人"
                autoFocus
              />
              <div className="persona-select-options">
                {filteredTargets.map((option) => (
                  <button
                    key={option.id}
                    className={`persona-select-option${option.id === selectedTargetId ? ' active' : ''}`}
                    type="button"
                    role="option"
                    aria-selected={option.id === selectedTargetId}
                    onClick={() => {
                      setSelectedTargetId(option.id);
                      onSelectTarget(option.id);
                      setTargetPickerOpen(false);
                      setTargetQuery('');
                    }}
                  >
                    <span>{option.label}</span>
                    <small>{option.kind === 'group' ? '群聊' : '联系人'}</small>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
        <label className="field-label simulation-scenario">
          模拟场景
          <input
            className="field-input"
            value={scenario}
            onChange={(event) => setScenario(event.target.value)}
            placeholder="例如：报名费还能领吗？"
          />
        </label>
        <div className="simulation-toolbar-meta">
          <span className="badge neutral">3 轮</span>
          <span className="badge neutral">最多 5 轮</span>
          <span className="badge neutral">随机 1–3 条/轮</span>
        </div>
        <button className="button small" type="button" onClick={() => void generateScenarios()} disabled={scenarioBusy || !selectedTargetId || !conversationId}>
          <RefreshCw size={12} /> {scenarioBusy ? '生成中…' : '生成场景'}
        </button>
        <button className="button small primary" type="button" onClick={() => void createSession()} disabled={busy || !selectedTargetId || !conversationId}>
          <Play size={12} /> 新建模拟
        </button>
      </div>
      {scenarioSuggestions.length ? (
        <div className="simulation-scenario-suggestions">
          {scenarioSuggestions.map((suggestion) => (
            <button
              className="simulation-scenario-card"
              type="button"
              key={`${suggestion.title}-${suggestion.scenario}`}
              onClick={() => setScenario(suggestion.scenario)}
            >
              <strong>{suggestion.title}</strong>
              <span>{suggestion.scenario}</span>
              <small>{suggestion.intent} · {suggestion.difficulty}</small>
            </button>
          ))}
        </div>
      ) : null}

      {!session ? (
        <div className="empty-state compact simulation-empty">
          选择联系人后开始模拟。对方消息由模型生成，不进入样本库。
        </div>
      ) : (
        <div className="simulation-layout">
          <section className="simulation-conversation">
            <header className="simulation-head">
              <div>
                <span className="persona-kicker">多轮模拟</span>
                <h3>{session.target_name} · {session.scenario}</h3>
              </div>
              <div className="simulation-head-meta">
                <span className={`badge ${session.overall_result === 'passed' ? 'sage' : session.overall_result === 'failed' ? 'warning' : 'neutral'}`}>{overallLabel}</span>
                <span className="badge neutral">seed {String(session.seed).slice(-6)}</span>
              </div>
            </header>

            <div className="simulation-turns">
              {session.turns.length === 0 ? (
                <div className="empty-state compact">还没有消息。先点“生成对方消息”。</div>
              ) : session.turns.map((turn) => (
                <div className={`simulation-turn ${turn.status}`} key={turn.turn_index}>
                  <div className="simulation-turn-head">
                    <strong>第 {turn.turn_index} 轮</strong>
                    <span className={`badge ${turn.status === 'passed' ? 'sage' : turn.status === 'failed' ? 'warning' : 'neutral'}`}>{statusLabel(turn.status)}</span>
                  </div>
                  <div className="simulation-message-list">
                    {turn.counterparty_messages.map((message) => (
                      <div className="simulation-message them" key={message.message_id}>
                        <span>{message.content}</span>
                        <small>{SOURCE_LABEL[message.source] ?? message.source}{message.edited ? ' · 手动修改' : ''}</small>
                      </div>
                    ))}
                    {turn.my_reply ? (
                      <div className="simulation-message me">
                        <span>{turn.my_reply.content}</span>
                        <small>我的回复{turn.my_reply.edited ? ' · 手动修改' : ''}</small>
                      </div>
                    ) : null}
                  </div>
                  {turn.reasons.length ? <div className="simulation-reasons">{turn.reasons.map((reason) => <span key={reason}>{REASONS.find(([value]) => value === reason)?.[1] ?? reason}</span>)}</div> : null}
                </div>
              ))}
            </div>

            <div className="simulation-current">
              <div className="simulation-current-head">
                <strong>第 {activeTurn} 轮</strong>
                <span className="persona-muted">一次生成 1–3 条，再生成我的回复</span>
              </div>
              <div className="simulation-actions">
                <button className={`button small${counterpartyCount === 0 ? ' primary' : ''}`} type="button" onClick={() => void generateCounterparty(false)} disabled={busy || counterpartyCount > 0 || hasReply}>
                  <Sparkles size={12} /> 生成对方消息（1–3 条）
                </button>
                <button className="text-link" type="button" onClick={() => void generateCounterparty(true)} disabled={busy || !canInsert}>
                  插入一条
                </button>
                <button className={`button small${counterpartyCount > 0 && !hasReply ? ' primary' : ''}`} type="button" onClick={() => void generateReply()} disabled={busy || counterpartyCount === 0 || hasReply}>
                  <Sparkles size={12} /> 生成我的回复
                </button>
                <button className="button small" type="button" onClick={() => void noReply()} disabled={busy || counterpartyCount === 0 || hasReply}>
                  本轮不回复
                </button>
              </div>
              <div className="simulation-feedback">
                <select className="field-select" value={feedbackReason} onChange={(event) => setFeedbackReason(event.target.value)}>
                  {REASONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <button className="button small" type="button" onClick={() => void markFeedback('passed')} disabled={busy || !hasReply}><Check size={12} /> 像</button>
                <button className="button small" type="button" onClick={() => void markFeedback('failed')} disabled={busy || !hasReply}><X size={12} /> 不像</button>
              </div>
            </div>

            <div className="simulation-bottom-bar">
              <button className="button small" type="button" onClick={() => void stopOrResume()} disabled={busy}>
                {session.status === 'stopped' ? <Play size={12} /> : <Square size={12} />}
                {session.status === 'stopped' ? '继续模拟' : '停止模拟'}
              </button>
              <button className="button small" type="button" onClick={() => void completeSession()} disabled={busy || session.status === 'completed'}>
                结束模拟
              </button>
              <button className="button small" type="button" onClick={() => void diagnose()} disabled={busy || session.turns.length === 0}>
                AI 诊断
              </button>
              <button className="button small" type="button" onClick={() => void deleteSession()} disabled={busy}>
                删除记录
              </button>
            </div>
          </section>

          <aside className="simulation-diagnosis">
            <div className="persona-panel-head">
              <h3>AI 诊断</h3>
              <span className="badge blue">{session.patches.length} 个补丁</span>
            </div>
            <div className="simulation-diagnosis-hint">
              <span className={`badge ${maxReasonCount >= 3 ? 'sage' : 'neutral'}`}>{diagnosisHint}</span>
              <small>同一原因最近 30 天内至少 3 次，才会生成补丁。</small>
            </div>
            {diagnosisNotice ? (
              <div className="simulation-diagnosis-notice" role="status">
                <AlertTriangle size={14} />
                <span>{diagnosisNotice}</span>
              </div>
            ) : null}
            {session.patches.length === 0 ? (
              <div className="empty-state compact">完成 3 轮后生成诊断。证据不足时不会强行给补丁。</div>
            ) : (
              <div className="simulation-patch-list">
                {session.patches.map((patch) => (
                  <label className={`simulation-patch${patch.applied ? ' applied' : ''}`} key={patch.patch_id}>
                    <input
                      type="checkbox"
                      checked={selectedPatches.includes(patch.patch_id)}
                      onChange={() => togglePatch(patch)}
                      disabled={patch.applied}
                    />
                    <span>
                      <strong>{patch.field}</strong>
                      <small>{patch.reason}</small>
                      <em>{Math.round(patch.confidence * 100)}% · {patch.scope === 'global' ? '全局' : '当前场景'}</em>
                    </span>
                  </label>
                ))}
                <button className="button small primary full" type="button" onClick={() => void applyPatches()} disabled={busy || selectedPatchObjects.length === 0}>
                  应用选中补丁
                </button>
              </div>
            )}

            <div className="simulation-regression">
              <div className="persona-panel-head">
                <h3>回归结果</h3>
                <button className="text-link" type="button" onClick={() => void runRegression()} disabled={busy}>运行回归</button>
              </div>
              {regression ? (
                <div className="simulation-regression-list">
                  <span className={`badge ${regression.passed ? 'sage' : 'warning'}`}>{regression.passed ? '通过' : '未通过'}</span>
                  {regression.results.map((result) => (
                    <div className={`simulation-regression-row ${result.passed ? 'pass' : 'fail'}`} key={result.case_id}>
                      <strong>{result.name}</strong>
                      <small>{result.reason ?? result.draft}</small>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-state compact">应用补丁前先运行回归。</div>
              )}
            </div>

            <div className="simulation-safety">
              <AlertTriangle size={14} />
              <span>身份质疑立即停止；对方消息不进入样本库。</span>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
