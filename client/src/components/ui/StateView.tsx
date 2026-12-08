import type { ReactNode } from 'react';
import { CircleAlert, Inbox, LoaderCircle, ShieldAlert, WifiOff } from 'lucide-react';

export type StateViewKind = 'loading' | 'empty' | 'error' | 'offline' | 'permission';

interface StateViewProps {
  kind: StateViewKind;
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
}

const STATE_META: Record<StateViewKind, { icon: ReactNode; tone: string }> = {
  loading: { icon: <LoaderCircle className="spin" size={18} strokeWidth={1.8} />, tone: 'loading' },
  empty: { icon: <Inbox size={18} strokeWidth={1.7} />, tone: 'empty' },
  error: { icon: <CircleAlert size={18} strokeWidth={1.8} />, tone: 'error' },
  offline: { icon: <WifiOff size={18} strokeWidth={1.8} />, tone: 'offline' },
  permission: { icon: <ShieldAlert size={18} strokeWidth={1.8} />, tone: 'permission' },
};

export function StateView({ kind, title, description, action, compact = false }: StateViewProps) {
  const meta = STATE_META[kind];
  return (
    <div className={`state-view state-view-${meta.tone}${compact ? ' compact' : ''}`} role={kind === 'loading' ? 'status' : undefined}>
      <span className="state-view-icon" aria-hidden="true">{meta.icon}</span>
      <div className="state-view-copy">
        <strong>{title}</strong>
        {description ? <p>{description}</p> : null}
      </div>
      {action ? <div className="state-view-action">{action}</div> : null}
    </div>
  );
}
