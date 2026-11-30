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

export interface Deliverable {
  deliverable_id: string;
  task_id: string;
  deliverable_type: DeliverableType;
  version: number;
  status: string;
  summary: string;
  location: unknown;
  created_at: string;
}

export interface Evidence {
  evidence_id: string;
  task_id: string;
  deliverable_id: string | null;
  kind: string;
  summary: string;
  source: string;
  payload_ref: string | null;
  created_at: string;
}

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
  deliverables?: Deliverable[];
  evidence?: Evidence[];
  created_at: string;
  updated_at: string;
}

export interface TaskImage {
  file: string | null;
  alt: string;
  remote_url: string | null;
  error: string | null;
}

export interface TaskMessage {
  message_id: string;
  sender: string;
  sender_id: string;
  text: string;
  display_text: string;
  images: TaskImage[];
  time: string;
  is_self: boolean;
  is_trigger: boolean;
  via_ai: boolean;
  learning_choice: LearningChoice;
  can_use_as_style: boolean;
}

export type LearningChoice = 'default' | 'excluded' | 'style_sample';

export interface LearningImpact {
  profile_needs_review: boolean;
  global_needs_review: boolean;
  memories: {
    candidate_id: string;
    edge_id: string | null;
    from: string;
    to: string;
    relation: string;
  }[];
}

