import { beforeEach, describe, expect, it, vi } from 'vitest';
import { animate, stagger } from 'animejs';
import { animateCounts, modalIn, reduceMotion, revealPage, toastIn, toastOut } from './motion';

vi.mock('animejs', () => ({
  animate: vi.fn(),
  stagger: vi.fn(() => []),
}));

const animateMock = vi.mocked(animate);
const staggerMock = vi.mocked(stagger);

function mockReducedMotion(reduced: boolean) {
  vi.stubGlobal('matchMedia', vi.fn(() => ({
    matches: reduced,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
}

describe('motion helpers', () => {
  beforeEach(() => {
    animateMock.mockClear();
    staggerMock.mockClear();
    mockReducedMotion(false);
  });

  it('读取减少动效偏好', () => {
    expect(reduceMotion()).toBe(false);
    mockReducedMotion(true);
    expect(reduceMotion()).toBe(true);
  });

  it('减少动效时直接显示页面元素和进度条', () => {
    mockReducedMotion(true);
    const root = document.createElement('div');
    root.innerHTML = '<div class="stagger-in"></div><div class="meter-fill" data-progress="72"></div>';
    const item = root.querySelector<HTMLElement>('.stagger-in')!;
    const meter = root.querySelector<HTMLElement>('.meter-fill')!;

    revealPage(root);

    expect(item.style.opacity).toBe('1');
    expect(item.style.transform).toBe('none');
    expect(meter.style.width).toBe('72%');
    expect(animateMock).not.toHaveBeenCalled();
  });

  it('减少动效时直接写入计数', () => {
    mockReducedMotion(true);
    const root = document.createElement('div');
    root.innerHTML = '<span data-count="128"></span>';
    const count = root.querySelector<HTMLElement>('[data-count]')!;

    animateCounts(root);

    expect(count.textContent).toBe('128');
  });

  it('普通模式调用动画和错峰参数', () => {
    const root = document.createElement('div');
    root.innerHTML = '<div class="stagger-in"></div>';
    revealPage(root);

    expect(animateMock).toHaveBeenCalled();
    expect(staggerMock).toHaveBeenCalledWith(24);
  });

  it('减少动效时 Toast 直接切换可见性', () => {
    mockReducedMotion(true);
    const node = document.createElement('div');
    toastIn(node);
    expect(node.style.opacity).toBe('1');
    expect(node.style.transform).toBe('none');
    toastOut(node);
    expect(node.style.opacity).toBe('0');
  });

  it('弹窗在减少动效时不启动动画', () => {
    mockReducedMotion(true);
    const backdrop = document.createElement('div');
    modalIn(backdrop);
    expect(animateMock).not.toHaveBeenCalled();
  });
});
