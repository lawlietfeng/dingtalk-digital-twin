use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use thiserror::Error;
use twin_core::{DeliverableType, RiskLevel, Task, TaskState};

#[derive(Debug, Clone)]
pub struct ProposalDraft {
    pub title: String,
    pub objective: String,
    pub deliverable_type: DeliverableType,
    pub risk_level: RiskLevel,
    pub requester_id: String,
    pub owner_id: String,
    pub metadata: Value,
}

impl ProposalDraft {
    pub fn new(
        title: impl Into<String>,
        objective: impl Into<String>,
        deliverable_type: DeliverableType,
        risk_level: RiskLevel,
        requester_id: impl Into<String>,
        owner_id: impl Into<String>,
    ) -> Self {
        Self {
            title: title.into(),
            objective: objective.into(),
            deliverable_type,
            risk_level,
            requester_id: requester_id.into(),
            owner_id: owner_id.into(),
            metadata: serde_json::json!({}),
        }
    }

    pub fn with_metadata(mut self, metadata: Value) -> Self {
        self.metadata = metadata;
        self
    }
}

#[derive(Debug, Error)]
pub enum TaskStoreError {
    #[error("task not found: {0}")]
    NotFound(String),
    #[error("task transition failed: {0}")]
    Transition(String),
    #[error("task storage lock poisoned")]
    LockPoisoned,
    #[error("task storage io error: {0}")]
    Io(String),
    #[error("task storage serialization error: {0}")]
    Serialize(String),
}

pub trait TaskStore: Send + Sync {
    fn create_proposal(&self, draft: ProposalDraft) -> Result<Task, TaskStoreError>;
    fn get(&self, task_id: &str) -> Result<Task, TaskStoreError>;
    fn list(&self) -> Result<Vec<Task>, TaskStoreError>;
    fn transition(&self, task_id: &str, next: TaskState) -> Result<Task, TaskStoreError>;
    fn update_metadata(&self, task_id: &str, metadata: Value) -> Result<Task, TaskStoreError>;
    fn save(&self, task: Task) -> Result<Task, TaskStoreError>;
    fn remove(&self, task_id: &str) -> Result<(), TaskStoreError>;
}

#[derive(Default)]
pub struct InMemoryTaskStore {
    tasks: RwLock<HashMap<String, Task>>,
}

impl TaskStore for InMemoryTaskStore {
    fn create_proposal(&self, draft: ProposalDraft) -> Result<Task, TaskStoreError> {
        let mut task = Task::new(
            draft.title,
            draft.objective,
            draft.deliverable_type,
            draft.risk_level,
            draft.requester_id,
            draft.owner_id,
        );
        task.metadata = draft.metadata;
        task.transition(TaskState::AwaitingOwner)
            .map_err(|error| TaskStoreError::Transition(error.to_string()))?;
        self.tasks
            .write()
            .map_err(|_| TaskStoreError::LockPoisoned)?
            .insert(task.task_id.clone(), task.clone());
        Ok(task)
    }

    fn get(&self, task_id: &str) -> Result<Task, TaskStoreError> {
        self.tasks
            .read()
            .map_err(|_| TaskStoreError::LockPoisoned)?
            .get(task_id)
            .cloned()
            .ok_or_else(|| TaskStoreError::NotFound(task_id.to_string()))
    }

    fn list(&self) -> Result<Vec<Task>, TaskStoreError> {
        let mut tasks: Vec<Task> = self
            .tasks
            .read()
            .map_err(|_| TaskStoreError::LockPoisoned)?
            .values()
            .cloned()
            .collect();
        tasks.sort_by_key(|task| std::cmp::Reverse(task.updated_at));
        Ok(tasks)
    }

    fn transition(&self, task_id: &str, next: TaskState) -> Result<Task, TaskStoreError> {
        let mut tasks = self
            .tasks
            .write()
            .map_err(|_| TaskStoreError::LockPoisoned)?;
        let task = tasks
            .get_mut(task_id)
            .ok_or_else(|| TaskStoreError::NotFound(task_id.to_string()))?;
        task.transition(next)
            .map_err(|error| TaskStoreError::Transition(error.to_string()))?;
        Ok(task.clone())
    }

