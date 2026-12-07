import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TwinApi } from '../lib/api';
import type { Task } from '../lib/types';
import { Tasks } from './Tasks';

const scrollTo = vi.fn();
Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
  configurable: true,
  value: scrollTo,
});

let resizeObserverCallback: ResizeObserverCallback | null = null;
class ResizeObserverMock {
  constructor(callback: ResizeObserverCallback) {
    resizeObserverCallback = callback;
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.defineProperty(globalThis, 'ResizeObserver', {
  configurable: true,
  value: ResizeObserverMock,
});
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: vi.fn((query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

function createTask(overrides: Partial<Task> = {}): Task {
  const metadata = {
    conversation_id: 'conversation-1',
    conversation_name: '客户群',
    sender: '同事',
    sender_open_dingtalk_id: 'user-1',
    message_id: 'message-1',
    message_count: 1,
    ...(overrides.metadata ?? {}),
  };
  return {
    task_id: 'task-1',
    title: '回复客户',
    objective: '确认交付时间',
    state: 'awaiting_owner',
    deliverable_type: 'message_draft',
    risk_level: 'l1',
    requester_id: 'colleague',
    owner_id: 'owner',
    created_at: '2026-11-30T08:00:00Z',
    updated_at: '2026-11-30T08:10:00Z',
    ...overrides,
    metadata,
  };
}

describe('Tasks', () => {
  it('对话记录展开时，底部操作栏仍在详情滚动区之外', async () => {
    const api = {
      taskLearningImpact: vi.fn().mockResolvedValue({
        profile_needs_review: false,
        global_needs_review: false,
        memories: [],
      }),
      taskMessages: vi.fn().mockResolvedValue({
        conversation_id: 'conversation-1',
        messages: [
          {
            message_id: 'message-1',
            sender: '同事',
            sender_id: 'user-1',
            text: '你好',
            display_text: '你好',
            images: [],
            time: '2026-11-30T08:00:00Z',
            is_self: false,
            is_trigger: true,
            via_ai: false,
            learning_choice: 'default',
            can_use_as_style: false,
          },
        ],
        has_more: false,
        next_page_token: null,
        cached: false,
        warning: null,
      }),
    } as unknown as TwinApi;

    const { container } = render(
      <Tasks
        api={api}
        tasks={[createTask()]}
        selectedId="task-1"
        onSelect={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );
    expect(container.querySelector('.inbox-row')).toHaveClass('state-awaiting_owner', 'active');
    expect(container.querySelector('.task-row')).not.toBeInTheDocument();
    const detailScroll = container.querySelector<HTMLElement>('.detail-scroll');
    detailScroll!.style.overflowY = 'auto';

    expect((await screen.findAllByText('你好')).length).toBeGreaterThan(0);
    expect(scrollTo).toHaveBeenCalledWith({ top: 8, behavior: 'auto' });
    const bottomStack = container.querySelector<HTMLElement>('.detail-bottom-stack');
    const footer = container.querySelector<HTMLElement>('.detail-footer-actions');
    const replyTrigger = screen.getByRole('button', { name: /代我回复/ });
    const lastMessage = container.querySelector<HTMLElement>('.conversation-row:last-child');

    expect(detailScroll).toBeInTheDocument();
    expect(bottomStack).toBeInTheDocument();
    expect(footer).toBeInTheDocument();
    expect(bottomStack).toContainElement(replyTrigger);
    expect(bottomStack).toContainElement(footer);
    expect(detailScroll).not.toContainElement(bottomStack);
    expect(detailScroll).not.toContainElement(footer);
    expect(container.querySelector('.risk-strip')).not.toBeInTheDocument();
    expect(within(footer!).getByRole('button', { name: '同意并处理' })).toBeInTheDocument();

    detailScroll!.scrollTop = 0;
    vi.spyOn(detailScroll!, 'getBoundingClientRect').mockReturnValue({
      top: 77,
      bottom: 648,
      height: 571,
    } as DOMRect);
    vi.spyOn(lastMessage!, 'getBoundingClientRect').mockReturnValue({
      top: 2000,
      bottom: 2080,
      height: 80,
    } as DOMRect);
    scrollTo.mockClear();
    resizeObserverCallback?.([] as ResizeObserverEntry[], {} as ResizeObserver);
    expect(scrollTo).toHaveBeenCalledWith({ top: 1440, behavior: 'auto' });

    expect(replyTrigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: '生成草稿' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '发送并回读' })).toBeDisabled();
    fireEvent.click(replyTrigger);
    expect(replyTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: '发送并回读' })).not.toBeInTheDocument();
    fireEvent.click(replyTrigger);
    expect(replyTrigger).toHaveAttribute('aria-expanded', 'true');
  });

  it('同一群聊不同发送人聚合为一条会话，草稿过期时不可发送', async () => {
    const api = {
      taskLearningImpact: vi.fn().mockResolvedValue({
        profile_needs_review: false,
        global_needs_review: false,
        memories: [],
      }),
      taskMessages: vi.fn().mockResolvedValue({
        conversation_id: 'group-1',
        messages: [],
        has_more: false,
        next_page_token: null,
        cached: false,
        warning: null,
      }),
    } as unknown as TwinApi;
    const first = createTask({
      task_id: 'task-a',
      metadata: {
        conversation_id: 'group-1',
        conversation_name: '项目群',
        sender: '同事 A',
        sender_open_dingtalk_id: 'user-a',
        message_id: 'm-a',
        message_count: 2,
        last_message_time: '2026-11-30T08:00:00Z',
        draft: '旧草稿',
        draft_status: 'ready',
        draft_at: '2026-11-30T08:01:00Z',
        draft_conversation_version: 1,
        conversation_version: 1,
      },
    });
    const second = createTask({
      task_id: 'task-b',
      metadata: {
        conversation_id: 'group-1',
        conversation_name: '项目群',
        sender: '同事 B',
        sender_open_dingtalk_id: 'user-b',
        message_id: 'm-b',
        message_count: 1,
        last_message_time: '2026-11-30T08:05:00Z',
        conversation_version: 2,
      },
    });

    const { container } = render(
      <Tasks
        api={api}
        tasks={[first, second]}
        selectedId="task-b"
        onSelect={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(container.querySelectorAll('.inbox-row')).toHaveLength(1);
    expect(container.querySelector('.inbox-row')).toHaveTextContent('同事 A、同事 B');
    expect(screen.getByText('草稿过期')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '发送并回读' })).toBeDisabled();
  });

  it('本人回复后旧草稿显示已回复且不可发送', async () => {
    const api = {
      taskLearningImpact: vi.fn().mockResolvedValue({
        profile_needs_review: false,
        global_needs_review: false,
        memories: [],
      }),
      taskMessages: vi.fn().mockResolvedValue({
        conversation_id: 'group-1',
        messages: [],
        has_more: false,
        next_page_token: null,
        cached: false,
        warning: null,
      }),
    } as unknown as TwinApi;
    const task = createTask({
      task_id: 'task-superseded',
      metadata: {
        conversation_id: 'group-1',
        conversation_name: '项目群',
        sender: '同事 A',
        sender_open_dingtalk_id: 'user-a',
        message_id: 'm-a',
        message_count: 1,
        last_message_time: '2026-11-30T08:05:00Z',
        draft: '旧草稿',
        draft_status: 'superseded',
        draft_at: '2026-11-30T08:01:00Z',
        draft_conversation_version: 1,
        conversation_version: 2,
      },
    });

    render(
      <Tasks
        api={api}
        tasks={[task]}
        selectedId="task-superseded"
        onSelect={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    expect(screen.getAllByText('已回复').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '发送并回读' })).toBeDisabled();
    expect(screen.getByText('旧草稿仅保留历史，不再允许发送。')).toBeInTheDocument();
  });

  it('发送修改后的回复后自动保存为当前对象学习样本', async () => {
    const api = {
      taskLearningImpact: vi.fn().mockResolvedValue({
        profile_needs_review: false,
        global_needs_review: false,
        memories: [],
      }),
      taskMessages: vi.fn().mockResolvedValue({
        conversation_id: 'conversation-1',
        messages: [],
        has_more: false,
        next_page_token: null,
        cached: false,
        warning: null,
      }),
      reply: vi.fn().mockResolvedValue({
        task: createTask({ state: 'awaiting_review' }),
        message: null,
        autoVerified: false,
      }),
      styleSamples: vi.fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { sample_id: 'sample-new', conversation_id: 'conversation-1', text: '行，我看下' },
        ]),
      saveCalibrationSample: vi.fn().mockResolvedValue({ saved: true, style_sample_count: 1 }),
      takeoverTask: vi.fn().mockResolvedValue({ task: createTask(), auto_reply_canceled: false }),
      getPersona: vi.fn().mockResolvedValue({
        global: {
          name: '林锋',
          tone: '短句',
          principles: '先给结论',
          boundaries: '不承诺',
          signature: '',
          style_rules: [],
          avoid_phrases: [],
        },
        conversations: [],
      }),
      saveGlobalPersona: vi.fn().mockImplementation((value) => Promise.resolve(value)),
      deleteStyleSample: vi.fn().mockResolvedValue({ removed: true }),
    } as unknown as TwinApi;
    const task = createTask({
      metadata: {
        conversation_id: 'conversation-1',
        conversation_name: '客户群',
        sender: '同事',
        sender_open_dingtalk_id: 'user-1',
        message_id: 'message-1',
        message_count: 1,
        last_message_time: '2026-11-30T08:00:00Z',
        draft: '收到',
        draft_status: 'ready',
        draft_at: '2026-11-30T08:01:00Z',
        draft_conversation_version: 1,
        conversation_version: 1,
      },
    });

    render(
      <Tasks
        api={api}
        tasks={[task]}
        selectedId="task-1"
        onSelect={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    fireEvent.change(await screen.findByPlaceholderText('输入回复内容…'), {
      target: { value: '行，我看下' },
    });
    const sendButton = screen.getByRole('button', { name: '发送并回读' });
    await waitFor(() => expect(sendButton).toBeEnabled());
    fireEvent.click(sendButton);
    await waitFor(() => expect(api.reply).toHaveBeenCalledWith('task-1', '行，我看下'));

    expect(await screen.findByText(/已记住这次修改/)).toBeInTheDocument();
    expect(api.saveCalibrationSample).toHaveBeenCalledWith('行，我看下', 'conversation-1');

    fireEvent.click(screen.getByRole('button', { name: '设为全局' }));
    expect(await screen.findByText('保存为全局规则')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('输入一条全局表达规则'), {
      target: { value: '少用“收到”作为确认。' },
    });
    fireEvent.click(screen.getByRole('button', { name: '确认保存' }));

    expect(api.saveGlobalPersona).toHaveBeenCalledWith(expect.objectContaining({
      style_rules: ['少用“收到”作为确认。'],
    }));
  });

  it('按需生成两个备选说法并可替换主草稿', async () => {
    const api = {
      taskLearningImpact: vi.fn().mockResolvedValue({
        profile_needs_review: false,
        global_needs_review: false,
        memories: [],
      }),
      taskMessages: vi.fn().mockResolvedValue({
        conversation_id: 'conversation-1',
        messages: [],
        has_more: false,
        next_page_token: null,
        cached: false,
        warning: null,
      }),
      takeoverTask: vi.fn().mockResolvedValue({ task: createTask(), auto_reply_canceled: false }),
      draftReply: vi.fn()
        .mockResolvedValueOnce({ draft: '行，我看下', model: 'test', contextMessages: 1, styleSamples: 1, target: '同事', relationshipContext: 'global' })
        .mockResolvedValueOnce({ draft: '可以，我确认后回你', model: 'test', contextMessages: 1, styleSamples: 1, target: '同事', relationshipContext: 'global' }),
    } as unknown as TwinApi;

    render(
      <Tasks
        api={api}
        tasks={[createTask()]}
        selectedId="task-1"
        onSelect={vi.fn()}
        onRefresh={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '换一种说法 · 2 个备选' }));
    await waitFor(() => expect(api.draftReply).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByRole('button', { name: '行，我看下' }));

    expect(screen.getByPlaceholderText('输入回复内容…')).toHaveValue('行，我看下');
  });

});
