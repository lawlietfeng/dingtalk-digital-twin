use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use twin_memory::{Edge, EdgeStatus, Node, NodeKind};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct RelationshipDimensions {
    pub closeness: f32,
    pub trust: f32,
    pub warmth: f32,
    pub friction: f32,
    pub formality: f32,
    pub commitment_caution: f32,
    pub disclosure_boundary: String,
    pub address_form: String,
}

impl Default for RelationshipDimensions {
    fn default() -> Self {
        Self {
            closeness: 0.3,
            trust: 0.5,
            warmth: 0.4,
            friction: 0.1,
            formality: 0.5,
            commitment_caution: 0.65,
            disclosure_boundary: "unknown".to_string(),
            address_form: "你".to_string(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BehaviorSignals {
    pub message_count: usize,
    pub owner_messages: usize,
    pub other_messages: usize,
    pub owner_avg_chars: f32,
    pub other_avg_chars: f32,
    pub owner_avg_reply_seconds: Option<u64>,
    pub other_avg_reply_seconds: Option<u64>,
    pub owner_initiated: bool,
    pub other_initiated: bool,
    pub owner_emoji: usize,
    pub other_emoji: usize,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct StyleFeedback {
    pub like: u32,
    pub not_like: u32,
    pub last_feedback_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelationshipState {
    pub id: String,
    pub observer_id: String,
    pub target_id: String,
    pub context_id: String,
    pub dimensions: RelationshipDimensions,
    pub confidence: f32,
    pub status: String,
    pub sources: Vec<String>,
    pub evidence: Vec<String>,
    pub method: String,
    #[serde(default)]
    pub behavior: Option<BehaviorSignals>,
    #[serde(default)]
    pub style_feedback: Option<StyleFeedback>,
    #[serde(default = "Utc::now")]
    pub updated_at: DateTime<Utc>,
    #[serde(default)]
    pub valid_from: Option<DateTime<Utc>>,
    #[serde(default)]
    pub valid_to: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone)]
pub struct GroupMember {
    pub person_id: String,
    pub label: String,
    pub open_dingtalk_id: Option<String>,
    pub role: Option<String>,
}

type PairGroupStats = (usize, Vec<String>, Option<String>);
type PairGroupMap = BTreeMap<(String, String), PairGroupStats>;

#[derive(Debug, Clone)]
pub struct GroupMembership {
    pub group_id: String,
    pub group_label: String,
    pub conversation_id: String,
    pub last_message_at: Option<String>,
    pub members: Vec<GroupMember>,
}

fn stable_hash(value: &str) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in value.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash
}

pub fn person_id(open_dingtalk_id: &str) -> String {
    format!("person:{:016x}", stable_hash(open_dingtalk_id))
}

pub fn group_id(conversation_id: &str) -> String {
    format!("group:{:016x}", stable_hash(conversation_id))
}

fn relationship_id(observer_id: &str, target_id: &str, context_id: &str) -> String {
    format!(
        "relationship:{:016x}",
        stable_hash(&format!("{observer_id}|{target_id}|{context_id}"))
    )
}

/// 群上下文标识，与全局上下文分开存放。
pub fn group_context_id(conversation_id: &str) -> String {
    format!("group:{conversation_id}")
}

/// 优先使用当前上下文的关系覆盖，没有覆盖时回退到全局关系。
pub fn resolve_relationship<'a>(
    states: &'a [RelationshipState],
    observer_id: &str,
    target_id: &str,
    context_id: Option<&str>,
) -> Option<&'a RelationshipState> {
    let scoped = context_id
        .filter(|value| *value != "global")
        .and_then(|context_id| {
            states.iter().find(|state| {
                state.observer_id == observer_id
                    && state.target_id == target_id
                    && state.context_id == context_id
                    && (state.confidence >= 0.5 || state.status == "confirmed")
            })
        });
    scoped.or_else(|| {
        states.iter().find(|state| {
            state.observer_id == observer_id
                && state.target_id == target_id
                && state.context_id == "global"
        })
    })
}

pub fn new_relationship_state(
    observer_id: &str,
    target_id: &str,
    context_id: &str,
) -> RelationshipState {
    RelationshipState {
        id: relationship_id(observer_id, target_id, context_id),
        observer_id: observer_id.to_string(),
        target_id: target_id.to_string(),
        context_id: context_id.to_string(),
        dimensions: RelationshipDimensions::default(),
        confidence: 0.5,
        status: "candidate".to_string(),
        sources: Vec::new(),
        evidence: Vec::new(),
        method: "manual".to_string(),
        behavior: None,
        style_feedback: None,
        updated_at: Utc::now(),
        valid_from: None,
        valid_to: None,
    }
}

fn clamp01(value: f32) -> f32 {
    value.clamp(0.0, 1.0)
}

fn owner_dimensions(
    direct: bool,
    shared_groups: usize,
    signals: Option<&BehaviorSignals>,
) -> RelationshipDimensions {
    let groups = shared_groups.min(5) as f32;
    let mut dimensions = RelationshipDimensions {
        closeness: clamp01(0.22 + f32::from(direct) * 0.22 + groups * 0.07),
        trust: 0.5,
        warmth: clamp01(0.35 + f32::from(direct) * 0.15 + groups * 0.03),
        friction: 0.1,
        formality: if direct { 0.4 } else { 0.55 },
        commitment_caution: 0.65,
        disclosure_boundary: if direct {
            "work_and_limited_personal".to_string()
        } else {
            "work_only".to_string()
        },
        address_form: "你".to_string(),
    };
    if let Some(signals) = signals {
        let total = signals.message_count.max(1) as f32;
        let reciprocity =
            (signals.other_messages as f32 / signals.owner_messages.max(1) as f32).min(2.0);
        dimensions.closeness = clamp01(
            dimensions.closeness
                + reciprocity.min(1.0) * 0.08
                + if signals.other_initiated { 0.06 } else { 0.0 },
        );
        dimensions.warmth = clamp01(
            dimensions.warmth
                + (signals.other_emoji as f32 / total) * 0.15
                + (signals.other_avg_chars.min(100.0) / 100.0) * 0.05,
        );
        dimensions.trust = clamp01(
            dimensions.trust
                + reciprocity.min(1.0) * 0.04
                + match signals.other_avg_reply_seconds {
                    Some(seconds) if seconds <= 600 => 0.05,
                    Some(seconds) if seconds <= 3600 => 0.02,
                    _ => 0.0,
                },
        );
    }
    dimensions
}

fn inferred_other_dimensions(
    direct: bool,
    shared_groups: usize,
    signals: Option<&BehaviorSignals>,
) -> RelationshipDimensions {
    let groups = shared_groups.min(3) as f32;
    let mut dimensions = RelationshipDimensions {
        closeness: clamp01(0.2 + f32::from(direct) * 0.12 + groups * 0.03),
        trust: 0.45,
        warmth: 0.4,
        friction: 0.1,
        formality: 0.5,
        commitment_caution: 0.7,
        disclosure_boundary: "unknown".to_string(),
        address_form: "unknown".to_string(),
    };
    if let Some(signals) = signals {
        let total = signals.message_count.max(1) as f32;
        let reciprocity =
            (signals.other_messages as f32 / signals.owner_messages.max(1) as f32).min(2.0);
        dimensions.closeness = clamp01(
            dimensions.closeness
                + reciprocity.min(1.0) * 0.05
                + if signals.other_initiated { 0.04 } else { 0.0 },
        );
        dimensions.warmth = clamp01(
            dimensions.warmth
                + (signals.other_emoji as f32 / total) * 0.12
                + (signals.other_avg_chars.min(100.0) / 100.0) * 0.04,
        );
        dimensions.trust = clamp01(
            dimensions.trust
                + match signals.other_avg_reply_seconds {
                    Some(seconds) if seconds <= 600 => 0.04,
                    Some(seconds) if seconds <= 3600 => 0.02,
                    _ => 0.0,
                },
        );
    }
    dimensions
}

fn humanize_duration(seconds: u64) -> String {
    if seconds < 60 {
        format!("{seconds} 秒")
    } else if seconds < 3600 {
        format!("{} 分钟", seconds / 60)
    } else {
        format!("{:.1} 小时", seconds as f32 / 3600.0)
    }
}

fn behavior_evidence(signals: &BehaviorSignals) -> String {
    let mut parts = vec![format!(
        "近 {} 条单聊：你 {} 条 / 对方 {} 条",
        signals.message_count, signals.owner_messages, signals.other_messages
    )];
    if let Some(seconds) = signals.other_avg_reply_seconds {
        parts.push(format!("对方平均回复 {}", humanize_duration(seconds)));
    }
    if let Some(seconds) = signals.owner_avg_reply_seconds {
        parts.push(format!("你平均回复 {}", humanize_duration(seconds)));
    }
    if signals.other_initiated {
        parts.push("最近一次由对方发起".to_string());
    }
    parts.join("；")
}

fn ensure_person_node(nodes: &mut Vec<Node>, member: &GroupMember) {
    if nodes.iter().any(|node| node.id == member.person_id) {
        return;
    }
    nodes.push(Node {
        id: member.person_id.clone(),
        kind: NodeKind::Person,
        label: member.label.clone(),
        properties: json!({
            "open_dingtalk_id": member.open_dingtalk_id,
            "member_role": member.role,
            "source": "dws.group-members",
        }),
    });
}

fn edge_exists(edges: &[Edge], id: &str) -> bool {
    edges.iter().any(|edge| edge.id == id)
}

fn push_edge(edges: &mut Vec<Edge>, edge: Edge) {
    if !edge_exists(edges, &edge.id) {
        edges.push(edge);
    }
}

/// 把群成员补进关系图，并生成共同群/共现关系。
pub fn augment_membership_graph(
    nodes: &mut Vec<Node>,
    edges: &mut Vec<Edge>,
    memberships: &[GroupMembership],
    owner_open_id: Option<&str>,
) {
    let mut person_groups: HashMap<String, Vec<(String, String, Option<String>)>> = HashMap::new();
    let mut pair_groups: PairGroupMap = BTreeMap::new();

    for membership in memberships {
        if !nodes.iter().any(|node| node.id == membership.group_id) {
            nodes.push(Node {
                id: membership.group_id.clone(),
                kind: NodeKind::Team,
                label: membership.group_label.clone(),
                properties: json!({
                    "conversation_id": membership.conversation_id,
                    "source": "dws.group-members",
                }),
            });
        }

        let mut member_ids = BTreeSet::new();
        for member in &membership.members {
            let is_owner = owner_open_id
                .is_some_and(|owner| member.open_dingtalk_id.as_deref() == Some(owner));
            let person_id = if is_owner {
                "person:owner".to_string()
            } else {
                ensure_person_node(nodes, member);
                member.person_id.clone()
            };

            if !is_owner {
                person_groups.entry(person_id.clone()).or_default().push((
                    membership.group_id.clone(),
                    membership.group_label.clone(),
                    membership.last_message_at.clone(),
                ));
                push_edge(
                    edges,
                    Edge {
                        id: format!(
                            "edge:member:{:016x}",
                            stable_hash(&format!("{}|{}", membership.group_id, person_id))
                        ),
                        from: person_id.clone(),
                        to: membership.group_id.clone(),
                        relation: "member_of".to_string(),
                        valid_from: None,
                        valid_to: None,
                        confidence: 1.0,
                        status: EdgeStatus::Active,
                        sources: vec!["dws.group-members".to_string()],
                        properties: json!({ "member_role": member.role }),
                    },
                );
            }
            member_ids.insert(person_id);
        }

        // 大群不生成全量两两关系，避免边数爆炸。
        if member_ids.len() <= 60 {
            let ids: Vec<String> = member_ids
                .into_iter()
                .filter(|id| id != "person:owner")
                .collect();
            for left in 0..ids.len() {
                for right in (left + 1)..ids.len() {
                    let a = ids[left].clone();
                    let b = ids[right].clone();
                    let key = if a <= b { (a, b) } else { (b, a) };
                    let entry = pair_groups
                        .entry(key)
                        .or_insert_with(|| (0, Vec::new(), membership.last_message_at.clone()));
                    entry.0 += 1;
                    if !entry.1.contains(&membership.group_label) {
                        entry.1.push(membership.group_label.clone());
                    }
                    if membership.last_message_at > entry.2 {
                        entry.2 = membership.last_message_at.clone();
                    }
                }
            }
        }
    }

    // 我 -> 人：共同群关系，让“以我为中心”也能看到只在群里出现的人。
    for (person_id, groups) in &person_groups {
        if person_id == "person:owner" {
            continue;
        }
        let labels: Vec<String> = groups
            .iter()
            .take(5)
            .map(|(_, label, _)| label.clone())
            .collect();
        let last_seen = groups
            .iter()
            .filter_map(|(_, _, value)| value.clone())
            .max();
        push_edge(
            edges,
            Edge {
                id: format!("edge:owner:shared:{:016x}", stable_hash(person_id)),
                from: "person:owner".to_string(),
                to: person_id.clone(),
                relation: "shared_group_with".to_string(),
                valid_from: None,
                valid_to: None,
                confidence: 0.9,
                status: EdgeStatus::Active,
                sources: vec!["dws.group-members".to_string()],
                properties: json!({
                    "shared_group_count": groups.len(),
                    "shared_groups": labels,
                    "last_seen": last_seen,
                }),
            },
        );
    }

    // 人 <-> 人：共同群关系。当前按数量取前 5000 条，避免大群产生全量完全图。
    let mut pairs: Vec<_> = pair_groups.into_iter().collect();
    pairs.sort_by(|left, right| right.1.0.cmp(&left.1.0).then_with(|| left.0.cmp(&right.0)));
    for ((a, b), (count, labels, last_seen)) in pairs.into_iter().take(5000) {
        push_edge(
            edges,
            Edge {
                id: format!("edge:shared:{:016x}", stable_hash(&format!("{a}|{b}"))),
                from: a,
                to: b,
                relation: "shared_group_with".to_string(),
                valid_from: None,
                valid_to: None,
                confidence: 0.85,
                status: EdgeStatus::Active,
                sources: vec!["dws.group-members".to_string()],
                properties: json!({
                    "shared_group_count": count,
                    "shared_groups": labels,
                    "last_seen": last_seen,
                }),
            },
        );
    }
}

/// 基于当前结构和群成员生成“我对他 / 他对我”的关系状态。
/// 只固化有直接互动证据的人；仅共同群不足以生成持久化状态。
pub fn build_relationship_states(
    nodes: &[Node],
    edges: &[Edge],
    memberships: &[GroupMembership],
    owner_open_id: Option<&str>,
    direct_signals: &HashMap<String, BehaviorSignals>,
) -> Vec<RelationshipState> {
    let direct_contacts: HashSet<String> = edges
        .iter()
        .filter(|edge| edge.from == "person:owner" && edge.relation == "direct_message")
        .map(|edge| edge.to.clone())
        .collect();

    let mut person_groups: HashMap<String, Vec<String>> = HashMap::new();
    for membership in memberships {
        for member in &membership.members {
            let is_owner = owner_open_id
                .is_some_and(|owner| member.open_dingtalk_id.as_deref() == Some(owner));
            if is_owner {
                continue;
            }
            person_groups
                .entry(member.person_id.clone())
                .or_default()
                .push(membership.group_label.clone());
        }
    }

    let mut states = Vec::new();
    let now = Utc::now();
    for node in nodes
        .iter()
        .filter(|node| node.kind == NodeKind::Person && node.id != "person:owner")
    {
        let direct = direct_contacts.contains(&node.id);
        let signals = direct_signals.get(&node.id);
        if !direct && signals.is_none() {
            continue;
        }
        let groups = person_groups.get(&node.id).cloned().unwrap_or_default();
        let shared_groups = groups.len();

        let base_confidence = if shared_groups >= 2 {
            0.62
        } else if shared_groups == 1 {
            0.55
        } else {
            0.5
        };
        let behavior_boost: f32 = match signals {
            Some(signals)
                if signals.message_count >= 6
                    && signals.owner_messages > 0
                    && signals.other_messages > 0 =>
            {
                0.12
            }
            Some(signals) if signals.message_count >= 3 => 0.05,
            _ => 0.0,
        };
        let owner_confidence: f32 = (base_confidence + behavior_boost).min(0.82_f32);
        let other_confidence: f32 = (owner_confidence - 0.15_f32).max(0.2_f32);
        let mut evidence = vec!["与本人有单聊".to_string()];
        if !groups.is_empty() {
            let labels = groups
                .iter()
                .take(3)
                .cloned()
                .collect::<Vec<_>>()
                .join("、");
            evidence.push(format!(
                "共同群 {} 个：{}",
                shared_groups,
                if labels.is_empty() {
                    "未命名群".to_string()
                } else {
                    labels
                }
            ));
        }
        if let Some(signals) = signals {
            evidence.push(behavior_evidence(signals));
        }

        let mut sources = vec!["dws.chat-list".to_string()];
        if !groups.is_empty() {
            sources.push("dws.group-members".to_string());
        }

        states.push(RelationshipState {
            id: relationship_id("person:owner", &node.id, "global"),
            observer_id: "person:owner".to_string(),
            target_id: node.id.clone(),
            context_id: "global".to_string(),
            dimensions: owner_dimensions(direct, shared_groups, signals),
            confidence: owner_confidence,
            status: "active".to_string(),
            sources: sources.clone(),
            evidence: evidence.clone(),
            method: if signals.is_some() {
                "structural_behavior".to_string()
            } else {
                "structural".to_string()
            },
            behavior: signals.cloned(),
            style_feedback: None,
            updated_at: now,
            valid_from: None,
            valid_to: None,
        });

        // “他对我”只在有单聊证据时推断，避免对仅共同群的人编造态度。
        states.push(RelationshipState {
            id: relationship_id(&node.id, "person:owner", "global"),
            observer_id: node.id.clone(),
            target_id: "person:owner".to_string(),
            context_id: "global".to_string(),
            dimensions: inferred_other_dimensions(direct, shared_groups, signals),
            confidence: other_confidence,
            status: "candidate".to_string(),
            sources,
            evidence,
            method: "inferred_structural_behavior".to_string(),
            behavior: signals.cloned(),
            style_feedback: None,
            updated_at: now,
            valid_from: None,
            valid_to: None,
        });
    }
    states
}

/// 合并重建结果与旧状态：保留主人修正、风格反馈，避免刷新时丢数据。
pub fn merge_rebuilt_states(
    existing: &[RelationshipState],
    rebuilt: Vec<RelationshipState>,
    node_ids: &HashSet<String>,
) -> Vec<RelationshipState> {
    let mut merged = Vec::with_capacity(rebuilt.len());
    for mut state in rebuilt {
        if let Some(previous) = existing.iter().find(|item| item.id == state.id) {
            if previous.method == "owner_corrected" || previous.status == "confirmed" {
                continue;
            }
            state.style_feedback = previous.style_feedback.clone();
        }
        merged.push(state);
    }
    for previous in existing {
        let keep = previous.method == "owner_corrected"
            || previous.status == "confirmed"
            || previous.style_feedback.is_some();
        if !keep
            || !node_ids.contains(&previous.observer_id)
            || !node_ids.contains(&previous.target_id)
        {
            continue;
        }
        if merged.iter().all(|state| state.id != previous.id) {
            merged.push(previous.clone());
        }
    }
    merged
}

#[cfg(test)]
mod tests {
    use super::*;

    fn person(id: &str, label: &str) -> Node {
        Node {
            id: id.to_string(),
            kind: NodeKind::Person,
            label: label.to_string(),
            properties: json!({}),
        }
    }

    #[test]
    fn membership_builds_shared_group_edges_and_two_sided_states() {
        let mut nodes = vec![person("person:owner", "我")];
        let mut edges = Vec::new();
        let memberships = vec![GroupMembership {
            group_id: "group:a".to_string(),
            group_label: "项目群".to_string(),
            conversation_id: "cid-a".to_string(),
            last_message_at: None,
            members: vec![
                GroupMember {
                    person_id: "person:owner".to_string(),
                    label: "我".to_string(),
                    open_dingtalk_id: Some("owner".to_string()),
                    role: None,
                },
                GroupMember {
                    person_id: "person:zhang".to_string(),
                    label: "张三".to_string(),
                    open_dingtalk_id: Some("zhang".to_string()),
                    role: None,
                },
                GroupMember {
                    person_id: "person:li".to_string(),
                    label: "李四".to_string(),
                    open_dingtalk_id: Some("li".to_string()),
                    role: None,
                },
            ],
        }];

        augment_membership_graph(&mut nodes, &mut edges, &memberships, Some("owner"));
        assert!(edges.iter().any(|edge| edge.relation == "member_of"));
        assert!(
            edges
                .iter()
                .any(|edge| edge.relation == "shared_group_with")
        );
        edges.push(Edge {
            id: "edge:owner-zhang".to_string(),
            from: "person:owner".to_string(),
            to: "person:zhang".to_string(),
            relation: "direct_message".to_string(),
            valid_from: None,
            valid_to: None,
            confidence: 1.0,
            status: EdgeStatus::Active,
            sources: vec!["test".to_string()],
            properties: json!({}),
        });
        let states =
            build_relationship_states(&nodes, &edges, &memberships, Some("owner"), &HashMap::new());
        assert!(states.iter().any(|state| {
            state.observer_id == "person:owner" && state.target_id == "person:zhang"
        }));
        assert!(states.iter().any(|state| {
            state.observer_id == "person:zhang" && state.target_id == "person:owner"
        }));
        // 只有共同群、没有单聊的人，不生成持久化关系状态。
        assert!(
            states
                .iter()
                .all(|state| state.target_id != "person:li" && state.observer_id != "person:li")
        );
    }

    #[test]
    fn rebuild_keeps_owner_corrections_and_style_feedback() {
        let mut corrected = new_relationship_state("person:owner", "person:zhang", "global");
        corrected.method = "owner_corrected".to_string();
        corrected.status = "confirmed".to_string();
        corrected.dimensions.trust = 0.91;
        let mut with_feedback = new_relationship_state("person:owner", "person:li", "global");
        with_feedback.style_feedback = Some(StyleFeedback {
            like: 2,
            not_like: 0,
            last_feedback_at: None,
        });
        let mut rebuilt = new_relationship_state("person:owner", "person:zhang", "global");
        rebuilt.dimensions.trust = 0.5;
        let node_ids = HashSet::from([
            "person:owner".to_string(),
            "person:zhang".to_string(),
            "person:li".to_string(),
        ]);
        let merged = merge_rebuilt_states(
            &[corrected, with_feedback.clone()],
            vec![rebuilt],
            &node_ids,
        );
        let zhang = merged
            .iter()
            .find(|state| state.target_id == "person:zhang")
            .expect("修正后的状态应保留");
        assert_eq!(zhang.method, "owner_corrected");
        assert_eq!(zhang.dimensions.trust, 0.91);
        let li = merged
            .iter()
            .find(|state| state.target_id == "person:li")
            .expect("有风格反馈的状态应保留");
        assert_eq!(li.style_feedback.as_ref().map(|item| item.like), Some(2));
    }

    #[test]
    fn old_snapshot_json_still_deserializes() {
        let raw = r#"{
            "id": "relationship:old",
            "observer_id": "person:owner",
            "target_id": "person:zhang",
            "context_id": "global",
            "dimensions": {
                "authority": "unknown",
                "closeness": 0.5,
                "trust": 0.6,
                "warmth": 0.4,
                "friction": 0.1,
                "support": 0.5,
                "formality": 0.5,
                "commitment_caution": 0.65,
                "disclosure_boundary": "work_only",
                "address_form": "你",
                "group_mode": "more_formal"
            },
            "confidence": 0.6,
            "status": "active",
            "sources": [],
            "evidence": [],
            "method": "structural",
            "group_behavior": { "group_count": 1 },
            "updated_at": "2026-11-01T00:00:00Z"
        }"#;
        let state: RelationshipState = serde_json::from_str(raw).expect("旧快照应能继续读取");
        assert_eq!(state.dimensions.trust, 0.6);
        assert!(state.style_feedback.is_none());
        assert!(state.behavior.is_none());
    }

    #[test]
    fn context_override_wins_only_when_usable() {
        let mut global = new_relationship_state("person:owner", "person:zhang", "global");
        global.dimensions.trust = 0.5;
        let mut group = new_relationship_state("person:owner", "person:zhang", "group:cid");
        group.dimensions.trust = 0.9;
        group.confidence = 0.8;

        let states = [global.clone(), group.clone()];
        let resolved =
            resolve_relationship(&states, "person:owner", "person:zhang", Some("group:cid"))
                .expect("应命中群内覆盖");
        assert_eq!(resolved.dimensions.trust, 0.9);

        let mut low_confidence = group;
        low_confidence.confidence = 0.3;
        let states = [global, low_confidence];
        let resolved =
            resolve_relationship(&states, "person:owner", "person:zhang", Some("group:cid"))
                .expect("低置信覆盖应回退全局");
        assert_eq!(resolved.context_id, "global");
        assert_eq!(resolved.dimensions.trust, 0.5);
    }
}
