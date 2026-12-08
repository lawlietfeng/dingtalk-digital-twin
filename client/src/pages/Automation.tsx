import { useEffect, useMemo, useState } from 'react';
import { Bot, CheckCircle2, ChevronLeft, Database, MessageSquareReply, ScrollText, ShieldCheck, Trash2, UsersRound } from 'lucide-react';
import type { Connection } from '../lib/types';
import type { TwinApi } from '../lib/api';
import type { TwinData } from '../hooks/useTwin';
import type { AutoReplyAttempt, AutoReplyPolicyView, AutoReplyTargetOverride } from '../lib/types';
import { Agents } from './Agents';
import { Audit } from './Audit';
import { Tools } from './Tools';
import { useToast } from '../hooks/toastContext';

interface AutomationProps {
  data: TwinData;
  connection: Connection;
  api: TwinApi;
  onRefresh: () => void;
  onDisconnect: () => void;
}

type AutomationTab = 'reply' | 'engine' | 'data' | 'audit';

const TABS: Array<{ key: AutomationTab; label: string; icon: typeof Bot }> = [
  { key: 'reply', label: '自动回复', icon: MessageSquareReply },
  { key: 'engine', label: '模型', icon: Bot },
  { key: 'data', label: '工具与权限', icon: Database },
  { key: 'audit', label: '审计', icon: ScrollText },
];

function formatSeconds(value: number): string {
  if (value < 60) return `${value} 秒`;
  if (value % 60 === 0) return `${value / 60} 分钟`;
  return `${Math.floor(value / 60)} 分 ${value % 60} 秒`;
}

