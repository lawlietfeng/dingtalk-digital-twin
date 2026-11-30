import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useTheme } from './useTheme';

describe('useTheme', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('默认使用浅色主题', () => {
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('light');
    expect(document.documentElement).not.toHaveAttribute('data-theme');
  });

  it('读取并应用已保存的深色主题', () => {
    localStorage.setItem('lawliet-theme', 'dark');
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('dark');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
  });

  it('切换主题并持久化', () => {
    const { result } = renderHook(() => useTheme());

    act(() => result.current.toggle());

    expect(result.current.theme).toBe('dark');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(localStorage.getItem('lawliet-theme')).toBe('dark');
  });

  it('忽略非法本地值', () => {
    localStorage.setItem('lawliet-theme', 'sepia');
    const { result } = renderHook(() => useTheme());
    expect(result.current.theme).toBe('light');
  });
});
