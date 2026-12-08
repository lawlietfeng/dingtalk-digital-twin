import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StateView } from './StateView';

describe('StateView', () => {
  it('renders title and description', () => {
    render(<StateView kind="empty" title="暂无消息" description="新的待回复消息会出现在这里。" />);
    expect(screen.getByText('暂无消息')).toBeInTheDocument();
    expect(screen.getByText('新的待回复消息会出现在这里。')).toBeInTheDocument();
  });

  it('renders loading status and action', () => {
    render(
      <StateView
        kind="loading"
        title="正在读取"
        action={<button type="button">重试</button>}
      />,
    );
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
  });
});
