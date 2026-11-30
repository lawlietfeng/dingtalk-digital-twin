import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { commandShortcut, externalLink, mediaLink, pageShortcut, saveJson } from './desktop';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);

function setTauri(enabled: boolean) {
  if (enabled) Reflect.set(window, '__TAURI_INTERNALS__', {});
  else Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
}

describe('desktop helpers', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    setTauri(false);
  });

  afterEach(() => {
    vi.useRealTimers();
    setTauri(false);
  });

  it('提供平台对应的快捷键文案', () => {
    expect(commandShortcut).toMatch(/^(Ctrl|⌘)\+K$/);
    expect(pageShortcut(4)).toMatch(/^(Alt\+|⌘)4$/);
  });

  it('桌面端通过 Tauri 保存 JSON', async () => {
    setTauri(true);
    invokeMock.mockResolvedValue('/tmp/export.json');

    await expect(saveJson('export.json', { ok: true })).resolves.toBe('/tmp/export.json');

    expect(invokeMock).toHaveBeenCalledWith('save_json', {
      filename: 'export.json',
      content: JSON.stringify({ ok: true }, null, 2),
    });
  });

  it('浏览器模式创建下载链接并释放对象 URL', async () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn(() => 'blob:test');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await expect(saveJson('backup.json', { value: 1 })).resolves.toBe('backup.json');
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1000);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:test');
  });

  it('桌面端媒体链接交给系统打开', () => {
    setTauri(true);
    const onError = vi.fn();
    const api = { mediaUrl: vi.fn(() => 'http://127.0.0.1/media.png') };
    invokeMock.mockResolvedValue(undefined);
    const props = mediaLink(api as never, 'media.png', onError);
    const anchor = document.createElement('a');
    anchor.href = props.href;
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'currentTarget', { value: anchor });

    props.onClick(event as never);

    expect(event.defaultPrevented).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith('open_cached_media', { filename: 'media.png' });
  });

  it('桌面端外部链接交给系统浏览器并回报错误', async () => {
    setTauri(true);
    invokeMock.mockRejectedValue(new Error('open failed'));
    const onError = vi.fn();
    const anchor = document.createElement('a');
    anchor.href = 'https://example.com';
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'currentTarget', { value: anchor });

    externalLink(event as never, onError);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith('Error: open failed'));

    expect(event.defaultPrevented).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith('open_web_link', { url: anchor.href });
  });

  it('浏览器模式不拦截外部链接', () => {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    externalLink(event as never, vi.fn());
    expect(event.defaultPrevented).toBe(false);
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
