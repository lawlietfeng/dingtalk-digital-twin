import { externalLink, mediaLink } from '../lib/desktop';
import { useConfirm } from '../hooks/useConfirm';
import { useEffect, useState } from 'react';
import { CalendarDays, Download, Link2, ListTodo, RefreshCw, RotateCcw, Server, Upload } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { TwinApi } from '../lib/api';
import type { CalendarEvent, DwsUpgradeResult, DwsVersionInfo, ProfileSummary, TodoTask } from '../lib/types';
import { useToast } from '../hooks/toastContext';

const DOWNLOADS_KEY = 'lawliet-tool-downloads';
const IS_TAURI = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

interface DownloadItem {
  node: string;
  filename: string;
  at: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function extractDocText(result: unknown): string {
  const root = asRecord(result);
  const data = asRecord(root.data ?? root);
  for (const key of ['content', 'markdown', 'text']) {
    if (typeof data[key] === 'string') return data[key] as string;
  }
  const nested = asRecord(data.data);
  for (const key of ['content', 'markdown']) {
    if (typeof nested[key] === 'string') return nested[key] as string;
  }
  return '';
}

function findDisplayName(value: unknown, depth = 0): string {
  if (!value || depth > 3) return '';
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findDisplayName(item, depth + 1);
      if (found) return found;
    }
    return '';
  }
  if (typeof value !== 'object') return '';
  const record = value as Record<string, unknown>;
  for (const key of ['title', 'name', 'fileName', 'docName']) {
    if (typeof record[key] === 'string' && record[key].trim()) {
      return record[key] as string;
    }
  }
  for (const key of ['data', 'result']) {
    const found = findDisplayName(record[key], depth + 1);
    if (found) return found;
  }
  return '';
}

function extractFiles(result: unknown): Array<Record<string, unknown>> {
  const data = asRecord(asRecord(result).data);
  return Array.isArray(data.files) ? (data.files as Array<Record<string, unknown>>) : [];
}

function extractEvents(result: unknown): CalendarEvent[] {
  const data = asRecord(asRecord(result).data);
  return Array.isArray(data.events) ? (data.events as CalendarEvent[]) : [];
}

function extractTodos(result: unknown): TodoTask[] {
  const data = asRecord(asRecord(result).data);
  return Array.isArray(data.tasks) ? (data.tasks as TodoTask[]) : [];
}

