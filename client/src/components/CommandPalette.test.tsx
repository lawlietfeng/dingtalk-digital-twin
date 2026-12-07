import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CommandPalette } from './CommandPalette';

function renderPalette(overrides: Partial<React.ComponentProps<typeof CommandPalette>> = {}) {
  const props: React.ComponentProps<typeof CommandPalette> = {
    onClose: vi.fn(),
    onNavigate: vi.fn(),
    theme: 'light',
    onToggleTheme: vi.fn(),
    paused: false,
    onTogglePause: vi.fn(),
    ...overrides,
  };
  render(<CommandPalette {...props} />);
  return props;
}

describe('CommandPalette', () => {
  it('展示页面和操作命令', () => {
    renderPalette();
    expect(screen.getByRole('option', { name: /收件箱/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /^分身/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /暂停分身/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /切换到深色主题/ })).toBeInTheDocument();
  });

  it('搜索后回车执行匹配命令', () => {
    const props = renderPalette();
    const input = screen.getByRole('textbox', { name: '搜索页面或操作' });

    fireEvent.change(input, { target: { value: '任务' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(props.onNavigate).toHaveBeenCalledWith('tasks');
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it('方向键移动选中项并回车执行', () => {
    const props = renderPalette();
    const input = screen.getByRole('textbox', { name: '搜索页面或操作' });

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(props.onNavigate).toHaveBeenCalledWith('tasks');
  });

  it('Escape 关闭面板', () => {
    const props = renderPalette();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it('点击遮罩关闭，点击面板不关闭', () => {
    const props = renderPalette();
    const dialog = screen.getByRole('dialog');
    fireEvent.mouseDown(dialog);
    expect(props.onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(dialog.parentElement!);
    expect(props.onClose).toHaveBeenCalledOnce();
  });

  it('暂停状态显示恢复命令', () => {
    renderPalette({ paused: true, theme: 'dark' });
    expect(screen.getByRole('option', { name: /恢复分身/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /切换到浅色主题/ })).toBeInTheDocument();
  });

  it('无匹配项显示空态', () => {
    renderPalette();
    fireEvent.change(screen.getByRole('textbox', { name: '搜索页面或操作' }), {
      target: { value: '不存在的命令' },
    });
    expect(screen.getByText('没有匹配的命令')).toBeInTheDocument();
  });
});
