use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

fn default_context_window() -> u32 {
    256_000
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelConfig {
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub model: String,
    #[serde(default = "default_context_window")]
    pub context_window: u32,
    #[serde(default)]
    pub reasoning: String,
}

impl Default for ModelConfig {
    fn default() -> Self {
        Self {
            base_url: String::new(),
            api_key: String::new(),
            model: String::new(),
            context_window: default_context_window(),
            reasoning: "high".to_string(),
        }
    }
}

impl ModelConfig {
    pub fn is_configured(&self) -> bool {
        !self.base_url.trim().is_empty() && !self.model.trim().is_empty()
    }

    pub fn masked(&self) -> Value {
        json!({
            "base_url": self.base_url,
            "api_key": mask_key(&self.api_key),
            "model": self.model,
            "context_window": self.context_window,
            "reasoning": self.reasoning,
            "configured": self.is_configured(),
        })
    }
}

fn mask_key(key: &str) -> String {
    let key = key.trim();
    if key.is_empty() {
        return String::new();
    }
    if key.chars().count() <= 8 {
        return "••••".to_string();
    }
    let chars: Vec<char> = key.chars().collect();
    let head: String = chars.iter().take(4).collect();
    let tail: String = chars.iter().skip(chars.len() - 4).collect();
    format!("{head}••••{tail}")
}

/// 模型配置保存在本机数据目录。
pub struct ModelConfigStore {
    path: PathBuf,
    config: RwLock<ModelConfig>,
}

impl ModelConfigStore {
    pub fn open(path: impl AsRef<Path>) -> Self {
        let path = path.as_ref().to_path_buf();
        let config = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<ModelConfig>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            config: RwLock::new(config),
        }
    }

    pub fn get(&self) -> ModelConfig {
        self.config
            .read()
            .map(|value| value.clone())
            .unwrap_or_default()
    }

    pub fn set(&self, config: ModelConfig) -> Result<ModelConfig, String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let payload = serde_json::to_vec_pretty(&config).map_err(|error| error.to_string())?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, payload).map_err(|error| error.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|error| error.to_string())?;
        if let Ok(mut guard) = self.config.write() {
            *guard = config.clone();
        }
        Ok(config)
    }
}

fn endpoint(base_url: &str, path: &str) -> String {
    format!(
        "{}/{}",
        base_url.trim_end_matches('/'),
        path.trim_start_matches('/')
    )
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|error| error.to_string())
}

/// 调用 OpenAI 兼容的 /chat/completions，返回纯文本回复。
pub async fn complete(config: &ModelConfig, system: &str, user: &str) -> Result<String, String> {
    if !config.is_configured() {
        return Err("模型未配置，请先在 Agent 与权限里填写 Base URL 和模型".to_string());
    }
    let mut body = json!({
        "model": config.model,
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": user }
        ],
        "temperature": 0.4,
        "stream": false
    });
    if !config.reasoning.trim().is_empty() {
        body["reasoning_effort"] = json!(config.reasoning);
    }

    let response = http_client()?
        .post(endpoint(&config.base_url, "chat/completions"))
        .bearer_auth(config.api_key.trim())
        .json(&body)
        .send()
        .await
        .map_err(|error| format!("模型请求失败：{error}"))?;
    let status = response.status();
    let text = response
        .text()
        .await
        .map_err(|error| format!("读取模型响应失败：{error}"))?;
    if !status.is_success() {
        return Err(format!("模型返回 HTTP {status}：{}", truncate(&text, 400)));
    }
    let value: Value =
        serde_json::from_str(&text).map_err(|error| format!("模型响应不是合法 JSON：{error}"))?;
    let content = extract_content(&value);
    if content.trim().is_empty() {
        return Err("模型返回了空内容".to_string());
    }
    Ok(content.trim().to_string())
}

/// 读取 /models，返回模型 ID 列表。
pub async fn list_models(config: &ModelConfig) -> Result<Vec<String>, String> {
    if config.base_url.trim().is_empty() {
        return Err("Base URL 为空".to_string());
    }
    let response = http_client()?
        .get(endpoint(&config.base_url, "models"))
        .bearer_auth(config.api_key.trim())
        .send()
        .await
        .map_err(|error| format!("连接失败：{error}"))?;
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("接口返回 HTTP {status}：{}", truncate(&text, 300)));
    }
    let value: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    let items = value
        .get("data")
        .and_then(Value::as_array)
        .or_else(|| value.get("models").and_then(Value::as_array));
    let models = items
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    item.get("id")
                        .and_then(Value::as_str)
                        .or_else(|| item.get("name").and_then(Value::as_str))
                        .map(ToOwned::to_owned)
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    Ok(models)
}

fn extract_content(value: &Value) -> String {
    let content = value.pointer("/choices/0/message/content");
    match content {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(parts)) => parts
            .iter()
            .filter_map(|part| {
                part.get("text")
                    .and_then(Value::as_str)
                    .or_else(|| part.as_str())
            })
            .collect::<Vec<_>>()
            .join(""),
        _ => String::new(),
    }
}

fn truncate(value: &str, limit: usize) -> String {
    value.chars().take(limit).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_api_key() {
        assert_eq!(mask_key("sk-1234567890"), "sk-1••••7890");
        assert_eq!(mask_key("short"), "••••");
        assert_eq!(mask_key(""), "");
    }

    #[test]
    fn extracts_string_and_array_content() {
        assert_eq!(
            extract_content(&json!({ "choices": [{ "message": { "content": "hi" } }] })),
            "hi"
        );
        assert_eq!(
            extract_content(&json!({
                "choices": [{ "message": { "content": [{ "text": "a" }, { "text": "b" }] } }]
            })),
            "ab"
        );
    }

    #[test]
    fn endpoint_handles_trailing_slash() {
        assert_eq!(
            endpoint("https://api.example.com/v1/", "chat/completions"),
            "https://api.example.com/v1/chat/completions"
        );
    }
}
