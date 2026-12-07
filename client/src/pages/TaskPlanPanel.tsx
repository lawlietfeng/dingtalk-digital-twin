import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ListChecks, Play, Plus, Save, ShieldCheck, Trash2 } from 'lucide-react';
import type { Task, TaskExecutionPlan } from '../lib/types';
import type { TwinApi } from '../lib/api';
import { useToast } from '../hooks/toastContext';

interface EditableStep {
  step_id?: string;
  title: string;
  tool: string;
  argumentsText: string;
  risk_level: string;
  readback: string;
}

interface TaskPlanPanelProps {
  api: TwinApi;
  task: Task;
  allTasks?: Task[];
  onRefresh: () => void;
}

const TOOL_OPTIONS = [
  { value: 'manual.confirm', label: '手动处理，不调用工具' },
  { value: 'dingtalk.calendar.create', label: '创建日程' },
  { value: 'dingtalk.calendar.reschedule', label: '修改日程' },
  { value: 'dingtalk.calendar.cancel', label: '取消日程' },
  { value: 'dingtalk.todo.create', label: '创建待办' },
  { value: 'dingtalk.todo.update', label: '更新待办' },
  { value: 'dingtalk.todo.complete', label: '完成待办' },
  { value: 'dingtalk.todo.delete', label: '删除待办' },
  { value: 'dingtalk.doc.create', label: '新建文档' },
  { value: 'dingtalk.doc.update', label: '更新文档' },
  { value: 'dingtalk.drive.upload', label: '上传钉盘文件' },
  { value: 'dingtalk.aitable.record.create', label: '新增 AI 表格记录' },
  { value: 'dingtalk.aitable.record.update', label: '更新 AI 表格记录' },
  { value: 'dingtalk.aitable.record.delete', label: '删除 AI 表格记录' },
];

function toEditable(plan: TaskExecutionPlan): EditableStep[] {
  return plan.steps.map((step) => ({
    step_id: step.step_id,
    title: step.title,
    tool: step.tool ?? 'manual.confirm',
    argumentsText: JSON.stringify(step.arguments ?? {}, null, 2),
    risk_level: step.risk_level || 'L2',
    readback: step.readback || '',
  }));
}

function statusLabel(status: string): string {
  if (status === 'confirmed') return '计划已确认，等待执行';
  if (status === 'running') return '正在执行';
  if (status === 'succeeded') return '执行完成，等待验收';
  if (status === 'failed') return '执行失败';
  if (status === 'awaiting_manual') return '包含手动步骤，等待验收';
  return '待确认执行计划';
}

