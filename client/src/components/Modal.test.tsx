import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Modal } from './Modal';

vi.mock('../lib/motion', () => ({
  modalIn: vi.fn(),
}));

describe('Modal', () => {
  it('不打开时不渲染内容', () => {
    render(<Modal open={false} title="标题" onConfirm={vi.fn()} onCancel={vi.fn()}>内容</Modal>);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('确认和取消按钮触发对应回调', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(<Modal open title="确认" onConfirm={onConfirm} onCancel={onCancel}>内容</Modal>);

    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('Escape 和点击遮罩都会取消', () => {
    const onCancel = vi.fn();
    const { container } = render(
      <Modal open title="确认" onConfirm={vi.fn()} onCancel={onCancel}>内容</Modal>,
    );

    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.mouseDown(container.querySelector('.modal-backdrop')!);

    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('点击弹窗内容不会取消', () => {
    const onCancel = vi.fn();
    render(<Modal open title="确认" onConfirm={vi.fn()} onCancel={onCancel}>内容</Modal>);

    fireEvent.mouseDown(screen.getByRole('dialog'));

    expect(onCancel).not.toHaveBeenCalled();
  });

  it('忙碌时禁用按钮并显示处理中', () => {
    render(<Modal open busy title="确认" onConfirm={vi.fn()} onCancel={vi.fn()}>内容</Modal>);

    expect(screen.getByRole('button', { name: '处理中…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled();
  });
});
