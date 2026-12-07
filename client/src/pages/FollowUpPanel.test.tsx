import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TwinApi } from '../lib/api';
import type { Task } from '../lib/types';
import { FollowUpPanel } from './FollowUpPanel';

const task: Task = {
  task_id: 'source-task',
  title: '来源消息',
  objective: '处理消息',
  state: 'awaiting_owner',
  deliverable_type: 'message_draft',
  risk_level: 'l0',
  requester_id: 'person:alice',
  owner_id: 'owner',
  metadata: {
    follow_up_items: [{
      follow_up_id: 'follow-1',
      title: '把两个人加入测试组织',
      reason: '对话或回复包含后续动作',
      source_message_id: 'message-1',
      suggested_steps: [{ title: '人工确认处理方式', tool: null }],
      status: 'pending',
      created_at: '2026-12-02T00:00:00Z',
      updated_at: '2026-12-02T00:00:00Z',
    }],
  },
  created_at: '2026-12-02T00:00:00Z',
  updated_at: '2026-12-02T00:00:00Z',
};

const api = {
  promoteFollowUp: vi.fn().mockResolvedValue({ source: task, task: { ...task, task_id: 'formal-task' } }),
} as unknown as TwinApi;

describe('FollowUpPanel', () => {
  it('在来源任务详情中展示并转为正式任务', async () => {
    const onRefresh = vi.fn();
    render(<FollowUpPanel api={api} task={task} onRefresh={onRefresh} />);

    expect(screen.getByText('后续跟进')).toBeInTheDocument();
    expect(screen.getByText('把两个人加入测试组织')).toBeInTheDocument();
    expect(screen.getByText('对话或回复包含后续动作')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /转为任务/ }));

    await waitFor(() => expect(api.promoteFollowUp).toHaveBeenCalledWith('source-task', 'follow-1'));
    expect(onRefresh).toHaveBeenCalled();
  });
});
