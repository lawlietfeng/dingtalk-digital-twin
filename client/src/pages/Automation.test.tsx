import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TwinData } from '../hooks/useTwin';
import type { TwinApi } from '../lib/api';
import type { AutoReplyPolicyView, Connection } from '../lib/types';
import { Automation } from './Automation';

const autoReply: AutoReplyPolicyView = {
  shared: {
    enabled: false,
    group_enabled: false,
    scope: 'whitelist',
    global_wait_seconds: 60,
    global_max_wait_seconds: 600,
    language: 'zh-CN',
    active_all_day: true,
    active_windows: [],
    calibration: { simulation_tests_passed: 2 },
    stop_policy_version: 1,
  },
  profile: {
    direct_whitelist: [],
    group_whitelist: [],
    people: {},
    groups: {},
    paused_conversations: [],
  },
  available_style_samples: 6,
  ready_to_enable: false,
  readiness_reasons: ['高质量表达样本不足：6 / 20', '白名单为空'],
};

const data = {
  status: null,
  agents: [],
  dws: null,
  memory: null,
  autoReply,
  tasks: [],
  loading: false,
  error: null,
  events: [],
  connected: true,
} satisfies TwinData;

const api = {
  autoReplyAttempts: vi.fn().mockResolvedValue([]),
  autoReplyPolicy: vi.fn().mockResolvedValue(autoReply),
} as unknown as TwinApi;

const connection: Connection = {
  baseUrl: 'http://127.0.0.1:38080',
  token: 'test-token',
};

describe('Automation', () => {
  it('默认关闭并展示开启前障碍', async () => {
    render(<Automation data={data} connection={connection} api={api} onRefresh={vi.fn()} onDisconnect={vi.fn()} />);

    expect(screen.getByText('默认关闭')).toBeInTheDocument();
    expect(screen.getByText(/高质量表达样本不足/)).toBeInTheDocument();
    expect(screen.getAllByText(/白名单为空/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('checkbox')[0]).toBeDisabled();
    expect(await screen.findByText('还没有自动回复记录。')).toBeInTheDocument();
  });
});
