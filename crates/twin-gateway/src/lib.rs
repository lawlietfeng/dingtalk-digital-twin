use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;
use twin_dws::{DwsClient, DwsError};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SendMessageRequest {
    /// 群聊目标。设置后按群会话发送，忽略单聊接收人。
    #[serde(default)]
    pub conversation_id: Option<String>,
    pub target_open_dingtalk_id: String,
    pub content: String,
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SendMessageResult {
    pub open_task_id: String,
    pub open_message_id: Option<String>,
    pub send_status: String,
    pub raw: Value,
}

#[derive(Debug, Error)]
pub enum GatewayError {
    #[error("DWS error: {0}")]
    Dws(#[from] DwsError),
    #[error("DWS returned an unexpected response: {0}")]
    InvalidResponse(String),
    #[error("message delivery status unknown")]
    DeliveryUnknown,
}

#[derive(Clone)]
pub struct DingTalkGateway {
    dws: DwsClient,
}

impl DingTalkGateway {
    pub fn new(dws: DwsClient) -> Self {
        Self { dws }
    }

    pub async fn send_message(
        &self,
        request: SendMessageRequest,
    ) -> Result<SendMessageResult, GatewayError> {
        let conversation_id = request
            .conversation_id
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let raw = if let Some(conversation_id) = conversation_id {
            self.dws
                .send_group_message(conversation_id, &request.content, &request.idempotency_key)
                .await?
        } else {
            self.dws
                .send_message(
                    &request.target_open_dingtalk_id,
                    &request.content,
                    &request.idempotency_key,
                )
                .await?
        };
        let open_task_id = raw
            .pointer("/data/result/openTaskId")
            .and_then(Value::as_str)
            .ok_or_else(|| GatewayError::InvalidResponse(raw.to_string()))?
            .to_string();

        for attempt in 0..6 {
            if attempt > 0 {
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            }
            let status = self.dws.query_send_status(&open_task_id).await?;
            let open_message_id = status
                .pointer("/result/openMessageId")
                .or_else(|| status.pointer("/messageRef/openMessageId"))
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            let send_status = status
                .pointer("/result/sendStatus")
                .and_then(Value::as_str)
                .unwrap_or("unknown")
                .to_string();
            if send_status != "PROCESSING" && send_status != "PENDING" {
                return Ok(SendMessageResult {
                    open_task_id,
                    open_message_id,
                    send_status,
                    raw: status,
                });
            }
        }

        Ok(SendMessageResult {
            open_task_id,
            open_message_id: None,
            send_status: "delivery_unknown".to_string(),
            raw,
        })
    }

    pub async fn mark_read(
        &self,
        conversation_id: &str,
        message_id: &str,
    ) -> Result<Value, GatewayError> {
        Ok(self.dws.mark_read(conversation_id, message_id).await?)
    }

    pub async fn clear_red_point(&self, conversation_id: &str) -> Result<Value, GatewayError> {
        Ok(self.dws.clear_red_point(conversation_id).await?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn send_request_is_serializable() {
        let request = SendMessageRequest {
            conversation_id: None,
            target_open_dingtalk_id: "target".to_string(),
            content: "hello".to_string(),
            idempotency_key: "key".to_string(),
        };
        assert!(serde_json::to_string(&request).unwrap().contains("hello"));
    }

    #[test]
    fn request_accepts_missing_conversation_id() {
        let request: SendMessageRequest = serde_json::from_value(serde_json::json!({
            "target_open_dingtalk_id": "target",
            "content": "hello",
            "idempotency_key": "key"
        }))
        .unwrap();
        assert!(request.conversation_id.is_none());
    }
}
