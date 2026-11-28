use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::broadcast;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct EventEnvelope {
    #[serde(rename = "type")]
    pub event_type: String,
    pub event_id: String,
    pub occurred_at: DateTime<Utc>,
    pub data: Value,
}

#[derive(Clone)]
pub struct EventBus {
    sender: broadcast::Sender<EventEnvelope>,
}

impl EventBus {
    pub fn new(capacity: usize) -> Self {
        let (sender, _) = broadcast::channel(capacity);
        Self { sender }
    }

    pub fn publish(&self, event_type: impl Into<String>, data: Value) -> EventEnvelope {
        let event = EventEnvelope {
            event_type: event_type.into(),
            event_id: Uuid::new_v4().to_string(),
            occurred_at: Utc::now(),
            data,
        };
        let _ = self.sender.send(event.clone());
        event
    }

    pub fn subscribe(&self) -> broadcast::Receiver<EventEnvelope> {
        self.sender.subscribe()
    }
}

impl Default for EventBus {
    fn default() -> Self {
        Self::new(256)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn publishes_and_receives_events() {
        let bus = EventBus::default();
        let mut receiver = bus.subscribe();
        bus.publish("service.ready", serde_json::json!({ "ok": true }));
        let event = receiver.recv().await.unwrap();
        assert_eq!(event.event_type, "service.ready");
    }

    #[test]
    fn serializes_canonical_event_fields() {
        let event = EventEnvelope {
            event_type: "task.state.changed".to_string(),
            event_id: "evt-1".to_string(),
            occurred_at: Utc::now(),
            data: serde_json::json!({ "taskId": "t-1" }),
        };
        let value = serde_json::to_value(event).unwrap();
        assert_eq!(value["type"], "task.state.changed");
        assert_eq!(value["event_id"], "evt-1");
        assert!(value.get("occurred_at").is_some());
        assert!(value.get("data").is_some());
        assert!(value.get("eventId").is_none());
    }
}