export interface TaskMessagePage {
  conversation_id: string;
  messages: TaskMessage[];
  has_more: boolean;
  next_page_token: string | null;
  cached: boolean;
  warning: string | null;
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

export interface RelationshipDimensions {
  closeness: number;
  trust: number;
  warmth: number;
  friction: number;
  formality: number;
  commitment_caution: number;
  disclosure_boundary: string;
  address_form: string;
}

export interface BehaviorSignals {
  message_count: number;
  owner_messages: number;
  other_messages: number;
  owner_avg_chars: number;
  other_avg_chars: number;
  owner_avg_reply_seconds: number | null;
  other_avg_reply_seconds: number | null;
  owner_initiated: boolean;
  other_initiated: boolean;
  owner_emoji: number;
  other_emoji: number;
}

export interface StyleFeedback {
  like: number;
  not_like: number;
  last_feedback_at?: string | null;
}

export interface RelationshipReviewItem {
  state: RelationshipState;
  reasons: string[];
}

export interface RelationshipFeedbackSummary {
  total: number;
  like: number;
  not_like: number;
  like_rate: number;
  recent_7d_like: number;
  recent_7d_not_like: number;
  previous_7d_like: number;
  previous_7d_not_like: number;
  trend: 'insufficient' | 'new' | 'improving' | 'declining' | 'stable' | string;
  last_feedback_at?: string | null;
}

export interface RelationshipFeedback {
  feedback_id: string;
  task_id: string;
  target_id: string;
  verdict: 'like' | 'not_like' | string;
  content: string;
  created_at: string;
}

export interface RelationshipState {
  id: string;
  observer_id: string;
  target_id: string;
  context_id: string;
  dimensions: RelationshipDimensions;
  confidence: number;
  status: string;
  sources: string[];
  evidence: string[];
  method: string;
  updated_at: string;
  behavior?: BehaviorSignals | null;
  style_feedback?: StyleFeedback | null;
  valid_from?: string | null;
  valid_to?: string | null;
}

export interface MemoryConflict {
  conflict_id: string;
  left_edge_id: string;
  right_edge_id: string;
  severity: string;
  status: string;
}

export interface MemoryGraph {
  nodes: MemoryNode[];
  edges: MemoryEdge[];
  conflicts?: MemoryConflict[];
  relationship_states?: RelationshipState[];
  imported_at: string | null;
}

export interface MemoryImportResult {
  nodes: number;
  edges: number;
  people: number;
  groups: number;
  relationshipStates?: number;
  memberFailures?: number;
  directFailures?: number;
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
  type: string;
  event_id: string;
  occurred_at: string;
  data: unknown;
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
  source?: string;
  generated_at?: string | null;
  message_count?: number;
  batch_count?: number;
  coverage?: string;
  model?: string;
  learning_message_ids?: string[] | null;
  learning_review_required?: boolean;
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

export interface ConversationMessageStats {
  total: number;
  analyzable: number;
  pages: number;
  complete: boolean;
  partial: boolean;
}

export interface ConversationProfileJob {
  job_id: string;
  conversation_id: string;
  conversation_name: string;
  conversation_kind: string;
  mode: string;
  requested_limit?: number | null;
  status: 'queued' | 'running' | 'ready' | 'failed' | 'canceled' | 'interrupted' | string;
  stage: string;
  total_messages: number;
  analyzable_messages: number;
  pages_read: number;
  batches_total: number;
  batches_done: number;
  batches_failed: number;
  coverage: string;
  paging_complete: boolean;
  restart_count: number;
  page_token?: string | null;
  chunks: unknown[];
  result?: ConversationProfile | null;
  error?: string | null;
  model: string;
  started_at?: string | null;
  finished_at?: string | null;
  updated_at: string;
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
export interface NoiseRule {
  conversation_id: string;
  conversation_name: string;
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
  relationshipContext: string;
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

export interface BootstrapInfo {
  baseUrl: string;
  token: string;
  managed: boolean;
  dataDir: string;
  profile: string | null;
  needsProfile: boolean;
}

export interface ProfileSummary {
  profile: string;
  corpId: string;
  corpName: string;
  userId: string;
  userName: string;
  status: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  pendingCount: number;
  localData: boolean;
  active: boolean;
}

export interface LoginResult {
  profiles: ProfileSummary[];
  currentProfile: string | null;
}

export interface DwsVersionInfo {
  installed: boolean;
  rollbackAvailable: boolean;
  upgradeSupported: boolean;
  maintenanceHint: string;
  current: string;
  latest: string;
  updateAvailable: boolean;
  checkedAt: string | null;
  message: string;
}
export interface DwsUpgradeResult {
  success: boolean;
  oldVersion: string;
  newVersion: string;
  backupPath: string | null;
  smokeFailures: string[];
  message: string;
}
export interface ApprovalRecord {
  approval_id: string;
  task_id: string | null;
  tool: string;
  object: string;
  payload_hash: string;
  risk_level: string;
  status: 'pending' | 'approved' | 'rejected' | 'used' | 'expired' | string;
  created_at: string;
  expires_at: string;
  approved_at: string | null;
  rejected_at: string | null;
  used_at: string | null;
}

export interface AuditRecord {
  audit_id: string;
  occurred_at: string;
  task_id: string | null;
  tool: string;
  object: string;
  risk_level: string;
  approval_id: string | null;
  status: string;
  summary: string;
  payload_hash: string | null;
  error: string | null;
}

export interface CalendarEvent {
  eventId?: string;
  title?: string;
  start?: string;
  end?: string;
  [key: string]: unknown;
}

export interface TodoTask {
  taskId?: string;
  title?: string;
  planFinishDate?: number;
  priority?: number;
  [key: string]: unknown;
}

export interface BackupInfo {
  file_name: string;
  size: number;
  created_at: string;
}

export interface MemoryCandidate {
  candidate_id: string;
  from_node: MemoryNode;
  to_node: MemoryNode;
  relation: string;
  confidence: number;
  sources: string[];
  status: 'pending' | 'confirmed' | 'rejected' | string;
  created_at: string;
  updated_at: string;
}

export interface MemoryQueryResult {
  query: string;
  nodes: MemoryNode[];
  edges: MemoryEdge[];
  conflicts: unknown[];
}

export interface MemoryLearningResult {
  created: MemoryCandidate[];
  skipped?: number;
  failures?: number;
  conversations: number;
  messages: number;
}

export interface MemoryAskResult {
  query_id: string;
  title: string;
  entity_id: string | null;
  nodes: MemoryNode[];
  edges: MemoryEdge[];
  conflicts: MemoryConflict[];
  relationship_states?: RelationshipState[];
  truncated?: boolean;
  persona?: ConversationProfile | null;
}
