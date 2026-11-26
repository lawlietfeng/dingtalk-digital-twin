use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct GlobalPersona {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub tone: String,
    #[serde(default)]
    pub principles: String,
    #[serde(default)]
    pub boundaries: String,
    #[serde(default)]
    pub signature: String,
    #[serde(default)]
    pub updated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ConversationProfile {
    #[serde(default)]
    pub conversation_id: String,
    #[serde(default)]
    pub relationship: String,
    #[serde(default)]
    pub tone: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub updated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct PersonaFile {
    #[serde(default)]
    global: GlobalPersona,
    #[serde(default)]
    conversations: HashMap<String, ConversationProfile>,
}

pub struct PersonaStore {
    path: PathBuf,
    data: RwLock<PersonaFile>,
}

impl PersonaStore {
    pub fn open(path: impl AsRef<Path>) -> Self {
        let path = path.as_ref().to_path_buf();
        let data = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<PersonaFile>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            data: RwLock::new(data),
        }
    }

    fn persist(&self, data: &PersonaFile) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let payload = serde_json::to_vec_pretty(data).map_err(|error| error.to_string())?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, payload).map_err(|error| error.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn global(&self) -> GlobalPersona {
        self.data
            .read()
            .map(|value| value.global.clone())
            .unwrap_or_default()
    }

    pub fn set_global(&self, mut persona: GlobalPersona) -> Result<GlobalPersona, String> {
        persona.updated_at = Some(Utc::now());
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        data.global = persona.clone();
        self.persist(&data)?;
        Ok(persona)
    }

    pub fn conversation(&self, conversation_id: &str) -> Option<ConversationProfile> {
        self.data
            .read()
            .ok()
            .and_then(|value| value.conversations.get(conversation_id).cloned())
    }

    pub fn set_conversation(
        &self,
        conversation_id: &str,
        mut profile: ConversationProfile,
    ) -> Result<ConversationProfile, String> {
        profile.conversation_id = conversation_id.to_string();
        profile.updated_at = Some(Utc::now());
        let mut data = self.data.write().map_err(|error| error.to_string())?;
        data.conversations
            .insert(conversation_id.to_string(), profile.clone());
        self.persist(&data)?;
        Ok(profile)
    }

    pub fn conversations(&self) -> Vec<ConversationProfile> {
        self.data
            .read()
            .map(|value| value.conversations.values().cloned().collect())
            .unwrap_or_default()
    }
}
