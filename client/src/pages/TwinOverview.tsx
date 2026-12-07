import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  MessageSquareText,
  Network,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserRound,
} from 'lucide-react';
import type { TwinApi } from '../lib/api';
import { useToast } from '../hooks/toastContext';
import type {
  AutoReplyPolicyView,
  MemoryNode,
  PersonaBundle,
  PersonaVersionSummary,
  StyleSample,
} from '../lib/types';

interface TwinOverviewProps {
  api: TwinApi;
  nodes: MemoryNode[];
  onOpenAdvanced: () => void;
  onOpenGraph: () => void;
  onOpenSettings: () => void;
}

type TwinTab = 'habits' | 'records';

function formatTime(value?: string | null): string {
  if (!value) return '尚未更新';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '尚未更新';
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function conversationName(id: string, nodes: MemoryNode[]): string {
  const node = nodes.find((item) => String(item.properties?.conversation_id ?? '') === id || item.id === id);
  return node?.label || id.slice(0, 12);
}

function shorten(value: string, max = 64): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export function TwinOverview({
  api,
  nodes,
  onOpenAdvanced,
  onOpenGraph,
  onOpenSettings,
}: TwinOverviewProps) {
  const toast = useToast();
  const [persona, setPersona] = useState<PersonaBundle | null>(null);
  const [samples, setSamples] = useState<StyleSample[]>([]);
  const [policy, setPolicy] = useState<AutoReplyPolicyView | null>(null);
  const [versions, setVersions] = useState<PersonaVersionSummary[]>([]);
  const [tab, setTab] = useState<TwinTab>('habits');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const [personaResult, sampleResult, policyResult, versionResult] = await Promise.allSettled([
      api.getPersona(),
      api.styleSamples(),
      api.autoReplyPolicy(),
      api.personaVersions(),
    ]);
    if (personaResult.status === 'fulfilled') setPersona(personaResult.value);
    if (sampleResult.status === 'fulfilled') setSamples(sampleResult.value);
    if (policyResult.status === 'fulfilled') setPolicy(policyResult.value);
    if (versionResult.status === 'fulfilled') setVersions(versionResult.value);
    setLoading(false);
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const global = persona?.global;
  const globalRules = useMemo(() => {
    const rules: Array<{ title: string; detail: string; rule?: string }> = [];
    for (const rule of global?.style_rules ?? []) {
      if (rule.trim()) rules.push({ title: rule.trim(), detail: '来自全局人设', rule });
    }
    if (global?.avoid_phrases?.length) {
      rules.push({
        title: `避免使用：${global.avoid_phrases.join('、')}`,
        detail: '全局禁止表达',
      });
    }
    if (global?.tone?.trim()) rules.push({ title: global.tone.trim(), detail: '默认语气' });
    if (global?.principles?.trim()) rules.push({ title: global.principles.trim(), detail: '表达原则' });
    if (global?.boundaries?.trim()) rules.push({ title: global.boundaries.trim(), detail: '硬边界' });
    return rules.slice(0, 6);
  }, [global]);

  const whitelistCount =
    (policy?.profile.direct_whitelist.length ?? 0) + (policy?.profile.group_whitelist.length ?? 0);
  const sampleCount = samples.length;
  const lastUpdated = versions[0]?.created_at ?? global?.updated_at ?? null;
  const modeLabel = policy?.shared.enabled ? '自动回复' : '草稿模式';

  async function deleteSample(sampleId: string) {
    try {
      await api.deleteStyleSample(sampleId);
      setSamples((current) => current.filter((sample) => sample.sample_id !== sampleId));
      toast('已删除这条个人学习样本。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '删除学习样本失败');
    }
  }

  async function deleteGlobalRule(rule: string) {
    if (!global) return;
    try {
      const saved = await api.saveGlobalPersona({
        ...global,
        style_rules: (global.style_rules ?? []).filter((item) => item !== rule),
      });
      setPersona((current) => current ? { ...current, global: saved } : current);
      toast('已删除这条全局规则。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '删除全局规则失败');
    }
  }

  return (
    <div className="twin-overview stagger-in">
      <div className="twin-overview-toolbar">
        <span className="twin-overview-meta">
          {loading
            ? '正在读取分身状态…'
            : `${samples.length} 条语气样本 · ${versions.length} 个版本 · 最近更新 ${formatTime(lastUpdated)}`}
        </span>
        <div className="twin-overview-actions">
          <button className="button small" type="button" onClick={onOpenAdvanced}>
            <UserRound size={13} strokeWidth={1.8} />
            管理人设
          </button>
          <button className="button small" type="button" onClick={onOpenSettings}>
            <Settings2 size={13} strokeWidth={1.8} />
            运行模式
          </button>
        </div>
      </div>

      <div className="twin-overview-tabs" role="tablist" aria-label="分身视图">
        <button
          className={tab === 'habits' ? 'active' : ''}
          type="button"
          role="tab"
          aria-selected={tab === 'habits'}
          onClick={() => setTab('habits')}
        >
          习惯
        </button>
        <button
          className={tab === 'records' ? 'active' : ''}
          type="button"
          role="tab"
          aria-selected={tab === 'records'}
          onClick={() => setTab('records')}
        >
          记录 <span>{samples.length}</span>
        </button>
      </div>

      <div className="twin-overview-grid">
        <div className="twin-overview-main">
          {tab === 'habits' ? (
            <>
              <section className="twin-overview-panel">
                <div className="twin-overview-panel-head">
                  <h2>我目前理解到的你</h2>
                  <span>可修改 · 可删除</span>
                </div>
                <div className="twin-understanding-grid">
                  <article>
                    <h3><MessageSquareText size={13} strokeWidth={1.8} />说话方式</h3>
                    <p>{global?.tone || '尚未初始化语气。'}</p>
                  </article>
                  <article>
                    <h3><Sparkles size={13} strokeWidth={1.8} />做事方式</h3>
                    <p>{global?.principles || '尚未初始化做事原则。'}</p>
                  </article>
                  <article>
                    <h3><ShieldCheck size={13} strokeWidth={1.8} />硬边界</h3>
                    <p>{global?.boundaries || '尚未初始化边界。'}</p>
                  </article>
                </div>
              </section>

              <section className="twin-overview-panel">
                <div className="twin-overview-panel-head">
                  <h2>全局习惯</h2>
                  <span className="badge neutral">默认作用于新联系人</span>
                  <button className="button small" type="button" onClick={onOpenAdvanced}>管理</button>
                </div>
                <div className="twin-rule-list">
                  {globalRules.length === 0 ? (
                    <div className="empty-state compact">尚未保存全局习惯。初始化或使用中纠正后会出现在这里。</div>
                  ) : globalRules.map((rule) => (
                    <div className="twin-rule-row" key={`${rule.detail}-${rule.title}`}>
                      <span className="twin-rule-icon"><Sparkles size={12} strokeWidth={1.8} /></span>
                      <div>
                        <strong title={rule.title}>{shorten(rule.title)}</strong>
                        <small>{rule.detail}</small>
                      </div>
                      <span className="badge neutral">全局</span>
                      {rule.rule ? (
                        <button className="icon-btn" type="button" aria-label={`删除全局规则 ${rule.title}`} title="删除全局规则" onClick={() => void deleteGlobalRule(rule.rule!)}>
                          <Trash2 size={12} strokeWidth={1.8} />
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </section>

              <section className="twin-overview-panel">
                <div className="twin-overview-panel-head">
                  <h2>个人纠正</h2>
                  <span className="badge sage">优先于全局</span>
                  <button className="button small" type="button" onClick={onOpenAdvanced}>查看全部</button>
                </div>
                <div className="twin-profile-list">
                  {samples.length === 0 ? (
                    <div className="empty-state compact">还没有个人纠正。实际使用中修改回复后，会按联系人沉淀。</div>
                  ) : samples.slice(0, 6).map((sample) => (
                    <div className="twin-profile-row" key={sample.sample_id}>
                      <span className="twin-profile-avatar">{conversationName(sample.conversation_id, nodes).slice(0, 1)}</span>
                      <span className="twin-profile-copy">
                        <strong>{shorten(sample.text)}</strong>
                        <small>{conversationName(sample.conversation_id, nodes)}</small>
                      </span>
                      <span className="badge blue">个人</span>
                      <button className="icon-btn" type="button" aria-label={`删除样本 ${sample.text}`} title="删除学习样本" onClick={() => void deleteSample(sample.sample_id)}>
                        <Trash2 size={12} strokeWidth={1.8} />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            </>
          ) : (
            <section className="twin-overview-panel">
              <div className="twin-overview-panel-head">
                <h2>最近学习</h2>
                <span className="badge blue">{samples.length} 条</span>
              </div>
              <div className="twin-sample-list">
                {samples.length === 0 ? (
                  <div className="empty-state compact">还没有学习记录。修改并发送一条回复后开始积累。</div>
                ) : samples.slice(0, 8).map((sample) => (
                  <div className="twin-sample-row" key={sample.sample_id}>
                    <span className="twin-rule-icon"><MessageSquareText size={12} strokeWidth={1.8} /></span>
                    <div>
                      <strong>{sample.text}</strong>
                      <small>{conversationName(sample.conversation_id, nodes)}</small>
                    </div>
                    <button className="icon-btn" type="button" aria-label={`删除样本 ${sample.text}`} title="删除学习样本" onClick={() => void deleteSample(sample.sample_id)}>
                      <Trash2 size={12} strokeWidth={1.8} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        <aside className="twin-overview-side">
          <section className="twin-overview-panel">
            <div className="twin-overview-panel-head">
              <h2>关系图</h2>
              <span>{Math.max(nodes.length - 1, 0)} 个对象</span>
            </div>
            <div className="twin-graph-mini" aria-hidden="true">
              <svg viewBox="0 0 260 120">
                <line x1="130" y1="60" x2="58" y2="28" />
                <line x1="130" y1="60" x2="48" y2="92" />
                <line x1="130" y1="60" x2="204" y2="27" />
                <line x1="130" y1="60" x2="214" y2="91" />
                <circle cx="130" cy="60" r="20" className="owner" />
                <text x="130" y="63" textAnchor="middle">我</text>
                <circle cx="58" cy="28" r="13" /><text x="58" y="31" textAnchor="middle">李总</text>
                <circle cx="48" cy="92" r="13" /><text x="48" y="95" textAnchor="middle">张三</text>
                <circle cx="204" cy="27" r="14" /><text x="204" y="30" textAnchor="middle">项目群</text>
                <circle cx="214" cy="91" r="13" /><text x="214" y="94" textAnchor="middle">王敏</text>
              </svg>
            </div>
            <button className="twin-side-link" type="button" onClick={onOpenGraph}>
              <Network size={13} strokeWidth={1.8} />
              查看完整关系图
              <ChevronRight size={13} strokeWidth={1.8} />
            </button>
          </section>

          <section className="twin-overview-panel">
            <div className="twin-overview-panel-head">
              <h2>运行状态</h2>
              <span>刚刚同步</span>
            </div>
            <div className="twin-status-row"><span className="status-dot" />当前模式<strong>{modeLabel}</strong></div>
            <div className="twin-status-row"><span className="status-dot off" />自动回复<em>{policy?.shared.enabled ? '已开启' : '已关闭'}</em></div>
            <div className="twin-status-row"><span className="status-dot" />白名单<strong>{whitelistCount} 个对象</strong></div>
            <div className="twin-status-row"><span className="status-dot" />学习样本<strong>{sampleCount} 条</strong></div>
            <button className="twin-side-link" type="button" onClick={onOpenSettings}>
              <Settings2 size={13} strokeWidth={1.8} />
              打开运行设置
              <ChevronRight size={13} strokeWidth={1.8} />
            </button>
          </section>
        </aside>
      </div>
    </div>
  );
}
