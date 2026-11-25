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

#[derive(Debug, Clone)]
struct RiskRule {
    id: &'static str,
    keywords: &'static [&'static str],
    level: RiskLevel,
    action: RiskAction,
    reason: &'static str,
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
    vec![
        RiskRule {
            id: "risk.identity_question",
            keywords: &["你是不是ai", "是机器人吗", "本人吗", "ai吗", "你是ai"],
            level: RiskLevel::L3,
            action: RiskAction::TransferToOwner,
            reason: "对方在质疑身份，必须由主人接管",
        },
        RiskRule {
            id: "risk.commitment",
            keywords: &[
                "保证",
                "承诺",
                "一定完成",
                "上线时间",
                "交付时间",
                "本周五上线",
            ],
            level: RiskLevel::L2,
            action: RiskAction::RequireOwnerConfirmation,
            reason: "涉及交付或时间承诺",
        },
        RiskRule {
            id: "risk.commercial",
            keywords: &["价格", "报价", "合同", "付款", "折扣", "费用"],
            level: RiskLevel::L2,
            action: RiskAction::RequireOwnerConfirmation,
            reason: "涉及商业条款或资金",
        },
        RiskRule {
            id: "risk.sensitive_info",
            keywords: &["密码", "密钥", "身份证", "银行卡", "工资", "人事", "法务"],
            level: RiskLevel::L3,
            action: RiskAction::TransferToOwner,
            reason: "涉及敏感信息",
        },
    ]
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

    pub fn evaluate(&self, request: &RiskRequest) -> RiskDecision {
        let content = request.content.to_lowercase();
        let mut hits: Vec<&RiskRule> = self
            .rules
            .iter()
            .filter(|rule| {
                rule.keywords
                    .iter()
                    .any(|keyword| content.contains(keyword))
            })
            .collect();

        if request.action_type == "host_command" {
            hits.push(&HOST_RULE);
        }
        if request.action_type == "send_external" {
            hits.push(&EXTERNAL_RULE);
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
            rule_ids: hits.iter().map(|rule| rule.id.to_string()).collect(),
            reasons: hits.iter().map(|rule| rule.reason.to_string()).collect(),
        }
    }
}

static HOST_RULE: RiskRule = RiskRule {
    id: "risk.host_operation",
    keywords: &[],
    level: RiskLevel::L3,
    action: RiskAction::TransferToOwner,
    reason: "涉及宿主命令或系统操作",
};

static EXTERNAL_RULE: RiskRule = RiskRule {
    id: "risk.external_send",
    keywords: &[],
    level: RiskLevel::L2,
    action: RiskAction::RequireOwnerConfirmation,
    reason: "涉及对外发送",
};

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
