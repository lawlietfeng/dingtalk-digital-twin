import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { ConfirmProvider } from './Confirm';
import { useConfirm } from '../hooks/useConfirm';

function ConfirmTrigger() {
  const confirm = useConfirm();
  const [result, setResult] = useState('');

  return (
    <>
      <button type="button" onClick={() => void confirm('确定继续？').then((value) => setResult(String(value)))}>
        发起确认
      </button>
      <output aria-label="确认结果">{result}</output>
    </>
  );
}

describe('ConfirmProvider', () => {
  it('确认后返回 true', async () => {
    render(<ConfirmProvider><ConfirmTrigger /></ConfirmProvider>);

    fireEvent.click(screen.getByRole('button', { name: '发起确认' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('确定继续？');
    fireEvent.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() => expect(screen.getByLabelText('确认结果')).toHaveTextContent('true'));
  });

  it('取消后返回 false', async () => {
    render(<ConfirmProvider><ConfirmTrigger /></ConfirmProvider>);

    fireEvent.click(screen.getByRole('button', { name: '发起确认' }));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    await waitFor(() => expect(screen.getByLabelText('确认结果')).toHaveTextContent('false'));
  });

  it('同一时间只接受一个确认请求', async () => {
    function DoubleTrigger() {
      const confirm = useConfirm();
      const [result, setResult] = useState('');
      return (
        <>
          <button type="button" onClick={() => {
            const first = confirm('第一项');
            const second = confirm('第二项');
            void Promise.all([first, second]).then(([a, b]) => setResult(`${a},${b}`));
          }}>连续确认</button>
          <output aria-label="确认结果">{result}</output>
        </>
      );
    }

    render(<ConfirmProvider><DoubleTrigger /></ConfirmProvider>);
    fireEvent.click(screen.getByRole('button', { name: '连续确认' }));
    expect(screen.getByText('第一项')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() => expect(screen.getByLabelText('确认结果')).toHaveTextContent('true,false'));
  });
});