export function TaskPlanPanel({ api, task, allTasks = [], onRefresh }: TaskPlanPanelProps) {
  const toast = useToast();
  const [plan, setPlan] = useState<TaskExecutionPlan | null>(null);
  const [steps, setSteps] = useState<EditableStep[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selectedSteps, setSelectedSteps] = useState<string[]>([]);
  const [mergeTarget, setMergeTarget] = useState('');
  const visible = task.deliverable_type !== 'message_draft' || task.metadata?.kind === 'follow_up' || task.metadata?.kind === 'system_notification';

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setLoading(true);
    void api.taskPlan(task.task_id)
      .then((value) => {
        if (!active) return;
        setPlan(value);
        setSteps(toEditable(value));
        setSelectedSteps([]);
      })
      .catch(() => {
        if (active) setSteps([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [api, task.task_id, visible]);

  const status = plan?.status ?? 'pending_confirmation';
  const canExecute = Boolean(plan && plan.status === 'confirmed' && plan.steps.length > 0);
  const summary = useMemo(() => statusLabel(status), [status]);

  if (!visible) return null;

  function addStep() {
    setSteps((current) => [...current, {
      title: '确认处理方式',
      tool: 'manual.confirm',
      argumentsText: '{}',
      risk_level: 'L2',
      readback: '',
    }]);
    setPlan((current) => current ? { ...current, status: 'pending_confirmation' } : current);
  }

  function updateStep(index: number, patch: Partial<EditableStep>) {
    setSteps((current) => current.map((step, itemIndex) => itemIndex === index ? { ...step, ...patch } : step));
    setPlan((current) => current ? { ...current, status: 'pending_confirmation' } : current);
  }

  function removeStep(index: number) {
    setSteps((current) => current.filter((_, itemIndex) => itemIndex !== index));
    setPlan((current) => current ? { ...current, status: 'pending_confirmation' } : current);
  }

  function moveStep(index: number, direction: -1 | 1) {
    setSteps((current) => {
      const next = [...current];
      const target = index + direction;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
    setPlan((current) => current ? { ...current, status: 'pending_confirmation' } : current);
  }

  async function savePlan() {
    if (!steps.length) {
      toast('执行计划至少需要一个步骤。');
      return;
    }
    setBusy(true);
    try {
      const payload = steps.map((step) => {
        let args: unknown = {};
        try {
          args = JSON.parse(step.argumentsText || '{}');
        } catch {
          throw new Error(`「${step.title}」参数不是有效 JSON`);
        }
        return {
          step_id: step.step_id,
          title: step.title,
          tool: step.tool,
          arguments: args,
          risk_level: step.risk_level,
          readback: step.readback,
        };
      });
      const saved = await api.updateTaskPlan(task.task_id, payload);
      setPlan(saved);
      setSteps(toEditable(saved));
      toast('执行计划已保存，请确认后再执行。');
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '执行计划保存失败');
    } finally {
      setBusy(false);
    }
  }

  async function confirmPlan() {
    setBusy(true);
    try {
      const confirmed = await api.confirmTaskPlan(task.task_id);
      setPlan(confirmed);
      setSteps(toEditable(confirmed));
      toast('执行计划已确认。');
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '执行计划确认失败');
    } finally {
      setBusy(false);
    }
  }

  async function splitPlan() {
    const ids = steps
      .map((step) => step.step_id)
      .filter((id): id is string => typeof id === 'string' && selectedSteps.includes(id));
    if (!ids.length || ids.length === steps.length) {
      toast('请选择部分步骤拆成新任务，源任务至少保留一个步骤。');
      return;
    }
    setBusy(true);
    try {
      await api.splitTaskPlan(task.task_id, ids);
      setSelectedSteps([]);
      const next = await api.taskPlan(task.task_id);
      setPlan(next);
      setSteps(toEditable(next));
      toast('已拆成新任务，新任务仍需单独确认。');
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '任务拆分失败');
    } finally {
      setBusy(false);
    }
  }

  async function mergePlan() {
    if (!mergeTarget) {
      toast('请选择要合并到的任务。');
      return;
    }
    setBusy(true);
    try {
      await api.mergeTaskPlan(task.task_id, mergeTarget);
      toast('任务已合并，目标任务的执行计划需要重新确认。');
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '任务合并失败');
    } finally {
      setBusy(false);
    }
  }

  async function executePlan() {
    setBusy(true);
    try {
      const result = await api.executeTaskPlan(task.task_id);
      setPlan(result.plan);
      setSteps(toEditable(result.plan));
      toast(result.outcome === 'failed' ? '执行中断，请检查失败步骤。' : '执行完成，请验收结果。');
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '执行计划失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="detail-block detail-agent-block">
      <h3><ListChecks size={15} strokeWidth={1.8} /> 执行计划</h3>
      <div className="draft-meta">
        <span className={`badge ${status === 'failed' ? 'blue' : status === 'confirmed' || status === 'succeeded' ? 'sage' : 'neutral'}`}>
          {summary}
        </span>
        <span>工具和参数需要你确认后才会执行</span>
      </div>

      {loading ? <div className="inline-empty">读取执行计划…</div> : null}
      {!loading ? (
        <div className="setting-list">
          {steps.map((step, index) => (
            <div className="setting-row" key={step.step_id ?? `${index}-${step.title}`} style={{ display: 'block' }}>
              <div className="field-row">
                {step.step_id ? (
                  <label className="setting-toggle" style={{ alignSelf: 'end' }}>
                    <span>拆分</span>
                    <input
                      type="checkbox"
                      checked={selectedSteps.includes(step.step_id)}
                      onChange={(event) => setSelectedSteps((current) => event.target.checked
                        ? [...current, step.step_id!]
                        : current.filter((id) => id !== step.step_id))}
                    />
                  </label>
                ) : null}
                <label className="field-label" style={{ flex: 1 }}>
                  步骤 {index + 1}
                  <input
                    className="field-input"
                    value={step.title}
                    onChange={(event) => updateStep(index, { title: event.target.value })}
                  />
                </label>
                <label className="field-label" style={{ flex: 1 }}>
                  工具
                  <select
                    className="field-select"
                    value={step.tool}
                    onChange={(event) => updateStep(index, { tool: event.target.value })}
                  >
                    {TOOL_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="field-label">
                参数 JSON
                <textarea
                  className="field-area"
                  rows={4}
                  value={step.argumentsText}
                  onChange={(event) => updateStep(index, { argumentsText: event.target.value })}
                  placeholder='{"title":"示例"}'
                />
              </label>
              <label className="field-label">
                回读方式
                <input
                  className="field-input"
                  value={step.readback}
                  onChange={(event) => updateStep(index, { readback: event.target.value })}
                  placeholder="例如：读取待办并校验标题和执行人"
                />
              </label>
              <div className="detail-actions">
                <button className="button small" type="button" disabled={busy || index === 0} onClick={() => moveStep(index, -1)}>
                  <ArrowUp size={12} /> 上移
                </button>
                <button className="button small" type="button" disabled={busy || index === steps.length - 1} onClick={() => moveStep(index, 1)}>
                  <ArrowDown size={12} /> 下移
                </button>
                <button className="button small ghost" type="button" disabled={busy} onClick={() => removeStep(index)}>
                  <Trash2 size={12} /> 删除
                </button>
              </div>
            </div>
          ))}
          {steps.length === 0 ? (
            <div className="empty-state compact">还没有执行计划。</div>
          ) : null}
        </div>
      ) : null}

      <div className="detail-actions">
        <button className="button small" type="button" disabled={busy || loading || selectedSteps.length === 0 || selectedSteps.length === steps.length} onClick={() => void splitPlan()}>
          拆成新任务
        </button>
        <select className="field-select" style={{ maxWidth: 220 }} value={mergeTarget} onChange={(event) => setMergeTarget(event.target.value)}>
          <option value="">合并到其他任务</option>
          {allTasks.filter((item) => item.task_id !== task.task_id && item.state === 'awaiting_owner').map((item) => (
            <option key={item.task_id} value={item.task_id}>{item.title}</option>
          ))}
        </select>
        <button className="button small" type="button" disabled={busy || !mergeTarget} onClick={() => void mergePlan()}>
          合并任务
        </button>
        <button className="button small" type="button" disabled={busy || loading} onClick={addStep}>
          <Plus size={12} /> 添加步骤
        </button>
        <button className="button small" type="button" disabled={busy || loading || steps.length === 0} onClick={() => void savePlan()}>
          <Save size={12} /> 保存计划
        </button>
        <button className="button small primary" type="button" disabled={busy || loading || steps.length === 0} onClick={() => void confirmPlan()}>
          <Check size={12} /> 确认计划
        </button>
        <button className="button small primary" type="button" disabled={busy || !canExecute} onClick={() => void executePlan()}>
          <Play size={12} /> 执行计划
        </button>
      </div>
      <div className="draft-meta">
        <span><ShieldCheck size={12} /> 对话阶段只创建任务，不会执行这里的工具。</span>
      </div>
    </div>
  );
}