    fn update_metadata(&self, task_id: &str, metadata: Value) -> Result<Task, TaskStoreError> {
        let mut tasks = self
            .tasks
            .write()
            .map_err(|_| TaskStoreError::LockPoisoned)?;
        let task = tasks
            .get_mut(task_id)
            .ok_or_else(|| TaskStoreError::NotFound(task_id.to_string()))?;
        task.metadata = metadata;
        task.updated_at = chrono::Utc::now();
        Ok(task.clone())
    }

    fn save(&self, mut task: Task) -> Result<Task, TaskStoreError> {
        task.updated_at = chrono::Utc::now();
        self.tasks
            .write()
            .map_err(|_| TaskStoreError::LockPoisoned)?
            .insert(task.task_id.clone(), task.clone());
        Ok(task)
    }

    fn remove(&self, task_id: &str) -> Result<(), TaskStoreError> {
        self.tasks
            .write()
            .map_err(|_| TaskStoreError::LockPoisoned)?
            .remove(task_id)
            .map(|_| ())
            .ok_or_else(|| TaskStoreError::NotFound(task_id.to_string()))
    }
}

/// 基于本地 JSON 文件的持久化任务存储。
///
/// 每次写入先写临时文件再原子替换，避免进程中断留下半个文件。
pub struct FileTaskStore {
    path: PathBuf,
    tasks: RwLock<HashMap<String, Task>>,
}

impl FileTaskStore {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, TaskStoreError> {
        let path = path.as_ref().to_path_buf();
        let mut tasks = HashMap::new();
        if path.exists() {
            match std::fs::read_to_string(&path) {
                Ok(raw) => match serde_json::from_str::<Vec<Task>>(&raw) {
                    Ok(items) => {
                        for task in items {
                            tasks.insert(task.task_id.clone(), task);
                        }
                    }
                    Err(_) => {
                        let stamp = chrono::Utc::now().format("%Y%m%d%H%M%S");
                        let backup = path.with_extension(format!("corrupt-{stamp}.json"));
                        let _ = std::fs::rename(&path, backup);
                    }
                },
                Err(error) => return Err(TaskStoreError::Io(error.to_string())),
            }
        }
        Ok(Self {
            path,
            tasks: RwLock::new(tasks),
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn persist(&self, tasks: &HashMap<String, Task>) -> Result<(), TaskStoreError> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|error| TaskStoreError::Io(error.to_string()))?;
        }
        let mut values: Vec<&Task> = tasks.values().collect();
        values.sort_by_key(|task| task.created_at);
        let payload = serde_json::to_vec_pretty(&values)
            .map_err(|error| TaskStoreError::Serialize(error.to_string()))?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, payload).map_err(|error| TaskStoreError::Io(error.to_string()))?;
        std::fs::rename(&tmp, &self.path).map_err(|error| TaskStoreError::Io(error.to_string()))?;
        Ok(())
    }
}

impl TaskStore for FileTaskStore {
    fn create_proposal(&self, draft: ProposalDraft) -> Result<Task, TaskStoreError> {
        let mut task = Task::new(
            draft.title,
            draft.objective,
            draft.deliverable_type,
            draft.risk_level,
            draft.requester_id,
            draft.owner_id,
        );
        task.metadata = draft.metadata;
        task.transition(TaskState::AwaitingOwner)
            .map_err(|error| TaskStoreError::Transition(error.to_string()))?;
        let mut tasks = self
            .tasks
            .write()
            .map_err(|_| TaskStoreError::LockPoisoned)?;
        tasks.insert(task.task_id.clone(), task.clone());
        if let Err(error) = self.persist(&tasks) {
            tasks.remove(&task.task_id);
            return Err(error);
        }
        Ok(task)
    }

    fn get(&self, task_id: &str) -> Result<Task, TaskStoreError> {
        self.tasks
            .read()
            .map_err(|_| TaskStoreError::LockPoisoned)?
            .get(task_id)
            .cloned()
            .ok_or_else(|| TaskStoreError::NotFound(task_id.to_string()))
    }

    fn list(&self) -> Result<Vec<Task>, TaskStoreError> {
        let mut tasks: Vec<Task> = self
            .tasks
            .read()
            .map_err(|_| TaskStoreError::LockPoisoned)?
            .values()
            .cloned()
            .collect();
        tasks.sort_by_key(|task| std::cmp::Reverse(task.updated_at));
        Ok(tasks)
    }

