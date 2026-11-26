export type TaskState =
  | 'proposed'
  | 'awaiting_owner'
  | 'queued'
  | 'running'
  | 'blocked'
  | 'awaiting_review'
  | 'completed'
  | 'failed'
  | 'canceled';

export type RiskLevel = 'l0' | 'l1' | 'l2' | 'l3' | 'l4';

export type DeliverableType =
  | 'code_branch'
  | 'document_version'
  | 'ai_table_change_set'
  | 'calendar_change'
  | 'todo_change'
  | 'message_draft'
  | 'report'
  | 'presentation'
  | 'spreadsheet';

export interface Task {
  task_id: string;
  title: string;
  objective: string;
  state: TaskState;
  deliverable_type: DeliverableType;
  risk_level: RiskLevel;
  requester_id: string;
  owner_id: string;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface AgentInfo {
  id: string;
  display_name: string;
  installed: boolean;
  version: string | null;
  capabilities: string[];
  error: string | null;
}

export interface ServiceStatus {
  service: string;
  mode: string;
  startedAt: string;
  memory: { backend: string; nodes: number; edges: number };
  model: { configured: boolean };
  settings: Settings;
  dws: { authenticated: boolean; message: string };
}

export interface DwsStatus {
  version: unknown;
  auth: unknown;
}

export interface MemoryNode {
  id: string;
  kind: string;
  label: string;
  properties: Record<string, unknown>;
}

export interface MemoryEdge {
  id: string;
  from: string;
  to: string;
  relation: string;
  confidence: number;
  status: string;
  sources: string[];
  properties: Record<string, unknown>;
}

export interface MemoryGraph {
  nodes: MemoryNode[];
  edges: MemoryEdge[];
  imported_at: string | null;
}

export interface MemoryImportResult {
  nodes: number;
  edges: number;
  people: number;
  groups: number;
  importedAt: string | null;
}
export interface MemoryStats {
  nodes: number;
  edges: number;
}

export interface ApiEnvelope<T> {
  ok: true;
  data: T;
  request_id: string;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  retryable: boolean;
  details: unknown;
}

export interface ApiErrorEnvelope {
  ok: false;
  error: ApiErrorBody;
  request_id: string;
}

export interface EventEnvelope {
  event_id: string;
  event_type: string;
  occurred_at: string;
  payload: unknown;
}

export interface Connection {
  baseUrl: string;
  token: string;
}

export interface SendMessageResult {
  open_task_id: string;
  open_message_id: string | null;
  send_status: string;
  raw: unknown;
}

export interface RiskRule {
  id: string;
  keywords: string[];
  level: RiskLevel;
  action: string;
  reason: string;
}
export interface GlobalPersona {
  name: string;
  tone: string;
  principles: string;
  boundaries: string;
  signature: string;
  updated_at?: string | null;
}

export interface ConversationProfile {
  conversation_id: string;
  relationship: string;
  tone: string;
  notes: string;
  updated_at?: string | null;
}

export interface PersonaBundle {
  global: GlobalPersona;
  conversations: ConversationProfile[];
}

export interface PersonaBootstrap {
  status: 'idle' | 'running' | 'ready' | 'failed' | string;
  stage: string;
  sampled_conversations: number;
  total_conversations: number;
  sampled_messages: number;
  error?: string | null;
  applied: boolean;
  global?: GlobalPersona | null;
  conversations: ConversationProfile[];
  started_at?: string | null;
  finished_at?: string | null;
}
export interface Settings {
  auto_draft: boolean;
  auto_verify_low_risk: boolean;
  notifications: boolean;
  group_mode: 'at_me' | 'all';
  noise_keywords: string[];
  media_dir: string;
}

export interface Observation {
  id: string;
  conversation_id: string;
  conversation_name: string;
  message_id: string;
  sender: string;
  sender_open_dingtalk_id: string;
  content: string;
  create_time: string;
  status: string;
  reason: string;
  created_at: string;
}
export interface ModelConfigView {
  base_url: string;
  api_key: string;
  model: string;
  context_window: number;
  reasoning: string;
  configured: boolean;
}

export interface DraftResult {
  draft: string;
  model: string;
  contextMessages: number;
  styleSamples: number;
  target: string;
}
export interface ModelConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  contextWindow: number;
  reasoning: 'minimal' | 'low' | 'medium' | 'high' | 'xhigh';
}

export const TASK_STATE_LABEL: Record<TaskState, string> = {
  proposed: '提案',
  awaiting_owner: '待确认',
  queued: '排队中',
  running: '执行中',
  blocked: '已阻塞',
  awaiting_review: '待验收',
  completed: '已完成',
  failed: '失败',
  canceled: '已取消',
};

export const RISK_LABEL: Record<RiskLevel, string> = {
  l0: 'L0 无风险',
  l1: 'L1 低风险',
  l2: 'L2 需确认',
  l3: 'L3 转主人',
  l4: 'L4 禁止',
};

export const DELIVERABLE_LABEL: Record<DeliverableType, string> = {
  code_branch: '代码分支',
  document_version: '文档版本',
  ai_table_change_set: 'AI 表格变更集',
  calendar_change: '日程变更',
  todo_change: '待办变更',
  message_draft: '消息回复',
  report: '报告',
  presentation: '演示文稿',
  spreadsheet: '表格',
};
