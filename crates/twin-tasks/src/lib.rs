use serde_json::Value;
use std::collections::HashMap;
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
}

pub trait TaskStore: Send + Sync {
    fn create_proposal(&self, draft: ProposalDraft) -> Result<Task, TaskStoreError>;
    fn get(&self, task_id: &str) -> Result<Task, TaskStoreError>;
    fn list(&self) -> Result<Vec<Task>, TaskStoreError>;
    fn transition(&self, task_id: &str, next: TaskState) -> Result<Task, TaskStoreError>;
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
}