    fn transition(&self, task_id: &str, next: TaskState) -> Result<Task, TaskStoreError> {
        let mut tasks = self
            .tasks
            .write()
            .map_err(|_| TaskStoreError::LockPoisoned)?;
        let previous = tasks
            .get(task_id)
            .cloned()
            .ok_or_else(|| TaskStoreError::NotFound(task_id.to_string()))?;
        let task = tasks
            .get_mut(task_id)
            .ok_or_else(|| TaskStoreError::NotFound(task_id.to_string()))?;
        task.transition(next.clone())
            .map_err(|error| TaskStoreError::Transition(error.to_string()))?;
        let updated = task.clone();
        if let Err(error) = self.persist(&tasks) {
            tasks.insert(previous.task_id.clone(), previous);
            return Err(error);
        }
        Ok(updated)
    }

    fn update_metadata(&self, task_id: &str, metadata: Value) -> Result<Task, TaskStoreError> {
        let mut tasks = self
            .tasks
            .write()
            .map_err(|_| TaskStoreError::LockPoisoned)?;
        let previous = tasks
            .get(task_id)
            .cloned()
            .ok_or_else(|| TaskStoreError::NotFound(task_id.to_string()))?;
        let task = tasks
            .get_mut(task_id)
            .ok_or_else(|| TaskStoreError::NotFound(task_id.to_string()))?;
        task.metadata = metadata;
        task.updated_at = chrono::Utc::now();
        let updated = task.clone();
        if let Err(error) = self.persist(&tasks) {
            tasks.insert(previous.task_id.clone(), previous);
            return Err(error);
        }
        Ok(updated)
    }

    fn save(&self, mut task: Task) -> Result<Task, TaskStoreError> {
        task.updated_at = chrono::Utc::now();
        let mut tasks = self
            .tasks
            .write()
            .map_err(|_| TaskStoreError::LockPoisoned)?;
        tasks.insert(task.task_id.clone(), task.clone());
        self.persist(&tasks)?;
        Ok(task)
    }

    fn remove(&self, task_id: &str) -> Result<(), TaskStoreError> {
        let mut tasks = self
            .tasks
            .write()
            .map_err(|_| TaskStoreError::LockPoisoned)?;
        let previous = tasks
            .remove(task_id)
            .ok_or_else(|| TaskStoreError::NotFound(task_id.to_string()))?;
        if let Err(error) = self.persist(&tasks) {
            tasks.insert(previous.task_id.clone(), previous);
            return Err(error);
        }
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    fn draft() -> ProposalDraft {
        ProposalDraft::new(
            "test",
            "objective",
            DeliverableType::MessageDraft,
            RiskLevel::L1,
            "colleague",
            "owner",
        )
    }

    #[test]
    fn proposal_starts_awaiting_owner_and_can_be_queued() {
        let store = InMemoryTaskStore::default();
        let task = store.create_proposal(draft()).unwrap();
        assert_eq!(task.state, TaskState::AwaitingOwner);
        let queued = store.transition(&task.task_id, TaskState::Queued).unwrap();
        assert_eq!(queued.state, TaskState::Queued);
    }

    #[test]
    fn rejects_invalid_transition() {
        let store = InMemoryTaskStore::default();
        let task = store.create_proposal(draft()).unwrap();
        assert!(
            store
                .transition(&task.task_id, TaskState::Completed)
                .is_err()
        );
    }
    #[test]
    fn file_store_survives_reopen() {
        let dir = std::env::temp_dir().join(format!("twin-tasks-test-{}", uuid::Uuid::new_v4()));
        let path = dir.join("tasks.json");
        {
            let store = FileTaskStore::open(&path).unwrap();
            let task = store.create_proposal(draft()).unwrap();
            store.transition(&task.task_id, TaskState::Queued).unwrap();
        }
        let reopened = FileTaskStore::open(&path).unwrap();
        let tasks = reopened.list().unwrap();
        assert_eq!(tasks.len(), 1);
        assert_eq!(tasks[0].state, TaskState::Queued);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
