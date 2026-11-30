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

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;
    use twin_core::RiskLevel;
    use twin_risk::RiskAction;

    #[test]
    fn missing_file_uses_default_risk_rules() {
        let dir = tempdir().unwrap();
        let store = RiskRuleStore::open(dir.path().join("risk_rules.json"));
        let rules = store.rules();
        assert!(!rules.is_empty());
        assert!(rules.iter().any(|rule| rule.id == "risk.commitment"));
    }

    #[test]
    fn custom_rules_persist_and_drive_evaluation() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("risk_rules.json");
        let store = RiskRuleStore::open(&path);
        let rules = vec![RiskRule {
            id: "risk.test".to_string(),
            keywords: vec!["测试关键词".to_string()],
            level: RiskLevel::L4,
            action: RiskAction::Block,
            reason: "命中测试规则".to_string(),
        }];

        store.set(rules.clone()).unwrap();
        let decision = store.evaluate(&RiskRequest {
            content: "这里包含测试关键词".to_string(),
            action_type: "message_reply".to_string(),
            recipient_kind: None,
        });
        assert_eq!(decision.level, RiskLevel::L4);
        assert_eq!(decision.action, RiskAction::Block);
        assert_eq!(decision.rule_ids, vec!["risk.test"]);

        let reopened = RiskRuleStore::open(&path);
        let loaded = reopened.rules();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].id, "risk.test");
        assert_eq!(loaded[0].keywords, vec!["测试关键词"]);
        assert_eq!(loaded[0].reason, "命中测试规则");
    }

    #[test]
    fn unmatched_content_is_allowed() {
        let dir = tempdir().unwrap();
        let store = RiskRuleStore::open(dir.path().join("risk_rules.json"));
        let decision = store.evaluate(&RiskRequest {
            content: "普通回复".to_string(),
            action_type: "message_reply".to_string(),
            recipient_kind: None,
        });
        assert_eq!(decision.level, RiskLevel::L0);
        assert_eq!(decision.action, RiskAction::Allow);
    }
}
