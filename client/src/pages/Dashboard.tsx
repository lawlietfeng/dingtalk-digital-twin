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

function isToday(value: string): boolean {
  const date = new Date(value);
  const now = new Date();
  return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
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
  const completedToday = tasks.filter((task) => task.state === 'completed' && isToday(task.updated_at)).length;
  const pending = tasks.filter((task) => task.state === 'awaiting_owner' || task.state === 'awaiting_review');
  const running = tasks.filter((task) => task.state === 'running' || task.state === 'queued').length;
  const risky = tasks.filter((task) => task.risk_level === 'l2' || task.risk_level === 'l3' || task.risk_level === 'l4').length;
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
            <div className="brief-kicker">待确认</div>
            <h2>{pending.length ? `${pending.length} 项需要你处理` : '队列已清空'}</h2>
          </div>
        </div>
        <div className="brief-metrics">
          <div className="brief-metric">
            <CheckCircle2 size={16} strokeWidth={1.7} />
            <span><strong data-count={completedToday}>{completedToday}</strong> 今日完成</span>
          </div>
          <div className="brief-metric">
            <Clock3 size={16} strokeWidth={1.7} />
            <span><strong data-count={running}>{running}</strong> 执行中</span>
          </div>
          <div className="brief-metric">
            <ShieldAlert size={16} strokeWidth={1.7} />
            <span><strong data-count={risky}>{risky}</strong> 需注意</span>
          </div>
        </div>
        <div className="brief-actions">
          <button className="button primary" type="button" onClick={() => onNavigate('tasks')}>
            <Inbox size={15} strokeWidth={1.8} />
            打开队列
            <ArrowRight size={14} strokeWidth={1.8} />
          </button>
          <button className="button" type="button" onClick={() => onNavigate('agents')}>
            <Bot size={15} strokeWidth={1.8} />
            智能体
          </button>
        </div>
      </section>

      <div className="content-grid dashboard-grid">
        <section className="panel stagger-in">
          <div className="panel-header">
            <div className="panel-title">
              <Inbox size={16} strokeWidth={1.7} />
              <h2>待确认</h2>
              <span className="badge neutral">{pending.length}</span>
            </div>
            <button className="text-link icon-text-link" type="button" onClick={() => onNavigate('tasks')}>
              全部
              <ChevronRight size={14} strokeWidth={1.8} />
            </button>
          </div>
          <div className="approval-list">
            {pending.length === 0 ? (
              <div className="empty-inline">
                <CheckCircle2 size={18} strokeWidth={1.7} />
                <span>暂无待确认任务</span>
              </div>
            ) : (
              pending.slice(0, 6).map((task) => (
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
                      · {TASK_STATE_LABEL[task.state]} · {RISK_LABEL[task.risk_level]}
                    </span>
                  </span>
                  <span className={`badge ${taskBadge(task)}`}>{TASK_STATE_LABEL[task.state]}</span>
                  <ChevronRight className="row-chevron" size={15} strokeWidth={1.8} />
                </button>
              ))
            )}
          </div>
        </section>

        <section className="panel stagger-in">
          <div className="panel-header">
            <div className="panel-title">
              <Zap size={16} strokeWidth={1.7} />
              <h2>系统状态</h2>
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
              <span className="status-label">核心模型</span>
              <StatusState ok={coreModelReady} label={coreModelReady ? '已配置' : '待配置'} />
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
            打开设置
            <ChevronRight size={14} strokeWidth={1.8} />
          </button>
        </section>
      </div>
    </>
  );
}
