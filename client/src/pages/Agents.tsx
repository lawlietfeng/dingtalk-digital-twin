import { useEffect, useMemo, useState } from 'react';
import { Boxes, Code2, Cpu, Lock, PlugZap, Settings2, Shield, ShieldAlert, Sparkles } from 'lucide-react';
import type { TwinData } from '../hooks/useTwin';
import type { ModelConfig } from '../lib/types';
import type { TwinApi } from '../lib/api';
import { Modal } from '../components/Modal';
import { useToast } from '../hooks/toastContext';

const MODEL_KEY = 'lawliet-model-config';
const PERMISSION_KEY = 'lawliet-workspace-permission';

function loadModel(): ModelConfig {
  try {
    const raw = window.localStorage.getItem(MODEL_KEY);
    if (raw) return JSON.parse(raw) as ModelConfig;
  } catch {
    // 忽略损坏配置
  }
  return { baseUrl: '', apiKey: '', model: '', contextWindow: 256000, reasoning: 'high' };
}

const CONTEXT_OPTIONS = [
  { value: 128000, label: '128K' },
  { value: 256000, label: '256K' },
  { value: 512000, label: '512K' },
  { value: 1000000, label: '1M' },
];

function formatContext(value: number): string {
  if (value >= 1000000) return `${(value / 1000000).toFixed(value % 1000000 === 0 ? 0 : 1)}M`;
  return `${Math.round(value / 1000)}K`;
}
export function Agents({ data, api }: { data: TwinData; api: TwinApi }) {
  const toast = useToast();
  const [model, setModel] = useState<ModelConfig>(loadModel);
  const [editing, setEditing] = useState(!model.baseUrl || !model.model);
  const [models, setModels] = useState<string[]>([]);
  const [fetching, setFetching] = useState(false);
  const [permission, setPermission] = useState<string>(() => window.localStorage.getItem(PERMISSION_KEY) ?? 'isolated');
  const [fullOpen, setFullOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fullExpires, setFullExpires] = useState<string | null>(null);
  const [fullBusy, setFullBusy] = useState(false);

  const codex = useMemo(() => data.agents.find((agent) => agent.id === 'codex'), [data.agents]);
  useEffect(() => {
    let alive = true;
    void api.permissions().then((result) => {
      if (!alive) return;
      setFullExpires(result.full_access ? result.expires_at : null);
      if (result.full_access) {
        setPermission('full');
        window.localStorage.setItem(PERMISSION_KEY, 'full');
      }
    }).catch(() => {});
    return () => {
      alive = false;
    };
  }, [api]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const remote = await api.getModel();
        if (!alive) return;
        if (remote.configured) {
          setModel({
            baseUrl: remote.base_url,
            apiKey: remote.api_key,
            model: remote.model,
            contextWindow: remote.context_window,
            reasoning: remote.reasoning as ModelConfig['reasoning'],
          });
          setEditing(false);
          window.localStorage.setItem(
            MODEL_KEY,
            JSON.stringify({
              baseUrl: remote.base_url,
              apiKey: '',
              model: remote.model,
              contextWindow: remote.context_window,
              reasoning: remote.reasoning,
            }),
          );
          window.dispatchEvent(new Event('lawliet-model-changed'));
          return;
        }
        const local = loadModel();
        if (local.baseUrl && local.model) {
          const saved = await api.saveModel({
            base_url: local.baseUrl,
            api_key: local.apiKey,
            model: local.model,
            context_window: local.contextWindow,
            reasoning: local.reasoning,
          });
          if (!alive) return;
          setModel({ ...local, apiKey: saved.api_key });
          setEditing(false);
          window.localStorage.setItem(
            MODEL_KEY,
            JSON.stringify({ ...local, apiKey: '' }),
          );
          window.dispatchEvent(new Event('lawliet-model-changed'));
        }
      } catch {
        // 服务端不可用时保留本地配置
      }
    })();
    return () => {
      alive = false;
    };
  }, [api]);

  async function persistDraftConfig(): Promise<void> {
    const saved = await api.saveModel({
      base_url: model.baseUrl,
      api_key: model.apiKey,
      model: model.model,
      context_window: model.contextWindow,
      reasoning: model.reasoning,
    });
    setModel((prev) => ({ ...prev, apiKey: saved.api_key }));
  }

  async function fetchModels() {
    if (!model.baseUrl.trim()) {
      toast('请先填写 Base URL。');
      return;
    }
    setFetching(true);
    try {
      await persistDraftConfig();
      const result = await api.listModels();
      setModels(result.models);
      if (!model.model.trim() && result.models[0]) {
        setModel((prev) => ({ ...prev, model: result.models[0] }));
        toast(`获取到 ${result.models.length} 个模型，已选择 ${result.models[0]}。`);
      } else {
        toast(result.models.length ? `获取到 ${result.models.length} 个模型。` : '没有获取到模型，请手动填写。');
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : '获取模型失败');
    } finally {
      setFetching(false);
    }
  }

  async function testConnection() {
    if (!model.baseUrl.trim()) {
      toast('请填写 Base URL。');
      return;
    }
    if (!model.model.trim()) {
      toast('请先选择模型，再测试连接。');
      return;
    }
    try {
      await persistDraftConfig();
      const result = await api.testModel();
      toast(`连接测试通过，${result.models} 个模型可用。`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '连接失败');
    }
  }

  async function saveModel() {
    if (!model.baseUrl.trim()) {
      toast('请填写 Base URL。');
      return;
    }
    if (!model.model.trim()) {
      toast('请填写模型名称，或先点“获取模型列表”选择一个。');
      return;
    }
    setSaving(true);
    try {
      const saved = await api.saveModel({
        base_url: model.baseUrl,
        api_key: model.apiKey,
        model: model.model,
        context_window: model.contextWindow,
        reasoning: model.reasoning,
      });
      setModel((prev) => ({ ...prev, apiKey: saved.api_key }));
      window.localStorage.setItem(MODEL_KEY, JSON.stringify({ ...model, apiKey: '' }));
      window.dispatchEvent(new Event('lawliet-model-changed'));
      setEditing(false);
      toast('核心模型配置已保存到本机服务。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  function choosePermission(value: string) {
    if (value === 'full') {
      setFullOpen(true);
      return;
    }
    setPermission('isolated');
    window.localStorage.setItem(PERMISSION_KEY, 'isolated');
    setFullExpires(null);
    void api.stopFullAccess().catch(() => {});
    toast('已切换到隔离工作区。');
  }

  async function enableFullAccess() {
    setFullBusy(true);
    try {
      const result = await api.startFullAccess(30);
      setPermission('full');
      window.localStorage.setItem(PERMISSION_KEY, 'full');
      setFullExpires(result.expires_at);
      setFullOpen(false);
      toast('完全访问已开启，30 分钟后自动收回。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '开启完全访问失败');
    } finally {
      setFullBusy(false);
    }
  }

  return (
    <>
      <div className="model-card stagger-in">
        <section className="panel">
          <div className="panel-header">
            <div className="panel-title">
              <Cpu size={15} strokeWidth={1.8} />
              <h2>核心模型</h2>
            </div>
            <span className={`badge ${model.baseUrl && model.model ? 'sage' : 'neutral'}`}>
              {model.baseUrl && model.model ? '已配置' : '待配置'}
            </span>
          </div>

          {editing ? (
            <div className="model-form">
              <label className="field-label">
                Base URL
                <input
                  className="field-input"
                  value={model.baseUrl}
                  placeholder="https://api.example.com/v1"
                  onChange={(event) => setModel({ ...model, baseUrl: event.target.value })}
                />
              </label>
              <label className="field-label">
                API Key
                <input
                  className="field-input"
                  type="password"
                  value={model.apiKey}
                  placeholder="sk-..."
                  onChange={(event) => setModel({ ...model, apiKey: event.target.value })}
                />
              </label>
              <div className="field-row">
                <label className="field-label">
                  模型
                  {models.length > 0 ? (
                    <select
                      className="field-select"
                      value={model.model}
                      onChange={(event) => setModel((prev) => ({ ...prev, model: event.target.value }))}
                    >
                      {model.model && !models.includes(model.model) ? (
                        <option value={model.model}>{model.model}</option>
                      ) : null}
                      {!model.model ? <option value="">请选择模型</option> : null}
                      {models.map((item) => (
                        <option key={item} value={item}>
                          {item}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="field-input"
                      value={model.model}
                      placeholder="手动填写，或获取模型列表后选择"
                      onChange={(event) => setModel({ ...model, model: event.target.value })}
                    />
                  )}
                </label>
                <label className="field-label">
                  上下文窗口
                  <select
                    className="field-select"
                    value={String(model.contextWindow)}
                    onChange={(event) => setModel({ ...model, contextWindow: Number(event.target.value) })}
                  >
                    {CONTEXT_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                    {CONTEXT_OPTIONS.some((option) => option.value === model.contextWindow) ? null : (
                      <option value={model.contextWindow}>{formatContext(model.contextWindow)}</option>
                    )}
                  </select>
                </label>
              </div>
              <label className="field-label">
                思考等级
                <select
                  className="field-select"
                  value={model.reasoning}
                  onChange={(event) => setModel({ ...model, reasoning: event.target.value as ModelConfig['reasoning'] })}
                >
                  <option value="minimal">minimal</option>
                  <option value="low">low</option>
                  <option value="medium">medium</option>
                  <option value="high">high</option>
                  <option value="xhigh">xhigh</option>
                </select>
              </label>
              <div className="detail-actions">
                <button className="button primary" type="button" onClick={saveModel} disabled={saving}>
                  保存
                </button>
                <button className="button" type="button" onClick={fetchModels} disabled={fetching}>
                  {fetching ? '获取中…' : '获取模型列表'}
                </button>
                <button className="button" type="button" onClick={testConnection}>
                  测试连接
                </button>
                {model.baseUrl && model.model ? (
                  <button className="button ghost" type="button" onClick={() => setEditing(false)}>
                    取消
                  </button>
                ) : null}
              </div>

            </div>
          ) : (
            <>
              <div className="model-summary">
                <div className="model-name">
                  {model.model} <span className="badge neutral">默认</span>
                </div>
                <div className="model-facts">
                  <div><div className="fact-label">Base URL</div><div className="fact-value">{model.baseUrl}</div></div>
                  <div><div className="fact-label">上下文窗口</div><div className="fact-value">{formatContext(model.contextWindow)}</div></div>
                  <div><div className="fact-label">思考等级</div><div className="fact-value">{model.reasoning}</div></div>
                  <div><div className="fact-label">能力</div><div className="fact-value">流式 · 工具调用 · JSON</div></div>
                </div>
              </div>
              <div className="detail-actions">
                <button className="button primary" type="button" onClick={testConnection}>
                  <PlugZap size={14} strokeWidth={1.9} />
                  测试连接
                </button>
                <button className="button" type="button" onClick={() => setEditing(true)}>
                  <Settings2 size={14} strokeWidth={1.8} />
                  修改配置
                </button>
              </div>
            </>
          )}
        </section>

        <section className="panel">
          <div className="panel-header">
            <div className="panel-title">
              <Shield size={15} strokeWidth={1.8} />
              <h2>工作区权限</h2>
            </div>
          </div>
          <div className="permission-grid">
            <button
              className={`permission-option${permission === 'isolated' ? ' selected' : ''}`}
              type="button"
              onClick={() => choosePermission('isolated')}
            >
              <div className="permission-title"><Lock size={15} strokeWidth={1.8} />隔离工作区 <span className="badge sage">默认</span></div>
              <div className="permission-copy">仅指定仓库 · 任务结束保留快照</div>
            </button>
            <button
              className={`permission-option${permission === 'full' ? ' selected' : ''}`}
              type="button"
              onClick={() => choosePermission('full')}
            >
              <div className="permission-title"><ShieldAlert size={15} strokeWidth={1.8} />完全访问 <span className="badge blue">高级</span></div>
              <div className="permission-copy">任意目录 · 系统命令 · 二次验证</div>
            </button>
          </div>
          <div className="permission-warning compact"><Lock size={13} strokeWidth={1.8} />完全访问仅限客户端授权</div>
          {fullExpires ? (
            <div className="permission-warning">
              完全访问已开启，到期时间：{new Date(fullExpires).toLocaleString()}
              <button className="link-button danger" type="button" onClick={() => { setPermission('isolated'); setFullExpires(null); void api.stopFullAccess(); toast('完全访问已撤销。'); }}>
                立即撤销
              </button>
            </div>
          ) : null}
        </section>
      </div>

      <div className="agent-grid">
        <article className="agent-card stagger-in">
          <div className="agent-top">
            <div className="agent-icon"><Code2 size={19} strokeWidth={1.7} /></div>
            <div>
              <div className="agent-name">Codex</div>
              <div className="agent-sub">{codex?.version ?? '未检测到 codex'}</div>
            </div>
            <span className={`badge ${codex?.installed ? 'sage' : 'neutral'} agent-status`}>
              {codex?.installed ? '可用' : '未安装'}
            </span>
          </div>
          <div className="cap-list">
            <span className="cap">代码修改</span>
            <span className="cap">测试</span>
            <span className="cap">JSONL</span>
            <span className="cap">隔离工作区</span>
          </div>
          <div className="agent-bottom">
            <span className="agent-route">{codex?.installed ? '默认承接代码交付' : '安装 codex 后可绑定'}</span>
          </div>
        </article>

        <article className="agent-card stagger-in">
          <div className="agent-top">
            <div className="agent-icon sage"><Sparkles size={19} strokeWidth={1.7} /></div>
            <div>
              <div className="agent-name">Claude Code</div>
              <div className="agent-sub">Adapter 预留</div>
            </div>
            <span className="badge neutral agent-status">未绑定</span>
          </div>
          <div className="cap-list">
            <span className="cap">代码审查</span>
            <span className="cap">长上下文</span>
            <span className="cap">文档</span>
          </div>
          <div className="agent-bottom">
            <span className="agent-route">v0.2 接入</span>
            <button className="button small" type="button" onClick={() => toast('Agent 绑定向导将在 v0.2 提供。')}>绑定</button>
          </div>
        </article>

        <article className="agent-card stagger-in">
          <div className="agent-top">
            <div className="agent-icon"><Boxes size={19} strokeWidth={1.7} /></div>
            <div>
              <div className="agent-name">自定义 Agent</div>
              <div className="agent-sub">标准协议接入</div>
            </div>
            <span className="badge neutral agent-status">未绑定</span>
          </div>
          <div className="cap-list">
            <span className="cap">文本</span>
            <span className="cap">工具调用</span>
            <span className="cap">结构化 JSON</span>
          </div>
          <div className="agent-bottom">
            <span className="agent-route">需要手动配置</span>
            <button className="button small" type="button" onClick={() => toast('自定义 Agent 将在 v0.2 提供。')}>配置</button>
          </div>
        </article>
      </div>

      <Modal
        open={fullOpen}
        title="开启完全访问"
        confirmLabel="验证并开启"
        busy={fullBusy}
        onCancel={() => setFullOpen(false)}
        onConfirm={() => void enableFullAccess()}
      >
        <p>允许 Agent 读取任意目录并执行系统命令。授权默认 30 分钟后自动收回，可在设置里关闭。</p>
      </Modal>
    </>
  );
}
