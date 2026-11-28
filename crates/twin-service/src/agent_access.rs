use chrono::{DateTime, Duration, Utc};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use uuid::Uuid;

/// Agent 可调用的只读工具白名单。
pub const READONLY_AGENT_TOOLS: &[&str] = &[
    "memory.graph",
    "memory.context",
    "calendar.today",
    "calendar.week",
    "todo.related",
    "todo.get",
    "doc.read",
    "drive.list",
    "aitable.bases",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AgentAccessError {
    /// 令牌不存在或已被撤销
    Invalid,
    /// 令牌已过期
    Expired,
    /// 当前任务的授权范围不包含该工具
    ToolNotAllowed,
}

#[derive(Debug, Clone)]
struct AgentGrant {
    task_id: String,
    tools: HashSet<String>,
    expires_at: DateTime<Utc>,
}

/// 任务级 Agent 令牌仓库。
///
/// 令牌绑定任务、工具范围和过期时间，任务结束或超时后立即失效。
#[derive(Default)]
pub struct AgentAccessStore {
    grants: Mutex<HashMap<String, AgentGrant>>,
}

impl AgentAccessStore {
    pub fn new() -> Self {
        Self::default()
    }

    /// 按默认只读工具集签发任务令牌。
    pub fn issue(&self, task_id: &str, ttl_seconds: i64) -> String {
        self.issue_with_tools(task_id, READONLY_AGENT_TOOLS, ttl_seconds)
    }

    /// 按指定工具集签发任务令牌，供测试或受限任务使用。
    pub fn issue_with_tools(&self, task_id: &str, tools: &[&str], ttl_seconds: i64) -> String {
        let token = Uuid::new_v4().to_string();
        let grant = AgentGrant {
            task_id: task_id.to_string(),
            tools: tools.iter().map(|tool| (*tool).to_string()).collect(),
            expires_at: Utc::now() + Duration::seconds(ttl_seconds.max(1)),
        };
        if let Ok(mut grants) = self.grants.lock() {
            grants.insert(token.clone(), grant);
        }
        token
    }

    /// 校验令牌和工具范围，成功时返回绑定的任务 ID。
    pub fn validate(&self, token: &str, tool: &str) -> Result<String, AgentAccessError> {
        let Ok(mut grants) = self.grants.lock() else {
            return Err(AgentAccessError::Invalid);
        };
        let Some(grant) = grants.get(token) else {
            return Err(AgentAccessError::Invalid);
        };
        if grant.expires_at <= Utc::now() {
            grants.remove(token);
            return Err(AgentAccessError::Expired);
        }
        if !grant.tools.contains(tool) {
            return Err(AgentAccessError::ToolNotAllowed);
        }
        Ok(grant.task_id.clone())
    }

    pub fn revoke_token(&self, token: &str) {
        if let Ok(mut grants) = self.grants.lock() {
            grants.remove(token);
        }
    }

    pub fn revoke_task(&self, task_id: &str) {
        if let Ok(mut grants) = self.grants.lock() {
            grants.retain(|_, grant| grant.task_id != task_id);
        }
    }

    pub fn active_count(&self) -> usize {
        let Ok(mut grants) = self.grants.lock() else {
            return 0;
        };
        let now = Utc::now();
        grants.retain(|_, grant| grant.expires_at > now);
        grants.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn issued_token_allows_only_readonly_tools() {
        let store = AgentAccessStore::new();
        let token = store.issue("task-1", 600);
        assert_eq!(
            store.validate(&token, "calendar.today").unwrap(),
            "task-1".to_string()
        );
        assert_eq!(
            store.validate(&token, "calendar.create"),
            Err(AgentAccessError::ToolNotAllowed)
        );
        assert_eq!(
            store.validate(&token, "chat.send"),
            Err(AgentAccessError::ToolNotAllowed)
        );
    }

    #[test]
    fn unknown_token_is_invalid() {
        let store = AgentAccessStore::new();
        assert_eq!(
            store.validate("owner-token", "calendar.today"),
            Err(AgentAccessError::Invalid)
        );
    }

    #[test]
    fn revoked_token_is_invalid() {
        let store = AgentAccessStore::new();
        let token = store.issue("task-2", 600);
        store.revoke_token(&token);
        assert_eq!(
            store.validate(&token, "memory.graph"),
            Err(AgentAccessError::Invalid)
        );
    }

    #[test]
    fn revoke_task_removes_all_tokens() {
        let store = AgentAccessStore::new();
        let first = store.issue("task-3", 600);
        let second = store.issue("task-3", 600);
        let other = store.issue("task-4", 600);
        store.revoke_task("task-3");
        assert_eq!(
            store.validate(&first, "memory.graph"),
            Err(AgentAccessError::Invalid)
        );
        assert_eq!(
            store.validate(&second, "memory.graph"),
            Err(AgentAccessError::Invalid)
        );
        assert!(store.validate(&other, "memory.graph").is_ok());
    }

    #[test]
    fn expired_token_is_rejected() {
        let store = AgentAccessStore::new();
        let token = store.issue_with_tools("task-5", &["memory.graph"], 0);
        std::thread::sleep(std::time::Duration::from_millis(1100));
        assert_eq!(
            store.validate(&token, "memory.graph"),
            Err(AgentAccessError::Expired)
        );
        assert_eq!(store.active_count(), 0);
    }

    #[test]
    fn tool_scope_is_bound_per_task() {
        let store = AgentAccessStore::new();
        let token = store.issue_with_tools("task-6", &["memory.graph"], 600);
        assert!(store.validate(&token, "memory.graph").is_ok());
        assert_eq!(
            store.validate(&token, "calendar.today"),
            Err(AgentAccessError::ToolNotAllowed)
        );
    }
}
