import { saveJson } from '../lib/desktop';
import { useConfirm } from '../hooks/useConfirm';
import { useEffect, useMemo, useState } from 'react';
import { BellOff, CheckCircle2, ClipboardCheck, HardDrive, KeyRound, ListChecks, ScrollText, Settings2, ShieldCheck, XCircle } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { TwinData } from '../hooks/useTwin';
import type { TwinApi } from '../lib/api';
import type { BackupInfo, Connection, NoiseRule, RiskRule, Settings } from '../lib/types';
import { TASK_STATE_LABEL } from '../lib/types';
import { useToast } from '../hooks/toastContext';

interface AuditProps {
  data: TwinData;
  connection: Connection;
  api: TwinApi;
  onDisconnect: () => void;
  onRefresh: () => void;
}

export function Audit({ data, connection, api, onDisconnect, onRefresh }: AuditProps) {
  const confirm = useConfirm();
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
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [backupBusy, setBackupBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [noiseRules, setNoiseRules] = useState<NoiseRule[]>([]);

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

  useEffect(() => {
    void api
      .listNoiseRules()
      .then(setNoiseRules)
      .catch(() => setNoiseRules([]));
  }, [api]);

  useEffect(() => {
    void loadBackups();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  async function loadBackups() {
    try {
      setBackups(await api.backups());
    } catch {
      setBackups([]);
    }
  }

  async function createEncryptedBackup() {
    if (backupPassphrase.trim().length < 8) {
      toast('备份密码至少 8 位。');
      return;
    }
    setBackupBusy(true);
    try {
      await api.createBackup(backupPassphrase);
      setBackupPassphrase('');
      await loadBackups();
      toast('加密备份已创建。备份永久保留，不会自动删除。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '创建加密备份失败');
    } finally {
      setBackupBusy(false);
    }
  }

  async function restoreEncryptedBackup(fileName: string) {
    if (!backupPassphrase.trim()) {
      toast('请输入备份密码。');
      return;
    }
    if (!await confirm(`确认用 ${fileName} 整体替换当前账号数据？恢复前会自动生成当前快照。`)) return;
    setBackupBusy(true);
    try {
      await api.restoreBackup(fileName, backupPassphrase);
      toast('备份已恢复。请重启客户端以重新加载数据。');
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '恢复备份失败');
    } finally {
      setBackupBusy(false);
    }
  }

  async function deleteEncryptedBackup(fileName: string) {
    if (!await confirm(`确认手动删除 ${fileName}？删除后不可恢复。`)) return;
    setBackupBusy(true);
    try {
      await api.deleteBackup(fileName);
      await loadBackups();
      toast('备份已手动删除。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '删除备份失败');
    } finally {
      setBackupBusy(false);
    }
  }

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

  async function exportAll() {
    setExportBusy(true);
    try {
      const path = await saveJson(`lawliet-export-${Date.now()}.json`, {
        exportedAt: new Date().toISOString(), tasks: data.tasks, events: data.events, memory: data.memory,
      });
      toast(path ? `已导出到 ${path}` : '已取消导出。');
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
    } finally {
      setExportBusy(false);
    }
  }

  async function backup() {
    setExportBusy(true);
    try {
      const bundle = await api.backup();
      const path = await saveJson(`lawliet-backup-${Date.now()}.json`, bundle);
      toast(path ? `备份已保存到 ${path}` : '已取消导出备份。');
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error));
    } finally {
      setExportBusy(false);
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

  async function restoreNoiseRule(conversationId: string, name: string) {
    try {
      const result = await api.removeNoiseRule(conversationId);
      setNoiseRules(await api.listNoiseRules());
      toast(result.removed ? `已恢复「${name}」，后续新消息会重新进入任务队列。` : '该对话已不在忽略列表中。');
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '恢复会话失败');
    }
  }

  return (
    <>
      <div className="stats-grid">
        <article className="stat-card stagger-in">
          <span className="stat-icon"><ListChecks size={17} strokeWidth={1.8} /></span>
          <div><div className="stat-label">任务总数</div><div className="stat-value" data-count={data.tasks.length}>{data.tasks.length}</div></div>
        </article>
        <article className="stat-card stagger-in">
          <span className="stat-icon success"><CheckCircle2 size={17} strokeWidth={1.8} /></span>
          <div><div className="stat-label">已完成</div><div className="stat-value" data-count={completed}>{completed}</div></div>
        </article>
        <article className="stat-card stagger-in">
          <span className="stat-icon warning"><ClipboardCheck size={17} strokeWidth={1.8} /></span>
          <div><div className="stat-label">待验收</div><div className="stat-value" data-count={review}>{review}</div></div>
        </article>
        <article className="stat-card stagger-in">
          <span className="stat-icon danger"><XCircle size={17} strokeWidth={1.8} /></span>
          <div><div className="stat-label">失败</div><div className="stat-value" data-count={failed}>{failed}</div></div>
        </article>
      </div>

      <div className="audit-layout">
        <section className="panel stagger-in">
          <div className="panel-header">
            <div className="panel-title"><ScrollText size={15} strokeWidth={1.8} /><h2>操作记录</h2></div>
            <button className="text-link icon-text-link" type="button" onClick={exportAll} disabled={exportBusy}>导出</button>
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
            <div className="panel-title"><HardDrive size={15} strokeWidth={1.8} /><h2>本地存储</h2></div>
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
            <button className="button small" type="button" onClick={backup} disabled={exportBusy}>导出明文备份</button>
            <button className="button small" type="button" onClick={cleanupNoise}>清理噪音任务</button>
          </div>
          <div className="backup-box">
            <div className="backup-box-head">
              <div>
                <strong><KeyRound size={13} strokeWidth={1.8} />加密备份</strong>
                <span>密码短语加密，永久保留</span>
              </div>
              <button className="button small" type="button" onClick={() => void loadBackups()} disabled={backupBusy}>刷新</button>
            </div>
            <label className="field-label">
              备份密码
              <input className="field-input" type="password" value={backupPassphrase} onChange={(event) => setBackupPassphrase(event.target.value)} placeholder="至少 8 位，不保存" />
            </label>
            <div className="detail-actions">
              <button className="button small primary" type="button" onClick={() => void createEncryptedBackup()} disabled={backupBusy}>创建加密备份</button>
            </div>
            <div className="backup-list">
              {backups.length === 0 ? <div className="empty-state compact">还没有加密备份。</div> : backups.map((item) => (
                <div className="backup-row" key={item.file_name}>
                  <div>
                    <div className="backup-name">{item.file_name}</div>
                    <div className="backup-meta">{(item.size / 1024).toFixed(1)} KB · {new Date(item.created_at).toLocaleString()}</div>
                  </div>
                  <div className="backup-actions">
                    <button className="link-button" type="button" disabled={backupBusy} onClick={() => void restoreEncryptedBackup(item.file_name)}>恢复</button>
                    <button className="link-button danger" type="button" disabled={backupBusy} onClick={() => void deleteEncryptedBackup(item.file_name)}>删除</button>
                  </div>
                </div>
              ))}
            </div>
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
          <div className="panel-title">
            <Settings2 size={15} strokeWidth={1.8} />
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
          <div className="panel-title">
            <BellOff size={15} strokeWidth={1.8} />
            <h2>已忽略的对话</h2>
          </div>
          <span className="badge neutral">{noiseRules.length}</span>
        </div>
        {noiseRules.length === 0 ? (
          <div className="empty-state compact">
            还没有忽略的对话。可在任务或观察项上点“不再处理此对话”。
          </div>
        ) : (
          <div className="setting-list">
            {noiseRules.map((rule) => (
              <div className="setting-row" key={rule.conversation_id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span>
                  {rule.conversation_name || '未命名对话'}
                  <span className="setting-value"> · {rule.conversation_id.slice(0, 8)}…</span>
                </span>
                <button
                  className="button small ghost"
                  type="button"
                  onClick={() => void restoreNoiseRule(rule.conversation_id, rule.conversation_name || '未命名对话')}
                >
                  恢复
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="panel stagger-in settings-panel">
        <div className="panel-header">
          <div className="panel-title">
            <ShieldCheck size={15} strokeWidth={1.8} />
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
