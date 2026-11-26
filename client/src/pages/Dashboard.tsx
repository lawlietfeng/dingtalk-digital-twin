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

export function Dashboard({ data, onNavigate, onOpenTask }: DashboardProps) {
  const { tasks, status, memory, agents } = data;
  const completedToday = tasks.filter((task) => task.state === 'completed' && isToday(task.updated_at)).length;
  const pending = tasks.filter((task) => task.state === 'awaiting_owner' || task.state === 'awaiting_review');
  const running = tasks.filter((task) => task.state === 'running' || task.state === 'queued').length;
  const risky = tasks.filter((task) => task.risk_level === 'l2' || task.risk_level === 'l3' || task.risk_level === 'l4').length;
  const dwsOk = status?.dws.authenticated ?? false;
  const coreModelReady = Boolean(window.localStorage.getItem('lawliet-model-config'));

  return (
    <>
      <section className="hero-card stagger-in">
        <div className="hero-copy">
          <span className="hero-kicker">
            <span className={`status-dot${data.connected ? '' : ' paused'}`} />
            {data.connected ? '本地服务已连接 · 对外保持本人身份' : '本地服务未连接'}
          </span>
          <h2>
            {completedToday > 0
              ? `今天，替你处理了 ${completedToday} 件事。`
              : '今天还没有需要你处理的事。'}
          </h2>
          <p>
            读取消息不改变已读状态。只有你确认回复后，才会标记已读、发送并回读结果。高风险动作会先找你，不会直接对外。
          </p>
          <div className="hero-actions">
            <button className="button primary" type="button" onClick={() => onNavigate('tasks')}>
              查看待确认
            </button>
            <button className="button" type="button" onClick={() => onNavigate('agents')}>
              检查 Agent
            </button>
          </div>
        </div>
        <div className="hero-orbit" aria-hidden="true">
          <div className="orbit-inner">
            <div className="orbit-number" data-count={completedToday}>
              {completedToday}
            </div>
            <div className="orbit-label">今日完成</div>
          </div>
        </div>
      </section>

      <div className="stats-grid">
        <article className="stat-card stagger-in">
          <div className="stat-label">自动执行</div>
          <div className="stat-value" data-count={tasks.filter((task) => task.state === 'completed' && task.risk_level === 'l1').length}>{tasks.filter((task) => task.state === 'completed' && task.risk_level === 'l1').length}</div>
        </article>
        <article className="stat-card stagger-in">
          <div className="stat-label">待你确认</div>
          <div className="stat-value" data-count={pending.length}>{pending.length}</div>
        </article>
        <article className="stat-card stagger-in">
          <div className="stat-label">执行中</div>
          <div className="stat-value" data-count={running}>{running}</div>
        </article>
        <article className="stat-card stagger-in">
          <div className="stat-label">风险拦截</div>
          <div className="stat-value" data-count={risky}>{risky}</div>
        </article>
      </div>

      <div className="content-grid">
        <section className="panel stagger-in">
          <div className="panel-header">
            <div>
              <h2>待你确认</h2>
            </div>
            <button className="text-link" type="button" onClick={() => onNavigate('tasks')}>
              查看全部
            </button>
          </div>
          <div className="approval-list">
            {pending.length === 0 ? (
              <div className="empty-state">目前没有待确认事项。收到消息后，风险判断会把需要你决定的任务放到这里。</div>
            ) : (
              pending.slice(0, 4).map((task) => (
                <button key={task.task_id} className="approval-item" type="button" onClick={() => onOpenTask(task.task_id)}>
                  <span className="avatar-sm">{task.requester_id.slice(0, 1).toUpperCase()}</span>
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
                </button>
              ))
            )}
          </div>
          <div className="memory-chips">
            <span className="chip">读取不改变已读</span>
            <span className="chip blue">确认后才发送</span>
          </div>
        </section>

        <section className="panel stagger-in">
          <div className="panel-header">
            <div>
              <h2>系统状态</h2>
            </div>
            <span className={`badge ${data.connected ? 'sage' : 'neutral'}`}>{data.connected ? '健康' : '离线'}</span>
          </div>
          <div className="status-rows">
            <div className="status-row">
              <span className="status-label">本地服务</span>
              <span className="status-value">{data.connected ? '仅回环访问' : '未连接'}</span>
              <span className="meter">
                <span className="meter-fill" data-progress={data.connected ? 100 : 6} />
              </span>
            </div>
            <div className="status-row">
              <span className="status-label">DWS 授权</span>
              <span className="status-value">{dwsOk ? '已连接' : '需要授权'}</span>
              <span className="meter">
                <span className="meter-fill" data-progress={dwsOk ? 100 : 8} />
              </span>
            </div>
            <div className="status-row">
              <span className="status-label">核心模型</span>
              <span className="status-value">{coreModelReady ? '已配置' : '待配置'}</span>
              <span className="meter">
                <span className="meter-fill" data-progress={coreModelReady ? 100 : 10} />
              </span>
            </div>
            <div className="status-row">
              <span className="status-label">Agent 绑定</span>
              <span className="status-value">{agents.filter((agent) => agent.installed).length} 个可用</span>
              <span className="meter">
                <span className="meter-fill" data-progress={agents.length ? Math.round((agents.filter((a) => a.installed).length / agents.length) * 100) : 0} />
              </span>
            </div>
            <div className="status-row">
              <span className="status-label">记忆图谱</span>
              <span className="status-value">{memory ? `${memory.nodes} 节点 / ${memory.edges} 关系` : '暂无数据'}</span>
              <span className="meter">
                <span className="meter-fill" data-progress={memory && memory.nodes > 0 ? 100 : 6} />
              </span>
            </div>
          </div>
          <div className="memory-chips">
            <span className="chip">仅本机访问</span>
            <span className="chip">无遥测</span>
            <span className="chip">本地存储</span>
          </div>
        </section>
      </div>
    </>
  );
}
