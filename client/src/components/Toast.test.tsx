import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from './Toast';
import { useToast } from '../hooks/toastContext';

vi.mock('../lib/motion', () => ({
  toastIn: vi.fn(),
  toastOut: vi.fn(),
}));

function ToastTrigger() {
  const toast = useToast();
  return <button type="button" onClick={() => toast('保存成功')}>显示提示</button>;
}

describe('ToastProvider', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('显示提示并在超时后清除', () => {
    render(<ToastProvider><ToastTrigger /></ToastProvider>);

    fireEvent.click(screen.getByRole('button', { name: '显示提示' }));
    expect(screen.getByRole('status')).toHaveTextContent('保存成功');

    act(() => vi.advanceTimersByTime(3540));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('新提示会替换旧提示', () => {
    function DoubleTrigger() {
      const toast = useToast();
      return (
        <>
          <button type="button" onClick={() => toast('第一条')}>第一条</button>
          <button type="button" onClick={() => toast('第二条')}>第二条</button>
        </>
      );
    }

    render(<ToastProvider><DoubleTrigger /></ToastProvider>);
    fireEvent.click(screen.getByRole('button', { name: '第一条' }));
    fireEvent.click(screen.getByRole('button', { name: '第二条' }));

    expect(screen.getByRole('status')).toHaveTextContent('第二条');
  });
});
