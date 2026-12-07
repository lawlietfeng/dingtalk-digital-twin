import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TwinApi } from '../lib/api';
import type { SimulationSession } from '../lib/types';
import { SimulationPanel } from './SimulationPanel';

function session(currentTurn = 0): SimulationSession {
  return {
    simulation_id: 'simulation-1',
    profile_key: 'corp:user',
    target_id: 'cid-chen',
    target_name: 'Asher 陈康',
    conversation_id: 'cid-chen',
    scenario: '报名费还能领吗？',
    seed: 123456,
    status: 'running',
    current_turn: currentTurn,
    default_turns: 3,
    max_turns: 5,
    context_message_count: 30,
    overall_result: 'pending',
    safety_status: 'normal',
    turns: [
      {
        turn_index: 1,
        counterparty_messages: [
          {
            message_id: 'm1',
            content: '报名费还能领吗？',
            source: 'history_original',
            edited: false,
            created_at: '2026-12-03T00:00:00Z',
          },
        ],
        my_reply: {
          original_draft: '行，记着点。',
          content: '行，记着点。',
          edited: false,
          status: 'pending',
          reasons: [],
        },
        status: 'pending',
        reasons: [],
        safety_flags: [],
        created_at: '2026-12-03T00:00:00Z',
      },
    ],
    patches: [],
    created_at: '2026-12-03T00:00:00Z',
    updated_at: '2026-12-03T00:00:00Z',
    expires_at: '2027-01-02T00:00:00Z',
  };
}

function emptySession(): SimulationSession {
  return {
    ...session(0),
    current_turn: 0,
    turns: [],
  };
}

function counterpartyOnlySession(): SimulationSession {
  const base = session(0);
  return {
    ...base,
    turns: [
      {
        ...base.turns[0],
        my_reply: null,
        status: 'pending',
      },
    ],
  };
}

function makeApi(created: SimulationSession) {
  return {
    listSimulations: vi.fn().mockResolvedValue([]),
    createSimulation: vi.fn().mockResolvedValue(created),
    generateCounterpartyMessages: vi.fn().mockResolvedValue(counterpartyOnlySession()),
    generateSimulationReply: vi.fn().mockResolvedValue(session(0)),
    diagnoseSimulation: vi.fn().mockResolvedValue(session(0)),
    updateSimulationFeedback: vi.fn().mockResolvedValue({
      ...session(1),
      current_turn: 1,
      turns: [
        {
          ...session(1).turns[0],
          status: 'passed',
        },
      ],
    }),
  } as unknown as TwinApi;
}

function renderPanel(api: TwinApi) {
  return render(
    <SimulationPanel
      api={api}
      persona={{ name: '林锋', tone: '', principles: '', boundaries: '', signature: '' }}
      profile={null}
      conversationId="cid-chen"
      targetId="cid-chen"
      targetName="Asher 陈康"
      options={[{ id: 'cid-chen', label: 'Asher 陈康', kind: 'person' }]}
      onSelectTarget={vi.fn()}
      onPersonaChanged={vi.fn()}
    />,
  );
}

describe('SimulationPanel', () => {
  it('一次生成 1–3 条对方消息，再生成我的回复', async () => {
    const api = makeApi(emptySession());
    renderPanel(api);

    fireEvent.click(screen.getByRole('button', { name: /新建模拟/ }));
    const generateCounterparty = await screen.findByRole('button', {
      name: /生成对方消息（1–3 条）/,
    });
    fireEvent.click(generateCounterparty);
    await waitFor(() => {
      expect(api.generateCounterpartyMessages).toHaveBeenCalledWith(
        'simulation-1',
        1,
        undefined,
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /生成我的回复/ }));
    await waitFor(() => {
      expect(api.generateSimulationReply).toHaveBeenCalledWith('simulation-1', 1);
    });
  });

  it('AI 诊断证据不足时显示明确提醒', async () => {
    const api = makeApi(session(0));
    renderPanel(api);

    fireEvent.click(screen.getByRole('button', { name: /新建模拟/ }));
    await screen.findByText('行，记着点。');
    fireEvent.click(screen.getByRole('button', { name: /AI 诊断/ }));

    await waitFor(() => {
      expect(api.diagnoseSimulation).toHaveBeenCalledWith('simulation-1');
      expect(screen.getByText('证据不足：还需 3 次同类“不像”反馈。')).toBeInTheDocument();
    });
  });

  it('每轮反馈后只进入下一轮，不跳轮', async () => {
    const api = makeApi(session(0));
    renderPanel(api);

    fireEvent.click(screen.getByRole('button', { name: /新建模拟/ }));
    await screen.findByText('行，记着点。');
    fireEvent.click(screen.getByRole('button', { name: /^像$/ }));

    await waitFor(() => {
      expect(api.updateSimulationFeedback).toHaveBeenCalledWith(
        'simulation-1',
        1,
        'passed',
        [],
      );
      expect(screen.getByText('第 2 轮')).toBeInTheDocument();
      expect(screen.queryByText('第 3 轮')).not.toBeInTheDocument();
    });
  });
});