export function Automation({ data, connection, api, onRefresh, onDisconnect }: AutomationProps) {
  const toast = useToast();
  const [tab, setTab] = useState<AutomationTab>('reply');
  const [navCollapsed, setNavCollapsed] = useState(() => window.localStorage.getItem('lawliet-ui-nav-collapsed') === 'true');
  const [view, setView] = useState<AutoReplyPolicyView | null>(data.autoReply);
  const [attempts, setAttempts] = useState<AutoReplyAttempt[]>([]);
  const [busy, setBusy] = useState(false);
  const [targetId, setTargetId] = useState('');
  const [targetIsGroup, setTargetIsGroup] = useState(false);
  const [selectedTarget, setSelectedTarget] = useState('');
  const [targetWait, setTargetWait] = useState('60');
  const [targetMaxWait, setTargetMaxWait] = useState('600');
  const [targetMentionBack, setTargetMentionBack] = useState(false);
  const [globalStart, setGlobalStart] = useState('00:00');
  const [globalEnd, setGlobalEnd] = useState('23:59');
  const [targetAllDay, setTargetAllDay] = useState(true);
  const [targetStart, setTargetStart] = useState('00:00');
  const [targetEnd, setTargetEnd] = useState('23:59');

  useEffect(() => {
    window.localStorage.setItem('lawliet-ui-nav-collapsed', String(navCollapsed));
  }, [navCollapsed]);

  useEffect(() => {
    if (data.autoReply) {
      setView(data.autoReply);
      const window = data.autoReply.shared.active_windows[0];
      if (window) {
        setGlobalStart(window.start);
        setGlobalEnd(window.end);
      }
    }
  }, [data.autoReply]);

  useEffect(() => {
    void api.autoReplyAttempts(20).then(setAttempts).catch(() => setAttempts([]));
  }, [api]);

  const targets = useMemo(() => {
    const map = new Map<string, { id: string; label: string; isGroup: boolean }>();
    for (const task of data.tasks) {
      const id = task.metadata?.conversation_id;
      if (typeof id !== 'string' || !id) continue;
      const isGroup = task.metadata?.conversation_type === 'group';
      const sender = typeof task.metadata?.sender === 'string' ? task.metadata.sender : '';
      const conversationName = typeof task.metadata?.conversation_name === 'string' ? task.metadata.conversation_name : '';
      const label = isGroup ? conversationName || id : sender || id;
      map.set(id, { id, label, isGroup });
    }
    return [...map.values()];
  }, [data.tasks]);

  async function reload() {
    const [next, recent] = await Promise.all([
      api.autoReplyPolicy(),
      api.autoReplyAttempts(20),
    ]);
    setView(next);
    setAttempts(recent);
    onRefresh();
  }

  async function setEnabled(enabled: boolean) {
    setBusy(true);
    try {
      await api.setAutoReplyEnabled(enabled);
      await reload();
      toast(enabled ? '自动回复已开启。' : '自动回复已关闭。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '自动回复设置失败');
    } finally {
      setBusy(false);
    }
  }

  async function setGroupEnabled(enabled: boolean) {
    setBusy(true);
    try {
      await api.setGroupAutoReplyEnabled(enabled);
      await reload();
      toast(enabled ? '群聊自动回复已开启。' : '群聊自动回复已关闭。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '群聊自动回复设置失败');
    } finally {
      setBusy(false);
    }
  }

  async function saveWait() {
    if (!view) return;
    setBusy(true);
    try {
      await api.updateAutoReplyPolicy(view.shared);
      await reload();
      toast('回复等待时间已保存。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '等待时间保存失败');
    } finally {
      setBusy(false);
    }
  }

  async function addTarget() {
    if (!targetId.trim()) {
      toast('请选择一个联系人或群。');
      return;
    }
    setBusy(true);
    try {
      await api.addAutoReplyTarget(targetId.trim(), targetIsGroup);
      setTargetId('');
      await reload();
      toast('已加入自动回复白名单。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '白名单添加失败');
    } finally {
      setBusy(false);
    }
  }

  async function removeTarget(id: string) {
    setBusy(true);
    try {
      await api.removeAutoReplyTarget(id);
      if (selectedTarget === id) setSelectedTarget('');
      await reload();
      toast('已移出自动回复白名单。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '白名单移除失败');
    } finally {
      setBusy(false);
    }
  }

  function editTarget(id: string, isGroup: boolean) {
    setSelectedTarget(id);
    setTargetIsGroup(isGroup);
    const value = isGroup ? view?.profile.groups[id] : view?.profile.people[id];
    setTargetWait(String(value?.wait_seconds ?? view?.shared.global_wait_seconds ?? 60));
    setTargetMaxWait(String(value?.max_wait_seconds ?? view?.shared.global_max_wait_seconds ?? 600));
    setTargetMentionBack(Boolean(value?.mention_back));
    const window = value?.active_windows[0];
    setTargetAllDay(!window);
    setTargetStart(window?.start ?? '00:00');
    setTargetEnd(window?.end ?? '23:59');
  }

  async function saveTargetOverride() {
    if (!selectedTarget) return;
    const override: AutoReplyTargetOverride = {
      wait_seconds: Math.max(1, Number(targetWait) || 60),
      max_wait_seconds: Math.max(1, Number(targetMaxWait) || 600),
      mention_back: targetMentionBack,
      active_windows: targetAllDay ? [] : [{ days: 'all', start: targetStart, end: targetEnd }],
    };
    setBusy(true);
    try {
      await api.updateAutoReplyTarget(selectedTarget, override);
      await reload();
      toast('单独回复设置已保存。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '单独设置保存失败');
    } finally {
      setBusy(false);
    }
  }

  async function resumeConversation(conversationId: string) {
    setBusy(true);
    try {
      await api.resumeAutoReplyConversation(conversationId);
      await reload();
      toast('该会话的自动回复已恢复。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '恢复自动回复失败');
    } finally {
      setBusy(false);
    }
  }

  async function recordCalibration() {
    setBusy(true);
    try {
      await api.recordAutoReplySimulation(true);
      await reload();
      toast('已记录一条通过的模拟回复测试。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '校准记录失败');
    } finally {
      setBusy(false);
    }
  }

  const attemptStats = useMemo(() => {
    const autoSent = attempts.filter((attempt) => attempt.auto_sent).length;
    const held = attempts.filter((attempt) => attempt.policy_result === 'held').length;
    const failed = attempts.filter((attempt) => attempt.readback_status === 'failed' || attempt.readback_status === 'delivery_unknown').length;
    const edited = attempts.filter((attempt) => attempt.auto_sent && attempt.edit_ratio > 0.01).length;
    const untouchedRate = autoSent ? Math.round(((autoSent - edited) / autoSent) * 100) : 0;
    return { autoSent, held, failed, edited, untouchedRate };
  }, [attempts]);

  const whitelistCount = (view?.profile.direct_whitelist.length ?? 0) + (view?.profile.group_whitelist.length ?? 0);
  const simulationCount = view?.shared.calibration.simulation_tests_passed ?? 0;

  return (
    <div className={`settings-v2-layout${navCollapsed ? ' collapsed' : ''}`}>
      <aside className="subnav settings-subnav" aria-label="设置导航">
        <div className="subnav-head">
          <div className="subnav-title">设置</div>
          <button
            className="nav-collapse"
            type="button"
            aria-expanded={!navCollapsed}
            aria-label={navCollapsed ? '展开设置菜单' : '收起设置菜单'}
            title={navCollapsed ? '展开设置菜单' : '收起设置菜单'}
            onClick={() => setNavCollapsed((value) => !value)}
          >
            <ChevronLeft className="icon" />
          </button>
        </div>
        {TABS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              className={`subnav-item${tab === item.key ? ' active' : ''}`}
              type="button"
              title={item.label}
              onClick={() => setTab(item.key)}
            >
              <Icon className="icon" />
              <span className="nav-label">{item.label}</span>
            </button>
          );
        })}
      </aside>

      <section className="settings-v2-content">
      {tab === 'reply' ? (
        <div className="settings-panel">
          <section className="panel">
            <header className="memory-toolbar">
              <div className="memory-title">
                <h2><ShieldCheck size={16} strokeWidth={1.8} /> 自动回复</h2>
                <span className={`badge ${view?.shared.enabled ? 'sage' : 'neutral'}`}>
                  {view?.shared.enabled ? '已开启' : '默认关闭'}
                </span>
              </div>
              <button className="button small" type="button" disabled={busy} onClick={() => void reload()}>
                刷新
              </button>
            </header>

            {view ? (
              <>
                <div className="setting-list">
                  <label className="setting-toggle">
                    <span>
                      <strong>自动回复总开关</strong>
                      <small>开启后只对白名单生效，对话阶段不会调用写工具。</small>
                    </span>
                    <input
                      type="checkbox"
                      checked={view.shared.enabled}
                      disabled={busy || (!view.ready_to_enable && !view.shared.enabled)}
                      onChange={(event) => void setEnabled(event.target.checked)}
                    />
                  </label>
                  <label className="setting-toggle">
                    <span>
                      <strong>群聊自动回复</strong>
                      <small>总开关关闭时，所有群聊都不自动回复；开启后仍只处理明确 @ 你的消息。</small>
                    </span>
                    <input
                      type="checkbox"
                      checked={view.shared.group_enabled}
                      disabled={busy || !view.shared.enabled}
                      onChange={(event) => void setGroupEnabled(event.target.checked)}
                    />
                  </label>
                  <div className="setting-row">
                    <span>回复语言</span>
                    <span className="setting-value">中文</span>
                  </div>
                  <div className="setting-row">
                    <span>连续对话</span>
                    <span className="setting-value">不限制轮数，异常情况自动停下</span>
                  </div>
                </div>

                <div className="settings-grid" style={{ marginTop: 16 }}>
                  <label className="field-label">
                    全局回复等待
                    <input
                      className="field-input"
                      type="number"
                      min={1}
                      value={view.shared.global_wait_seconds}
                      onChange={(event) => setView((current) => current ? {
                        ...current,
                        shared: { ...current.shared, global_wait_seconds: Number(event.target.value) },
                      } : current)}
                    />
                    <small>{formatSeconds(view.shared.global_wait_seconds)}</small>
                  </label>
                  <label className="field-label">
                    全局最大等待
                    <input
                      className="field-input"
                      type="number"
                      min={1}
                      value={view.shared.global_max_wait_seconds}
                      onChange={(event) => setView((current) => current ? {
                        ...current,
                        shared: { ...current.shared, global_max_wait_seconds: Number(event.target.value) },
                      } : current)}
                    />
                    <small>{formatSeconds(view.shared.global_max_wait_seconds)}</small>
                  </label>
                  <div className="field-label">
                    <span>保存设置</span>
                    <button className="button small primary" type="button" disabled={busy} onClick={() => void saveWait()}>
                      保存等待时间
                    </button>
                  </div>
                  <label className="setting-toggle">
                    <span>全天生效</span>
                    <input
                      type="checkbox"
                      checked={view.shared.active_all_day}
                      onChange={(event) => setView((current) => current ? {
                        ...current,
                        shared: {
                          ...current.shared,
                          active_all_day: event.target.checked,
                          active_windows: event.target.checked ? [] : [{ days: 'all', start: globalStart, end: globalEnd }],
                        },
                      } : current)}
                    />
                  </label>
                  {!view.shared.active_all_day ? (
                    <>
                      <label className="field-label">
                        开始时间
                        <input className="field-input" type="time" value={globalStart} onChange={(event) => { setGlobalStart(event.target.value); setView((current) => current ? { ...current, shared: { ...current.shared, active_windows: [{ days: 'all', start: event.target.value, end: globalEnd }] } } : current); }} />
                      </label>
                      <label className="field-label">
                        结束时间
                        <input className="field-input" type="time" value={globalEnd} onChange={(event) => { setGlobalEnd(event.target.value); setView((current) => current ? { ...current, shared: { ...current.shared, active_windows: [{ days: 'all', start: globalStart, end: event.target.value }] } } : current); }} />
                      </label>
                    </>
                  ) : null}
                </div>

                {view.readiness_reasons.length > 0 ? (
                  <div className="persona-job-error" role="status">
                    <strong>开启前还需要完成：</strong>
                    <span>{view.readiness_reasons.join('；')}</span>
                  </div>
                ) : null}

                <div className="settings-grid" style={{ marginTop: 16 }}>
                  <div className="setting-toggle">
                    <span>
                      <strong>高质量表达样本</strong>
                      <small>至少 20 条才能开启自动回复</small>
                    </span>
                    <strong>{view.available_style_samples} / 20</strong>
                  </div>
                  <div className="setting-toggle">
                    <span>
                      <strong>模拟回复测试</strong>
                      <small>完成并确认 10 条测试后才可开启</small>
                    </span>
                    <strong>{simulationCount} / 10</strong>
                  </div>
                  <button className="button small" type="button" disabled={busy || simulationCount >= 10} onClick={() => void recordCalibration()}>
                    记录一条通过的测试
                  </button>
                </div>
              </>
            ) : (
              <div className="empty-state">读取自动回复配置中…</div>
            )}
          </section>

          <section className="panel" style={{ marginTop: 16 }}>
            <header className="memory-toolbar">
              <div className="memory-title">
                <h2><UsersRound size={16} strokeWidth={1.8} /> 白名单</h2>
                <span className="badge neutral">{whitelistCount} 个对象</span>
              </div>
            </header>
            <div className="field-row">
              <label className="field-label" style={{ flex: 1 }}>
                选择联系人或群
                <select
                  className="field-select"
                  value={targetId}
                  onChange={(event) => {
                    const value = event.target.value;
                    setTargetId(value);
                    const matched = targets.find((item) => item.id === value);
                    setTargetIsGroup(Boolean(matched?.isGroup));
                  }}
                >
                  <option value="">请选择</option>
                  {targets.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.isGroup ? '群' : '人'} · {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <button className="button small primary" type="button" disabled={busy || !targetId} onClick={() => void addTarget()}>
                加入白名单
              </button>
            </div>

            <div className="setting-list">
              {(view?.profile.direct_whitelist ?? []).map((id) => (
                <div className="setting-row" key={`direct-${id}`}>
                  <span><CheckCircle2 size={13} /> 单聊 · {id}</span>
                  <span className="detail-actions">
                    <button className="button small" type="button" disabled={busy} onClick={() => editTarget(id, false)}>设置</button>
                    <button className="button small ghost" type="button" disabled={busy} onClick={() => void removeTarget(id)}>
                      <Trash2 size={12} /> 移除
                    </button>
                  </span>
                </div>
              ))}
              {(view?.profile.group_whitelist ?? []).map((id) => (
                <div className="setting-row" key={`group-${id}`}>
                  <span><CheckCircle2 size={13} /> 群聊 · {id}</span>
                  <span className="detail-actions">
                    <button className="button small" type="button" disabled={busy} onClick={() => editTarget(id, true)}>设置</button>
                    <button className="button small ghost" type="button" disabled={busy} onClick={() => void removeTarget(id)}>
                      <Trash2 size={12} /> 移除
                    </button>
                  </span>
                </div>
              ))}
              {whitelistCount === 0 ? <div className="empty-state compact">白名单为空，自动回复不会真正生效。</div> : null}
              {(view?.profile.paused_conversations ?? []).map((id) => (
                <div className="setting-row" key={`paused-${id}`}>
                  <span>已暂停自动回复 · {id}</span>
                  <button className="button small" type="button" disabled={busy} onClick={() => void resumeConversation(id)}>
                    恢复
                  </button>
                </div>
              ))}
            </div>

            {selectedTarget ? (
              <div className="settings-grid" style={{ marginTop: 16 }}>
                <label className="field-label">
                  单独回复等待
                  <input className="field-input" type="number" min={1} value={targetWait} onChange={(event) => setTargetWait(event.target.value)} />
                </label>
                <label className="field-label">
                  单独最大等待
                  <input className="field-input" type="number" min={1} value={targetMaxWait} onChange={(event) => setTargetMaxWait(event.target.value)} />
                </label>
                {targetIsGroup ? (
                  <label className="setting-toggle">
                    <span>回复时 @ 对方</span>
                    <input type="checkbox" checked={targetMentionBack} onChange={(event) => setTargetMentionBack(event.target.checked)} />
                  </label>
                ) : null}
                <label className="setting-toggle">
                  <span>全天生效</span>
                  <input type="checkbox" checked={targetAllDay} onChange={(event) => setTargetAllDay(event.target.checked)} />
                </label>
                {!targetAllDay ? (
                  <>
                    <label className="field-label">开始时间<input className="field-input" type="time" value={targetStart} onChange={(event) => setTargetStart(event.target.value)} /></label>
                    <label className="field-label">结束时间<input className="field-input" type="time" value={targetEnd} onChange={(event) => setTargetEnd(event.target.value)} /></label>
                  </>
                ) : null}
                <button className="button small primary" type="button" disabled={busy} onClick={() => void saveTargetOverride()}>
                  保存单独设置
                </button>
              </div>
            ) : null}
          </section>

          <section className="panel" style={{ marginTop: 16 }}>
            <header className="memory-toolbar">
              <div className="memory-title">
                <h2><ScrollText size={16} strokeWidth={1.8} /> 最近自动回复</h2>
                <span className="badge neutral">{attempts.length}</span>
              </div>
            </header>
            <div className="settings-grid" style={{ marginBottom: 12 }}>
              <div className="setting-toggle"><span>自动发送</span><strong>{attemptStats.autoSent}</strong></div>
              <div className="setting-toggle"><span>停下待确认</span><strong>{attemptStats.held}</strong></div>
              <div className="setting-toggle"><span>发送异常</span><strong>{attemptStats.failed}</strong></div>
              <div className="setting-toggle"><span>自动发送后被修改</span><strong>{attemptStats.edited}</strong></div>
              <div className="setting-toggle"><span>直接采用率</span><strong>{attemptStats.untouchedRate}%</strong></div>
            </div>
            <div className="setting-list">
              {attempts.length === 0 ? <div className="empty-state compact">还没有自动回复记录。</div> : null}
              {attempts.map((attempt) => (
                <div className="setting-row" key={attempt.reply_attempt_id}>
                  <span>{attempt.sent_content || attempt.draft || '未发送'}</span>
                  <span className="setting-value">
                    {attempt.auto_sent ? '自动发送' : '手动发送'} · {attempt.readback_status} · {attempt.stop_reason || attempt.policy_result}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : null}

      {tab === 'engine' ? <Agents data={data} api={api} /> : null}
      {tab === 'data' ? <Tools api={api} /> : null}
      {tab === 'audit' ? (
        <Audit
          data={data}
          connection={connection}
          api={api}
          onRefresh={onRefresh}
          onDisconnect={onDisconnect}
        />
      ) : null}
      </section>
    </div>
  );
}
