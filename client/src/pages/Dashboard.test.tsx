import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TwinData } from '../hooks/useTwin';
import type { Task } from '../lib/types';
import { Dashboard } from './Dashboard';

const task: Task = {
  task_id: 'task-1',
  title: '待验收任务',
  objective: '检查结果',
  state: 'awaiting_review',
  deliverable_type: 'message_draft',
  risk_level: 'l1',
  requester_id: 'colleague',
  owner_id: 'owner',
  metadata: {},
  created_at: '2026-11-30T08:00:00Z',
  updated_at: '2026-11-30T08:10:00Z',
};

const data: TwinData = {
  status: null,
  agents: [],
  dws: null,
  memory: null,
  autoReply: null,
  tasks: [task],
  loading: false,
  error: null,
  events: [],
  connected: false,
};

describe('Dashboard', () => {
  it('首页优先展示待你决定和待你验收', () => {
    render(<Dashboard data={data} onNavigate={vi.fn()} onOpenTask={vi.fn()} />);

    expect(screen.getAllByText('待你决定').length).toBeGreaterThan(0);
    expect(screen.getAllByText('待你验收').length).toBeGreaterThan(0);
  });
});
