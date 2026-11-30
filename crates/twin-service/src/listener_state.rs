use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct ListenerState {
    seen_messages: HashMap<String, DateTime<Utc>>,
    conversation_seen: HashMap<String, DateTime<Utc>>,
}

pub struct ListenerStateStore {
    path: PathBuf,
    state: RwLock<ListenerState>,
}

impl ListenerStateStore {
    pub fn open(path: impl AsRef<Path>) -> Self {
        let path = path.as_ref().to_path_buf();
        let state = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<ListenerState>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            state: RwLock::new(state),
        }
    }

    fn persist(&self, state: &ListenerState) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let payload = serde_json::to_vec_pretty(state).map_err(|error| error.to_string())?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, payload).map_err(|error| error.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|error| error.to_string())?;
        Ok(())
    }

    /// 返回 true 表示首次见到该消息；超过 30 天的去重记录会顺带清理。
    pub fn mark_seen(&self, message_id: &str) -> bool {
        let Ok(mut state) = self.state.write() else {
            return false;
        };
        let now = Utc::now();
        let cutoff = now - Duration::days(30);
        state.seen_messages.retain(|_, at| *at >= cutoff);
        if state.seen_messages.contains_key(message_id) {
            return false;
        }
        state.seen_messages.insert(message_id.to_string(), now);
        let _ = self.persist(&state);
        true
    }

    /// 读取某个会话的补偿水位，避免恢复被忽略会话后回灌旧消息。
    pub fn last_seen(&self, conversation_id: &str) -> Option<DateTime<Utc>> {
        self.state
            .read()
            .ok()
            .and_then(|state| state.conversation_seen.get(conversation_id).copied())
    }
    pub fn set_last_seen(&self, conversation_id: &str, at: DateTime<Utc>) {
        let Ok(mut state) = self.state.write() else {
            return;
        };
        state
            .conversation_seen
            .insert(conversation_id.to_string(), at);
        let _ = self.persist(&state);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn mark_seen_deduplicates_and_persists() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("listener_state.json");
        let store = ListenerStateStore::open(&path);

        assert!(store.mark_seen("message-1"));
        assert!(!store.mark_seen("message-1"));
        assert!(path.is_file());

        let reopened = ListenerStateStore::open(&path);
        assert!(!reopened.mark_seen("message-1"));
        assert!(reopened.mark_seen("message-2"));
    }

    #[test]
    fn old_seen_messages_are_pruned() {
        let dir = tempdir().unwrap();
        let store = ListenerStateStore::open(dir.path().join("listener_state.json"));
        {
            let mut state = store.state.write().unwrap();
            state
                .seen_messages
                .insert("old".to_string(), Utc::now() - Duration::days(31));
        }

        assert!(store.mark_seen("new"));
        let state = store.state.read().unwrap();
        assert!(!state.seen_messages.contains_key("old"));
        assert!(state.seen_messages.contains_key("new"));
    }

    #[test]
    fn conversation_watermark_round_trips() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("listener_state.json");
        let store = ListenerStateStore::open(&path);
        let at = Utc::now() - Duration::minutes(5);

        store.set_last_seen("conversation-1", at);
        assert_eq!(store.last_seen("conversation-1"), Some(at));
        assert_eq!(store.last_seen("missing"), None);

        let reopened = ListenerStateStore::open(&path);
        assert_eq!(reopened.last_seen("conversation-1"), Some(at));
    }
}
