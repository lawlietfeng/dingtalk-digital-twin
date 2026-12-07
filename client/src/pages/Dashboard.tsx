import {
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  Cpu,
  Inbox,
  Network,
  Radio,
  Server,
  Settings2,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import type { TwinData } from '../hooks/useTwin';
import type { Task } from '../lib/types';
import { RISK_LABEL, TASK_STATE_LABEL } from '../lib/types';
import type { PageKey } from '../components/AppShell';

interface DashboardProps {
  data: TwinData;
  onNavigate: (page: PageKey) => void;
  onOpenTask: (taskId: string) => void;
}

function taskPreview(task: Task): { last: string; draft: string } {
  const last = typeof task.metadata?.last_message === 'string' ? task.metadata.last_message.trim() : '';
  const draft = typeof task.metadata?.draft === 'string' ? task.metadata.draft.trim() : '';
  return { last: last.slice(0, 80), draft: draft.slice(0, 80) };
}

function taskBadge(task: Task): string {
  if (task.risk_level === 'l3' || task.risk_level === 'l4') return 'blue';
  if (task.risk_level === 'l2') return 'blue';
  if (task.state === 'completed') return 'sage';
  return 'neutral';
}

function StatusState({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={`status-state${ok ? ' ok' : ' warn'}`}>
      <span />
      {label}
    </span>
  );
}

export function Dashboard({ data, onNavigate, onOpenTask }: DashboardProps) {
  const { tasks, status, memory, agents } = data;
  const pending = tasks.filter((task) => task.state === 'awaiting_owner');
  const review = tasks.filter((task) => task.state === 'awaiting_review');
  const needsYou = [...pending, ...review];
  const autoDone = tasks.filter((task) => task.state === 'completed' && task.risk_level === 'l1').length;
  const dwsOk = status?.dws.authenticated ?? false;
  const coreModelReady = Boolean(window.localStorage.getItem('lawliet-model-config'));
  const installedAgents = agents.filter((agent) => agent.installed).length;

  return (
    <>
      <section className="dashboard-brief stagger-in">
        <div className="brief-lead">
          <div className="brief-icon"><Inbox size={21} strokeWidth={1.7} /></div>
          <div>
            <div className="brief-kicker">今天</div>
            <h2>{needsYou.length ? `${needsYou.length} 件事需要你处理` : '今天没有等你处理的事'}</h2>
          </div>
        </div>
        <div className="brief-metrics">
          <div className="brief-metric">
            <CheckCircle2 size={16} strokeWidth={1.7} />
            <span><strong data-count={pending.length}>{pending.length}</strong> 待你决定</span>
          </div>
          <div className="brief-metric">
            <Clock3 size={16} strokeWidth={1.7} />
            <span><strong data-count={review.length}>{review.length}</strong> 待你验收</span>
          </div>
          <div className="brief-metric">
            <ShieldAlert size={16} strokeWidth={1.7} />
            <span><strong>{data.autoReply?.shared.enabled ? '开启' : '关闭'}</strong> 自动回复</span>
          </div>
        </div>
        <div className="brief-actions">
          <button className="button primary" type="button" onClick={() => onNavigate('inbox')}>
            <Inbox size={15} strokeWidth={1.8} />
            打开收件箱
            <ArrowRight size={14} strokeWidth={1.8} />
          </button>
          <button className="button" type="button" onClick={() => onNavigate('automation')}>
            <Bot size={15} strokeWidth={1.8} />
            自动化
          </button>
        </div>
      </section>

      <div className="content-grid dashboard-grid">
        <section className="panel stagger-in">
          <div className="panel-header">
            <div className="panel-title">
              <Inbox size={16} strokeWidth={1.7} />
              <h2>待你决定</h2>
              <span className="badge neutral">{needsYou.length}</span>
            </div>
            <button className="text-link icon-text-link" type="button" onClick={() => onNavigate('tasks')}>
              全部
              <ChevronRight size={14} strokeWidth={1.8} />
            </button>
          </div>
          <div className="approval-list">
            {needsYou.length === 0 ? (
              <div className="empty-inline">
                <CheckCircle2 size={18} strokeWidth={1.7} />
                <span>今天没有需要你处理的新事项</span>
              </div>
            ) : (
              needsYou.slice(0, 6).map((task) => {
                const preview = taskPreview(task);
                return (
                <button key={task.task_id} className="approval-item" type="button" onClick={() => onOpenTask(task.task_id)}>
                  <span className="approval-state-icon">
                    <CircleAlert size={16} strokeWidth={1.8} />
                  </span>
                  <span className="approval-main">
                    <span className="approval-title">{task.title}</span>
                    <span className="approval-meta">
                      {typeof task.metadata?.sender === 'string' && task.metadata.sender.trim()
                        ? task.metadata.sender
                        : task.requester_id}{' '}
                      · {RISK_LABEL[task.risk_level]}
                    </span>
                    {preview.last ? <span className="approval-preview">对方：{preview.last}</span> : null}
                    {preview.draft ? <span className="approval-preview">建议：{preview.draft}</span> : null}
                  </span>
                  <span className={`badge ${taskBadge(task)}`}>{TASK_STATE_LABEL[task.state]}</span>
                  <ChevronRight className="row-chevron" size={15} strokeWidth={1.8} />
                </button>
                );
              })
            )}
          </div>
        </section>

        <section className="panel stagger-in">
          <div className="panel-header">
            <div className="panel-title">
              <Zap size={16} strokeWidth={1.7} />
              <h2>运行状态</h2>
            </div>
            <StatusState ok={data.connected} label={data.connected ? '正常' : '离线'} />
          </div>
          <div className="status-list">
            <div className="status-row">
              <span className="status-icon"><Server size={16} strokeWidth={1.7} /></span>
              <span className="status-label">本地服务</span>
              <StatusState ok={data.connected} label={data.connected ? '已连接' : '未连接'} />
            </div>
            <div className="status-row">
              <span className="status-icon"><Radio size={16} strokeWidth={1.7} /></span>
              <span className="status-label">DWS 授权</span>
              <StatusState ok={dwsOk} label={dwsOk ? '已授权' : '待授权'} />
            </div>
            <div className="status-row">
              <span className="status-icon"><Cpu size={16} strokeWidth={1.7} /></span>
              <span className="status-label">回复引擎</span>
              <StatusState ok={coreModelReady} label={coreModelReady ? '已配置' : '待配置'} />
            </div>
            <div className="status-row">
              <span className="status-icon"><Zap size={16} strokeWidth={1.7} /></span>
              <span className="status-label">自动回复</span>
              <StatusState ok={Boolean(data.autoReply?.shared.enabled)} label={data.autoReply?.shared.enabled ? '已开启' : '默认关闭'} />
            </div>
            <div className="status-row">
              <span className="status-icon"><Bot size={16} strokeWidth={1.7} /></span>
              <span className="status-label">智能体</span>
              <span className="status-value">{installedAgents} 个可用</span>
            </div>
            <div className="status-row">
              <span className="status-icon"><Network size={16} strokeWidth={1.7} /></span>
              <span className="status-label">记忆图谱</span>
              <span className="status-value">{memory ? `${memory.nodes} 节点` : '暂无数据'}</span>
            </div>
            <div className="status-row">
              <span className="status-icon"><Zap size={16} strokeWidth={1.7} /></span>
              <span className="status-label">自动执行</span>
              <span className="status-value">{autoDone} 次</span>
            </div>
          </div>
          <button className="panel-footer-link" type="button" onClick={() => onNavigate('audit')}>
            <Settings2 size={14} strokeWidth={1.8} />
            自动化设置
            <ChevronRight size={14} strokeWidth={1.8} />
          </button>
        </section>
      </div>
    </>
  );
}
