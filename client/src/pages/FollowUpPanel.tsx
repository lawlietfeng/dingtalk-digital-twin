import { Check, ExternalLink, Flag, X } from 'lucide-react';
import type { FollowUpItem, Task } from '../lib/types';
import type { TwinApi } from '../lib/api';
import { useToast } from '../hooks/toastContext';

interface FollowUpPanelProps {
  api: TwinApi;
  task: Task;
  onRefresh: () => void;
}

function items(task: Task): FollowUpItem[] {
  const value = task.metadata?.follow_up_items;
  return Array.isArray(value) ? value as FollowUpItem[] : [];
}

function statusLabel(status: string): string {
  if (status === 'promoted') return '已转任务';
  if (status === 'done') return '已完成';
  if (status === 'ignored') return '已忽略';
  return '待确认';
}

export function FollowUpPanel({ api, task, onRefresh }: FollowUpPanelProps) {
  const toast = useToast();
  const followUps = items(task).filter((item) => item.status !== 'ignored');
  if (!followUps.length) return null;

  async function promote(item: FollowUpItem) {
    try {
      await api.promoteFollowUp(task.task_id, item.follow_up_id);
      toast('已转为正式任务，请到任务页确认执行计划。');
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '转为任务失败');
    }
  }

  async function setStatus(item: FollowUpItem, status: 'done' | 'ignored') {
    try {
      await api.updateFollowUpStatus(task.task_id, item.follow_up_id, status);
      toast(status === 'done' ? '已标记完成。' : '已忽略该跟进事项。');
      onRefresh();
    } catch (error) {
      toast(error instanceof Error ? error.message : '跟进状态更新失败');
    }
  }

  return (
    <div className="detail-block detail-agent-block">
      <h3><Flag size={15} strokeWidth={1.8} /> 后续跟进</h3>
      <div className="setting-list">
        {followUps.map((item) => (
          <div className="setting-row" key={item.follow_up_id} style={{ display: 'block' }}>
            <div className="field-row" style={{ alignItems: 'flex-start' }}>
              <div style={{ flex: 1 }}>
                <strong>{item.title}</strong>
                <div className="draft-meta">
                  <span className={`badge ${item.status === 'promoted' ? 'sage' : 'neutral'}`}>{statusLabel(item.status)}</span>
                  <span>{item.reason}</span>
                </div>
                <div className="draft-meta">
                  <span>来源消息：{item.source_message_id || '未记录'}</span>
                  <span>建议步骤：{item.suggested_steps.length}</span>
                </div>
              </div>
            </div>
            <div className="detail-actions">
              {item.status === 'pending' ? (
                <>
                  <button className="button small primary" type="button" onClick={() => void promote(item)}>
                    <ExternalLink size={12} /> 转为任务
                  </button>
                  <button className="button small" type="button" onClick={() => void setStatus(item, 'done')}>
                    <Check size={12} /> 标记完成
                  </button>
                  <button className="button small ghost" type="button" onClick={() => void setStatus(item, 'ignored')}>
                    <X size={12} /> 忽略
                  </button>
                </>
              ) : null}
              {item.status === 'promoted' && item.promoted_task_id ? (
                <span className="draft-meta">已转为任务 {item.promoted_task_id.slice(0, 8)}</span>
              ) : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
