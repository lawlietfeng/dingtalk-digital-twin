import type {
  AgentInfo,
  ApiEnvelope,
  ApprovalRecord,
  AuditRecord,
  ApiErrorEnvelope,
  DraftResult,
  DwsStatus,
  ModelConfigView,
  ConversationProfile,
  ConversationMessageStats,
  ConversationProfileJob,
  GlobalPersona,
  Observation,
  NoiseRule,
  PersonaBootstrap,
  PersonaBootstrapConfig,
  PersonaBundle,
  PersonaVersionSummary,
  StyleSample,
  SimulationSession,
  RegressionCase,
  RegressionRunResult,
  SimulationScenarioSuggestion,
  RiskRule,
  Settings,
  MemoryAskResult,
  MemoryCandidate,
  MemoryLearningResult,
  MemoryConflict,
  MemoryGraph,
  MemoryQueryResult,
  MemoryImportResult,
  MemoryStats,
  RelationshipDimensions,
  RelationshipFeedback,
  RelationshipFeedbackSummary,
  RelationshipReviewItem,
  RelationshipState,
  ServiceStatus,
  StorageCleanupResult,
  StorageInfo,
  StorageExportInfo,
  StorageImportInfo,
  StorageSearchResult,
  Task,
  TaskMessagePage,
  AutoReplyPolicyView,
  AutoReplyProfileConfig,
  AutoReplyAttempt,
  SharedAutoReplyPolicy,
  AutoReplyTargetOverride,
  TaskExecutionPlan,
  FollowUpItem,
  LearningChoice,
  LearningImpact,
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

  permissions(): Promise<{ full_access: boolean; expires_at: string | null }> {
    return this.request<{ full_access: boolean; expires_at: string | null }>('/api/v1/permissions');
  }

  startFullAccess(minutes = 30): Promise<{ full_access: boolean; expires_at: string }> {
    return this.request<{ full_access: boolean; expires_at: string }>('/api/v1/permissions/full-access/start', {
      method: 'POST',
      body: JSON.stringify({ minutes }),
    });
  }

  stopFullAccess(): Promise<{ full_access: boolean }> {
    return this.request<{ full_access: boolean }>('/api/v1/permissions/full-access/stop', {
      method: 'POST',
    });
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

  getPersonaBootstrap(): Promise<PersonaBootstrap> {
    return this.request<PersonaBootstrap>('/api/v1/persona/bootstrap');
  }

  startPersonaBootstrap(config: PersonaBootstrapConfig): Promise<{ status: string }> {
    return this.request<{ status: string }>('/api/v1/persona/bootstrap', {
      method: 'POST',
      body: JSON.stringify(config),
    });
  }

  applyPersonaBootstrap(): Promise<PersonaBootstrap> {
    return this.request<PersonaBootstrap>('/api/v1/persona/bootstrap/apply', {
      method: 'POST',
    });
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

  calibrationDraft(scenario: string, conversationId?: string): Promise<{ draft: string; model: string }> {
    return this.request<{ draft: string; model: string }>('/api/v1/persona/calibration/draft', {
      method: 'POST',
      body: JSON.stringify({ scenario, conversation_id: conversationId || null }),
    });
  }

  saveCalibrationSample(text: string, conversationId?: string): Promise<{ saved: boolean; style_sample_count: number }> {
    return this.request<{ saved: boolean; style_sample_count: number }>('/api/v1/persona/calibration/samples', {
      method: 'POST',
      body: JSON.stringify({ text, conversation_id: conversationId || null }),
    });
  }

  styleSamples(conversationId?: string): Promise<StyleSample[]> {
    const query = conversationId ? `?conversation_id=${encodeURIComponent(conversationId)}` : '';
    return this.request<StyleSample[]>(`/api/v1/persona/style-samples${query}`);
  }

  deleteStyleSample(sampleId: string): Promise<{ removed: boolean }> {
    return this.request<{ removed: boolean }>(
      `/api/v1/persona/style-samples/${encodeURIComponent(sampleId)}`,
      { method: 'DELETE' },
    );
  }

  personaVersions(): Promise<PersonaVersionSummary[]> {
    return this.request<PersonaVersionSummary[]>('/api/v1/persona/versions');
  }

  listSimulations(): Promise<SimulationSession[]> {
    return this.request<SimulationSession[]>('/api/v1/persona/simulations');
  }

  generateSimulationScenarios(input: {
    target_id: string;
    target_name: string;
    conversation_id: string;
    current_scenario?: string;
  }): Promise<SimulationScenarioSuggestion[]> {
    return this.request<SimulationScenarioSuggestion[]>('/api/v1/persona/simulations/scenarios', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  createSimulation(input: {
    target_id: string;
    target_name: string;
    conversation_id: string;
    scenario: string;
    default_turns?: number;
    max_turns?: number;
  }): Promise<SimulationSession> {
    return this.request<SimulationSession>('/api/v1/persona/simulations', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  getSimulation(simulationId: string): Promise<SimulationSession> {
    return this.request<SimulationSession>(
      `/api/v1/persona/simulations/${encodeURIComponent(simulationId)}`,
    );
  }

  deleteSimulation(simulationId: string): Promise<{ removed: boolean }> {
    return this.request<{ removed: boolean }>(
      `/api/v1/persona/simulations/${encodeURIComponent(simulationId)}`,
      { method: 'DELETE' },
    );
  }

  generateCounterpartyMessages(
    simulationId: string,
    turnIndex?: number,
    count?: number,
  ): Promise<SimulationSession> {
    return this.request<SimulationSession>(
      `/api/v1/persona/simulations/${encodeURIComponent(simulationId)}/counterparty`,
      {
        method: 'POST',
        body: JSON.stringify({ turn_index: turnIndex ?? null, count: count ?? null }),
      },
    );
  }

  generateSimulationReply(simulationId: string, turnIndex?: number): Promise<SimulationSession> {
    return this.request<SimulationSession>(
      `/api/v1/persona/simulations/${encodeURIComponent(simulationId)}/reply`,
      {
        method: 'POST',
        body: JSON.stringify({ turn_index: turnIndex ?? null }),
      },
    );
  }

  updateSimulationFeedback(
    simulationId: string,
    turnIndex: number,
    status: string,
    reasons: string[],
  ): Promise<SimulationSession> {
    return this.request<SimulationSession>(
      `/api/v1/persona/simulations/${encodeURIComponent(simulationId)}/feedback`,
      {
        method: 'POST',
        body: JSON.stringify({ turn_index: turnIndex, status, reasons }),
      },
    );
  }

  simulationAction(
    simulationId: string,
    action: 'no_reply' | 'stop' | 'resume' | 'complete',
    reasons: string[] = [],
  ): Promise<SimulationSession> {
    return this.request<SimulationSession>(
      `/api/v1/persona/simulations/${encodeURIComponent(simulationId)}/action`,
      {
        method: 'POST',
        body: JSON.stringify({ action, reasons }),
      },
    );
  }

  diagnoseSimulation(simulationId: string): Promise<SimulationSession> {
    return this.request<SimulationSession>(
      `/api/v1/persona/simulations/${encodeURIComponent(simulationId)}/diagnose`,
      { method: 'POST' },
    );
  }

  applySimulationPatches(simulationId: string, patchIds: string[]): Promise<SimulationSession> {
    return this.request<SimulationSession>(
      `/api/v1/persona/simulations/${encodeURIComponent(simulationId)}/patches/apply`,
      {
        method: 'POST',
        body: JSON.stringify({ patch_ids: patchIds }),
      },
    );
  }

  regressionCases(): Promise<RegressionCase[]> {
    return this.request<RegressionCase[]>('/api/v1/persona/regression-cases');
  }

  updateRegressionCases(cases: RegressionCase[]): Promise<RegressionCase[]> {
    return this.request<RegressionCase[]>('/api/v1/persona/regression-cases', {
      method: 'PUT',
      body: JSON.stringify({ cases }),
    });
  }

  runSimulationRegression(simulationId: string): Promise<RegressionRunResult> {
    return this.request<RegressionRunResult>(
      `/api/v1/persona/simulations/${encodeURIComponent(simulationId)}/regression`,
      { method: 'POST', body: JSON.stringify({}) },
    );
  }

  restorePersonaVersion(versionId: string): Promise<PersonaBundle> {
    return this.request<PersonaBundle>(
      `/api/v1/persona/versions/${encodeURIComponent(versionId)}/restore`,
      { method: 'POST' },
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
  countConversationMessages(conversationId: string): Promise<ConversationMessageStats> {
    return this.request<ConversationMessageStats>(
      `/api/v1/persona/conversation/messages/count?conversation_id=${encodeURIComponent(conversationId)}`,
    );
  }

  startConversationProfileJob(input: {
    conversation_id: string;
    conversation_name: string;
    conversation_kind: string;
    mode: 'quick' | 'standard' | 'full' | 'custom';
    limit?: number;
  }): Promise<{ job_id: string; status: string }> {
    return this.request('/api/v1/persona/conversation/generate', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  latestConversationProfileJob(conversationId: string): Promise<ConversationProfileJob | null> {
    return this.request<ConversationProfileJob | null>(
      `/api/v1/persona/conversation/generate?conversation_id=${encodeURIComponent(conversationId)}`,
    );
  }

  getConversationProfileJob(jobId: string): Promise<ConversationProfileJob> {
    return this.request<ConversationProfileJob>(
      `/api/v1/persona/conversation/generate/${encodeURIComponent(jobId)}`,
    );
  }

  cancelConversationProfileJob(jobId: string): Promise<ConversationProfileJob> {
    return this.request<ConversationProfileJob>(
      `/api/v1/persona/conversation/generate/${encodeURIComponent(jobId)}/cancel`,
      { method: 'POST' },
    );
  }

  resumeConversationProfileJob(jobId: string): Promise<ConversationProfileJob> {
    return this.request<ConversationProfileJob>(
      `/api/v1/persona/conversation/generate/${encodeURIComponent(jobId)}/resume`,
      { method: 'POST' },
    );
  }

  toolDownloadDrive(input: { node: string; filename: string }): Promise<unknown> {
    return this.request<unknown>('/api/v1/tools/drive/download', {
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

  approvals(status?: string): Promise<ApprovalRecord[]> {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    return this.request<ApprovalRecord[]>(`/api/v1/approvals${query}`);
  }

  createApproval(input: {
    task_id?: string;
    tool: string;
    object: string;
    arguments: unknown;
    risk_level?: string;
  }): Promise<ApprovalRecord> {
    return this.request<ApprovalRecord>('/api/v1/approvals', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  approveApproval(approvalId: string): Promise<ApprovalRecord> {
    return this.request<ApprovalRecord>(`/api/v1/approvals/${approvalId}/approve`, {
      method: 'POST',
    });
  }

  rejectApproval(approvalId: string): Promise<ApprovalRecord> {
    return this.request<ApprovalRecord>(`/api/v1/approvals/${approvalId}/reject`, {
      method: 'POST',
    });
  }

  autoReplyPolicy(): Promise<AutoReplyPolicyView> {
    return this.request<AutoReplyPolicyView>('/api/v1/auto-reply/policy');
  }

  updateAutoReplyPolicy(policy: SharedAutoReplyPolicy): Promise<SharedAutoReplyPolicy> {
    return this.request<SharedAutoReplyPolicy>('/api/v1/auto-reply/policy', {
      method: 'PUT',
      body: JSON.stringify(policy),
    });
  }

  setAutoReplyEnabled(enabled: boolean): Promise<SharedAutoReplyPolicy> {
    return this.request<SharedAutoReplyPolicy>('/api/v1/auto-reply/enabled', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
  }

  setGroupAutoReplyEnabled(enabled: boolean): Promise<SharedAutoReplyPolicy> {
    return this.request<SharedAutoReplyPolicy>('/api/v1/auto-reply/group-enabled', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
  }

  updateAutoReplyProfile(profile: AutoReplyProfileConfig): Promise<AutoReplyProfileConfig> {
    return this.request<AutoReplyProfileConfig>('/api/v1/auto-reply/profile', {
      method: 'PUT',
      body: JSON.stringify(profile),
    });
  }

  addAutoReplyTarget(targetId: string, isGroup: boolean): Promise<AutoReplyProfileConfig> {
    return this.request<AutoReplyProfileConfig>('/api/v1/auto-reply/targets', {
      method: 'POST',
      body: JSON.stringify({ target_id: targetId, is_group: isGroup }),
    });
  }

  pauseAutoReplyConversation(conversationId: string): Promise<AutoReplyProfileConfig> {
    return this.request<AutoReplyProfileConfig>(
      `/api/v1/auto-reply/conversations/${encodeURIComponent(conversationId)}/pause`,
      { method: 'POST' },
    );
  }

  resumeAutoReplyConversation(conversationId: string): Promise<AutoReplyProfileConfig> {
    return this.request<AutoReplyProfileConfig>(
      `/api/v1/auto-reply/conversations/${encodeURIComponent(conversationId)}/resume`,
      { method: 'POST' },
    );
  }

  removeAutoReplyTarget(targetId: string): Promise<AutoReplyProfileConfig> {
    return this.request<AutoReplyProfileConfig>(
      `/api/v1/auto-reply/targets/${encodeURIComponent(targetId)}`,
      { method: 'DELETE' },
    );
  }

  updateAutoReplyTarget(
    targetId: string,
    target: AutoReplyTargetOverride,
  ): Promise<AutoReplyProfileConfig> {
    return this.request<AutoReplyProfileConfig>(
      `/api/v1/auto-reply/targets/${encodeURIComponent(targetId)}`,
      { method: 'PUT', body: JSON.stringify(target) },
    );
  }

  autoReplyAttempts(limit = 50): Promise<AutoReplyAttempt[]> {
    return this.request<AutoReplyAttempt[]>(`/api/v1/auto-reply/attempts?limit=${limit}`);
  }

  recordAutoReplySimulation(passed: boolean): Promise<SharedAutoReplyPolicy> {
    return this.request<SharedAutoReplyPolicy>('/api/v1/auto-reply/calibration/tests', {
      method: 'POST',
      body: JSON.stringify({ passed }),
    });
  }

  takeoverTask(taskId: string): Promise<{ task: Task; auto_reply_canceled: boolean }> {
    return this.request<{ task: Task; auto_reply_canceled: boolean }>(
      `/api/v1/tasks/${encodeURIComponent(taskId)}/takeover`,
      { method: 'POST' },
    );
  }

  audit(limit = 200): Promise<AuditRecord[]> {
    return this.request<AuditRecord[]>(`/api/v1/audit?limit=${limit}`);
  }

  calendarToday(): Promise<unknown> {
    return this.request<unknown>('/api/v1/tools/calendar/today');
  }

  calendarWeek(): Promise<unknown> {
    return this.request<unknown>('/api/v1/tools/calendar/week');
  }

  calendarCreate(input: {
    title: string;
    start: string;
    end: string;
    attendees?: string[];
    task_id?: string;
  }): Promise<unknown> {
    return this.approvedWrite(
      'dingtalk.calendar.create',
      'calendar:new',
      {
        title: input.title,
        start: input.start,
        end: input.end,
        attendees: input.attendees ?? [],
        task_id: input.task_id ?? null,
      },
      'L2',
      '/api/v1/tools/calendar/create',
    );
  }

  calendarReschedule(input: {
    event_id: string;
    start: string;
    end: string;
    task_id?: string;
  }): Promise<unknown> {
    return this.approvedWrite(
      'dingtalk.calendar.reschedule',
      input.event_id,
      {
        event_id: input.event_id,
        start: input.start,
        end: input.end,
        task_id: input.task_id ?? null,
      },
      'L2',
      '/api/v1/tools/calendar/reschedule',
    );
  }

  calendarCancel(input: { event_id: string; task_id?: string }): Promise<unknown> {
    return this.approvedWrite(
      'dingtalk.calendar.cancel',
      input.event_id,
      {
        event_id: input.event_id,
        task_id: input.task_id ?? null,
      },
      'L3',
      '/api/v1/tools/calendar/cancel',
    );
  }

  todoRelated(): Promise<unknown> {
    return this.request<unknown>('/api/v1/tools/todo/related');
  }

  todoGet(taskId: string): Promise<unknown> {
    return this.request<unknown>(`/api/v1/tools/todo/${encodeURIComponent(taskId)}`);
  }

  todoCreate(input: {
    title: string;
    executors: string[];
    due?: string;
    priority?: number;
    task_id?: string;
  }): Promise<unknown> {
    return this.approvedWrite(
      'dingtalk.todo.create',
      'todo:new',
      {
        title: input.title,
        executors: input.executors,
        due: input.due ?? null,
        priority: input.priority ?? null,
        task_id: input.task_id ?? null,
      },
      'L2',
      '/api/v1/tools/todo/create',
    );
  }

  todoUpdate(input: {
    task_id: string;
    title?: string;
    due?: string;
    priority?: number;
    source_task_id?: string;
  }): Promise<unknown> {
    return this.approvedWrite(
      'dingtalk.todo.update',
      input.task_id,
      {
        task_id: input.task_id,
        title: input.title ?? null,
        due: input.due ?? null,
        priority: input.priority ?? null,
        source_task_id: input.source_task_id ?? null,
      },
      'L2',
      '/api/v1/tools/todo/update',
    );
  }

  todoComplete(input: { task_id: string; source_task_id?: string }): Promise<unknown> {
    return this.approvedWrite(
      'dingtalk.todo.complete',
      input.task_id,
      {
        task_id: input.task_id,
        source_task_id: input.source_task_id ?? null,
      },
      'L2',
      '/api/v1/tools/todo/complete',
    );
  }

  todoDelete(input: { task_id: string; source_task_id?: string }): Promise<unknown> {
    return this.approvedWrite(
      'dingtalk.todo.delete',
      input.task_id,
      {
        task_id: input.task_id,
        source_task_id: input.source_task_id ?? null,
      },
      'L3',
      '/api/v1/tools/todo/delete',
    );
  }

  private async approvedWrite(
    tool: string,
    object: string,
    argumentsValue: unknown,
    riskLevel: string,
    path: string,
  ): Promise<unknown> {
    const approval = await this.createApproval({
      tool,
      object,
      arguments: argumentsValue,
      risk_level: riskLevel,
    });
    await this.approveApproval(approval.approval_id);
    return this.request<unknown>(path, {
      method: 'POST',
      headers: { 'X-Approval-Id': approval.approval_id },
      body: JSON.stringify(argumentsValue),
    });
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
  listNoiseRules(): Promise<NoiseRule[]> {
    return this.request<NoiseRule[]>('/api/v1/noise/rules');
  }

  addNoiseRule(input: { conversation_id: string; conversation_name: string }): Promise<{
    rule: NoiseRule;
    removed_tasks: number;
    ignored_observations: number;
  }> {
    return this.request('/api/v1/noise/rules', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  removeNoiseRule(conversationId: string): Promise<{ removed: boolean; restored_tasks: number }> {
    return this.request(`/api/v1/noise/rules/${encodeURIComponent(conversationId)}`, {
      method: 'DELETE',
    });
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

  storage(): Promise<StorageInfo> {
    return this.request<StorageInfo>('/api/v1/storage');
  }

  searchStorage(query: string, limit = 50): Promise<StorageSearchResult[]> {
    return this.request<StorageSearchResult[]>(
      `/api/v1/storage/search?query=${encodeURIComponent(query)}&limit=${limit}`,
    );
  }

  cleanupStorage(mode: 'cache' | 'permanent'): Promise<StorageCleanupResult> {
    return this.request<StorageCleanupResult>('/api/v1/storage/cleanup', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    });
  }

  setStorageMediaRoot(path: string): Promise<{ root: string; copied_files: number; copied_bytes: number; old_cleanup_error: string | null }> {
    return this.request('/api/v1/storage/media-root', {
      method: 'PUT',
      body: JSON.stringify({ path }),
    });
  }

  exportStorage(destination: string, passphrase: string): Promise<StorageExportInfo> {
    return this.request<StorageExportInfo>('/api/v1/storage/export', {
      method: 'POST',
      body: JSON.stringify({ destination, passphrase }),
    });
  }

  importStorage(packageDir: string, passphrase: string): Promise<StorageImportInfo> {
    return this.request<StorageImportInfo>('/api/v1/storage/import', {
      method: 'POST',
      body: JSON.stringify({ package_dir: packageDir, passphrase }),
    });
  }

  splitStorageYear(year: number): Promise<{ year: number; messages: number }> {
    return this.request('/api/v1/storage/split-year', {
      method: 'POST',
      body: JSON.stringify({ year }),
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
  memoryCandidates(status?: string): Promise<MemoryCandidate[]> {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    return this.request<MemoryCandidate[]>(`/api/v1/memory/candidates${query}`);
  }

  taskLearningImpact(taskId: string): Promise<LearningImpact> {
    return this.request(`/api/v1/tasks/${encodeURIComponent(taskId)}/learning`);
  }

  setTaskMessageLearning(taskId: string, messageIds: string[], choice: LearningChoice): Promise<LearningImpact> {
    return this.request(`/api/v1/tasks/${encodeURIComponent(taskId)}/learning`, {
      method: 'PUT',
      body: JSON.stringify({ message_ids: messageIds, choice }),
    });
  }

  createMemoryCandidate(input: {
    from_node: unknown;
    to_node: unknown;
    relation: string;
    confidence?: number;
    sources?: string[];
  }): Promise<MemoryCandidate> {
    return this.request<MemoryCandidate>('/api/v1/memory/candidates', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  confirmMemoryCandidate(candidateId: string): Promise<unknown> {
    return this.request<unknown>(`/api/v1/memory/candidates/${candidateId}/confirm`, {
      method: 'POST',
    });
  }

  rejectMemoryCandidate(candidateId: string): Promise<MemoryCandidate> {
    return this.request<MemoryCandidate>(`/api/v1/memory/candidates/${candidateId}/reject`, {
      method: 'POST',
    });
  }

  memoryConflictReport(): Promise<{ generated_at: string; open_count: number; by_severity: Record<string, number>; conflicts: MemoryConflict[] }> {
    return this.request<{
      generated_at: string;
      open_count: number;
      by_severity: Record<string, number>;
      conflicts: MemoryConflict[];
    }>('/api/v1/memory/conflicts/weekly');
  }

  memoryConflicts(status?: string): Promise<MemoryConflict[]> {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    return this.request<MemoryConflict[]>(`/api/v1/memory/conflicts${query}`);
  }

  resolveMemoryConflict(conflictId: string, decision: 'keep_left' | 'keep_right' | 'keep_both'): Promise<MemoryConflict> {
    return this.request<MemoryConflict>(`/api/v1/memory/conflicts/${conflictId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    });
  }

  memoryAsk(queryId: string, entityId?: string): Promise<MemoryAskResult> {
    return this.request<MemoryAskResult>('/api/v1/memory/ask', {
      method: 'POST',
      body: JSON.stringify({ query_id: queryId, entity_id: entityId ?? null }),
    });
  }

  learnMemory(conversations = 8, messagesPerConversation = 15): Promise<MemoryLearningResult> {
    return this.request<MemoryLearningResult>('/api/v1/memory/learn', {
      method: 'POST',
      body: JSON.stringify({
        conversations,
        messages_per_conversation: messagesPerConversation,
      }),
    });
  }

  deleteMemoryNode(nodeId: string): Promise<unknown> {
    return this.request<unknown>(`/api/v1/memory/nodes/${encodeURIComponent(nodeId)}`, {
      method: 'DELETE',
    });
  }

  deleteMemoryEdge(edgeId: string): Promise<unknown> {
    return this.request<unknown>(`/api/v1/memory/edges/${encodeURIComponent(edgeId)}`, {
      method: 'DELETE',
    });
  }

  memoryQuery(query: string, limit = 20): Promise<MemoryQueryResult> {
    return this.request<MemoryQueryResult>('/api/v1/memory/query', {
      method: 'POST',
      body: JSON.stringify({ query, limit }),
    });
  }

  memoryGraph(): Promise<MemoryGraph> {
    return this.request<MemoryGraph>('/api/v1/memory/graph');
  }

  initializeMemory(): Promise<MemoryImportResult> {
    return this.request<MemoryImportResult>('/api/v1/memory/initialize', { method: 'POST' });
  }

  updateRelationship(
    targetId: string,
    dimensions: Partial<RelationshipDimensions>,
    note?: string,
    contextId = 'global',
  ): Promise<RelationshipState> {
    return this.request<RelationshipState>(`/api/v1/memory/relationships/${encodeURIComponent(targetId)}`, {
      method: 'PUT',
      body: JSON.stringify({ dimensions, note, context_id: contextId }),
    });
  }

  relationshipFeedback(
    taskId: string,
    verdict: 'like' | 'not_like',
    content?: string,
  ): Promise<RelationshipFeedback> {
    return this.request<RelationshipFeedback>('/api/v1/memory/relationship-feedback', {
      method: 'POST',
      body: JSON.stringify({ task_id: taskId, verdict, content }),
    });
  }

  relationshipReview(): Promise<RelationshipReviewItem[]> {
    return this.request<RelationshipReviewItem[]>('/api/v1/memory/relationships/review');
  }

  relationshipFeedbackSummary(): Promise<RelationshipFeedbackSummary> {
    return this.request<RelationshipFeedbackSummary>('/api/v1/memory/relationship-feedback/summary');
  }
  tasks(): Promise<Task[]> {
    return this.request<Task[]>('/api/v1/tasks');
  }

  task(taskId: string): Promise<Task> {
    return this.request<Task>(`/api/v1/tasks/${taskId}`);
  }

  taskMessages(
    taskId: string,
    limit = 20,
    pageToken?: string,
    refresh = false,
  ): Promise<TaskMessagePage> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (pageToken) params.set('page_token', pageToken);
    if (refresh) params.set('refresh', 'true');
    return this.request<TaskMessagePage>(`/api/v1/tasks/${taskId}/messages?${params.toString()}`);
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

  createDeliverable(taskId: string, input: {
    deliverable_type: string;
    summary: string;
    location: unknown;
    status?: string;
  }): Promise<Task> {
    return this.request<Task>(`/api/v1/tasks/${taskId}/deliverables`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  createEvidence(taskId: string, input: {
    deliverable_id?: string;
    kind: string;
    summary: string;
    source: string;
    payload_ref?: string;
  }): Promise<Task> {
    return this.request<Task>(`/api/v1/tasks/${taskId}/evidence`, {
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

  promoteFollowUp(taskId: string, followUpId: string): Promise<{ source: Task; task: Task }> {
    return this.request<{ source: Task; task: Task }>(
      `/api/v1/tasks/${encodeURIComponent(taskId)}/follow-ups/${encodeURIComponent(followUpId)}/promote`,
      { method: 'POST' },
    );
  }

  updateFollowUpStatus(taskId: string, followUpId: string, status: FollowUpItem['status']): Promise<Task> {
    return this.request<Task>(
      `/api/v1/tasks/${encodeURIComponent(taskId)}/follow-ups/${encodeURIComponent(followUpId)}`,
      { method: 'PUT', body: JSON.stringify({ status }) },
    );
  }

  taskPlan(taskId: string): Promise<TaskExecutionPlan> {
    return this.request<TaskExecutionPlan>(`/api/v1/tasks/${encodeURIComponent(taskId)}/plan`);
  }

  updateTaskPlan(taskId: string, steps: Array<{
    step_id?: string;
    title: string;
    tool?: string | null;
    arguments?: unknown;
    risk_level?: string;
    readback?: string;
  }>): Promise<TaskExecutionPlan> {
    return this.request<TaskExecutionPlan>(`/api/v1/tasks/${encodeURIComponent(taskId)}/plan`, {
      method: 'PUT',
      body: JSON.stringify({ steps }),
    });
  }

  confirmTaskPlan(taskId: string): Promise<TaskExecutionPlan> {
    return this.request<TaskExecutionPlan>(`/api/v1/tasks/${encodeURIComponent(taskId)}/plan/confirm`, {
      method: 'POST',
    });
  }

  splitTaskPlan(taskId: string, stepIds: string[], title?: string): Promise<{ source: Task; child: Task }> {
    return this.request<{ source: Task; child: Task }>(`/api/v1/tasks/${encodeURIComponent(taskId)}/split`, {
      method: 'POST',
      body: JSON.stringify({ step_ids: stepIds, title }),
    });
  }

  mergeTaskPlan(taskId: string, targetTaskId: string): Promise<{ source: Task; target: Task }> {
    return this.request<{ source: Task; target: Task }>(`/api/v1/tasks/${encodeURIComponent(taskId)}/merge`, {
      method: 'POST',
      body: JSON.stringify({ target_task_id: targetTaskId }),
    });
  }

  executeTaskPlan(taskId: string): Promise<{ outcome: string; task: Task; plan: TaskExecutionPlan }> {
    return this.request<{ outcome: string; task: Task; plan: TaskExecutionPlan }>(
      `/api/v1/tasks/${encodeURIComponent(taskId)}/plan/execute`,
      { method: 'POST' },
    );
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
