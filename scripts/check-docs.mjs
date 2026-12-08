import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

function read(path) {
  return readFileSync(join(root, path), 'utf8');
}

function parseRoutes() {
  const source = read('crates/twin-service/src/main.rs');
  const start = source.indexOf('fn app(');
  const nextFn = source.indexOf('\nfn ', start + 8);
  const section = source.slice(start, nextFn === -1 ? source.length : nextFn);
  const routes = [];
  let cursor = 0;
  while (true) {
    const match = /\.route\(\s*"([^"]+)"/.exec(section.slice(cursor));
    if (!match) break;
    const routeStart = cursor + match.index;
    const open = section.indexOf('(', routeStart);
    let depth = 0;
    let inString = false;
    let escaped = false;
    let index = open;
    for (; index < section.length; index += 1) {
      const char = section[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
      } else if (char === '"') {
        inString = true;
      } else if (char === '(') {
        depth += 1;
      } else if (char === ')') {
        depth -= 1;
        if (depth === 0) {
          index += 1;
          break;
        }
      }
    }
    const statement = section.slice(routeStart, index);
    const methods = ['get', 'post', 'put', 'delete', 'patch']
      .filter((method) => new RegExp(`(?:axum::routing::)?\\b${method}\\s*\\(`).test(statement))
      .map((method) => method.toUpperCase());
    routes.push({ path: match[1], methods });
    cursor = index;
  }
  return routes;
}

function checkLocalLinks(path) {
  const content = read(path);
  const directory = dirname(join(root, path));
  const linkPattern = /\[[^\]]*\]\(([^)]+)\)/g;
  for (const match of content.matchAll(linkPattern)) {
    const target = match[1].trim();
    if (!target || target.startsWith('#') || /^[a-z]+:/i.test(target)) continue;
    const filePart = decodeURIComponent(target.split('#')[0]);
    const resolved = normalize(join(directory, filePart));
    if (!existsSync(resolved)) {
      failures.push(`${path}: broken link ${target}`);
    }
  }
}

const docs = [
  'README.md',
  'DEVELOPMENT.md',
  'docs/README.md',
  'docs/01-project-structure.md',
  'docs/02-user-journey.md',
  'docs/03-scope-and-decisions.md',
  'docs/04-core-memory-queries.md',
  'docs/05-development-blockers.md',
  'docs/06-implementation-plan.md',
  'docs/07-task-board.md',
  'docs/08-relationship-model.md',
  'docs/09-graph-visual-design.md',
  'docs/10-mac-handoff.md',
  'docs/11-final-product-spec.md',
  'docs/HANDOFF.md',
  'docs/architecture/README.md',
  'docs/architecture/00-system-overview.md',
  'docs/contracts/01-local-api.md',
  'docs/contracts/02-codex-adapter.md',
  'docs/contracts/03-tool-gateway.md',
  'docs/contracts/04-task-deliverable.md',
  'docs/contracts/05-memory-graph.md',
  'docs/contracts/06-risk-policy.md',
  'docs/contracts/07-theme-json.md',
  'docs/contracts/08-frontend-ui-constraints.md',
  'docs/contracts/09-storage.md',
  'docs/contracts/10-auto-reply.md',
  'docs/contracts/11-task-and-tools.md',
  'docs/security/threat-model.md',
  'docs/security/agent-isolation-options.md',
  'docs/qa/q1-q10.md',
  'docs/qa/prompt-injection.md',
  'docs/qa/v1-acceptance.md',
  'docs/ui-refresh-research.md',
  'docs/archive/2026-11-30-handoff-full.md',
  'docs/archive/2026-12-01-storage-acceptance.md',
  'docs/archive/2026-11-27-relationship-graph-record.md',
  'docs/archive/2026-12-08-product-ia-v2-record.md',
  'docs/archive/2026-12-08-ui-v2-handoff.md',
];

const currentDocs = docs.filter((path) => !path.includes('/archive/') && path !== 'docs/ui-refresh-research.md' && path !== 'docs/03-scope-and-decisions.md' && path !== 'docs/security/agent-isolation-options.md');

const stalePatterns = [
  ['45 项', '旧自动验证数量'],
  ['31 个 Rust 测试', '旧 Rust 测试数量'],
  ['约 7600 行', '旧 main.rs 行数'],
  ['尚未持久化', '已完成能力被写成未实现'],
  ['当前客户端代码期待的是', '旧 WebSocket 字段问题'],
  ['字段不一致，导致实时事件被忽略', '旧 WebSocket 字段问题'],
  ['v0.2 计划把账号数据', '已完成账号隔离'],
  ['D:\\lawliet', '旧 Windows 绝对路径'],
  ['主人 / Agent 令牌拆分、统一回读', '已完成令牌拆分'],
  ['换机备份外部验证', '已完成换机恢复验收'],
];

for (const path of docs) {
  if (!existsSync(join(root, path))) {
    failures.push(`${path}: missing`);
    continue;
  }
  checkLocalLinks(path);
}

for (const path of currentDocs) {
  const content = read(path);
  if (!/状态[:：]/.test(content)) {
    failures.push(`${path}: missing status header`);
  }
  if (!/最后核对[:：]/.test(content)) {
    failures.push(`${path}: missing last-verified date`);
  }
  for (const [pattern, reason] of stalePatterns) {
    if (content.includes(pattern)) {
      failures.push(`${path}: stale text "${pattern}" (${reason})`);
    }
  }
}

const apiDoc = read('docs/contracts/01-local-api.md');
const apiLines = apiDoc.split('\n');
for (const route of parseRoutes()) {
  const line = apiLines.find((item) => item.includes(`\`${route.path}\``) && route.methods.some((method) => item.includes(method)));
  if (!line) {
    failures.push(`docs/contracts/01-local-api.md: missing route ${route.path}`);
    continue;
  }
  for (const method of route.methods) {
    if (!line.includes(method)) {
      failures.push(`docs/contracts/01-local-api.md: missing ${method} for ${route.path}`);
    }
  }
}

for (const [path, expected] of [
  ['docs/README.md', ['144 项', '122 项', '80 项']],
  ['docs/HANDOFF.md', ['144 项', '122 项', '80 项']],
]) {
  const content = read(path);
  for (const value of expected) {
    if (!content.includes(value)) failures.push(`${path}: missing current fact ${value}`);
  }
}

if (failures.length) {
  console.error(`文档检查失败：${failures.length} 项`);
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(`文档检查通过：${docs.length} 份文档，${parseRoutes().length} 条 API 路由`);
