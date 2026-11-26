import type {
  AgentInfo,
  ApiEnvelope,
  ApiErrorEnvelope,
  DraftResult,
  DwsStatus,
  ModelConfigView,
  ConversationProfile,
  GlobalPersona,
  Observation,
  PersonaBundle,
  RiskRule,
  Settings,
  MemoryGraph,
  MemoryImportResult,
  MemoryStats,
  ServiceStatus,
  Task,
  TaskState,
} from './types';

export class ApiError extends Error {
  code: string;
  status: number;
  retryable: boolean;

  constructor(status: number, code: string, message: string, retryable = false) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${path}`;
}

export class TwinApi {
  readonly baseUrl: string;
  readonly token: string;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = token;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${this.token}`);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    let response: Response;
    try {
      response = await fetch(joinUrl(this.baseUrl, path), { ...init, headers });
    } catch (error) {
      throw new ApiError(0, 'NETWORK_ERROR', error instanceof Error ? error.message : '无法连接本地服务');
    }
    const body = (await response.json().catch(() => null)) as
      | ApiEnvelope<T>
      | ApiErrorEnvelope
      | null;
    if (!response.ok || !body || body.ok === false) {
      const detail = body && body.ok === false ? body.error : null;
      throw new ApiError(
        response.status,
        detail?.code ?? 'HTTP_ERROR',
        detail?.message ?? `请求失败（HTTP ${response.status}）`,
        detail?.retryable ?? false,
      );
    }
    return body.data;
  }

  async health(): Promise<{ status: string }> {
    const response = await fetch(joinUrl(this.baseUrl, '/health'));
    if (!response.ok) throw new ApiError(response.status, 'HEALTH_FAILED', '服务未就绪');
    const body = (await response.json()) as { ok: boolean; data: { status: string } };
    return body.data;
  }

  status(): Promise<ServiceStatus> {
    return this.request<ServiceStatus>('/api/v1/status');
  }

  agents(): Promise<{ agents: AgentInfo[] }> {
    return this.request<{ agents: AgentInfo[] }>('/api/v1/agents');
  }

  dwsStatus(): Promise<DwsStatus> {
    return this.request<DwsStatus>('/api/v1/dws/status');
  }

  memoryStats(): Promise<MemoryStats> {
    return this.request<MemoryStats>('/api/v1/memory/stats');
  }

  getPersona(): Promise<PersonaBundle> {
    return this.request<PersonaBundle>('/api/v1/persona');
  }

  saveGlobalPersona(persona: GlobalPersona): Promise<GlobalPersona> {
    return this.request<GlobalPersona>('/api/v1/persona/global', {
      method: 'PUT',
      body: JSON.stringify(persona),
    });
  }

  getConversationProfile(conversationId: string): Promise<ConversationProfile> {
    return this.request<ConversationProfile>(
      `/api/v1/persona/conversation?conversation_id=${encodeURIComponent(conversationId)}`,
    );
  }

  saveConversationProfile(
    conversationId: string,
    profile: ConversationProfile,
  ): Promise<ConversationProfile> {
    return this.request<ConversationProfile>(
      `/api/v1/persona/conversation?conversation_id=${encodeURIComponent(conversationId)}`,
      { method: 'PUT', body: JSON.stringify(profile) },
    );
  }
  toolUpdateDoc(input: { node: string; content: string; mode: 'append' | 'overwrite' }): Promise<unknown> {
    return this.request<unknown>('/api/v1/tools/doc/update', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  toolDownloadDrive(input: { node: string; filename: string }): Promise<unknown> {
    return this.request<unknown>('/api/v1/tools/drive/download', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  toolUpdateRecord(input: { base_id: string; table_id: string; records: unknown }): Promise<unknown> {
    return this.request<unknown>('/api/v1/tools/aitable/record/update', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  toolDeleteRecord(input: { base_id: string; table_id: string; record_ids: string[] }): Promise<unknown> {
    return this.request<unknown>('/api/v1/tools/aitable/record/delete', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }
  toolCreateDoc(input: { name: string; content: string; folder?: string }): Promise<unknown> {
    return this.request<unknown>('/api/v1/tools/doc/create', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  toolUploadDrive(input: { file_path: string; folder?: string }): Promise<unknown> {
    return this.request<unknown>('/api/v1/tools/drive/upload', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  toolCreateRecord(input: { base_id: string; table_id: string; records: unknown }): Promise<unknown> {
    return this.request<unknown>('/api/v1/tools/aitable/record', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }
  toolDoc(node: string): Promise<unknown> {
    return this.request<unknown>(`/api/v1/tools/doc?node=${encodeURIComponent(node)}`);
  }

  toolDrive(limit = 20): Promise<unknown> {
    return this.request<unknown>(`/api/v1/tools/drive?limit=${limit}`);
  }

  toolAitableBases(): Promise<unknown> {
    return this.request<unknown>('/api/v1/tools/aitable/bases');
  }
  riskRules(): Promise<RiskRule[]> {
    return this.request<RiskRule[]>('/api/v1/risk/rules');
  }

  saveRiskRules(rules: RiskRule[]): Promise<RiskRule[]> {
    return this.request<RiskRule[]>('/api/v1/risk/rules', {
      method: 'PUT',
      body: JSON.stringify(rules),
    });
  }

  analyzeRisk(): Promise<{ suggestions: string }> {
    return this.request<{ suggestions: string }>('/api/v1/risk/analyze', { method: 'POST' });
  }
  backup(): Promise<unknown> {
    return this.request<unknown>('/api/v1/backup');
  }

  cleanupNoise(): Promise<{ removed: number }> {
    return this.request<{ removed: number }>('/api/v1/maintenance/cleanup-noise', { method: 'POST' });
  }
  getSettings(): Promise<Settings> {
    return this.request<Settings>('/api/v1/settings');
  }

  saveSettings(settings: Settings): Promise<Settings> {
    return this.request<Settings>('/api/v1/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
  }

  listObservations(limit = 100): Promise<Observation[]> {
    return this.request<Observation[]>(`/api/v1/observations?limit=${limit}`);
  }

  dismissObservation(id: string): Promise<Observation> {
    return this.request<Observation>(`/api/v1/observations/${id}/dismiss`, { method: 'POST' });
  }

  promoteObservation(id: string): Promise<{ observation: Observation; task: Task | null }> {
    return this.request<{ observation: Observation; task: Task | null }>(
      `/api/v1/observations/${id}/promote`,
      { method: 'POST' },
    );
  }
  getModel(): Promise<ModelConfigView> {
    return this.request<ModelConfigView>('/api/v1/model');
  }

  saveModel(input: {
    base_url: string;
    api_key?: string;
    model: string;
    context_window?: number;
    reasoning?: string;
  }): Promise<ModelConfigView> {
    return this.request<ModelConfigView>('/api/v1/model', {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  }

  listModels(): Promise<{ models: string[] }> {
    return this.request<{ models: string[] }>('/api/v1/model/list');
  }
  testModel(): Promise<{ connected: boolean; models: number }> {
    return this.request<{ connected: boolean; models: number }>('/api/v1/model/test', {
      method: 'POST',
    });
  }

  mediaUrl(file: string): string {
    return `${this.baseUrl}/api/v1/media/${encodeURIComponent(file)}?token=${encodeURIComponent(this.token)}`;
  }
  draftReply(taskId: string): Promise<DraftResult> {
    return this.request<DraftResult>(`/api/v1/tasks/${taskId}/draft`, { method: 'POST' });
  }
  memoryGraph(): Promise<MemoryGraph> {
    return this.request<MemoryGraph>('/api/v1/memory/graph');
  }

  initializeMemory(): Promise<MemoryImportResult> {
    return this.request<MemoryImportResult>('/api/v1/memory/initialize', { method: 'POST' });
  }
  tasks(): Promise<Task[]> {
    return this.request<Task[]>('/api/v1/tasks');
  }

  task(taskId: string): Promise<Task> {
    return this.request<Task>(`/api/v1/tasks/${taskId}`);
  }

  createTask(input: {
    title: string;
    objective: string;
    deliverable_type?: string;
    risk_level?: string;
    requester_id?: string;
    owner_id?: string;
    metadata?: Record<string, unknown>;
  }): Promise<Task> {
    return this.request<Task>('/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  transition(taskId: string, action: 'approve' | 'start' | 'submit' | 'verify' | 'reject' | 'cancel'): Promise<Task> {
    return this.request<Task>(`/api/v1/tasks/${taskId}/${action}`, { method: 'POST' });
  }

  reply(taskId: string, content: string): Promise<{ task: Task; message: unknown; autoVerified?: boolean }> {
    return this.request<{ task: Task; message: unknown; autoVerified?: boolean }>(`/api/v1/tasks/${taskId}/reply`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    });
  }

  reopenTask(taskId: string): Promise<Task> {
    return this.request<Task>(`/api/v1/tasks/${taskId}/reopen`, { method: 'POST' });
  }
  execute(taskId: string, prompt: string, sandbox: 'read_only' | 'workspace_write' | 'danger_full_access' = 'workspace_write') {
    return this.request<{ task: Task; agent?: unknown }>(`/api/v1/tasks/${taskId}/execute`, {
      method: 'POST',
      body: JSON.stringify({ prompt, sandbox }),
    });
  }

  riskEvaluate(content: string, actionType = 'message', recipientKind?: string) {
    return this.request<{ level: string; action: string; rule_ids: string[]; reasons: string[] }>(
      '/api/v1/risk/evaluate',
      {
        method: 'POST',
        body: JSON.stringify({ content, action_type: actionType, recipient_kind: recipientKind ?? null }),
      },
    );
  }

  eventsUrl(): string {
    const url = new URL(joinUrl(this.baseUrl, '/api/v1/events'));
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('token', this.token);
    return url.toString();
  }
}

export function stateToFilter(state: TaskState): string {
  return state;
}
