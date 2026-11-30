import { fireEvent, render, screen, within } from '@testing-library/react';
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

function createTask(): Task {
  return {
    task_id: 'task-1',
    title: '回复客户',
    objective: '确认交付时间',
    state: 'awaiting_owner',
    deliverable_type: 'message_draft',
    risk_level: 'l1',
    requester_id: 'colleague',
    owner_id: 'owner',
    metadata: {
      conversation_id: 'conversation-1',
      conversation_name: '客户群',
      sender: '同事',
      sender_open_dingtalk_id: 'user-1',
      message_id: 'message-1',
      message_count: 1,
    },
    created_at: '2026-11-30T08:00:00Z',
    updated_at: '2026-11-30T08:10:00Z',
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
    const detailScroll = container.querySelector<HTMLElement>('.detail-scroll');
    detailScroll!.style.overflowY = 'auto';

    expect(await screen.findByText('你好')).toBeInTheDocument();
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
    expect(within(footer!).getByRole('button', { name: '批准并排队' })).toBeInTheDocument();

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
});
