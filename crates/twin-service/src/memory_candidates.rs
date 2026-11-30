use crate::persona::LearningSources;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use twin_memory::Node;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryCandidate {
    pub candidate_id: String,
    pub from_node: Node,
    pub to_node: Node,
    pub relation: String,
    pub confidence: f32,
    pub sources: Vec<String>,
    #[serde(default)]
    pub learning_sources: LearningSources,
    pub status: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

pub struct MemoryCandidateStore {
    path: PathBuf,
    candidates: RwLock<Vec<MemoryCandidate>>,
}

impl MemoryCandidateStore {
    pub fn open(path: impl AsRef<Path>) -> Self {
        let path = path.as_ref().to_path_buf();
        let candidates = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<MemoryCandidate>>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            candidates: RwLock::new(candidates),
        }
    }

    fn persist(&self, candidates: &[MemoryCandidate]) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let payload = serde_json::to_vec_pretty(candidates).map_err(|error| error.to_string())?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, payload).map_err(|error| error.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|error| error.to_string())?;
        Ok(())
    }

    pub fn create(
        &self,
        from_node: Node,
        to_node: Node,
        relation: String,
        confidence: f32,
        sources: Vec<String>,
        learning_sources: LearningSources,
    ) -> Result<MemoryCandidate, String> {
        let now = Utc::now();
        let candidate = MemoryCandidate {
            candidate_id: Uuid::new_v4().to_string(),
            from_node,
            to_node,
            relation,
            confidence: confidence.clamp(0.0, 1.0),
            sources,
            learning_sources,
            status: "pending".to_string(),
            created_at: now,
            updated_at: now,
        };
        let mut candidates = self
            .candidates
            .write()
            .map_err(|_| "memory candidate lock poisoned".to_string())?;
        candidates.push(candidate.clone());
        self.persist(&candidates)?;
        Ok(candidate)
    }

    pub fn list(&self, status: Option<&str>) -> Vec<MemoryCandidate> {
        let Ok(candidates) = self.candidates.read() else {
            return Vec::new();
        };
        candidates
            .iter()
            .filter(|item| status.map(|value| item.status == value).unwrap_or(true))
            .cloned()
            .collect()
    }

    pub fn get(&self, candidate_id: &str) -> Result<MemoryCandidate, String> {
        self.candidates
            .read()
            .map_err(|_| "memory candidate lock poisoned".to_string())?
            .iter()
            .find(|item| item.candidate_id == candidate_id)
            .cloned()
            .ok_or_else(|| "memory candidate not found".to_string())
    }

    pub fn set_status(&self, candidate_id: &str, status: &str) -> Result<MemoryCandidate, String> {
        let mut candidates = self
            .candidates
            .write()
            .map_err(|_| "memory candidate lock poisoned".to_string())?;
        let candidate = candidates
            .iter_mut()
            .find(|item| item.candidate_id == candidate_id)
            .ok_or_else(|| "memory candidate not found".to_string())?;
        if candidate.status != "pending" {
            return Err(format!("memory candidate is {}", candidate.status));
        }
        candidate.status = status.to_string();
        candidate.updated_at = Utc::now();
        let result = candidate.clone();
        self.persist(&candidates)?;
        Ok(result)
    }
}
