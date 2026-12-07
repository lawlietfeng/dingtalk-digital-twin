import { useCallback, useEffect, useRef, useState } from 'react';
import { TwinApi } from '../lib/api';
import type { AgentInfo, AutoReplyPolicyView, DwsStatus, EventEnvelope, MemoryStats, ServiceStatus, Task } from '../lib/types';

export interface TwinEvent {
  type: string;
  at: string;
  payload: unknown;
}

export interface TwinData {
  status: ServiceStatus | null;
  agents: AgentInfo[];
  dws: DwsStatus | null;
  memory: MemoryStats | null;
  autoReply: AutoReplyPolicyView | null;
  tasks: Task[];
  loading: boolean;
  error: string | null;
  events: TwinEvent[];
  connected: boolean;
}

const emptyData: TwinData = {
  status: null,
  agents: [],
  dws: null,
  memory: null,
  autoReply: null,
  tasks: [],
  loading: true,
  error: null,
  events: [],
  connected: false,
};

export function useTwin(api: TwinApi | null) {
  const [data, setData] = useState<TwinData>(emptyData);
  const refreshRef = useRef<() => void>(() => {});

  const refresh = useCallback(async () => {
    if (!api) return;
    const [status, agents, memory, autoReply, tasks] = await Promise.allSettled([
      api.status(),
      api.agents(),
      api.memoryStats(),
      api.autoReplyPolicy(),
      api.tasks(),
    ]);
    setData((prev) => {
      const firstError = [status, agents, memory, autoReply, tasks].find((item) => item.status === 'rejected');
      return {
        ...prev,
        status: status.status === 'fulfilled' ? status.value : prev.status,
        agents: agents.status === 'fulfilled' ? agents.value.agents : prev.agents,
        memory: memory.status === 'fulfilled' ? memory.value : prev.memory,
        autoReply: autoReply.status === 'fulfilled' ? autoReply.value : prev.autoReply,
        tasks: tasks.status === 'fulfilled' ? tasks.value : prev.tasks,
        loading: false,
        connected: true,
        error:
          firstError && firstError.status === 'rejected'
            ? firstError.reason instanceof Error
              ? firstError.reason.message
              : String(firstError.reason)
            : null,
      };
    });
  }, [api]);

  useEffect(() => {
    refreshRef.current = () => {
      void refresh();
    };
  }, [refresh]);

  useEffect(() => {
    if (!api) return;
    let alive = true;
    let timer = 0;
    let socket: WebSocket | null = null;
    let reconnectTimer = 0;

    void refresh();

    const poll = () => {
      if (alive) void refresh();
    };
    const pollTimer = window.setInterval(poll, 10000);

    const connect = () => {
      if (!alive) return;
      try {
        socket = new WebSocket(api.eventsUrl());
      } catch {
        return;
      }
      socket.onopen = () => {
        setData((prev) => ({ ...prev, connected: true }));
      };
      socket.onmessage = (event) => {
        try {
          const envelope = JSON.parse(event.data) as EventEnvelope;
          if (!envelope?.type) return;
          setData((prev) => ({
            ...prev,
            events: [
              { type: envelope.type, at: envelope.occurred_at, payload: envelope.data },
              ...prev.events,
            ].slice(0, 200),
          }));
          window.clearTimeout(timer);
          timer = window.setTimeout(poll, 250);
        } catch {
          // 忽略无法解析的事件
        }
      };
      socket.onclose = () => {
        if (!alive) return;
        reconnectTimer = window.setTimeout(connect, 3000);
      };
      socket.onerror = () => {
        socket?.close();
      };
    };

    connect();

    return () => {
      alive = false;
      window.clearInterval(pollTimer);
      window.clearTimeout(timer);
      window.clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [api, refresh]);

  return { data, refresh, refreshRef };
}
