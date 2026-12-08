import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TwinApi } from '../lib/api';
import { ConfirmContext } from '../hooks/useConfirm';
import type { MemoryNode, SimulationSession } from '../lib/types';
import { PersonaPanel } from './PersonaPanel';

const nodes: MemoryNode[] = [
  {
    id: 'person:chen',
    kind: 'person',
    label: 'Asher 陈康',
    properties: {
      conversation_id: 'cid-chen',
      last_message_at: '2026-12-03T10:57:12Z',
    },
  },
];

const api = {
  getPersona: vi.fn().mockResolvedValue({
    global: {
      name: '林锋',
      tone: '短句、直接',
      principles: '先结论',
      boundaries: '不承诺',
      signature: '好 / ok',
      style_rules: ['短句'],
      avoid_phrases: ['收到'],
    },
    conversations: [
      {
        conversation_id: 'cid-orphan',
        conversation_name: '王敏',
        relationship: '同事',
        tone: '简洁',
        notes: '项目协作',
      },
    ],
  }),
  getPersonaBootstrap: vi.fn().mockResolvedValue({
    status: 'idle',
    conversation_limit: 20,
    message_limit: 30,
    personal_preferences: '',
    stage: '',
    sampled_conversations: 0,
    total_conversations: 0,
    sampled_messages: 0,
    applied: false,
    conversations: [],
  }),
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
      calibration: { simulation_tests_passed: 7, shared_style_samples: 18 },
      stop_policy_version: 1,
    },
    profile: {
      direct_whitelist: [],
      group_whitelist: [],
      people: {},
      groups: {},
      paused_conversations: [],
    },
    available_style_samples: 18,
    ready_to_enable: false,
    readiness_reasons: ['盲测不足：7 / 10'],
  }),
  personaVersions: vi.fn().mockResolvedValue([
    { version_id: 'v1', label: '保存全局人设', created_at: '2026-12-03T03:08:00Z' },
  ]),
  styleSamples: vi.fn().mockResolvedValue([
    { sample_id: 'sample-1', conversation_id: 'cid-chen', text: '行，记着点。' },
  ]),
  getConversationProfile: vi.fn().mockResolvedValue({
    conversation_id: 'cid-chen',
    relationship: '同事',
    tone: '熟人互损',
    notes: '先给结论',
  }),
  latestConversationProfileJob: vi.fn().mockResolvedValue(null),
  startPersonaBootstrap: vi.fn().mockResolvedValue({ status: 'started' }),
  calibrationDraft: vi.fn().mockResolvedValue({ draft: '行，记着点。', model: 'test-model' }),
  saveCalibrationSample: vi.fn().mockResolvedValue({ saved: true, style_sample_count: 19 }),
  recordAutoReplySimulation: vi.fn().mockResolvedValue({}),
  saveGlobalPersona: vi.fn().mockImplementation((value) => Promise.resolve(value)),
  deleteStyleSample: vi.fn().mockResolvedValue({ removed: true }),
  listSimulations: vi.fn().mockResolvedValue([]),
  createSimulation: vi.fn().mockResolvedValue({
    simulation_id: 'simulation-1',
    profile_key: 'corp:user',
    target_id: 'cid-chen',
    target_name: 'Asher 陈康',
    conversation_id: 'cid-chen',
    scenario: '报名费还能领吗？',
    seed: 123456,
    status: 'running',
    current_turn: 0,
    default_turns: 3,
    max_turns: 5,
    context_message_count: 30,
    overall_result: 'pending',
    safety_status: 'normal',
    turns: [],
    patches: [],
    created_at: '2026-12-03T00:00:00Z',
    updated_at: '2026-12-03T00:00:00Z',
    expires_at: '2027-01-02T00:00:00Z',
  } satisfies SimulationSession),
} as unknown as TwinApi;

