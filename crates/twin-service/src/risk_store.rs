use std::path::{Path, PathBuf};
use std::sync::RwLock;

use twin_risk::{RiskDecision, RiskEngine, RiskRequest, RiskRule};

pub struct RiskRuleStore {
    path: PathBuf,
    rules: RwLock<Vec<RiskRule>>,
}

impl RiskRuleStore {
    pub fn open(path: impl AsRef<Path>) -> Self {
        let path = path.as_ref().to_path_buf();
        let rules = std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<RiskRule>>(&raw).ok())
            .unwrap_or_else(|| RiskEngine::new().rules());
        Self {
            path,
            rules: RwLock::new(rules),
        }
    }

    pub fn rules(&self) -> Vec<RiskRule> {
        self.rules
            .read()
            .map(|value| value.clone())
            .unwrap_or_default()
    }

    pub fn set(&self, rules: Vec<RiskRule>) -> Result<Vec<RiskRule>, String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        let payload = serde_json::to_vec_pretty(&rules).map_err(|error| error.to_string())?;
        let tmp = self.path.with_extension("json.tmp");
        std::fs::write(&tmp, payload).map_err(|error| error.to_string())?;
        std::fs::rename(&tmp, &self.path).map_err(|error| error.to_string())?;
        if let Ok(mut guard) = self.rules.write() {
            *guard = rules.clone();
        }
        Ok(rules)
    }

    pub fn evaluate(&self, request: &RiskRequest) -> RiskDecision {
        RiskEngine::with_rules(self.rules()).evaluate(request)
    }
}
