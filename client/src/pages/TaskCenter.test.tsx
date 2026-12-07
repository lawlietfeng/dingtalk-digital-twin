import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TwinApi } from '../lib/api';
import type { Task } from '../lib/types';
import { TaskCenter } from './TaskCenter';

function task(id: string, title: string, deliverable: Task['deliverable_type'], kind?: string): Task {
  return {
    task_id: id,
    title,
    objective: title,
    state: 'awaiting_owner',
    deliverable_type: deliverable,
    risk_level: 'l2',
    requester_id: 'person:alice',
    owner_id: 'owner',
    metadata: kind ? { kind } : {},
    created_at: '2026-12-02T00:00:00Z',
    updated_at: '2026-12-02T00:00:00Z',
  };
}

const api = {
  taskPlan: vi.fn().mockResolvedValue({ status: 'pending_confirmation', steps: [] }),
} as unknown as TwinApi;

describe('TaskCenter', () => {
  it('只展示正式任务，不混入消息草稿和跟进任务', async () => {
    const tasks = [
      task('formal', '正式任务 A', 'report'),
      task('message', '消息草稿 B', 'message_draft'),
      task('follow', '跟进任务 C', 'report', 'follow_up'),
    ];
    const { container } = render(<TaskCenter api={api} tasks={tasks} selectedId="formal" onSelect={vi.fn()} onRefresh={vi.fn()} />);

    expect(screen.getAllByText('正式任务 A').length).toBeGreaterThan(0);
    expect(screen.queryByText('消息草稿 B')).not.toBeInTheDocument();
    expect(screen.queryByText('跟进任务 C')).not.toBeInTheDocument();
    expect(screen.getByRole('separator', { name: '拖动调整任务队列宽度' })).toBeInTheDocument();
    expect(container.querySelector('.formal-task-row')).toHaveClass('state-awaiting_owner', 'active');
    expect(container.querySelector('.task-row')).not.toBeInTheDocument();
  });
  it('默认收起工具和执行细节，按需展开计划', async () => {
    const taskPlanApi = {
      taskPlan: vi.fn().mockResolvedValue({ status: 'pending_confirmation', steps: [] }),
    } as unknown as TwinApi;
    render(<TaskCenter api={taskPlanApi} tasks={[task('formal', '正式任务 A', 'report')]} selectedId="formal" onSelect={vi.fn()} onRefresh={vi.fn()} />);

    expect(screen.getByText('查看工具、步骤和证据')).toBeInTheDocument();
    expect(taskPlanApi.taskPlan).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('查看工具、步骤和证据'));
    await waitFor(() => expect(taskPlanApi.taskPlan).toHaveBeenCalled());
    expect(screen.getByText('收起工具、步骤和证据')).toBeInTheDocument();
  });

});
