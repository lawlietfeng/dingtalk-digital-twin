import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { TwinApi } from '../lib/api';
import { useToast } from '../hooks/toastContext';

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

function extractList(result: unknown, key: 'files' | 'bases'): Array<Record<string, unknown>> {
  const data = asRecord(asRecord(result).data);
  const list = data[key];
  return Array.isArray(list) ? (list as Array<Record<string, unknown>>) : [];
}

export function Tools({ api }: { api: TwinApi }) {
  const toast = useToast();
  const [docNode, setDocNode] = useState('');
  const [docResult, setDocResult] = useState<unknown>(null);
  const [docLoading, setDocLoading] = useState(false);
  const [files, setFiles] = useState<Array<Record<string, unknown>>>([]);
  const [fileLoading, setFileLoading] = useState(false);
  const [bases, setBases] = useState<Array<Record<string, unknown>>>([]);
  const [baseLoading, setBaseLoading] = useState(false);

  async function readDoc() {
    if (!docNode.trim() || docLoading) return;
    setDocLoading(true);
    try {
      const result = await api.toolDoc(docNode.trim());
      setDocResult(result);
      toast('文档已读取。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '读取文档失败');
    } finally {
      setDocLoading(false);
    }
  }

  async function loadDrive() {
    setFileLoading(true);
    try {
      const result = await api.toolDrive(20);
      setFiles(extractList(result, 'files'));
      toast('钉盘文件已刷新。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '读取钉盘失败');
    } finally {
      setFileLoading(false);
    }
  }

  async function loadBases() {
    setBaseLoading(true);
    try {
      const result = await api.toolAitableBases();
      setBases(extractList(result, 'bases'));
      toast('AI 表格已刷新。');
    } catch (error) {
      toast(error instanceof Error ? error.message : '读取 AI 表格失败');
    } finally {
      setBaseLoading(false);
    }
  }

  const docText = extractDocText(docResult);

  return (
    <div className="tools-grid stagger-in">
      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>文档</h2>
          </div>
          <span className="badge neutral">只读</span>
        </div>
        <div className="tool-input-row">
          <input
            className="field-input"
            value={docNode}
            placeholder="粘贴文档链接或 ID"
            onChange={(event) => setDocNode(event.target.value)}
          />
          <button className="button primary" type="button" onClick={readDoc} disabled={docLoading || !docNode.trim()}>
            {docLoading ? '读取中…' : '读取'}
          </button>
        </div>
        {docResult ? (
          docText ? (
            <div className="markdown-body tool-result">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{docText}</ReactMarkdown>
            </div>
          ) : (
            <pre className="json-view">{JSON.stringify(docResult, null, 2)}</pre>
          )
        ) : (
          <div className="empty-state">粘贴文档链接后读取，内容以 Markdown 展示。</div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>钉盘</h2>
          </div>
          <button className="button small" type="button" onClick={loadDrive} disabled={fileLoading}>
            {fileLoading ? '读取中…' : '刷新'}
          </button>
        </div>
        <div className="tool-list">
          {files.length === 0 ? (
            <div className="empty-state">暂无文件，点刷新读取根目录。</div>
          ) : (
            files.map((file, index) => (
              <div className="tool-row" key={String(file.dentryUuid ?? file.id ?? index)}>
                <span className="tool-row-name">{String(file.name ?? file.fileName ?? '未命名')}</span>
                <span className="tool-row-meta">{String(file.type ?? file.category ?? '文件')}</span>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>AI 表格</h2>
          </div>
          <button className="button small" type="button" onClick={loadBases} disabled={baseLoading}>
            {baseLoading ? '读取中…' : '刷新'}
          </button>
        </div>
        <div className="tool-list">
          {bases.length === 0 ? (
            <div className="empty-state">暂未读取到 Base，点刷新。</div>
          ) : (
            bases.map((base, index) => {
              const id = String(base.baseId ?? base.id ?? '');
              return (
                <a
                  className="tool-row"
                  key={id || index}
                  href={`https://alidocs.dingtalk.com/i/nodes/${encodeURIComponent(id)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <span className="tool-row-name">{String(base.baseName ?? base.name ?? id)}</span>
                  <span className="tool-row-meta">打开</span>
                </a>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
