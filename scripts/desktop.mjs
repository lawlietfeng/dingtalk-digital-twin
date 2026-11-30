import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { connect } from 'node:net';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const client = join(root, 'client');
const cli = join(client, 'node_modules/@tauri-apps/cli/tauri.js');
const [mode, ...options] = process.argv.slice(2);
const isMac = process.platform === 'darwin';
const target = options[0] === '--target' && options.length === 2 ? options[1] : undefined;

if (!['dev', 'hot', 'debug', 'release'].includes(mode)
  || (options.length && (!target || !isMac || !['debug', 'release'].includes(mode)
    || !['aarch64-apple-darwin', 'x86_64-apple-darwin'].includes(target)))) {
  throw new Error('用法：desktop.mjs dev|hot|debug|release [--target <Mac 架构>]');
}

if (mode === 'hot' && !isMac) {
  if (process.platform !== 'win32') throw new Error('热更新入口适用于 Windows 和 macOS');
  const result = spawnSync('powershell', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(root, 'scripts/dev-hot.ps1'),
  ], { cwd: client, stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

const env = { ...process.env };
if (isMac) {
  const config = JSON.parse(readFileSync(join(client, 'src-tauri/tauri.macos.conf.json'), 'utf8'));
  env.MACOSX_DEPLOYMENT_TARGET = config.bundle.macOS.minimumSystemVersion;
}
const profile = mode === 'release' ? 'release' : 'debug';
const buildArgs = [join(root, 'scripts/prepare-sidecar.mjs'), profile, ...(target ? [target] : [])];
const tauriArgs = [cli, mode === 'dev' || mode === 'hot' ? 'dev' : 'build'];
if (mode === 'debug') tauriArgs.push('--debug');
if (target) tauriArgs.push('--target', target);

if (isMac && (mode === 'dev' || mode === 'hot')) {
  const occupied = await new Promise((resolve) => {
    const socket = connect(38080, '127.0.0.1');
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
  if (occupied) throw new Error('本地服务端口 38080 已被占用，请退出已运行的客户端后重试');
}

if (mode !== 'hot') {
  execFileSync(process.execPath, buildArgs, { cwd: client, env, stdio: 'inherit' });
  const result = spawnSync(process.execPath, tauriArgs, { cwd: client, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

function sourceStamp() {
  const files = [join(root, 'Cargo.toml'), join(root, 'Cargo.lock')];
  for (const entry of readdirSync(join(root, 'crates'), { recursive: true, withFileTypes: true })) {
    if (entry.isFile() && (/\.rs$/.test(entry.name) || entry.name === 'Cargo.toml')) {
      files.push(join(entry.parentPath, entry.name));
    }
  }
  return files.sort().map((file) => {
    const info = statSync(file, { throwIfNoEntry: false });
    return `${file}:${info?.mtimeMs}:${info?.size}`;
  }).join('\n');
}

let dev;
let building;
let closing = false;
let checking = false;
let stamp = sourceStamp();

function stop(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    }, 4000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    try { process.kill(-child.pid, 'SIGTERM'); } catch {}
  });
}

function rebuild() {
  const child = spawn(process.execPath, buildArgs, { cwd: client, env, stdio: 'inherit', detached: true });
  building = child;
  return new Promise((resolve) => {
    child.once('error', (error) => { console.error(error.message); resolve(false); });
    child.once('exit', (code) => { building = undefined; resolve(code === 0); });
  });
}

function startDev() {
  const child = spawn(process.execPath, tauriArgs, { cwd: client, env, stdio: 'inherit', detached: true });
  dev = child;
  function exit(code) {
    if (dev !== child || closing) return;
    clearInterval(watcher);
    process.exitCode = code ?? 0;
  }
  child.once('error', (error) => { console.error(error.message); exit(1); });
  child.once('exit', exit);
}

const watcher = setInterval(async () => {
  if (closing || checking) return;
  const current = sourceStamp();
  if (current === stamp) return;
  stamp = current;
  checking = true;
  try {
    console.log('检测到服务端改动，正在构建…');
    if (!(await rebuild()) || closing) return;
    const previousDev = dev;
    dev = undefined;
    await stop(previousDev);
    if (!closing) startDev();
  } finally {
    checking = false;
  }
}, 1000);

async function close() {
  if (closing) return;
  closing = true;
  clearInterval(watcher);
  await Promise.all([stop(dev), stop(building)]);
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
checking = true;
if (await rebuild() && !closing) startDev();
checking = false;
