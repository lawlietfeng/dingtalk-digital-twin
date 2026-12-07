import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const binary = process.env.TWIN_SERVICE_BIN || join(root, 'target', 'debug', process.platform === 'win32' ? 'twin-service.exe' : 'twin-service');
const temp = mkdtempSync(join(tmpdir(), 'twin-v1-'));
const dataDir = join(temp, 'data');
const globalDir = join(temp, 'global');
const workspaceDir = join(temp, 'workspaces');
mkdirSync(dataDir, { recursive: true });
mkdirSync(globalDir, { recursive: true });
mkdirSync(workspaceDir, { recursive: true });
const keyPath = join(dataDir, '.storage-key');
writeFileSync(keyPath, randomBytes(32).toString('base64'));
if (process.platform !== 'win32') chmodSync(keyPath, 0o600);

const port = await freePort();
const baseUrl = `http://127.0.0.1:${port}`;
const token = 'verify-v1-token';
const child = spawn(binary, [
  '--bind', `127.0.0.1:${port}`,
  '--token', token,
  '--data-dir', dataDir,
  '--global-data-dir', globalDir,
  '--workspace-root', workspaceDir,
  '--dws-bin', '__missing_dws_for_verify__',
], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let logs = '';
child.stdout.on('data', (chunk) => { logs += chunk.toString(); });
child.stderr.on('data', (chunk) => { logs += chunk.toString(); });

const checks = [];
function check(name, condition, detail = '') {
  checks.push({ name, ok: Boolean(condition), detail });
  if (!condition) throw new Error(`${name}${detail ? `：${detail}` : ''}`);
}

async function request(path, init = {}) {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${baseUrl}${path}`, { ...init, headers });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || body.ok === false) {
    throw new Error(`${init.method || 'GET'} ${path} failed: ${JSON.stringify(body)}`);
  }
  return body.data;
}

async function waitReady() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${baseUrl}/health`);
      if (response.ok) return;
    } catch {
      // 等待服务启动
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 250));
  }
  throw new Error(`service did not become healthy\n${logs.slice(-4000)}`);
}