function toIso(value: string): string | undefined {
  if (!value.trim()) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function loadDownloads(): DownloadItem[] {
  try {
    const raw = window.localStorage.getItem(DOWNLOADS_KEY);
    const parsed = raw ? (JSON.parse(raw) as DownloadItem[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function Tools({ api }: { api: TwinApi }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [node, setNode] = useState('');
  const [filename, setFilename] = useState('');
  const [parsing, setParsing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [parsed, setParsed] = useState<unknown>(null);
  const [probe, setProbe] = useState<{ ok: boolean; message: string } | null>(null);
  const [downloads, setDownloads] = useState<DownloadItem[]>(loadDownloads);
  const [dwsVersion, setDwsVersion] = useState<DwsVersionInfo | null>(null);
  const [dwsBusy, setDwsBusy] = useState(false);
  const [dwsError, setDwsError] = useState<string | null>(null);
  const [dwsResult, setDwsResult] = useState<DwsUpgradeResult | null>(null);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  const [todos, setTodos] = useState<TodoTask[]>([]);
  const [calendarBusy, setCalendarBusy] = useState(false);
  const [todoBusy, setTodoBusy] = useState(false);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [todoError, setTodoError] = useState<string | null>(null);
  const [selfUserId, setSelfUserId] = useState('');
  const [calendarForm, setCalendarForm] = useState({ title: '', start: '', end: '' });
  const [todoForm, setTodoForm] = useState({ title: '', due: '', priority: 20, executor: '' });

  useEffect(() => {
    window.localStorage.setItem(DOWNLOADS_KEY, JSON.stringify(downloads.slice(0, 30)));
  }, [downloads]);

  useEffect(() => {
    if (IS_TAURI) void checkDws();
    void loadCalendar();
    void loadTodos();
    if (IS_TAURI) {
      void invoke<ProfileSummary[]>('profiles_list').then((list) => {
        const active = list.find((profile) => profile.active) || list.find((profile) => profile.status === 'active');
        if (active?.userId) {
          setSelfUserId(active.userId);
          setTodoForm((prev) => ({ ...prev, executor: prev.executor || active.userId }));
        }
      }).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const docText = extractDocText(parsed);

  async function parseLink() {
    const value = node.trim();
    if (!value || parsing) return;
    setParsing(true);
    try {
      const result = await api.toolDoc(value);
      setParsed(result);
      const name = findDisplayName(result);
      if (name && !filename.trim()) setFilename(name);
      toast('链接已解析。');
    } catch (error) {
      setParsed(null);
      toast(error instanceof Error ? error.message : '解析失败，可把钉盘文件 ID 直接填入后下载');
    } finally {
      setParsing(false);
    }
  }

  async function download() {
    const value = node.trim();
    const name = filename.trim();
    if (!value || !name || downloading) return;
    setDownloading(true);
    try {
      await api.toolDownloadDrive({ node: value, filename: name });
      setDownloads((prev) => [
        { node: value, filename: name, at: new Date().toISOString() },
        ...prev.filter((item) => item.filename !== name),
      ]);
      toast(`已下载到本地缓存：${name}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : '下载失败');
    } finally {
      setDownloading(false);
    }
  }

  async function loadCalendar() {
    setCalendarBusy(true);
    setCalendarError(null);
    try {
      const result = await api.calendarToday();
      setCalendarEvents(extractEvents(result));
    } catch (error) {
      setCalendarError(error instanceof Error ? error.message : String(error));
    } finally {
      setCalendarBusy(false);
    }
  }

  async function loadTodos() {
    setTodoBusy(true);
    setTodoError(null);
    try {
      const result = await api.todoRelated();
      setTodos(extractTodos(result));
    } catch (error) {
      setTodoError(error instanceof Error ? error.message : String(error));
    } finally {
      setTodoBusy(false);
    }
  }

  async function createCalendar() {
    if (!calendarForm.title.trim() || !calendarForm.start || !calendarForm.end) {
      toast('请填写日程标题、开始时间和结束时间。');
      return;
    }
    const start = toIso(calendarForm.start);
    const end = toIso(calendarForm.end);
    if (!start || !end) {
      toast('时间格式无效。');
      return;
    }
    if (!await confirm(`创建日程「${calendarForm.title}」？`)) return;
    try {
      await api.calendarCreate({ title: calendarForm.title.trim(), start, end });
      setCalendarForm({ title: '', start: '', end: '' });
      toast('日程已创建。');
      await loadCalendar();
    } catch (error) {
      toast(error instanceof Error ? error.message : '创建日程失败');
    }
  }

  async function cancelCalendar(event: CalendarEvent) {
    if (!event.eventId) return;
    if (!await confirm(`取消日程「${event.title || event.eventId}」？`)) return;
    try {
      await api.calendarCancel({ event_id: event.eventId });
      toast('日程已取消。');
      await loadCalendar();
    } catch (error) {
      toast(error instanceof Error ? error.message : '取消日程失败');
    }
  }

  async function createTodo() {
    const executor = todoForm.executor.trim() || selfUserId;
    if (!todoForm.title.trim() || !executor) {
      toast('请填写待办标题和执行人 userId。');
      return;
    }
    if (!await confirm(`创建待办「${todoForm.title}」？`)) return;
    try {
      await api.todoCreate({
        title: todoForm.title.trim(),
        executors: [executor],
        due: toIso(todoForm.due),
        priority: todoForm.priority,
      });
      setTodoForm({ ...todoForm, title: '', due: '' });
      toast('待办已创建。');
      await loadTodos();
    } catch (error) {
      toast(error instanceof Error ? error.message : '创建待办失败');
    }
  }

  async function completeTodo(task: TodoTask) {
    if (!task.taskId) return;
    if (!await confirm(`完成待办「${task.title || task.taskId}」？`)) return;
    try {
      await api.todoComplete({ task_id: task.taskId });
      toast('待办已完成。');
      await loadTodos();
    } catch (error) {
      toast(error instanceof Error ? error.message : '完成待办失败');
    }
  }

  async function deleteTodo(task: TodoTask) {
    if (!task.taskId) return;
    if (!await confirm(`删除待办「${task.title || task.taskId}」？该操作不可撤销。`)) return;
    try {
      await api.todoDelete({ task_id: task.taskId });
      toast('待办已删除。');
      await loadTodos();
    } catch (error) {
      toast(error instanceof Error ? error.message : '删除待办失败');
    }
  }

  async function checkDws(showToast = false) {
    if (!IS_TAURI) return;
    setDwsBusy(true);
    setDwsError(null);
    try {
      const info = await invoke<DwsVersionInfo>('dws_version_info');
      setDwsVersion(info);
      if (showToast && info.checkedAt && !info.updateAvailable) toast('DWS 已是最新版本。');
    } catch (error) {
      setDwsError(error instanceof Error ? error.message : String(error));
    } finally {
      setDwsBusy(false);
    }
  }

  async function installDws() {
    if (!IS_TAURI || dwsBusy) return;
    setDwsBusy(true);
    setDwsError(null);
    try {
      const version = await invoke<string>('dws_install');
      toast(`DWS ${version} 已下载并安装。`);
      await checkDws();
    } catch (error) {
      setDwsError(error instanceof Error ? error.message : String(error));
    } finally {
      setDwsBusy(false);
    }
  }

  async function upgradeDws() {
    if (!IS_TAURI || dwsBusy) return;
    try {
      const tasks = await api.tasks();
      if (tasks.some((task) => task.state === 'running' || task.state === 'queued')) {
        toast('有运行中或排队任务，请先等待或取消后再升级。');
        return;
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : '无法检查任务状态');
      return;
    }
    if (!await confirm(`升级 DWS 会短暂停止本地服务。${dwsVersion?.maintenanceHint ?? ''}。继续升级？`)) return;
    setDwsBusy(true);
    setDwsError(null);
    setDwsResult(null);
    try {
      const result = await invoke<DwsUpgradeResult>('dws_upgrade');
      setDwsResult(result);
      toast(result.smokeFailures.length ? 'DWS 已升级，但烟测有异常，请检查。' : 'DWS 升级完成。');
      await checkDws();
    } catch (error) {
      setDwsError(error instanceof Error ? error.message : String(error));
    } finally {
      setDwsBusy(false);
    }
  }

  async function rollbackDws() {
    if (!IS_TAURI || dwsBusy) return;
    if (!await confirm('确认回滚到上一版 DWS？本地服务会短暂重启。')) return;
    setDwsBusy(true);
    setDwsError(null);
    try {
      const message = await invoke<string>('dws_rollback');
      toast(message);
      await checkDws();
    } catch (error) {
      setDwsError(error instanceof Error ? error.message : String(error));
    } finally {
      setDwsBusy(false);
    }
  }

  async function testDrive() {
    try {
      const result = await api.toolDrive(5);
      const files = extractFiles(result);
      setProbe({ ok: true, message: `钉盘连接正常，读取到 ${files.length} 个文件。` });
    } catch (error) {
      setProbe({
        ok: false,
        message: error instanceof Error ? error.message : '钉盘连接失败',
      });
    }
  }

  function removeDownload(filename: string) {
    setDownloads((prev) => prev.filter((item) => item.filename !== filename));
  }

  return (
    <div className="tools-grid stagger-in">
      <section className="panel runtime-panel">
        <div className="panel-header">
          <div className="panel-title">
            <Server size={15} strokeWidth={1.8} />
            <h2>运行环境</h2>
          </div>
          <span className={`badge ${!dwsVersion?.installed ? 'neutral' : dwsVersion.updateAvailable ? 'blue' : 'sage'}`}>
            {!dwsVersion ? '未检查' : !dwsVersion.installed ? '未安装' : dwsVersion.updateAvailable ? '有更新' : '已安装'}
          </span>
        </div>
        {!IS_TAURI ? (
          <div className="empty-state compact">浏览器模式不能升级 DWS，请在桌面端操作。</div>
        ) : (
          <>
            <div className="runtime-grid">
              <div className="runtime-fact"><span>当前版本</span><strong>{dwsVersion?.current || '—'}</strong></div>
              <div className="runtime-fact"><span>最新版本</span><strong>{dwsVersion?.latest || '—'}</strong></div>
              <div className="runtime-fact"><span>上次检查</span><strong>{dwsVersion?.checkedAt ? new Date(dwsVersion.checkedAt).toLocaleString() : '—'}</strong></div>
            </div>
            {dwsVersion?.message ? <div className="runtime-message">{dwsVersion.message}</div> : null}
            {dwsVersion?.maintenanceHint ? <div className="runtime-message">{dwsVersion.maintenanceHint}</div> : null}
            {dwsError ? <div className="connect-error">{dwsError}</div> : null}
            <div className="runtime-actions">
              {dwsVersion?.installed === false ? (
                <button className="button small primary" type="button" onClick={() => void installDws()} disabled={dwsBusy}>
                  {dwsBusy ? '下载并安装中…' : '下载并安装 DWS'}
                </button>
              ) : null}
              <button className="button small" type="button" onClick={() => void checkDws(true)} disabled={dwsBusy}>
                {dwsBusy ? '检查中…' : '检查更新'}
              </button>
              {dwsVersion?.installed ? (
                <>
                  <button className="button small primary" type="button" onClick={() => void upgradeDws()} disabled={dwsBusy || !dwsVersion.updateAvailable || !dwsVersion.upgradeSupported}>
                    升级 DWS
                  </button>
                  <button className="button small ghost" type="button" onClick={() => void rollbackDws()} disabled={dwsBusy || !dwsVersion.rollbackAvailable}>
                    <RotateCcw size={12} strokeWidth={1.8} />
                    回滚上一版
                  </button>
                </>
              ) : null}
            </div>
            {dwsResult ? (
              <div className="runtime-result">
                <div>升级完成：{dwsResult.oldVersion} → {dwsResult.newVersion}</div>
                <div>备份：{dwsResult.backupPath || '未记录'}</div>
                {dwsResult.smokeFailures.length ? (
                  <div className="runtime-warning">烟测异常：{dwsResult.smokeFailures.join('；')}</div>
                ) : (
                  <div className="runtime-ok">只读烟测全部通过。</div>
                )}
              </div>
            ) : null}
          </>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <div className="panel-title">
            <CalendarDays size={15} strokeWidth={1.8} />
            <h2>今日日程</h2>
          </div>
          <button className="button small" type="button" onClick={() => void loadCalendar()} disabled={calendarBusy}>
            {calendarBusy ? '读取中…' : '刷新'}
          </button>
        </div>
        {calendarError ? <div className="connect-error">{calendarError}</div> : null}
        <div className="tool-list">
          {calendarBusy ? (
            <div className="empty-state compact">读取日程…</div>
          ) : calendarEvents.length === 0 ? (
            <div className="empty-state compact">今天没有日程。</div>
          ) : (
            calendarEvents.map((event, index) => (
              <div className="tool-row" key={event.eventId || `${event.title}-${index}`}>
                <span className="tool-row-main">
                  <span className="tool-row-name">{event.title || '未命名日程'}</span>
                  <span className="tool-row-meta">{event.start || '—'} → {event.end || '—'}</span>
                </span>
                <span className="tool-row-meta">
                  <button className="link-button danger" type="button" onClick={() => void cancelCalendar(event)}>
                    取消
                  </button>
                </span>
              </div>
            ))
          )}
        </div>
        <div className="mini-form">
          <label className="field-label">标题<input className="field-input" value={calendarForm.title} onChange={(event) => setCalendarForm({ ...calendarForm, title: event.target.value })} /></label>
          <label className="field-label">开始<input className="field-input" type="datetime-local" value={calendarForm.start} onChange={(event) => setCalendarForm({ ...calendarForm, start: event.target.value })} /></label>
          <label className="field-label">结束<input className="field-input" type="datetime-local" value={calendarForm.end} onChange={(event) => setCalendarForm({ ...calendarForm, end: event.target.value })} /></label>
          <button className="button small primary" type="button" onClick={() => void createCalendar()}>创建日程</button>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div className="panel-title">
            <ListTodo size={15} strokeWidth={1.8} />
            <h2>相关待办</h2>
          </div>
          <button className="button small" type="button" onClick={() => void loadTodos()} disabled={todoBusy}>
            {todoBusy ? '读取中…' : '刷新'}
          </button>
        </div>
        {todoError ? <div className="connect-error">{todoError}</div> : null}
        <div className="tool-list">
          {todoBusy ? (
            <div className="empty-state compact">读取待办…</div>
          ) : todos.length === 0 ? (
            <div className="empty-state compact">没有相关待办。</div>
          ) : (
            todos.map((task, index) => (
              <div className="tool-row" key={task.taskId || `${task.title}-${index}`}>
                <span className="tool-row-main">
                  <span className="tool-row-name">{task.title || '未命名待办'}</span>
                  <span className="tool-row-meta">
                    {task.planFinishDate ? new Date(task.planFinishDate).toLocaleString() : '无截止时间'}
                    {task.priority ? ` · 优先级 ${task.priority}` : ''}
                  </span>
                </span>
                <span className="tool-row-meta">
                  <button className="link-button" type="button" onClick={() => void completeTodo(task)}>完成</button>
                  <button className="link-button danger" type="button" onClick={() => void deleteTodo(task)}>删除</button>
                </span>
              </div>
            ))
          )}
        </div>
        <div className="mini-form">
          <label className="field-label">标题<input className="field-input" value={todoForm.title} onChange={(event) => setTodoForm({ ...todoForm, title: event.target.value })} /></label>
          <label className="field-label">截止时间<input className="field-input" type="datetime-local" value={todoForm.due} onChange={(event) => setTodoForm({ ...todoForm, due: event.target.value })} /></label>
          <label className="field-label">优先级<select className="field-select" value={todoForm.priority} onChange={(event) => setTodoForm({ ...todoForm, priority: Number(event.target.value) })}><option value={10}>低</option><option value={20}>普通</option><option value={30}>较高</option><option value={40}>紧急</option></select></label>
          <label className="field-label">执行人 userId<input className="field-input" value={todoForm.executor || selfUserId} onChange={(event) => setTodoForm({ ...todoForm, executor: event.target.value })} placeholder="默认当前账号" /></label>
          <button className="button small primary" type="button" onClick={() => void createTodo()}>创建待办</button>
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div className="panel-title">
            <Link2 size={15} strokeWidth={1.8} />
            <h2>链接解析与下载</h2>
          </div>
          <span className="badge neutral"><Upload size={11} strokeWidth={1.8} />写入由 Agent 执行</span>
        </div>
        <label className="field-label">
          文档或钉盘链接
          <input
            className="field-input"
            value={node}
            placeholder="粘贴链接或文件 ID"
            onChange={(event) => setNode(event.target.value)}
          />
        </label>
        <label className="field-label">
          保存文件名
          <input
            className="field-input"
            value={filename}
            placeholder="解析成功后会自动填入，可手动修改"
            onChange={(event) => setFilename(event.target.value)}
          />
        </label>
        <div className="tool-input-row tool-actions">
          <button className="button" type="button" onClick={parseLink} disabled={parsing || !node.trim()}>
            <RefreshCw className={parsing ? 'spin' : undefined} size={13} strokeWidth={1.8} />
            {parsing ? '解析中…' : '解析'}
          </button>
          <button
            className="button primary"
            type="button"
            onClick={download}
            disabled={downloading || !node.trim() || !filename.trim()}
          >
            <Download size={13} strokeWidth={1.8} />
            {downloading ? '下载中…' : '下载到本地'}
          </button>
        </div>
        {parsed ? (
          docText ? (
            <div className="markdown-body tool-result">
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
                a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer" onClick={(event) => externalLink(event, toast)}>{children}</a>,
              }}>{docText}</ReactMarkdown>
            </div>
          ) : (
            <pre className="tool-json tool-result">{JSON.stringify(parsed, null, 2)}</pre>
          )
        ) : (
          <div className="empty-state"><Download size={17} strokeWidth={1.7} />解析结果将显示在这里</div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <div className="panel-title">
            <Download size={15} strokeWidth={1.8} />
            <h2>最近下载</h2>
          </div>
          <span className="badge neutral">{downloads.length} 个</span>
        </div>
        <div className="tool-list">
          {downloads.length === 0 ? (
            <div className="empty-state"><Download size={17} strokeWidth={1.7} />暂无下载记录</div>
          ) : (
            downloads.map((item) => (
              <div className="tool-row" key={`${item.filename}-${item.at}`}>
                <span className="tool-row-name">{item.filename}</span>
                <span className="tool-row-meta">
                  <a {...mediaLink(api, item.filename, toast)}>
                    打开
                  </a>
                  <button className="link-button" type="button" onClick={() => removeDownload(item.filename)}>
                    移除
                  </button>
                </span>
              </div>
            ))
          )}
        </div>
        <div className="tool-connect">
          <button className="button small" type="button" onClick={testDrive}>
            测试钉盘连接
          </button>
          {probe ? (
            <span className={probe.ok ? 'tool-connect-ok' : 'tool-connect-error'}>{probe.message}</span>
          ) : null}
        </div>
      </section>
    </div>
  );
}
