import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { toastIn, toastOut } from '../lib/motion';

type ToastFn = (message: string) => void;

const ToastContext = createContext<ToastFn>(() => {});

export function useToast(): ToastFn {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const nodeRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);

  const show = useCallback((text: string) => {
    setMessage(text);
  }, []);

  useEffect(() => {
    const node = nodeRef.current;
    if (!node || !message) return;
    toastIn(node);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      toastOut(node);
      window.setTimeout(() => setMessage(null), 340);
    }, 3200);
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [message]);

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toast" role="status" aria-live="polite" ref={nodeRef} style={{ opacity: 0 }}>
        {message}
      </div>
    </ToastContext.Provider>
  );
}
