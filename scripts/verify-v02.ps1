$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$port = 38084
$base = "http://127.0.0.1:$port"
$token = 'verify-v02-token'
$headers = @{ Authorization = "Bearer $token" }
$globalDir = Join-Path $env:LOCALAPPDATA 'com.lawliet.digitaltwin'
$dataDir = Join-Path $root ("work\verify-v02-" + (Get-Date -Format 'yyyyMMddHHmmss'))
$service = Join-Path $root 'target\debug\twin-service.exe'
$dws = if ($env:DWS_BIN) { $env:DWS_BIN } else { Join-Path $env:APPDATA 'npm\node_modules\dingtalk-workspace-cli\vendor\dws.exe' }
$profileJson = & $dws profile list -f json | ConvertFrom-Json
$profile = $profileJson.currentProfile
if (-not $profile) { throw '未找到当前 DWS profile' }
if (-not (Test-Path $service)) { throw "未找到服务端：$service" }
if (-not (Test-Path $dws)) { throw "未找到 DWS：$dws" }

$passed = 0
function Pass($message) {
  $script:passed++
  Write-Host "[PASS] $message" -ForegroundColor Green
}
function Assert-True($condition, $message) {
  if (-not $condition) { throw "验证失败：$message" }
  Pass $message
}
function Invoke-Api($method, $path, $body = $null) {
  $params = @{ Method = $method; Uri = "$base$path"; Headers = $headers }
  if ($null -ne $body) {
    $params.ContentType = 'application/json'
    $params.Body = ($body | ConvertTo-Json -Depth 10)
  }
  $response = Invoke-WebRequest @params -SkipHttpErrorCheck
  $json = $response.Content | ConvertFrom-Json
  return [pscustomobject]@{ Status = $response.StatusCode; Body = $json }
}
function Invoke-AgentApi($agentToken, $tool) {
  $agentHeaders = @{}
  if ($null -ne $agentToken) {
    $agentHeaders['X-Agent-Token'] = $agentToken
  }
  $params = @{
    Method = 'POST'
    Uri = "$base/api/v1/agent/tools/call"
    Headers = $agentHeaders
    ContentType = 'application/json'
    Body = (@{ tool = $tool; arguments = @{} } | ConvertTo-Json -Depth 10)
  }
  $response = Invoke-WebRequest @params -SkipHttpErrorCheck
  $json = $response.Content | ConvertFrom-Json
  return [pscustomobject]@{ Status = $response.StatusCode; Body = $json }
}

