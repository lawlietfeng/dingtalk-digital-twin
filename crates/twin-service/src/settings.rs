use std::path::{Path, PathBuf};
use std::sync::RwLock;

use serde::{Deserialize, Serialize};

fn default_true() -> bool {
    true
}

fn default_group_mode() -> String {
    "at_me".to_string()
}

fn default_media_dir() -> String {
    "work/media".to_string()
}

fn default_noise_keywords() -> Vec<String> {
    [
        "助手",
        "通知",
        "云效",
        "机器人",
        "服务号",
        "工作通知",
        "系统消息",
        "钉钉管理",
    ]
    .iter()
    .map(|value| value.to_string())
    .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Settings {
    #[serde(default = "default_true")]
    pub auto_draft: bool,
    #[serde(default = "default_true")]
    pub auto_verify_low_risk: bool,
    #[serde(default = "default_true")]
    pub notifications: bool,
    #[serde(default = "default_group_mode")]
    pub group_mode: String,
    #[serde(default = "default_noise_keywords")]
    pub noise_keywords: Vec<String>,
    #[serde(default = "default_media_dir")]
    pub media_dir: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            auto_draft: true,
            auto_verify_low_risk: true,
            notifications: true,
            group_mode: default_group_mode(),
            noise_keywords: default_noise_keywords(),
            media_dir: default_media_dir(),
        }
    }
}

pub struct SettingsStore {
    path: PathBuf,
    settings: RwLock<Settings>,
}

impl SettingsStore {
    pub fn open(path: impl AsRef<Path>) -> Self {
        let path = path.as_ref().to_path_buf();
        let settings = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Settings>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            settings: RwLock::new(settings),
        }
    }

    pub fn get(&self) -> Settings {
        self.settings
            .read()
            .map(|value| value.clone())
            .unwrap_or_default()
    }

    pub fn set(&self, settings: Settings) -> Result<Settings, String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let payload = serde_json::to_vec_pretty(&settings).map_err(|error| error.to_string())?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, payload).map_err(|error| error.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|error| error.to_string())?;
        if let Ok(mut guard) = self.settings.write() {
            *guard = settings.clone();
        }
        Ok(settings)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn partial_json_uses_defaults_and_keeps_explicit_values() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("settings.json");
        std::fs::write(&path, r#"{"notifications":false,"group_mode":"all"}"#).unwrap();

        let settings = SettingsStore::open(&path).get();
        assert!(!settings.notifications);
        assert_eq!(settings.group_mode, "all");
        assert!(settings.auto_draft);
        assert!(settings.auto_verify_low_risk);
        assert_eq!(settings.media_dir, "work/media");
        assert!(settings.noise_keywords.contains(&"系统消息".to_string()));
    }

    #[test]
    fn set_persists_and_reloads_settings() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let store = SettingsStore::open(&path);
        let settings = Settings {
            auto_draft: false,
            auto_verify_low_risk: false,
            notifications: false,
            group_mode: "all".to_string(),
            noise_keywords: vec!["测试".to_string()],
            media_dir: "custom/media".to_string(),
        };

        store.set(settings.clone()).unwrap();
        let reopened = SettingsStore::open(&path).get();
        assert!(!reopened.auto_draft);
        assert_eq!(reopened.group_mode, "all");
        assert_eq!(reopened.noise_keywords, vec!["测试"]);
        assert_eq!(reopened.media_dir, "custom/media");
    }

    #[test]
    fn invalid_file_falls_back_to_defaults() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("settings.json");
        std::fs::write(&path, "not-json").unwrap();

        let settings = SettingsStore::open(&path).get();
        assert!(settings.auto_draft);
        assert_eq!(settings.group_mode, "at_me");
    }
}
