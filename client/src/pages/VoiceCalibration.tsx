import { useMemo, useState } from 'react';
import { History, Save, Sparkles, WandSparkles } from 'lucide-react';
import type { TwinApi } from '../lib/api';
import type { Task } from '../lib/types';
import { useToast } from '../hooks/toastContext';

interface VoiceCalibrationProps {
  api: TwinApi;
  conversationId?: string;
  tasks: Task[];
}

function conversationTasks(tasks: Task[]): Task[] {
  return tasks.filter((task) => {
    const conversation = task.metadata?.conversation_id;
    return typeof conversation === 'string' && Boolean(conversation) && task.deliverable_type === 'message_draft';
  });
}

export function VoiceCalibration({ api, conversationId, tasks }: VoiceCalibrationProps) {
  const toast = useToast();
  const [scenario, setScenario] = useState('领导问：这个方案什么时候能确认？');
  const [draft, setDraft] = useState('');
  const [model, setModel] = useState('');
  const [taskId, setTaskId] = useState('');
  const [busy, setBusy] = useState(false);
  const recentTasks = useMemo(() => conversationTasks(tasks).slice(0, 30), [tasks]);

  async function generate() {
    if (!scenario.trim()) {
      toast('请输入测试场景。');
      return;
    }
    setBusy(true);
    try {
      const result = await api.calibrationDraft(scenario.trim(), conversationId || undefined);
      setDraft(result.draft);
      setModel(result.model);
      toast('已生成测试回复。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '测试回复生成失败');
    } finally {
      setBusy(false);
    }
  }

  async function replay() {
    if (!taskId) {
      toast('请选择一条历史消息。');
      return;
    }
    setBusy(true);
    try {
      const result = await api.draftReply(taskId);
      setScenario(`历史回放：${recentTasks.find((task) => task.task_id === taskId)?.objective ?? ''}`);
      setDraft(result.draft);
      setModel(result.model);
      toast('已生成历史回放草稿，不会发送。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '历史回放失败');
    } finally {
      setBusy(false);
    }
  }

  async function saveAsSample(countAsTest: boolean) {
    if (!draft.trim()) {
      toast('先修改并确认一条测试回复。');
      return;
    }
    setBusy(true);
    try {
      const saved = await api.saveCalibrationSample(draft.trim(), conversationId || undefined);
      if (countAsTest) await api.recordAutoReplySimulation(true);
      toast(`已保存高质量样本，目前共 ${saved.style_sample_count} 条。`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '样本保存失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel persona-conversation-panel" style={{ gridColumn: '1 / -1' }}>
      <header className="memory-toolbar">
        <div className="memory-title">
          <h2><WandSparkles size={16} strokeWidth={1.8} /> 表达校准</h2>
          <span className="badge neutral">只生成文字，不发送</span>
        </div>
      </header>

      <div className="persona-generate-bar">
        <label className="field-label" style={{ flex: 1 }}>
          试一句
          <textarea
            className="field-area"
            rows={3}
            value={scenario}
            onChange={(event) => setScenario(event.target.value)}
            placeholder="输入一个真实沟通场景"
          />
        </label>
        <button className="button small primary" type="button" disabled={busy} onClick={() => void generate()}>
          <Sparkles size={13} /> {busy ? '生成中…' : '生成测试回复'}
        </button>
      </div>

      <div className="field-row">
        <label className="field-label" style={{ flex: 1 }}>
          历史回放
          <select className="field-select" value={taskId} onChange={(event) => setTaskId(event.target.value)}>
            <option value="">选择一条历史消息</option>
            {recentTasks.map((task) => (
              <option key={task.task_id} value={task.task_id}>
                {task.title} · {new Date(task.updated_at).toLocaleDateString('zh-CN')}
              </option>
            ))}
          </select>
        </label>
        <button className="button small" type="button" disabled={busy || !taskId} onClick={() => void replay()}>
          <History size={13} /> 重放消息
        </button>
      </div>

      {draft ? (
        <div className="persona-form">
          <div className="draft-meta">
            <span className="badge blue">校准草稿</span>
            {model ? <span>{model}</span> : null}
          </div>
          <label className="field-label">
            这条回复
            <textarea
              className="field-area"
              rows={4}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
          <div className="detail-actions">
            <button className="button small primary" type="button" disabled={busy} onClick={() => void saveAsSample(true)}>
              <Save size={13} /> 这条像我，计入测试
            </button>
            <button className="button small" type="button" disabled={busy} onClick={() => void saveAsSample(false)}>
              只保存为高质量样本
            </button>
          </div>
        </div>
      ) : (
        <div className="empty-state compact">生成一条测试回复，或从历史消息重放。整个过程不会发送到钉钉。</div>
      )}
    </section>
  );
}