try {
  await waitReady();

  let policy = await request('/api/v1/auto-reply/policy');
  check('自动回复默认关闭', policy.shared.enabled === false);
  check('群聊自动回复默认关闭', policy.shared.group_enabled === false);
  check('回复语言为中文', policy.shared.language === 'zh-CN');
  check('未校准时不满足开启条件', policy.ready_to_enable === false);

  for (let index = 0; index < 20; index += 1) {
    await request('/api/v1/persona/calibration/samples', {
      method: 'POST',
      body: JSON.stringify({ conversation_id: 'verify-conversation', text: `这是第 ${index + 1} 条高质量中文表达样本` }),
    });
  }
  for (let index = 0; index < 10; index += 1) {
    await request('/api/v1/auto-reply/calibration/tests', {
      method: 'POST',
      body: JSON.stringify({ passed: true }),
    });
  }
  await request('/api/v1/auto-reply/targets', {
    method: 'POST',
    body: JSON.stringify({ target_id: 'person:verify', is_group: false }),
  });
  await request('/api/v1/auto-reply/enabled', {
    method: 'POST',
    body: JSON.stringify({ enabled: true }),
  });
  await request('/api/v1/auto-reply/group-enabled', {
    method: 'POST',
    body: JSON.stringify({ enabled: true }),
  });
  policy = await request('/api/v1/auto-reply/policy');
  check('满足门槛后可以开启自动回复', policy.shared.enabled === true);
  check('群聊总开关可以独立开启', policy.shared.group_enabled === true);
  check('样本门槛计入共享表达', policy.available_style_samples >= 20, `actual=${policy.available_style_samples}`);
  check('模拟测试门槛已记录', policy.shared.calibration.simulation_tests_passed >= 10);

  await request('/api/v1/auto-reply/targets/person%3Averify', { method: 'DELETE' });
  policy = await request('/api/v1/auto-reply/policy');
  check('白名单清空后自动关闭总开关', policy.shared.enabled === false);
  check('白名单清空后群聊开关关闭', policy.shared.group_enabled === false);

  const notificationTask = await request('/api/v1/tasks', {
    method: 'POST',
    body: JSON.stringify({
      title: '验证系统通知清理',
      objective: '验证忽略会话会清理系统通知任务',
      deliverable_type: 'todo_change',
      risk_level: 'l2',
      metadata: {
        source: 'dingtalk_system_notification',
        kind: 'system_notification',
        conversation_id: 'cid-verify-system-notification',
        conversation_name: '验证机器人',
        sender: '机器人',
        message_id: 'msg-verify-system-notification',
        last_message: '系统通知',
      },
    }),
  });
  const noiseResult = await request('/api/v1/noise/rules', {
    method: 'POST',
    body: JSON.stringify({ conversation_id: 'cid-verify-system-notification', conversation_name: '验证机器人' }),
  });
  check('忽略会话会清理系统通知任务', noiseResult.removed_tasks >= 1, `removed=${noiseResult.removed_tasks}`);
  const tasksAfterNoise = await request('/api/v1/tasks');
  check('系统通知任务已从收件箱移除', !tasksAfterNoise.some((task) => task.task_id === notificationTask.task_id));

  const followUpSource = await request('/api/v1/tasks', {
    method: 'POST',
    body: JSON.stringify({
      title: '验证跟进来源',
      objective: '验证跟进事项转为正式任务',
      deliverable_type: 'message_draft',
      risk_level: 'l0',
      metadata: {
        conversation_id: 'cid-verify-follow-up',
        conversation_name: '验证群',
        sender: '验证同事',
        message_id: 'msg-verify-follow-up',
        follow_up_items: [{
          follow_up_id: 'follow-verify-1',
          title: '确认跟进事项',
          reason: '对话或回复包含后续动作',
          source_message_id: 'msg-verify-follow-up',
          suggested_steps: [{ title: '人工确认处理方式', tool: null }],
          status: 'pending',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }],
      },
    }),
  });
  const promoted = await request(`/api/v1/tasks/${followUpSource.task_id}/follow-ups/follow-verify-1/promote`, { method: 'POST' });
  check('跟进事项可以转为正式任务', promoted.task.task_id !== followUpSource.task_id);
  check('正式任务进入待确认', promoted.task.state === 'awaiting_owner');
  const sourceAfterPromote = await request(`/api/v1/tasks/${followUpSource.task_id}`);
  check('来源任务记录跟进已转任务', sourceAfterPromote.metadata.follow_up_items[0].status === 'promoted');

  const taskA = await request('/api/v1/tasks', {
    method: 'POST',
    body: JSON.stringify({ title: '验证任务 A', objective: '验证计划拆分', deliverable_type: 'report', risk_level: 'l2' }),
  });
  const planA = await request(`/api/v1/tasks/${taskA.task_id}/plan`, {
    method: 'PUT',
    body: JSON.stringify({ steps: [
      { title: '步骤一', tool: 'manual.confirm', arguments: {}, risk_level: 'L0', readback: '' },
      { title: '步骤二', tool: 'manual.confirm', arguments: {}, risk_level: 'L0', readback: '' },
    ] }),
  });
  check('任务计划包含两个步骤', planA.steps.length === 2);
  await request(`/api/v1/tasks/${taskA.task_id}/plan/confirm`, { method: 'POST' });
  const split = await request(`/api/v1/tasks/${taskA.task_id}/split`, {
    method: 'POST',
    body: JSON.stringify({ step_ids: [planA.steps[0].step_id] }),
  });
  check('拆分生成新任务', split.child.task_id !== taskA.task_id);
  check('源任务保留一个步骤', split.source.metadata.execution_plan.steps.length === 1);

  const taskB = await request('/api/v1/tasks', {
    method: 'POST',
    body: JSON.stringify({ title: '验证任务 B', objective: '验证计划合并', deliverable_type: 'report', risk_level: 'l2' }),
  });
  await request(`/api/v1/tasks/${taskB.task_id}/plan`, {
    method: 'PUT',
    body: JSON.stringify({ steps: [
      { title: '目标步骤', tool: 'manual.confirm', arguments: {}, risk_level: 'L0', readback: '' },
    ] }),
  });
  await request(`/api/v1/tasks/${taskB.task_id}/plan/confirm`, { method: 'POST' });
  await request(`/api/v1/tasks/${split.child.task_id}/merge`, {
    method: 'POST',
    body: JSON.stringify({ target_task_id: taskB.task_id }),
  });
  const mergedPlan = await request(`/api/v1/tasks/${taskB.task_id}/plan`);
  check('合并后目标计划包含来源步骤', mergedPlan.steps.length === 2);
  const mergedSource = await request(`/api/v1/tasks/${split.child.task_id}`);
  check('合并后源任务取消', mergedSource.state === 'canceled');

  for (const item of checks) console.log(`PASS ${item.name}${item.detail ? ` (${item.detail})` : ''}`);
  console.log(`VERIFY_V1_OK ${checks.length} checks`);
} catch (error) {
  console.error(`VERIFY_V1_FAILED ${error instanceof Error ? error.message : String(error)}`);
  if (logs) console.error(logs.slice(-4000));
  process.exitCode = 1;
} finally {
  child.kill('SIGTERM');
  await new Promise((resolveWait) => setTimeout(resolveWait, 250));
  try { rmSync(temp, { recursive: true, force: true }); } catch {}
}

async function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolvePort(port));
    });
  });
}
