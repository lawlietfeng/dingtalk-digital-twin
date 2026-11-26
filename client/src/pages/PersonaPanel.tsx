import { useEffect, useMemo, useState } from 'react';
import type { TwinApi } from '../lib/api';
import type { ConversationProfile, GlobalPersona, MemoryNode } from '../lib/types';
import { useToast } from '../hooks/toastContext';

interface PersonaPanelProps {
  api: TwinApi;
  nodes: MemoryNode[];
  onBack: () => void;
}

const RELATIONSHIPS = ['领导', '同事', '跨团队', '客户', '朋友', '其他'];

export function PersonaPanel({ api, nodes, onBack }: PersonaPanelProps) {
  const toast = useToast();
  const [persona, setPersona] = useState<GlobalPersona | null>(null);
  const [profiles, setProfiles] = useState<ConversationProfile[]>([]);
  const [conversationId, setConversationId] = useState('');
  const [profile, setProfile] = useState<ConversationProfile | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const bundle = await api.getPersona();
        setPersona(bundle.global);
        setProfiles(bundle.conversations);
      } catch {
        setPersona({ name: '', tone: '', principles: '', boundaries: '', signature: '' });
      }
    })();
  }, [api]);

  const conversationOptions = useMemo(
    () =>
      nodes
        .filter((node) => typeof node.properties?.conversation_id === 'string')
        .map((node) => ({
          id: String(node.properties.conversation_id),
          label: node.label,
          kind: node.kind,
        })),
    [nodes],
  );

  useEffect(() => {
    if (!conversationId) {
      setProfile(null);
      return;
    }
    void (async () => {
      try {
        setProfile(await api.getConversationProfile(conversationId));
      } catch {
        setProfile(null);
      }
    })();
  }, [conversationId, api]);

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

  return (
    <div className="persona-layout stagger-in">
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

      <section className="panel">
        <header className="memory-toolbar">
          <div className="memory-title">
            <h2>会话画像</h2>
            <span className="badge neutral">{profiles.length} 条</span>
          </div>
        </header>
        <label className="field-label">
          选择会话
          <select
            className="field-select"
            value={conversationId}
            onChange={(event) => setConversationId(event.target.value)}
          >
            <option value="">选择一个人或群</option>
            {conversationOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label} · {option.kind === 'team' ? '群' : '人'}
              </option>
            ))}
          </select>
        </label>
        {profile ? (
          <div className="persona-form">
            <label className="field-label">
              关系
              <select
                className="field-select"
                value={profile.relationship}
                onChange={(event) => setProfile({ ...profile, relationship: event.target.value })}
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
                onChange={(event) => setProfile({ ...profile, tone: event.target.value })}
              />
            </label>
            <label className="field-label">
              备注
              <textarea
                className="field-area"
                rows={3}
                value={profile.notes}
                placeholder="例如：他是产品负责人，先给结论；不要催进度"
                onChange={(event) => setProfile({ ...profile, notes: event.target.value })}
              />
            </label>
            <button className="button primary" type="button" onClick={saveProfile} disabled={saving}>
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
