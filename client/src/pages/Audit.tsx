import { chooseDirectory } from '../lib/desktop';
import { useConfirm } from '../hooks/useConfirm';
import { useEffect, useMemo, useState } from 'react';
import { BellOff, CheckCircle2, ClipboardCheck, HardDrive, ListChecks, ScrollText, Settings2, ShieldCheck, XCircle } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { TwinData } from '../hooks/useTwin';
import type { TwinApi } from '../lib/api';
import type { Connection, NoiseRule, RiskRule, Settings, StorageInfo, StorageSearchResult } from '../lib/types';
import { TASK_STATE_LABEL } from '../lib/types';
import { useToast } from '../hooks/toastContext';
import { Modal } from '../components/Modal';

interface AuditProps {
  data: TwinData;
  connection: Connection;
  api: TwinApi;
  onDisconnect: () => void;
  onRefresh: () => void;
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size >= 10 || unit === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[unit]}`;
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
  const [noiseRules, setNoiseRules] = useState<NoiseRule[]>([]);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [storageBusy, setStorageBusy] = useState(false);
  const [migration, setMigration] = useState<{ processed: number; total: number; bytesDone: number; bytesTotal: number; phase: string } | null>(null);
  const [storageQuery, setStorageQuery] = useState('');
  const [storageResults, setStorageResults] = useState<StorageSearchResult[]>([]);
  const [recoveryPassphrase, setRecoveryPassphrase] = useState('');
  const [splittingYear, setSplittingYear] = useState<number | null>(null);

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
    void loadStorage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  useEffect(() => {
    if (!storageBusy) return;
    const progress = data.events.find((event) => event.type === 'storage.migration.progress');
    if (!progress || typeof progress.payload !== 'object' || progress.payload === null) return;
    const value = progress.payload as Record<string, unknown>;
    setMigration({
      processed: Number(value.processed ?? 0),
      total: Number(value.total ?? 0),
      bytesDone: Number(value.bytesDone ?? 0),
      bytesTotal: Number(value.bytesTotal ?? 0),
      phase: String(value.phase ?? 'copy'),
    });
  }, [data.events, storageBusy]);

  async function loadStorage() {
    try {
      setStorage(await api.storage());
    } catch {
      setStorage(null);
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

  async function changeMediaRoot() {
    const directory = await chooseDirectory();
    if (!directory) return;
    if (!await confirm(`将当前媒体迁移到：${directory}\n迁移期间应用会暂停，完成后才可继续使用。`)) return;
    setStorageBusy(true);
    setMigration({ processed: 0, total: 0, bytesDone: 0, bytesTotal: 0, phase: 'copy' });
    try {
      await api.setStorageMediaRoot(directory);
      await loadStorage();
      toast('媒体目录迁移完成。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '媒体目录迁移失败');
    } finally {
      setStorageBusy(false);
      setMigration(null);
    }
  }

  async function cleanupStorage(mode: 'cache' | 'permanent') {
    if (mode === 'permanent') {
      if (!await confirm('彻底删除当前账号全部媒体文件？消息和记忆记录会保留，来源会被标记为已删除。')) return;
      if (!await confirm('再次确认：此操作不可恢复，继续彻底删除媒体？')) return;
    }
    setStorageBusy(true);
    try {
      const result = await api.cleanupStorage(mode);
      await loadStorage();
      toast(`${mode === 'cache' ? '缓存清理' : '彻底删除'}完成：${result.files_removed} 个文件，${formatBytes(result.bytes_removed)}。`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '媒体清理失败');
    } finally {
      setStorageBusy(false);
    }
  }

  async function searchStorage() {
    if (!storageQuery.trim()) {
      setStorageResults([]);
      return;
    }
    try {
      setStorageResults(await api.searchStorage(storageQuery.trim()));
    } catch (error) {
      toast(error instanceof Error ? error.message : '全文搜索失败');
    }
  }

  async function exportAccount() {
    if (recoveryPassphrase.trim().length < 8) {
      toast('恢复密码至少 8 位。');
      return;
    }
    const destination = await chooseDirectory();
    if (!destination) return;
    if (!await confirm(`将当前账号完整导出到：${destination}\n导出包只能由本应用导入。`)) return;
    setStorageBusy(true);
    try {
      const result = await api.exportStorage(destination, recoveryPassphrase);
      toast(`导出完成：${result.volumes} 个分卷，${formatBytes(result.bytes)}。`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '导出失败');
    } finally {
      setStorageBusy(false);
    }
  }

  async function importAccount() {
    if (recoveryPassphrase.trim().length < 8) {
      toast('恢复密码至少 8 位。');
      return;
    }
    const packageDir = await chooseDirectory();
    if (!packageDir) return;
    if (!await confirm(`从 ${packageDir} 增量合并当前账号数据？本机已有内容优先保留。`)) return;
    setStorageBusy(true);
    try {
      const result = await api.importStorage(packageDir, recoveryPassphrase);
      toast(`导入完成：${result.imported_messages} 条消息，${result.imported_media} 个媒体，${result.imported_documents} 个文档。`);
      await loadStorage();
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '导入失败');
    } finally {
      setStorageBusy(false);
    }
  }

  async function splitOldestYear() {
    const year = storage?.message_years[0];
    if (!year) return;
    if (!await confirm(`将 ${year} 年历史消息移动到独立加密分库？主库会保留近期消息和全部记忆。`)) return;
    setSplittingYear(year);
    setStorageBusy(true);
    try {
      const result = await api.splitStorageYear(year);
      await loadStorage();
      toast(`${year} 年历史消息已拆分：${result.messages} 条。`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '历史消息拆分失败');
    } finally {
      setStorageBusy(false);
      setSplittingYear(null);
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

  const databaseBytes = storage?.database_bytes ?? 0;
  const mediaBytes = storage?.media.bytes ?? 0;
  const storageTotal = Math.max(databaseBytes + mediaBytes, 1);
  const databasePercent = Math.max(4, Math.round((databaseBytes / storageTotal) * 100));
  const mediaPercent = Math.max(4, 100 - databasePercent);
  const migrationPercent = migration?.total
    ? Math.min(100, Math.round((migration.processed / migration.total) * 100))
    : 0;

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
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>时间</th><th>任务</th><th>风险</th><th>状态</th></tr>
              </thead>
              <tbody>
                {data.tasks.length === 0 ? (
                  <tr><td colSpan={4}>暂无任务记录。</td></tr>
                ) : (
                  data.tasks.slice(0, 8).map((task) => (
                    <tr key={task.task_id}>
                      <td>{new Date(task.updated_at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</td>
                      <td className="strong">{task.title}</td>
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
            <span className="badge neutral">SQLCipher</span>
          </div>
          <div className="storage-segments" aria-label="存储占用">
            <span className="segment seg-1" style={{ width: `${databasePercent}%` }} />
            <span className="segment seg-2" style={{ width: `${mediaPercent}%` }} />
          </div>
          <div className="storage-list">
            <div className="storage-item"><span className="storage-name"><span className="storage-dot seg-1" />加密数据库</span><span>{formatBytes(databaseBytes)} · {storage?.database.messages ?? 0} 条消息</span></div>
            <div className="storage-item"><span className="storage-name"><span className="storage-dot seg-2" />长期媒体</span><span>{formatBytes(mediaBytes)} · {storage?.media.files ?? 0} 个文件</span></div>
            <div className="storage-item"><span className="storage-name">记忆与索引</span><span>{storage?.database.documents ?? 0} 个文档 · {storage?.database.media_refs ?? 0} 个媒体引用</span></div>
            <div className="storage-item"><span className="storage-name">历史分库</span><span>{storage?.shards ?? 0} 个 · {storage?.message_years.length ? `${storage.message_years[0]}–${storage.message_years[storage.message_years.length - 1]}` : '暂无历史年份'}</span></div>
            <div className="storage-item"><span className="storage-name">磁盘剩余</span><span>{formatBytes(storage?.disk_free_bytes ?? 0)} / {formatBytes(storage?.disk_total_bytes ?? 0)}</span></div>
          </div>
          <label className="field-label">
            媒体根目录
            <div className="tool-input-row">
              <input className="field-input" readOnly value={storage?.media_root ?? '读取中…'} />
              <button className="button small" type="button" onClick={() => void changeMediaRoot()} disabled={storageBusy}>更改目录</button>
            </div>
          </label>
          <label className="field-label">
            恢复密码
            <input className="field-input" type="password" value={recoveryPassphrase} onChange={(event) => setRecoveryPassphrase(event.target.value)} placeholder="仅用于导入导出，至少 8 位" />
          </label>
          <div className="detail-actions">
            <button className="button small primary" type="button" onClick={() => void exportAccount()} disabled={storageBusy}>导出当前账号</button>
            <button className="button small" type="button" onClick={() => void importAccount()} disabled={storageBusy}>增量导入</button>
            <button className="button small" type="button" onClick={() => { onRefresh(); void loadStorage(); toast('存储数据已刷新。'); }}>刷新</button>
            <button className="button small" type="button" onClick={() => void cleanupStorage('cache')} disabled={storageBusy}>清理缓存</button>
            <button className="button small danger" type="button" onClick={() => void cleanupStorage('permanent')} disabled={storageBusy}>彻底删除</button>
            {storage?.needs_split ? <button className="button small" type="button" onClick={() => void splitOldestYear()} disabled={storageBusy}>拆分最早年份</button> : null}
            <button className="button small" type="button" onClick={cleanupNoise}>清理噪音任务</button>
          </div>
          <div className="tool-input-row" style={{ marginTop: 12 }}>
            <input className="field-input" value={storageQuery} onChange={(event) => setStorageQuery(event.target.value)} placeholder="搜索当前账号消息" onKeyDown={(event) => { if (event.key === 'Enter') void searchStorage(); }} />
            <button className="button small" type="button" onClick={() => void searchStorage()}>搜索</button>
          </div>
          {storageResults.length > 0 ? (
            <div className="setting-list">
              {storageResults.slice(0, 8).map((result) => (
                <div className="setting-row" key={result.message_id} title={result.text}>
                  <span>{result.text.slice(0, 100)}</span>
                  <span className="setting-value">{result.sender} · {result.created_at ? new Date(result.created_at).toLocaleDateString('zh-CN') : '时间未知'}</span>
                </div>
              ))}
            </div>
          ) : null}
          <div className="setting-list">
            <div className="setting-row"><span>本地服务</span><span className="setting-value">{connection.baseUrl}</span></div>
            <div className="setting-row"><span>访问方式</span><span className="setting-value">仅回环地址 · 令牌已配对</span></div>
            <div className="setting-row"><span>安装令牌</span><span className="setting-value">{connection.token.slice(0, 6)}••••</span></div>
            <div className="setting-row"><span>更新通道</span><span className="setting-value">开发者预览版</span></div>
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
      <Modal
        open={Boolean(storageBusy && (migration || splittingYear))}
        title={splittingYear ? `正在拆分 ${splittingYear} 年消息` : '正在迁移媒体目录'}
        confirmLabel="迁移中"
        cancelLabel="请稍候"
        busy
        onConfirm={() => {}}
        onCancel={() => {}}
      >
        <p>{splittingYear ? '正在移动历史消息并校验加密分库，完成后主库会继续正常使用。' : '正在复制并校验媒体文件，完成后会自动切换目录。此操作期间不能关闭或退出。'}</p>
        <div className="storage-segments" aria-label="迁移进度">
          <span className="segment seg-1" style={{ width: `${splittingYear ? 60 : migrationPercent}%` }} />
          <span className="segment seg-2" style={{ width: `${splittingYear ? 40 : 100 - migrationPercent}%` }} />
        </div>
        <div className="storage-item">
          <span>{splittingYear ? '移动历史消息' : migration?.phase === 'done' ? '校验完成' : '复制文件'}</span>
          <span>{splittingYear ? '请稍候，完成后自动刷新' : `${migration?.processed ?? 0} / ${migration?.total ?? 0} · ${formatBytes(migration?.bytesDone ?? 0)} / ${formatBytes(migration?.bytesTotal ?? 0)}`}</span>
        </div>
      </Modal>
    </>
  );
}
