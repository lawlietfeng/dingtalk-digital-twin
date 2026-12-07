import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Task, TaskExecutionPlan } from '../lib/types';
import type { TwinApi } from '../lib/api';
import { TaskPlanPanel } from './TaskPlanPanel';

const task: Task = {
  task_id: 'task-plan',
  title: '跟进方案',
  objective: '整理方案并通知同事',
  state: 'awaiting_owner',
  deliverable_type: 'report',
  risk_level: 'l2',
  requester_id: 'person:alice',
  owner_id: 'owner',
  metadata: { kind: 'follow_up' },
  created_at: '2026-12-01T08:00:00Z',
  updated_at: '2026-12-01T08:10:00Z',
};

const plan: TaskExecutionPlan = {
  status: 'pending_confirmation',
  steps: [
    {
      step_id: 'step-1',
      title: '创建待办',
      tool: 'dingtalk.todo.create',
      arguments: { title: '补充方案' },
      risk_level: 'L2',
      readback: '读取待办校验标题',
      status: 'pending',
    },
  ],
};

const api = {
  taskPlan: vi.fn().mockResolvedValue(plan),
} as unknown as TwinApi;

describe('TaskPlanPanel', () => {
  it('展示任务步骤并要求确认后执行', async () => {
    render(<TaskPlanPanel api={api} task={task} onRefresh={vi.fn()} />);

    expect(await screen.findByText('步骤 1')).toBeInTheDocument();
    expect(screen.getByText('待确认执行计划')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /执行计划/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /确认计划/ })).toBeEnabled();
  });
});
