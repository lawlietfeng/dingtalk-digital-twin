import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, TwinApi, stateToFilter } from './api';
import type { TaskState } from './types';

const fetchMock = vi.fn<typeof fetch>();

function envelope(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ ok: true, data, request_id: 'test' }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function requestedUrl(call = 0): string {
  return String(fetchMock.mock.calls[call]?.[0]);
}

describe('TwinApi', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('规范化 base URL 并发送安装令牌', async () => {
    fetchMock.mockResolvedValue(envelope({ service: 'running' }));
    const api = new TwinApi('http://127.0.0.1:38080///', 'secret-token');

    await expect(api.status()).resolves.toEqual({ service: 'running' });

    expect(api.baseUrl).toBe('http://127.0.0.1:38080');
    expect(requestedUrl(0)).toBe('http://127.0.0.1:38080/api/v1/status');
    const init = fetchMock.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer secret-token');
  });

  it('写入请求自动添加 JSON Content-Type 并保留请求体', async () => {
    fetchMock.mockResolvedValue(envelope({ task_id: 'task-1' }));
    const api = new TwinApi('http://127.0.0.1:38080', 'token');

    await api.createTask({ title: '标题', objective: '目标' });

    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({ title: '标题', objective: '目标' });
  });

  it('初始化人设时发送会话范围和个人偏好', async () => {
    fetchMock.mockResolvedValue(envelope({ status: 'started' }));
    const api = new TwinApi('http://127.0.0.1:38080', 'token');

    await api.startPersonaBootstrap({
      conversation_limit: 37,
      message_limit: 64,
      personal_preferences: '先给结论',
    });

    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      conversation_limit: 37,
      message_limit: 64,
      personal_preferences: '先给结论',
    });
  });

  it('把服务端错误转换为 ApiError', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      ok: false,
      error: { code: 'FORBIDDEN', message: '不允许', retryable: false },
      request_id: 'test',
    }), { status: 403, headers: { 'Content-Type': 'application/json' } }));
    const api = new TwinApi('http://127.0.0.1:38080', 'token');

    await expect(api.status()).rejects.toMatchObject({
      name: 'ApiError',
      status: 403,
      code: 'FORBIDDEN',
      message: '不允许',
      retryable: false,
    });
  });

  it('非 JSON 错误响应使用通用 HTTP 错误', async () => {
    fetchMock.mockResolvedValue(new Response('bad gateway', { status: 502 }));
    const api = new TwinApi('http://127.0.0.1:38080', 'token');

    const error = await api.status().catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 502, code: 'HTTP_ERROR' });
  });

  it('网络异常转换为 NETWORK_ERROR', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    const api = new TwinApi('http://127.0.0.1:38080', 'token');

    await expect(api.status()).rejects.toMatchObject({
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'offline',
    });
  });

  it('构造带令牌的 WebSocket 地址', () => {
    const api = new TwinApi('https://localhost:38080/', 'a b');
    expect(api.eventsUrl()).toBe('wss://localhost:38080/api/v1/events?token=a+b');
  });

  it('任务消息分页参数会正确编码', async () => {
    fetchMock.mockResolvedValue(envelope({ messages: [], has_more: false }));
    const api = new TwinApi('http://127.0.0.1:38080', 'token');

    await api.taskMessages('task/a b', 50, 'page/+=');

    expect(requestedUrl()).toBe(
      'http://127.0.0.1:38080/api/v1/tasks/task/a b/messages?limit=50&page_token=page%2F%2B%3D',
    );
  });

  it('任务状态筛选保持状态值', () => {
    const states: TaskState[] = ['proposed', 'awaiting_owner', 'completed'];
    expect(states.map(stateToFilter)).toEqual(states);
  });
});
