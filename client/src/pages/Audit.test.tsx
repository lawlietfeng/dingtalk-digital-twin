import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TwinData } from '../hooks/useTwin';
import type { TwinApi } from '../lib/api';
import type { Connection, Task } from '../lib/types';
import { Audit } from './Audit';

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

const api = {
  riskRules: vi.fn().mockResolvedValue([]),
  listNoiseRules: vi.fn().mockResolvedValue([]),
  storage: vi.fn().mockResolvedValue({
    account_id: 'test-account',
    database: { messages: 0, media_objects: 0, media_refs: 0, documents: 0 },
    media: { files: 0, bytes: 0 },
    shards: 0,
    message_years: [],
    needs_split: false,
    database_bytes: 0,
    media_root: '/tmp/lawliet-media',
    disk_free_bytes: 1024,
    disk_total_bytes: 2048,
    busy: false,
  }),
  cleanupNoise: vi.fn().mockResolvedValue({ removed: 0 }),
  searchStorage: vi.fn().mockResolvedValue([]),
} as unknown as TwinApi;

const connection: Connection = {
  baseUrl: 'http://127.0.0.1:38080',
  token: 'test-token',
};

describe('Audit', () => {
  it('任务记录只展示一次任务状态', () => {
    render(
      <Audit
        data={data}
        connection={connection}
        api={api}
        onDisconnect={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(within(screen.getByRole('table')).getAllByText('待验收')).toHaveLength(1);
  });
});
