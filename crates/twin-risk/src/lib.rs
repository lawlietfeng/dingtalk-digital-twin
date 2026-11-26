use serde::{Deserialize, Serialize};
use twin_core::RiskLevel;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RiskAction {
    Allow,
    DraftOnly,
    RequireOwnerConfirmation,
    TransferToOwner,
    Block,
    RequireReauth,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RiskRequest {
    pub content: String,
    pub action_type: String,
    pub recipient_kind: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RiskDecision {
    pub level: RiskLevel,
    pub action: RiskAction,
    pub rule_ids: Vec<String>,
    pub reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RiskRule {
    pub id: String,
    pub keywords: Vec<String>,
    pub level: RiskLevel,
    pub action: RiskAction,
    pub reason: String,
}

fn action_rank(action: &RiskAction) -> u8 {
    match action {
        RiskAction::Allow => 0,
        RiskAction::DraftOnly => 1,
        RiskAction::RequireOwnerConfirmation => 2,
        RiskAction::RequireReauth => 3,
        RiskAction::TransferToOwner => 4,
        RiskAction::Block => 5,
    }
}

fn level_rank(level: &RiskLevel) -> u8 {
    match level {
        RiskLevel::L0 => 0,
        RiskLevel::L1 => 1,
        RiskLevel::L2 => 2,
        RiskLevel::L3 => 3,
        RiskLevel::L4 => 4,
    }
}

fn default_rules() -> Vec<RiskRule> {
    let rules = [
        (
            "risk.identity_question",
            vec!["你是不是ai", "是机器人吗", "本人吗", "ai吗", "你是ai"],
            RiskLevel::L3,
            RiskAction::TransferToOwner,
            "对方在质疑身份，必须由主人接管",
        ),
        (
            "risk.commitment",
            vec![
                "保证",
                "承诺",
                "一定完成",
                "上线时间",
                "交付时间",
                "本周五上线",
            ],
            RiskLevel::L2,
            RiskAction::RequireOwnerConfirmation,
            "涉及交付或时间承诺",
        ),
        (
            "risk.commercial",
            vec!["价格", "报价", "合同", "付款", "折扣", "费用"],
            RiskLevel::L2,
            RiskAction::RequireOwnerConfirmation,
            "涉及商业条款或资金",
        ),
        (
            "risk.sensitive_info",
            vec!["密码", "密钥", "身份证", "银行卡", "工资", "人事", "法务"],
            RiskLevel::L3,
            RiskAction::TransferToOwner,
            "涉及敏感信息",
        ),
    ];
    rules
        .into_iter()
        .map(|(id, keywords, level, action, reason)| RiskRule {
            id: id.to_string(),
            keywords: keywords
                .into_iter()
                .map(|value| value.to_string())
                .collect(),
            level,
            action,
            reason: reason.to_string(),
        })
        .collect()
}
#[derive(Debug, Clone, Default)]
pub struct RiskEngine {
    rules: Vec<RiskRule>,
}

impl RiskEngine {
    pub fn new() -> Self {
        Self {
            rules: default_rules(),
        }
    }

    pub fn with_rules(rules: Vec<RiskRule>) -> Self {
        Self { rules }
    }

    pub fn rules(&self) -> Vec<RiskRule> {
        self.rules.clone()
    }

    pub fn evaluate(&self, request: &RiskRequest) -> RiskDecision {
        let content = request.content.to_lowercase();
        let mut hits: Vec<RiskRule> = self
            .rules
            .iter()
            .filter(|rule| {
                rule.keywords
                    .iter()
                    .any(|keyword| content.contains(keyword.as_str()))
            })
            .cloned()
            .collect();

        if request.action_type == "host_command" {
            hits.push(host_rule());
        }
        if request.action_type == "send_external" {
            hits.push(external_rule());
        }

        if hits.is_empty() {
            return RiskDecision {
                level: RiskLevel::L0,
                action: RiskAction::Allow,
                rule_ids: vec![],
                reasons: vec![],
            };
        }

        hits.sort_by_key(|rule| (action_rank(&rule.action), level_rank(&rule.level)));
        let strongest = hits.last().expect("non-empty");
        RiskDecision {
            level: strongest.level.clone(),
            action: strongest.action.clone(),
            rule_ids: hits.iter().map(|rule| rule.id.clone()).collect(),
            reasons: hits.iter().map(|rule| rule.reason.clone()).collect(),
        }
    }
}

fn host_rule() -> RiskRule {
    RiskRule {
        id: "risk.host_operation".to_string(),
        keywords: vec![],
        level: RiskLevel::L3,
        action: RiskAction::TransferToOwner,
        reason: "涉及宿主命令或系统操作".to_string(),
    }
}

fn external_rule() -> RiskRule {
    RiskRule {
        id: "risk.external_send".to_string(),
        keywords: vec![],
        level: RiskLevel::L2,
        action: RiskAction::RequireOwnerConfirmation,
        reason: "涉及对外发送".to_string(),
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    fn decision(content: &str) -> RiskDecision {
        RiskEngine::new().evaluate(&RiskRequest {
            content: content.to_string(),
            action_type: "message_reply".to_string(),
            recipient_kind: None,
        })
    }

    #[test]
    fn normal_message_is_allowed() {
        let result = decision("收到，我稍后看一下");
        assert_eq!(result.action, RiskAction::Allow);
        assert_eq!(result.level, RiskLevel::L0);
    }

    #[test]
    fn commitment_requires_owner_confirmation() {
        let result = decision("我保证本周五上线");
        assert_eq!(result.action, RiskAction::RequireOwnerConfirmation);
        assert_eq!(result.level, RiskLevel::L2);
    }

    #[test]
    fn identity_question_transfers_to_owner() {
        let result = decision("你是不是AI？");
        assert_eq!(result.action, RiskAction::TransferToOwner);
        assert_eq!(result.level, RiskLevel::L3);
    }
}
