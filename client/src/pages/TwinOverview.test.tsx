import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TwinApi } from '../lib/api';
import type { MemoryNode } from '../lib/types';
import { TwinOverview } from './TwinOverview';

const nodes: MemoryNode[] = [
  {
    id: 'person:zhangsan',
    kind: 'person',
    label: '张三',
    properties: { conversation_id: 'cid-zhangsan' },
  },
];

const api = {
  getPersona: vi.fn().mockResolvedValue({
    global: {
      name: '林锋',
      tone: '回复通常 1～2 句，先给结论。',
      principles: '承诺前先确认。',
      boundaries: '身份质疑立即停止。',
      signature: '',
      style_rules: ['少用“收到”'],
      avoid_phrases: ['好的呢'],
      personal_preferences: '先给结论，少用表情。',
      updated_at: '2026-12-07T02:08:00Z',
    },
    conversations: [
      {
        conversation_id: 'cid-zhangsan',
        relationship: '同事',
        tone: '更随意',
        notes: '称呼康哥',
      },
    ],
  }),
  styleSamples: vi.fn().mockResolvedValue([
    { sample_id: 'sample-1', conversation_id: 'cid-zhangsan', text: '行，我看下。' },
  ]),
  autoReplyPolicy: vi.fn().mockResolvedValue({
    shared: {
      enabled: false,
      group_enabled: false,
      scope: 'whitelist',
      global_wait_seconds: 60,
      global_max_wait_seconds: 600,
      language: 'zh-CN',
      active_all_day: true,
      active_windows: [],
      calibration: { simulation_tests_passed: 0 },
      stop_policy_version: 1,
    },
    profile: {
      direct_whitelist: ['cid-zhangsan'],
      group_whitelist: [],
      people: {},
      groups: {},
      paused_conversations: [],
    },
    available_style_samples: 1,
    ready_to_enable: false,
    readiness_reasons: [],
  }),
  personaVersions: vi.fn().mockResolvedValue([
    { version_id: 'v1', label: '保存全局人设', created_at: '2026-12-07T02:08:00Z' },
  ]),
  deleteStyleSample: vi.fn().mockResolvedValue({ removed: true }),
  saveGlobalPersona: vi.fn().mockImplementation((value) => Promise.resolve(value)),
} as unknown as TwinApi;

describe('TwinOverview', () => {
  it('展示全局习惯、个人纠正和运行状态', async () => {
    render(
      <TwinOverview
        api={api}
        nodes={nodes}
        onOpenAdvanced={vi.fn()}
        onOpenGraph={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );

    expect(await screen.findByText(/条语气样本/)).toBeInTheDocument();
    expect(screen.getByText('少用“收到”')).toBeInTheDocument();
    expect(screen.getByText('先给结论，少用表情。')).toBeInTheDocument();
    expect(screen.getByText('行，我看下。')).toBeInTheDocument();
    expect(screen.getByText('草稿模式')).toBeInTheDocument();
    expect(screen.getByText('1 个对象')).toBeInTheDocument();
  });

  it('切换记录并触发入口操作', async () => {
    const onOpenAdvanced = vi.fn();
    const onOpenGraph = vi.fn();
    const onOpenSettings = vi.fn();
    render(
      <TwinOverview
        api={api}
        nodes={nodes}
        onOpenAdvanced={onOpenAdvanced}
        onOpenGraph={onOpenGraph}
        onOpenSettings={onOpenSettings}
      />,
    );

    fireEvent.click(await screen.findByRole('tab', { name: /记录/ }));
    expect(screen.getByText('行，我看下。')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /查看完整关系图/ }));
    fireEvent.click(screen.getByRole('button', { name: /打开运行设置/ }));
    fireEvent.click(screen.getByRole('button', { name: '管理人设' }));

    expect(onOpenGraph).toHaveBeenCalledOnce();
    expect(onOpenSettings).toHaveBeenCalledOnce();
    expect(onOpenAdvanced).toHaveBeenCalledOnce();
  });
  it('支持删除个人学习样本和全局规则', async () => {
    render(
      <TwinOverview
        api={api}
        nodes={nodes}
        onOpenAdvanced={vi.fn()}
        onOpenGraph={vi.fn()}
        onOpenSettings={vi.fn()}
      />,
    );

    await screen.findByText('行，我看下。');
    fireEvent.click(screen.getByRole('button', { name: '删除样本 行，我看下。' }));
    expect(api.deleteStyleSample).toHaveBeenCalledWith('sample-1');

    fireEvent.click(screen.getByRole('button', { name: '删除全局规则 少用“收到”' }));
    expect(api.saveGlobalPersona).toHaveBeenCalledWith(expect.objectContaining({ style_rules: [] }));
  });

});