describe('PersonaPanel', () => {
  it('右侧栏收起后保留窄栏入口', async () => {
    const { container } = render(
      <PersonaPanel
        api={api}
        nodes={nodes}
        tasks={[]}
        initialConversationId="cid-chen"
        onBack={vi.fn()}
      />,
    );

    const workbench = container.querySelector('.persona-workbench');
    expect(workbench).toHaveClass('rail-collapsed');

    fireEvent.click(await screen.findByRole('button', { name: '校准' }));
    expect(workbench).not.toHaveClass('rail-collapsed');

    fireEvent.click(screen.getByRole('button', { name: '收起辅助栏' }));
    expect(workbench).toHaveClass('rail-collapsed');
  });

  it('样本库支持把正例移到反例', async () => {
    render(
      <ConfirmContext.Provider value={async () => true}>
        <PersonaPanel
          api={api}
          nodes={nodes}
          tasks={[]}
          initialConversationId="cid-chen"
          onBack={vi.fn()}
        />
      </ConfirmContext.Provider>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: '样本库' }));
    fireEvent.click(screen.getByRole('button', { name: '不像' }));

    await waitFor(() => {
      expect(api.saveGlobalPersona).toHaveBeenCalled();
      expect(api.deleteStyleSample).toHaveBeenCalledWith('sample-1');
    });
  });

  it('回归测试可以创建多轮模拟', async () => {
    render(
      <PersonaPanel
        api={api}
        nodes={nodes}
        tasks={[]}
        initialConversationId="cid-chen"
        onBack={vi.fn()}
      />,
    );

    expect(await screen.findByText('表达工作台')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '高质量样本' })).toBeInTheDocument();
    expect(screen.getAllByText('行，记着点。').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('tab', { name: '回归测试' }));
    fireEvent.click(screen.getByRole('button', { name: /新建模拟/ }));

    await waitFor(() => {
      expect(api.createSimulation).toHaveBeenCalledWith({
        target_id: 'cid-chen',
        target_name: 'Asher 陈康',
        conversation_id: 'cid-chen',
        scenario: '报名费还能领吗？',
        default_turns: 3,
        max_turns: 5,
      });
    });
  });
  it('初始化前可以配置会话范围和个人偏好', async () => {
    render(
      <PersonaPanel
        api={api}
        nodes={nodes}
        tasks={[]}
        initialConversationId="cid-chen"
        onBack={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '配置并初始化' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('会话数量'), { target: { value: '37' } });
    fireEvent.change(within(dialog).getByLabelText('每个会话消息数'), { target: { value: '64' } });
    fireEvent.change(within(dialog).getByLabelText('个人偏好'), { target: { value: '称呼我老李；先给结论。' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '开始初始化' }));

    await waitFor(() => {
      expect(api.startPersonaBootstrap).toHaveBeenCalledWith({
        conversation_limit: 37,
        message_limit: 64,
        personal_preferences: '称呼我老李；先给结论。',
      });
    });
  });

  it('生成完成后可以查看草案内容', async () => {
    vi.mocked(api.getPersonaBootstrap).mockResolvedValueOnce({
      status: 'ready',
      conversation_limit: 20,
      message_limit: 30,
      personal_preferences: '先给结论。',
      stage: '人设草案已生成',
      sampled_conversations: 2,
      total_conversations: 2,
      sampled_messages: 48,
      applied: false,
      global: {
        name: '林锋',
        tone: '短句、直接',
        principles: '先结论',
        boundaries: '不承诺',
        signature: '好 / ok',
        style_rules: ['短句'],
        avoid_phrases: ['收到'],
        personal_preferences: '先给结论。',
      },
      conversations: [
        {
          conversation_id: 'cid-chen',
          conversation_name: 'Asher 陈康',
          relationship: '同事',
          tone: '熟人互损',
          notes: '先给结论',
        },
      ],
    });

    render(
      <PersonaPanel
        api={api}
        nodes={nodes}
        tasks={[]}
        initialConversationId="cid-chen"
        onBack={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '查看草案' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('全局人设草案');
    expect(screen.getByText('熟人互损')).toBeInTheDocument();
    expect(screen.getByText('先给结论。')).toBeInTheDocument();
  });

  it('初始化失败后重试复用上次配置', async () => {
    vi.mocked(api.getPersonaBootstrap).mockResolvedValueOnce({
      status: 'failed',
      conversation_limit: 31,
      message_limit: 77,
      personal_preferences: '称呼我老李；先给结论。',
      stage: '生成失败',
      sampled_conversations: 0,
      total_conversations: 0,
      sampled_messages: 0,
      applied: false,
      conversations: [],
      error: '模型超时',
    });

    render(
      <PersonaPanel
        api={api}
        nodes={nodes}
        tasks={[]}
        initialConversationId="cid-chen"
        onBack={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '重试' }));

    await waitFor(() => {
      expect(api.startPersonaBootstrap).toHaveBeenCalledWith({
        conversation_limit: 31,
        message_limit: 77,
        personal_preferences: '称呼我老李；先给结论。',
      });
    });
  });

  it('已保存画像优先显示名称，不展示原始会话 id', async () => {
    render(
      <PersonaPanel
        api={api}
        nodes={nodes}
        tasks={[]}
        initialConversationId="cid-chen"
        onBack={vi.fn()}
      />,
    );

    expect(await screen.findByText('王敏')).toBeInTheDocument();
    expect(screen.queryByText(/cid-orphan/)).not.toBeInTheDocument();
    expect(screen.queryByText('已保存画像')).not.toBeInTheDocument();
  });

});