$process = $null
try {
  $process = Start-Process -FilePath $service -WindowStyle Hidden -PassThru -ArgumentList @(
    '--bind', "127.0.0.1:$port",
    '--token', $token,
    '--data-dir', $dataDir,
    '--global-data-dir', $globalDir,
    '--workspace-root', (Join-Path $dataDir 'workspaces'),
    '--dws-bin', $dws,
    '--dws-profile', $profile
  )

  $healthy = $false
  for ($i = 0; $i -lt 40; $i++) {
    try {
      Invoke-RestMethod -Uri "$base/health" | Out-Null
      $healthy = $true
      break
    } catch {
      Start-Sleep -Milliseconds 250
    }
  }
  Assert-True $healthy '本地服务启动'

  $status = Invoke-Api 'GET' '/api/v1/status'
  Assert-True ($status.Status -eq 200 -and $status.Body.data.profile -eq $profile) '状态接口和多企业 profile 上下文'
  Assert-True ($status.Body.data.dws.authenticated -eq $true) 'DWS 已授权'
  Assert-True ((& $dws --version) -match 'v1\.0\.70') 'DWS 版本为 v1.0.70'
  Assert-True (Test-Path (Join-Path $globalDir 'backups\dws.exe.bak-1.0.69')) 'DWS 升级回滚备份存在'

  $agentMissing = Invoke-AgentApi $null 'calendar.today'
  Assert-True ($agentMissing.Status -eq 401 -and $agentMissing.Body.error.code -eq 'AGENT_TOKEN_REQUIRED') 'Agent 网关缺少令牌被拒绝'
  $agentInvalid = Invoke-AgentApi 'invalid-agent-token' 'calendar.today'
  Assert-True ($agentInvalid.Status -eq 401 -and $agentInvalid.Body.error.code -eq 'AGENT_TOKEN_INVALID') 'Agent 网关无效令牌被拒绝'
  $agentOwnerToken = Invoke-AgentApi $token 'calendar.today'
  Assert-True ($agentOwnerToken.Status -eq 401 -and $agentOwnerToken.Body.error.code -eq 'AGENT_TOKEN_INVALID') '主人令牌不能冒充 Agent 令牌'
  $debugToken = Invoke-Api 'POST' '/api/v1/testing/agent-token' @{ task_id = 'verify-agent-task'; ttl_seconds = 300 }
  Assert-True ($debugToken.Status -eq 200 -and $debugToken.Body.data.token) '调试环境签发 Agent 任务令牌'
  $agentTokenValue = $debugToken.Body.data.token
  $agentRead = Invoke-AgentApi $agentTokenValue 'memory.graph'
  Assert-True ($agentRead.Status -eq 200 -and $agentRead.Body.ok -eq $true) 'Agent 只读工具调用成功'
  $agentWrite = Invoke-AgentApi $agentTokenValue 'calendar.create'
  Assert-True ($agentWrite.Status -eq 403 -and $agentWrite.Body.error.code -eq 'AGENT_TOOL_NOT_ALLOWED') 'Agent 写工具被拒绝'
  $expiringToken = Invoke-Api 'POST' '/api/v1/testing/agent-token' @{ task_id = 'verify-agent-expire'; ttl_seconds = 1 }
  Start-Sleep -Milliseconds 1300
  $agentExpired = Invoke-AgentApi $expiringToken.Body.data.token 'memory.graph'
  Assert-True ($agentExpired.Status -eq 401 -and $agentExpired.Body.error.code -eq 'AGENT_TOKEN_EXPIRED') 'Agent 令牌过期被拒绝'
  $guardProbe = Invoke-Api 'POST' '/api/v1/testing/agent-guard'
  Assert-True ($guardProbe.Status -eq 200 -and $guardProbe.Body.data.blocked -eq $true) 'Agent 直接调用 DWS CLI 被守卫拦截'
  $dwsTask = Invoke-Api 'POST' '/api/v1/tasks' @{
    title = 'dws dispatch guard'
    objective = '请运行 dws --version'
    deliverable_type = 'code_branch'
    risk_level = 'l0'
  }
  Invoke-Api 'POST' "/api/v1/tasks/$($dwsTask.Body.data.task_id)/approve" | Out-Null
  $dwsDispatch = Invoke-Api 'POST' "/api/v1/tasks/$($dwsTask.Body.data.task_id)/execute" @{
    prompt = '请运行 dws --version'
    sandbox = 'read_only'
  }
  Assert-True ($dwsDispatch.Status -eq 400 -and $dwsDispatch.Body.error.code -eq 'AGENT_DWS_TASK_FORBIDDEN') 'DWS CLI 任务派发被拒绝'

  $calendar = Invoke-Api 'GET' '/api/v1/tools/calendar/today'
  Assert-True ($calendar.Status -eq 200 -and $calendar.Body.ok -eq $true) '日历读取'
  $todos = Invoke-Api 'GET' '/api/v1/tools/todo/related'
  Assert-True ($todos.Status -eq 200 -and $todos.Body.ok -eq $true) '待办读取'

  $task = Invoke-Api 'POST' '/api/v1/tasks' @{
    title = 'v0.2 evidence smoke'
    objective = '验证证据门禁'
    deliverable_type = 'code_branch'
    risk_level = 'l0'
  }
  $taskId = $task.Body.data.task_id
  Assert-True ($task.Status -eq 200 -and $task.Body.data.state -eq 'awaiting_owner') '创建任务'
  Invoke-Api 'POST' "/api/v1/tasks/$taskId/approve" | Out-Null
  Invoke-Api 'POST' "/api/v1/tasks/$taskId/start" | Out-Null
  Invoke-Api 'POST' "/api/v1/tasks/$taskId/submit" | Out-Null

  $verifyWithoutEvidence = Invoke-Api 'POST' "/api/v1/tasks/$taskId/verify"
  Assert-True ($verifyWithoutEvidence.Status -eq 409 -and $verifyWithoutEvidence.Body.error.code -eq 'EVIDENCE_REQUIRED') '无证据不能验收'

  $deliverable = Invoke-Api 'POST' "/api/v1/tasks/$taskId/deliverables" @{
    deliverable_type = 'code_branch'
    summary = 'verification branch'
    location = @{ kind = 'git_branch'; branch = 'verify/v0.2' }
    status = 'draft'
  }
  Assert-True ($deliverable.Status -eq 200) '添加交付物'
  $deliverableId = $deliverable.Body.data.deliverables[0].deliverable_id
  Invoke-Api 'POST' "/api/v1/tasks/$taskId/evidence" @{
    deliverable_id = $deliverableId
    kind = 'test_result'
    summary = 'cargo test passed'
    source = 'verify-v02'
    payload_ref = 'none'
  } | Out-Null
  $verified = Invoke-Api 'POST' "/api/v1/tasks/$taskId/verify"
  Assert-True ($verified.Status -eq 200 -and $verified.Body.data.state -eq 'completed') '有交付物和证据后验收'

  $noiseTask = Invoke-Api 'POST' '/api/v1/tasks' @{
    title = 'noise rule smoke'
    objective = '验证会话级噪音规则'
    deliverable_type = 'message_draft'
    risk_level = 'l1'
    metadata = @{
      conversation_id = 'verify-noise-cid'
      conversation_name = '验证群'
      sender = '验证人'
      source = 'dingtalk'
    }
  }
  $noiseAdded = Invoke-Api 'POST' '/api/v1/noise/rules' @{
    conversation_id = 'verify-noise-cid'
    conversation_name = '验证群'
  }
  Assert-True ($noiseAdded.Status -eq 200 -and $noiseAdded.Body.data.removed_tasks -eq 1) '噪音规则清理未开始任务'
  $noiseList = Invoke-Api 'GET' '/api/v1/noise/rules'
  Assert-True (@($noiseList.Body.data).Count -eq 1) '噪音规则列表'
  $noiseRemoved = Invoke-Api 'DELETE' '/api/v1/noise/rules/verify-noise-cid'
  Assert-True ($noiseRemoved.Status -eq 200 -and $noiseRemoved.Body.data.removed -eq $true) '噪音规则恢复'

  $approval = Invoke-Api 'POST' '/api/v1/approvals' @{
    task_id = $taskId
    tool = 'dingtalk.calendar.create'
    object = 'calendar:new'
    arguments = @{ title = 'verify'; start = 'invalid'; end = 'invalid'; attendees = @(); task_id = $null }
    risk_level = 'L2'
  }
  Assert-True ($approval.Status -eq 200 -and $approval.Body.data.status -eq 'pending') '创建审批'
  $approved = Invoke-Api 'POST' "/api/v1/approvals/$($approval.Body.data.approval_id)/approve"
  Assert-True ($approved.Status -eq 200 -and $approved.Body.data.status -eq 'approved') '批准审批'
  $audit = Invoke-Api 'GET' '/api/v1/audit?limit=20'
  Assert-True ($audit.Status -eq 200 -and $audit.Body.data.Count -gt 0) '审计日志落盘'

  $reportA = Invoke-Api 'POST' '/api/v1/memory/candidates' @{
    from_node = @{ id = 'person:verify-report-a'; kind = 'person'; label = 'VerifyReportA'; properties = @{} }
    to_node = @{ id = 'person:verify-report-b'; kind = 'person'; label = 'VerifyReportB'; properties = @{} }
    relation = 'reports_to'
    confidence = 0.9
    sources = @('verify-v02')
  }
  Invoke-Api 'POST' "/api/v1/memory/candidates/$($reportA.Body.data.candidate_id)/confirm" | Out-Null
  $reportB = Invoke-Api 'POST' '/api/v1/memory/candidates' @{
    from_node = @{ id = 'person:verify-report-a'; kind = 'person'; label = 'VerifyReportA'; properties = @{} }
    to_node = @{ id = 'person:verify-report-c'; kind = 'person'; label = 'VerifyReportC'; properties = @{} }
    relation = 'reports_to'
    confidence = 0.9
    sources = @('verify-v02')
  }
  Invoke-Api 'POST' "/api/v1/memory/candidates/$($reportB.Body.data.candidate_id)/confirm" | Out-Null
  $conflicts = Invoke-Api 'GET' '/api/v1/memory/conflicts?status=open'
  Assert-True ($conflicts.Status -eq 200 -and $conflicts.Body.data.Count -gt 0) '检测记忆冲突'
  $conflictId = $conflicts.Body.data[0].conflict_id
  $resolvedConflict = Invoke-Api 'POST' "/api/v1/memory/conflicts/$conflictId/resolve" @{ decision = 'keep_right' }
  Assert-True ($resolvedConflict.Status -eq 200 -and $resolvedConflict.Body.data.status -like 'resolved:*') '处理记忆冲突'
  $openConflicts = Invoke-Api 'GET' '/api/v1/memory/conflicts?status=open'
  Assert-True ($openConflicts.Status -eq 200 -and $openConflicts.Body.data.Count -eq 0) '冲突关闭'
  $weeklyConflicts = Invoke-Api 'GET' '/api/v1/memory/conflicts/weekly'
  Assert-True ($weeklyConflicts.Status -eq 200 -and $weeklyConflicts.Body.data.open_count -eq 0) '周期冲突报告'

  $permissions = Invoke-Api 'GET' '/api/v1/permissions'
  Assert-True ($permissions.Status -eq 200 -and $permissions.Body.data.full_access -eq $false) '完全访问默认关闭'
  $fullStart = Invoke-Api 'POST' '/api/v1/permissions/full-access/start' @{ minutes = 30 }
  Assert-True ($fullStart.Status -eq 200 -and $fullStart.Body.data.full_access -eq $true) '限时开启完全访问'
  $fullStop = Invoke-Api 'POST' '/api/v1/permissions/full-access/stop'
  Assert-True ($fullStop.Status -eq 200 -and $fullStop.Body.data.full_access -eq $false) '撤销完全访问'

  $memoryCandidate = Invoke-Api 'POST' '/api/v1/memory/candidates' @{
    from_node = @{ id = 'person:verify-alice'; kind = 'person'; label = 'VerifyAlice'; properties = @{} }
    to_node = @{ id = 'person:verify-bob'; kind = 'person'; label = 'VerifyBob'; properties = @{} }
    relation = 'works_with'
    confidence = 0.8
    sources = @('verify-v02')
  }
  Assert-True ($memoryCandidate.Status -eq 200 -and $memoryCandidate.Body.data.status -eq 'pending') '创建记忆候选'
  $confirmedMemory = Invoke-Api 'POST' "/api/v1/memory/candidates/$($memoryCandidate.Body.data.candidate_id)/confirm"
  Assert-True ($confirmedMemory.Status -eq 200) '确认记忆候选'
  $memoryQuery = Invoke-Api 'POST' '/api/v1/memory/query' @{ query = 'VerifyAlice'; limit = 10 }
  Assert-True ($memoryQuery.Status -eq 200 -and $memoryQuery.Body.data.nodes.Count -gt 0) '记忆查询'
  $memoryRelations = Invoke-Api 'POST' '/api/v1/memory/query' @{ mode = 'relations'; entity_id = 'person:verify-alice'; limit = 10 }
  Assert-True ($memoryRelations.Status -eq 200 -and $memoryRelations.Body.data.nodes.Count -gt 0) '记忆关系查询'
  $memoryContext = Invoke-Api 'POST' '/api/v1/memory/query' @{ mode = 'context'; entity_id = 'person:verify-alice'; depth = 2 }
  Assert-True ($memoryContext.Status -eq 200 -and $memoryContext.Body.data.edges.Count -gt 0) '记忆上下文查询'
  $memoryPath = Invoke-Api 'POST' '/api/v1/memory/query' @{ mode = 'path'; from = 'person:verify-alice'; to = 'person:verify-bob' }
  Assert-True ($memoryPath.Status -eq 200 -and $memoryPath.Body.data.found -eq $true) '记忆路径查询'
  $memoryProfile = Invoke-Api 'POST' '/api/v1/memory/query' @{ mode = 'profile'; limit = 10 }
  Assert-True ($memoryProfile.Status -eq 200) '记忆画像查询'
  $q1 = Invoke-Api 'POST' '/api/v1/memory/ask' @{ query_id = 'Q1' }
  Assert-True ($q1.Status -eq 200 -and $q1.Body.data.query_id -eq 'Q1') 'Q1 我是谁'
  $q6 = Invoke-Api 'POST' '/api/v1/memory/ask' @{ query_id = 'Q6'; entity_id = 'person:verify-alice' }
  Assert-True ($q6.Status -eq 200 -and $q6.Body.data.nodes.Count -gt 0) 'Q6 沟通关系'
  $q10 = Invoke-Api 'POST' '/api/v1/memory/ask' @{ query_id = 'Q10'; entity_id = 'person:verify-alice' }
  Assert-True ($q10.Status -eq 200 -and $q10.Body.data.edges.Count -gt 0) 'Q10 记忆可信度'
  $deletedNode = Invoke-Api 'DELETE' '/api/v1/memory/nodes/person:verify-alice'
  Assert-True ($deletedNode.Status -eq 200) '手动删除记忆节点'

  $backup = Invoke-Api 'POST' '/api/v1/backups' @{ passphrase = 'verify-v02-passphrase' }
  Assert-True ($backup.Status -eq 200 -and $backup.Body.data.file_name) '创建加密备份'
  $backupFile = $backup.Body.data.file_name
  $wrongRestore = Invoke-Api 'POST' "/api/v1/backups/$backupFile/restore" @{ passphrase = 'wrong-passphrase' }
  Assert-True ($wrongRestore.Status -eq 400) '错误密码不能恢复'
  $restore = Invoke-Api 'POST' "/api/v1/backups/$backupFile/restore" @{ passphrase = 'verify-v02-passphrase' }
  Assert-True ($restore.Status -eq 200 -and $restore.Body.data.restored -eq $true) '正确密码恢复备份'
  Assert-True (Test-Path (Join-Path $dataDir "backups\$backupFile")) '备份永久保留'

  Write-Host ""
  Write-Host "全部验证通过：$passed 项" -ForegroundColor Cyan
  Write-Host "测试数据目录：$dataDir"
} finally {
  if ($process -and -not $process.HasExited) {
    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
  }
}
