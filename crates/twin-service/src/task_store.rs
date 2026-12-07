use crate::storage::JsonStore;
use std::collections::HashMap;
#[cfg(test)]
use std::path::Path;
use std::sync::RwLock;
use twin_core::{Task, TaskState};
use twin_tasks::{ProposalDraft, TaskStore, TaskStoreError};

/// 任务存储：内存更新 + JsonStore 持久化。生产环境由 SQLCipher 数据库承载。
pub struct JsonTaskStore {
    store: JsonStore,
    tasks: RwLock<HashMap<String, Task>>,
}

impl JsonTaskStore {
    #[cfg(test)]
    pub fn open(path: impl AsRef<Path>) -> Result<Self, TaskStoreError> {
        Self::from_store(JsonStore::file(path))
    }

    pub fn from_store(store: JsonStore) -> Result<Self, TaskStoreError> {
        let bytes = store
            .read()
            .map_err(|error| TaskStoreError::Io(error.to_string()))?;
        let mut tasks = HashMap::new();
        if let Some(bytes) = bytes {
            let items = serde_json::from_slice::<Vec<Task>>(&bytes)
                .map_err(|error| TaskStoreError::Serialize(error.to_string()))?;
            for task in items {
                tasks.insert(task.task_id.clone(), task);
            }
        }
        Ok(Self {
            store,
            tasks: RwLock::new(tasks),
        })
    }

    fn persist(&self, tasks: &HashMap<String, Task>) -> Result<(), TaskStoreError> {
        let mut values: Vec<&Task> = tasks.values().collect();
        values.sort_by_key(|task| task.created_at);
        let payload = serde_json::to_vec(&values)
            .map_err(|error| TaskStoreError::Serialize(error.to_string()))?;
        self.store
            .write(&payload)
            .map_err(|error| TaskStoreError::Io(error.to_string()))
    }
}

impl TaskStore for JsonTaskStore {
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
        let mut task = previous.clone();
        task.transition(next)
            .map_err(|error| TaskStoreError::Transition(error.to_string()))?;
        tasks.insert(task_id.to_string(), task.clone());
        if let Err(error) = self.persist(&tasks) {
            tasks.insert(task_id.to_string(), previous);
            return Err(error);
        }
        Ok(task)
    }

    fn update_metadata(
        &self,
        task_id: &str,
        metadata: serde_json::Value,
    ) -> Result<Task, TaskStoreError> {
        let mut tasks = self
            .tasks
            .write()
            .map_err(|_| TaskStoreError::LockPoisoned)?;
        let previous = tasks
            .get(task_id)
            .cloned()
            .ok_or_else(|| TaskStoreError::NotFound(task_id.to_string()))?;
        let mut task = previous.clone();
        task.metadata = metadata;
        task.updated_at = chrono::Utc::now();
        tasks.insert(task_id.to_string(), task.clone());
        if let Err(error) = self.persist(&tasks) {
            tasks.insert(task_id.to_string(), previous);
            return Err(error);
        }
        Ok(task)
    }

    fn save(&self, mut task: Task) -> Result<Task, TaskStoreError> {
        task.updated_at = chrono::Utc::now();
        let mut tasks = self
            .tasks
            .write()
            .map_err(|_| TaskStoreError::LockPoisoned)?;
        let previous = tasks.insert(task.task_id.clone(), task.clone());
        if let Err(error) = self.persist(&tasks) {
            if let Some(previous) = previous {
                tasks.insert(task.task_id.clone(), previous);
            } else {
                tasks.remove(&task.task_id);
            }
            return Err(error);
        }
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
            tasks.insert(task_id.to_string(), previous);
            return Err(error);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;
    use twin_core::{DeliverableType, RiskLevel};

    fn draft() -> ProposalDraft {
        ProposalDraft::new(
            "标题",
            "目标",
            DeliverableType::MessageDraft,
            RiskLevel::L0,
            "requester",
            "owner",
        )
    }

    #[test]
    fn tasks_persist_and_reopen() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("tasks.json");
        let store = JsonTaskStore::open(&path).unwrap();
        let task = store.create_proposal(draft()).unwrap();
        drop(store);

        let reopened = JsonTaskStore::open(&path).unwrap();
        assert_eq!(reopened.get(&task.task_id).unwrap().title, "标题");
    }
}
