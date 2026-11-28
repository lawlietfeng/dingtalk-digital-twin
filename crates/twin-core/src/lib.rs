use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub type Id = String;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TaskState {
    Proposed,
    AwaitingOwner,
    Queued,
    Running,
    Blocked,
    AwaitingReview,
    Completed,
    Failed,
    Canceled,
}

impl TaskState {
    pub fn can_transition_to(&self, next: &TaskState) -> bool {
        use TaskState::*;
        matches!(
            (self, next),
            (Proposed, AwaitingOwner)
                | (Proposed, Canceled)
                | (AwaitingOwner, Queued)
                | (AwaitingOwner, Failed)
                | (AwaitingOwner, Canceled)
                | (Queued, Running)
                | (Queued, Canceled)
                | (Running, Blocked)
                | (Running, AwaitingReview)
                | (Running, Failed)
                | (Running, Canceled)
                | (Blocked, AwaitingOwner)
                | (Blocked, Running)
                | (Blocked, Failed)
                | (Blocked, Canceled)
                | (AwaitingReview, Completed)
                | (AwaitingReview, Running)
                | (AwaitingReview, Failed)
                | (AwaitingReview, Canceled)
                | (Completed, AwaitingReview)
        )
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RiskLevel {
    L0,
    L1,
    L2,
    L3,
    L4,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DeliverableType {
    CodeBranch,
    DocumentVersion,
    AiTableChangeSet,
    CalendarChange,
    TodoChange,
    MessageDraft,
    Report,
    Presentation,
    Spreadsheet,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Deliverable {
    pub deliverable_id: Id,
    pub task_id: Id,
    pub deliverable_type: DeliverableType,
    pub version: u32,
    pub status: String,
    pub summary: String,
    pub location: serde_json::Value,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Task {
    pub task_id: Id,
    pub title: String,
    pub objective: String,
    pub state: TaskState,
    pub deliverable_type: DeliverableType,
    pub risk_level: RiskLevel,
    pub requester_id: Id,
    pub owner_id: Id,
    pub metadata: serde_json::Value,
    #[serde(default)]
    pub deliverables: Vec<Deliverable>,
    #[serde(default)]
    pub evidence: Vec<Evidence>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

impl Task {
    pub fn new(
        title: impl Into<String>,
        objective: impl Into<String>,
        deliverable_type: DeliverableType,
        risk_level: RiskLevel,
        requester_id: impl Into<Id>,
        owner_id: impl Into<Id>,
    ) -> Self {
        let now = Utc::now();
        Self {
            task_id: Uuid::new_v4().to_string(),
            title: title.into(),
            objective: objective.into(),
            state: TaskState::Proposed,
            deliverable_type,
            risk_level,
            requester_id: requester_id.into(),
            owner_id: owner_id.into(),
            metadata: serde_json::json!({}),
            deliverables: Vec::new(),
            evidence: Vec::new(),
            created_at: now,
            updated_at: now,
        }
    }

    pub fn transition(&mut self, next: TaskState) -> Result<(), TaskTransitionError> {
        if !self.state.can_transition_to(&next) {
            return Err(TaskTransitionError {
                from: self.state.clone(),
                to: next,
            });
        }
        self.state = next;
        self.updated_at = Utc::now();
        Ok(())
    }
}

#[derive(Debug, thiserror::Error)]
#[error("invalid task transition: {from:?} -> {to:?}")]
pub struct TaskTransitionError {
    pub from: TaskState,
    pub to: TaskState,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Evidence {
    pub evidence_id: Id,
    pub task_id: Id,
    pub deliverable_id: Option<Id>,
    pub kind: String,
    pub summary: String,
    pub source: String,
    pub payload_ref: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiErrorBody {
    pub code: String,
    pub message: String,
    pub retryable: bool,
    pub details: serde_json::Value,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn task_state_machine_rejects_completion_from_proposed() {
        let mut task = Task::new(
            "test",
            "test",
            DeliverableType::MessageDraft,
            RiskLevel::L1,
            "person-a",
            "person-b",
        );
        assert!(task.transition(TaskState::Completed).is_err());
        assert!(task.transition(TaskState::AwaitingOwner).is_ok());
        assert!(task.transition(TaskState::Queued).is_ok());
        assert!(task.transition(TaskState::Running).is_ok());
        assert!(task.transition(TaskState::AwaitingReview).is_ok());
        assert!(task.transition(TaskState::Completed).is_ok());
    }
}
