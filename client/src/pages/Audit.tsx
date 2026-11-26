import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { TwinData } from '../hooks/useTwin';
import type { TwinApi } from '../lib/api';
import type { Connection, RiskRule, Settings } from '../lib/types';
import { TASK_STATE_LABEL } from '../lib/types';
import { useToast } from '../hooks/toastContext';

interface AuditProps {
  data: TwinData;
  connection: Connection;
  api: TwinApi;
  onDisconnect: () => void;
  onRefresh: () => void;
}

function download(name: string, content: string, type = 'application/json') {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

export function Audit({ data, connection, api, onDisconnect, onRefresh }: AuditProps) {
  const toast = useToast();
  const events = useMemo(() => data.events.slice(0, 12), [data.events]);
  const completed = data.tasks.filter((task) => task.state === 'completed').length;
  const review = data.tasks.filter((task) => task.state === 'awaiting_review').length;
  const failed = data.tasks.filter((task) => task.state === 'failed').length;
  const [draft, setDraft] = useState<Settings | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [riskRules, setRiskRules] = useState<RiskRule[]>([]);
  const [riskSuggestions, setRiskSuggestions] = useState('');
  const [riskSaving, setRiskSaving] = useState(false);
  const [riskAnalyzing, setRiskAnalyzing] = useState(false);

  useEffect(() => {
    if (!draft && data.status?.settings) setDraft(data.status.settings);
  }, [data.status?.settings, draft]);

  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return;
    void invoke<boolean>('get_autostart')
      .then(setAutostart)
      .catch(() => setAutostart(null));
  }, []);
  useEffect(() => {
    void api
      .riskRules()
      .then(setRiskRules)
      .catch(() => {});
  }, [api]);

  async function saveRiskRules() {
    setRiskSaving(true);
    try {
      const saved = await api.saveRiskRules(riskRules);
      setRiskRules(saved);
      toast('风险规则已保存。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '保存风险规则失败');
    } finally {
      setRiskSaving(false);
    }
  }

  async function runRiskAnalysis() {
    setRiskAnalyzing(true);
    try {
      const result = await api.analyzeRisk();
      setRiskSuggestions(result.suggestions);
      toast('风险体检完成。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '风险体检失败');
    } finally {
      setRiskAnalyzing(false);
    }
  }

  function addRiskRule() {
    setRiskRules([
      ...riskRules,
      {
        id: `risk.custom_${Date.now()}`,
        keywords: [],
        level: 'l2',
        action: 'require_owner_confirmation',
        reason: '',
      },
    ]);
  }
  async function saveSettings() {
    if (!draft) return;
    setSavingSettings(true);
    try {
      const saved = await api.saveSettings(draft);
      setDraft(saved);
      toast('设置已保存。');
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '保存设置失败');
    } finally {
      setSavingSettings(false);
    }
  }

  function exportAll() {
    download(
      `lawliet-export-${Date.now()}.json`,
      JSON.stringify({ exportedAt: new Date().toISOString(), tasks: data.tasks, events: data.events, memory: data.memory }, null, 2),
    );
    toast('已导出任务、事件和记忆统计。');
  }

  async function backup() {
    try {
      const bundle = await api.backup();
      download(`lawliet-backup-${Date.now()}.json`, JSON.stringify(bundle, null, 2));
      toast('已导出完整本地备份。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '备份失败');
    }
  }

  async function cleanupNoise() {
    try {
      const result = await api.cleanupNoise();
      toast(`已清理 ${result.removed} 条噪音任务。`);
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '清理失败');
    }
  }

  return (
    <>
      <div className="stats-grid">
        <article className="stat-card stagger-in"><div className="stat-label">任务总数</div><div className="stat-value" data-count={data.tasks.length}>{data.tasks.length}</div><div className="stat-note">本机任务存储</div></article>
        <article className="stat-card stagger-in"><div className="stat-label">已完成</div><div className="stat-value" data-count={completed}>{completed}</div><div className="stat-note">验收通过</div></article>
        <article className="stat-card stagger-in"><div className="stat-label">待验收</div><div className="stat-value" data-count={review}>{review}</div><div className="stat-note">需要你确认</div></article>
        <article className="stat-card stagger-in"><div className="stat-label">失败</div><div className="stat-value" data-count={failed}>{failed}</div><div className="stat-note">不自动重试，等你指令</div></article>
      </div>

      <div className="audit-layout">
        <section className="panel stagger-in">
          <div className="panel-header">
            <div><h2>操作记录</h2></div>
            <button className="text-link" type="button" onClick={exportAll}>导出</button>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>时间</th><th>任务</th><th>状态</th><th>风险</th><th>结果</th></tr>
              </thead>
              <tbody>
                {data.tasks.length === 0 ? (
                  <tr><td colSpan={5}>暂无任务记录。</td></tr>
                ) : (
                  data.tasks.slice(0, 8).map((task) => (
                    <tr key={task.task_id}>
                      <td>{new Date(task.updated_at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</td>
                      <td className="strong">{task.title}</td>
                      <td>{TASK_STATE_LABEL[task.state]}</td>
                      <td>{task.risk_level.toUpperCase()}</td>
                      <td><span className={`badge ${task.state === 'completed' ? 'sage' : task.state === 'failed' ? 'blue' : 'neutral'}`}>{TASK_STATE_LABEL[task.state]}</span></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="panel-header" style={{ marginTop: 24 }}>
            <div><h2>实时事件</h2></div>
            <span className={`badge ${data.connected ? 'sage' : 'neutral'}`}>{data.connected ? '已连接' : '未连接'}</span>
          </div>
          <div className="event-list">
            {events.length === 0 ? (
              <div className="empty-state">还没有事件。收到钉钉消息或执行任务后，这里会实时出现记录。</div>
            ) : (
              events.map((event, index) => (
                <div className="event-row" key={`${event.at}-${index}`}>
                  <span className="event-type">{event.type}</span>
                  <span className="event-time">{new Date(event.at).toLocaleTimeString('zh-CN')}</span>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="panel stagger-in">
          <div className="panel-header">
            <div><h2>本地存储</h2></div>
            <span className="badge neutral">无遥测</span>
          </div>
          <div className="storage-segments" aria-label="存储占用">
            <span className="segment seg-1" style={{ width: '16%' }} />
            <span className="segment seg-2" style={{ width: '42%' }} />
            <span className="segment seg-3" style={{ width: '13%' }} />
            <span className="segment seg-4" style={{ width: '25%' }} />
            <span className="segment seg-5" style={{ width: '4%' }} />
          </div>
          <div className="storage-list">
            <div className="storage-item"><span className="storage-name"><span className="storage-dot seg-1" />图数据库</span><span>{data.memory?.nodes ?? 0} 节点</span></div>
            <div className="storage-item"><span className="storage-name"><span className="storage-dot seg-2" />关系</span><span>{data.memory?.edges ?? 0} 条</span></div>
            <div className="storage-item"><span className="storage-name"><span className="storage-dot seg-3" />任务记录</span><span>{data.tasks.length} 条</span></div>
            <div className="storage-item"><span className="storage-name"><span className="storage-dot seg-4" />事件</span><span>{data.events.length} 条</span></div>
            <div className="storage-item"><span className="storage-name"><span className="storage-dot seg-5" />审计与备份</span><span>本地</span></div>
          </div>
          <div className="detail-actions">
            <button className="button small" type="button" onClick={() => { onRefresh(); toast('已刷新本地数据。'); }}>刷新数据</button>
            <button className="button small" type="button" onClick={backup}>立即备份</button>
            <button className="button small" type="button" onClick={cleanupNoise}>清理噪音任务</button>
          </div>
          <div className="setting-list">
            <div className="setting-row"><span>本地服务</span><span className="setting-value">{connection.baseUrl}</span></div>
            <div className="setting-row"><span>访问方式</span><span className="setting-value">仅回环地址 · 令牌已配对</span></div>
            <div className="setting-row"><span>安装令牌</span><span className="setting-value">{connection.token.slice(0, 6)}••••</span></div>
            <div className="setting-row"><span>更新通道</span><span className="setting-value">开发者预览版</span></div>
            <div className="setting-row"><span>代码签名</span><span className="setting-value">未签名</span></div>
          </div>
          <div className="detail-actions">
            <button className="button ghost" type="button" onClick={onDisconnect}>断开连接</button>
          </div>
        </section>
      </div>

      <section className="panel stagger-in settings-panel">
        <div className="panel-header">
          <div>
            <h2>自动化设置</h2>
          </div>
          <button className="button small primary" type="button" onClick={saveSettings} disabled={savingSettings || !draft}>
            {savingSettings ? '保存中…' : '保存'}
          </button>
        </div>
        {draft ? (
          <div className="settings-grid">
            <label className="setting-toggle">
              <span>自动起草</span>
              <input
                type="checkbox"
                checked={draft.auto_draft}
                onChange={(event) => setDraft({ ...draft, auto_draft: event.target.checked })}
              />
            </label>
            <label className="setting-toggle">
              <span>低风险自动验收</span>
              <input
                type="checkbox"
                checked={draft.auto_verify_low_risk}
                onChange={(event) => setDraft({ ...draft, auto_verify_low_risk: event.target.checked })}
              />
            </label>
            <label className="setting-toggle">
              <span>桌面通知</span>
              <input
                type="checkbox"
                checked={draft.notifications}
                onChange={(event) => setDraft({ ...draft, notifications: event.target.checked })}
              />
            </label>
            <label className="setting-toggle">
              <span>开机自启</span>
              <input
                type="checkbox"
                checked={autostart ?? false}
                disabled={autostart === null}
                onChange={async (event) => {
                  try {
                    const enabled = await invoke<boolean>('set_autostart', { enabled: event.target.checked });
                    setAutostart(enabled);
                    toast(enabled ? '已开启开机自启。' : '已关闭开机自启。');
                  } catch (error) {
                    toast(error instanceof Error ? error.message : '设置开机自启失败');
                  }
                }}
              />
            </label>
            <label className="field-label">
              群聊策略
              <select
                className="field-select"
                value={draft.group_mode}
                onChange={(event) =>
                  setDraft({ ...draft, group_mode: event.target.value as Settings['group_mode'] })
                }
              >
                <option value="at_me">只处理 @我</option>
                <option value="all">全部群消息都建任务</option>
              </select>
            </label>
            <label className="field-label">
              噪音关键词（逗号分隔）
              <input
                className="field-input"
                value={draft.noise_keywords.join(',')}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    noise_keywords: event.target.value
                      .split(/[,，]/)
                      .map((item) => item.trim())
                      .filter(Boolean),
                  })
                }
              />
            </label>
            <label className="field-label">
              媒体缓存目录
              <input
                className="field-input"
                value={draft.media_dir}
                onChange={(event) => setDraft({ ...draft, media_dir: event.target.value })}
              />
            </label>
          </div>
        ) : null}
      </section>

      <section className="panel stagger-in settings-panel">
        <div className="panel-header">
          <div>
            <h2>风险规则</h2>
          </div>
          <div className="detail-actions" style={{ marginTop: 0 }}>
            <button className="button small" type="button" onClick={runRiskAnalysis} disabled={riskAnalyzing}>
              {riskAnalyzing ? '分析中…' : 'AI 体检'}
            </button>
            <button className="button small primary" type="button" onClick={saveRiskRules} disabled={riskSaving}>
              {riskSaving ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
        <div className="risk-rules">
          {riskRules.map((rule, index) => (
            <div className="risk-rule" key={`${rule.id}-${index}`}>
              <input
                className="field-input"
                value={rule.id}
                placeholder="规则 ID"
                onChange={(event) => {
                  const next = [...riskRules];
                  next[index] = { ...rule, id: event.target.value };
                  setRiskRules(next);
                }}
              />
              <input
                className="field-input"
                value={rule.keywords.join(',')}
                placeholder="触发词，逗号分隔"
                onChange={(event) => {
                  const next = [...riskRules];
                  next[index] = {
                    ...rule,
                    keywords: event.target.value
                      .split(/[,，]/)
                      .map((item) => item.trim())
                      .filter(Boolean),
                  };
                  setRiskRules(next);
                }}
              />
              <select
                className="field-select"
                value={rule.level}
                onChange={(event) => {
                  const next = [...riskRules];
                  next[index] = { ...rule, level: event.target.value as RiskRule['level'] };
                  setRiskRules(next);
                }}
              >
                {['l0', 'l1', 'l2', 'l3', 'l4'].map((level) => (
                  <option key={level} value={level}>
                    {level.toUpperCase()}
                  </option>
                ))}
              </select>
              <select
                className="field-select"
                value={rule.action}
                onChange={(event) => {
                  const next = [...riskRules];
                  next[index] = { ...rule, action: event.target.value };
                  setRiskRules(next);
                }}
              >
                <option value="allow">允许</option>
                <option value="draft_only">只出草稿</option>
                <option value="require_owner_confirmation">需要确认</option>
                <option value="transfer_to_owner">转主人</option>
                <option value="block">禁止</option>
                <option value="require_reauth">重新验证</option>
              </select>
              <input
                className="field-input"
                value={rule.reason}
                placeholder="原因"
                onChange={(event) => {
                  const next = [...riskRules];
                  next[index] = { ...rule, reason: event.target.value };
                  setRiskRules(next);
                }}
              />
              <button
                className="button small ghost"
                type="button"
                onClick={() => setRiskRules(riskRules.filter((_, itemIndex) => itemIndex !== index))}
              >
                删除
              </button>
            </div>
          ))}
        </div>
        <div className="detail-actions">
          <button className="button small" type="button" onClick={addRiskRule}>
            新增规则
          </button>
        </div>
        {riskSuggestions ? (
          <div className="risk-suggestions markdown-body">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{riskSuggestions}</ReactMarkdown>
          </div>
        ) : null}
      </section>
    </>
  );
}
