import { useCallback, useRef, useState, type ReactNode } from 'react';
import { ConfirmContext } from '../hooks/useConfirm';
import { Modal } from './Modal';

interface Confirmation {
  resolve: (confirmed: boolean) => void;
  trigger: HTMLElement | null;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const pending = useRef<Confirmation | null>(null);
  const [message, setMessage] = useState('');
  const confirm = useCallback((message: string) => {
    if (pending.current) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const trigger = document.activeElement;
      pending.current = { resolve, trigger: trigger instanceof HTMLElement ? trigger : null };
      setMessage(message);
    });
  }, []);

  function finish(confirmed: boolean) {
    const request = pending.current;
    if (!request) return;
    pending.current = null;
    setMessage('');
    requestAnimationFrame(() => {
      if (!pending.current && document.activeElement === document.body) request.trigger?.focus();
    });
    request.resolve(confirmed);
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      <div style={{ display: 'contents' }} inert={Boolean(message)}>{children}</div>
      <Modal open={Boolean(message)} title="确认操作" focusCancel onConfirm={() => finish(true)} onCancel={() => finish(false)}>
        <p>{message}</p>
      </Modal>
    </ConfirmContext.Provider>
  );
}
