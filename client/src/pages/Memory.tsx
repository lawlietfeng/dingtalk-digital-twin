import { useMemo, useState } from 'react';
import type { TwinData } from '../hooks/useTwin';
import { useToast } from '../hooks/toastContext';

const SAMPLE_MEMORIES = [
  { title: '产品 A 负责人可能变更', badge: 'blue', badgeLabel: '冲突', copy: '张三 → 李四', evidence: '依据：12 次会议邀请 · 37 条聊天记录' },
  { title: '跨团队沟通语气', badge: 'sage', badgeLabel: '风格', copy: '更客气，先说明背景，再提出请求。', evidence: '依据：最近 30 天跨团队对话 · 置信度中' },
  { title: '周会固定时间', badge: 'neutral', badgeLabel: '事实', copy: '周三 10:00，产品 A 周会。', evidence: '依据：最近 4 次日历事件 · 置信度高' },
];

export function Memory({ data }: { data: TwinData }) {
  const toast = useToast();
  const [preview, setPreview] = useState(false);
  const memory = data.memory;
  const nodeCount = memory?.nodes ?? 0;
  const edgeCount = memory?.edges ?? 0;

  const satellites = useMemo(() => {
    const count = Math.min(Math.max(nodeCount, 0), 8);
    return Array.from({ length: count }, (_, index) => {
      const angle = (-90 + index * (360 / Math.max(count, 1))) * (Math.PI / 180);
      return {
        x: 360 + Math.cos(angle) * 150,
        y: 224 + Math.sin(angle) * 128,
        label: `记忆 ${index + 1}`,
      };
    });
  }, [nodeCount]);

  return (
    <>
      <div className="page-toolbar stagger-in">
        <div className="tabs">
          <button className="tab active" type="button">关系图</button>
          <button className="tab" type="button" onClick={() => toast('人物视图将在 v0.2 提供。')}>人物</button>
          <button className="tab" type="button" onClick={() => toast('产品与项目视图将在 v0.2 提供。')}>产品与项目</button>
          <button className="tab" type="button" onClick={() => toast('记忆变更视图将在 v0.2 提供。')}>记忆变更</button>
        </div>
        <button className="button small" type="button" onClick={() => toast('风险体检需要核心模型配置，v0.2 开放。')}>
          运行风险体检
        </button>
      </div>

      <div className="memory-layout">
        <section className="panel graph-panel stagger-in">
          <div className="panel-header">
            <div>
              <h2>关系图</h2>
              <p>产品、项目和人的当前关系</p>
            </div>
            <span className="badge blue">{nodeCount} 节点 · {edgeCount} 关系</span>
          </div>
          <div className="graph-wrap">
            {nodeCount === 0 ? (
              <div className="graph-empty">
                <div className="graph-empty-title">图谱还是空的</div>
                <p>初始化会读取你的聊天记录，提取人、产品、项目和偏好，生成候选记忆后交给你确认。</p>
                <button className="button primary" type="button" onClick={() => toast('初始化向导将在 v0.2 提供；当前可先创建任务验证回复闭环。')}>
                  开始初始化
                </button>
              </div>
            ) : (
              <svg className="graph-svg" viewBox="0 0 720 440" role="img" aria-label="关系图">
                {satellites.map((node, index) => (
                  <line
                    key={`edge-${index}`}
                    className="graph-edge"
                    x1="360"
                    y1="224"
                    x2={node.x}
                    y2={node.y}
                  />
                ))}
                <g className="graph-node">
                  <circle className="node-core" cx="360" cy="224" r="42" />
                  <text x="360" y="221">我</text>
                  <text className="sub" x="360" y="238">分身</text>
                </g>
                {satellites.map((node, index) => (
                  <g className="graph-node" key={`node-${index}`}>
                    <circle className="node-bg sage" cx={node.x} cy={node.y} r="30" />
                    <text x={node.x} y={node.y - 2}>{node.label}</text>
                  </g>
                ))}
              </svg>
            )}
          </div>
          <div className="graph-legend">
            <span className="legend-item"><span className="legend-line" />人的关系</span>
            <span className="legend-item"><span className="legend-line sage" />项目协作</span>
            <span className="legend-item">节点详情将在 v0.2 展开</span>
          </div>
        </section>

        <section className="panel stagger-in">
          <div className="panel-header">
            <div>
              <h2>记忆收件箱</h2>
              <p>只确认关键变化</p>
            </div>
            <span className="badge neutral">{preview ? '3 条示例' : '0 条候选'}</span>
          </div>
          {!preview ? (
            <div className="empty-state">
              <p>候选记忆会出现在这里：负责人变更、沟通风格变化、固定会议等。每条都附带依据，你确认后才写入长期记忆。</p>
              <button className="button small" type="button" onClick={() => setPreview(true)}>
                预览样式
              </button>
            </div>
          ) : (
            <div className="inbox-list">
              {SAMPLE_MEMORIES.map((item) => (
                <article className="inbox-card" key={item.title}>
                  <div className="inbox-top">
                    <div className="inbox-title">{item.title}</div>
                    <span className={`badge ${item.badge}`}>{item.badgeLabel}</span>
                  </div>
                  <div className="inbox-copy">{item.copy}</div>
                  <div className="inbox-evidence">{item.evidence}</div>
                  <div className="inbox-actions">
                    <button className="button small primary" type="button" onClick={() => toast('这是示例，不会写入记忆。')}>确认</button>
                    <button className="button small" type="button" onClick={() => setPreview(false)}>收起预览</button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
