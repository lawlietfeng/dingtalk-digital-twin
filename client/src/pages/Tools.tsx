import { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { TwinApi } from '../lib/api';
import { useToast } from '../hooks/toastContext';

const DOWNLOADS_KEY = 'lawliet-tool-downloads';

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
  const toast = useToast();
  const [node, setNode] = useState('');
  const [filename, setFilename] = useState('');
  const [parsing, setParsing] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [parsed, setParsed] = useState<unknown>(null);
  const [probe, setProbe] = useState<{ ok: boolean; message: string } | null>(null);
  const [downloads, setDownloads] = useState<DownloadItem[]>(loadDownloads);

  useEffect(() => {
    window.localStorage.setItem(DOWNLOADS_KEY, JSON.stringify(downloads.slice(0, 30)));
  }, [downloads]);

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
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>链接解析与下载</h2>
          </div>
          <span className="badge neutral">Agent 负责写入与上传</span>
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
            {parsing ? '解析中…' : '解析'}
          </button>
          <button
            className="button primary"
            type="button"
            onClick={download}
            disabled={downloading || !node.trim() || !filename.trim()}
          >
            {downloading ? '下载中…' : '下载到本地'}
          </button>
        </div>
        {parsed ? (
          docText ? (
            <div className="markdown-body tool-result">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{docText}</ReactMarkdown>
            </div>
          ) : (
            <pre className="tool-json tool-result">{JSON.stringify(parsed, null, 2)}</pre>
          )
        ) : (
          <div className="empty-state">解析结果会显示在这里。文件会默认下载到本机媒体缓存目录。</div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>最近下载</h2>
          </div>
          <span className="badge neutral">{downloads.length} 个</span>
        </div>
        <div className="tool-list">
          {downloads.length === 0 ? (
            <div className="empty-state">还没有下载记录。</div>
          ) : (
            downloads.map((item) => (
              <div className="tool-row" key={`${item.filename}-${item.at}`}>
                <span className="tool-row-name">{item.filename}</span>
                <span className="tool-row-meta">
                  <a href={api.mediaUrl(item.filename)} target="_blank" rel="noreferrer">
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
