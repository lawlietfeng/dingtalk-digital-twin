use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::RwLock;

pub type Id = String;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NodeKind {
    Person,
    Product,
    Project,
    Team,
    Role,
    Document,
    Meeting,
    Task,
    Commitment,
    Event,
    Evidence,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Node {
    pub id: Id,
    pub kind: NodeKind,
    pub label: String,
    pub properties: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum EdgeStatus {
    Candidate,
    Active,
    Historical,
    Rejected,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Edge {
    pub id: Id,
    pub from: Id,
    pub to: Id,
    pub relation: String,
    pub valid_from: Option<DateTime<Utc>>,
    pub valid_to: Option<DateTime<Utc>>,
    pub confidence: f32,
    pub status: EdgeStatus,
    pub sources: Vec<String>,
    pub properties: Value,
}

impl Edge {
    pub fn is_current(&self, as_of: DateTime<Utc>) -> bool {
        self.status == EdgeStatus::Active
            && self.valid_from.is_none_or(|from| from <= as_of)
            && self.valid_to.is_none_or(|to| as_of < to)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GraphContext {
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
    pub conflicts: Vec<MemoryConflict>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryConflict {
    pub conflict_id: Id,
    pub left_edge_id: Id,
    pub right_edge_id: Id,
    pub severity: String,
    pub status: String,
}

#[derive(Debug, thiserror::Error)]
pub enum MemoryError {
    #[error("node not found: {0}")]
    NodeNotFound(Id),
    #[error("storage lock poisoned")]
    LockPoisoned,
    #[error("graph store error: {0}")]
    Store(String),
}

pub trait MemoryStore: Send + Sync {
    fn upsert_node(&self, node: Node) -> Result<(), MemoryError>;
    fn upsert_edge(&self, edge: Edge) -> Result<(), MemoryError>;
    fn get_node(&self, id: &str) -> Result<Option<Node>, MemoryError>;
    fn current_edges_from(&self, id: &str, as_of: DateTime<Utc>) -> Result<Vec<Edge>, MemoryError>;
    fn related_context(
        &self,
        id: &str,
        depth: u8,
        as_of: DateTime<Utc>,
    ) -> Result<GraphContext, MemoryError>;
    fn find_conflicts(&self, edge_id: &str) -> Result<Vec<MemoryConflict>, MemoryError>;
    fn remove_node(&self, id: &str) -> Result<(), MemoryError>;
    fn remove_edge(&self, id: &str) -> Result<(), MemoryError>;
    fn counts(&self) -> Result<(usize, usize), MemoryError>;
}

#[derive(Default)]
pub struct InMemoryStore {
    nodes: RwLock<HashMap<Id, Node>>,
    edges: RwLock<HashMap<Id, Edge>>,
    conflicts: RwLock<Vec<MemoryConflict>>,
}

impl MemoryStore for InMemoryStore {
    fn upsert_node(&self, node: Node) -> Result<(), MemoryError> {
        self.nodes
            .write()
            .map_err(|_| MemoryError::LockPoisoned)?
            .insert(node.id.clone(), node);
        Ok(())
    }

    fn upsert_edge(&self, edge: Edge) -> Result<(), MemoryError> {
        self.edges
            .write()
            .map_err(|_| MemoryError::LockPoisoned)?
            .insert(edge.id.clone(), edge);
        Ok(())
    }

    fn get_node(&self, id: &str) -> Result<Option<Node>, MemoryError> {
        Ok(self
            .nodes
            .read()
            .map_err(|_| MemoryError::LockPoisoned)?
            .get(id)
            .cloned())
    }

    fn current_edges_from(&self, id: &str, as_of: DateTime<Utc>) -> Result<Vec<Edge>, MemoryError> {
        let edges = self.edges.read().map_err(|_| MemoryError::LockPoisoned)?;
        Ok(edges
            .values()
            .filter(|edge| edge.from == id && edge.is_current(as_of))
            .cloned()
            .collect())
    }

    fn related_context(
        &self,
        id: &str,
        depth: u8,
        as_of: DateTime<Utc>,
    ) -> Result<GraphContext, MemoryError> {
        let nodes = self.nodes.read().map_err(|_| MemoryError::LockPoisoned)?;
        let edges = self.edges.read().map_err(|_| MemoryError::LockPoisoned)?;
        let mut visited = HashSet::new();
        let mut frontier = vec![id.to_string()];
        let mut selected_edges = Vec::new();
        visited.insert(id.to_string());

        for _ in 0..depth {
            let mut next = Vec::new();
            for current in frontier {
                for edge in edges.values().filter(|edge| edge.is_current(as_of)) {
                    if edge.from == current || edge.to == current {
                        let other = if edge.from == current {
                            &edge.to
                        } else {
                            &edge.from
                        };
                        if visited.insert(other.clone()) {
                            next.push(other.clone());
                        }
                        selected_edges.push(edge.clone());
                    }
                }
            }
            if next.is_empty() {
                break;
            }
            frontier = next;
        }

        selected_edges.sort_by(|a, b| a.id.cmp(&b.id));
        selected_edges.dedup_by(|a, b| a.id == b.id);
        let selected_nodes = visited
            .into_iter()
            .filter_map(|node_id| nodes.get(&node_id).cloned())
            .collect();

        Ok(GraphContext {
            nodes: selected_nodes,
            edges: selected_edges,
            conflicts: self.find_conflicts(id)?,
        })
    }

    fn find_conflicts(&self, edge_id: &str) -> Result<Vec<MemoryConflict>, MemoryError> {
        Ok(self
            .conflicts
            .read()
            .map_err(|_| MemoryError::LockPoisoned)?
            .iter()
            .filter(|conflict| {
                conflict.left_edge_id == edge_id || conflict.right_edge_id == edge_id
            })
            .cloned()
            .collect())
    }

    fn remove_node(&self, id: &str) -> Result<(), MemoryError> {
        let mut nodes = self.nodes.write().map_err(|_| MemoryError::LockPoisoned)?;
        nodes.remove(id);
        let mut edges = self.edges.write().map_err(|_| MemoryError::LockPoisoned)?;
        let removed: HashSet<String> = edges
            .values()
            .filter(|edge| edge.from == id || edge.to == id)
            .map(|edge| edge.id.clone())
            .collect();
        edges.retain(|edge_id, _| !removed.contains(edge_id));
        let mut conflicts = self
            .conflicts
            .write()
            .map_err(|_| MemoryError::LockPoisoned)?;
        conflicts.retain(|conflict| {
            !removed.contains(&conflict.left_edge_id) && !removed.contains(&conflict.right_edge_id)
        });
        Ok(())
    }

    fn remove_edge(&self, id: &str) -> Result<(), MemoryError> {
        let mut edges = self.edges.write().map_err(|_| MemoryError::LockPoisoned)?;
        edges.remove(id);
        let mut conflicts = self
            .conflicts
            .write()
            .map_err(|_| MemoryError::LockPoisoned)?;
        conflicts.retain(|conflict| conflict.left_edge_id != id && conflict.right_edge_id != id);
        Ok(())
    }

    fn counts(&self) -> Result<(usize, usize), MemoryError> {
        Ok((
            self.nodes
                .read()
                .map_err(|_| MemoryError::LockPoisoned)?
                .len(),
            self.edges
                .read()
                .map_err(|_| MemoryError::LockPoisoned)?
                .len(),
        ))
    }
}

pub struct GrafeoMemoryStore {
    db: grafeo::GrafeoDB,
    conflicts: RwLock<Vec<MemoryConflict>>,
}

impl Default for GrafeoMemoryStore {
    fn default() -> Self {
        Self {
            db: grafeo::GrafeoDB::new_in_memory(),
            conflicts: RwLock::new(Vec::new()),
        }
    }
}

fn quote(value: &str) -> String {
    format!("'{}'", value.replace('\\', "\\\\").replace('\'', "\\'"))
}

fn parse_string(value: &grafeo::Value) -> Option<String> {
    value.as_str().map(ToOwned::to_owned)
}

fn parse_node(row: &[grafeo::Value]) -> Option<Node> {
    let id = parse_string(row.first()?)?;
    let label = parse_string(row.get(1)?)?;
    let kind = parse_string(row.get(2)?)?;
    let properties = row
        .get(3)
        .and_then(parse_string)
        .and_then(|value| serde_json::from_str(&value).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    let kind = serde_json::from_value(serde_json::Value::String(kind)).ok()?;
    Some(Node {
        id,
        kind,
        label,
        properties,
    })
}

fn node_kind_name(value: &NodeKind) -> &'static str {
    match value {
        NodeKind::Person => "person",
        NodeKind::Product => "product",
        NodeKind::Project => "project",
        NodeKind::Team => "team",
        NodeKind::Role => "role",
        NodeKind::Document => "document",
        NodeKind::Meeting => "meeting",
        NodeKind::Task => "task",
        NodeKind::Commitment => "commitment",
        NodeKind::Event => "event",
        NodeKind::Evidence => "evidence",
    }
}

fn edge_status(value: &str) -> EdgeStatus {
    match value {
        "candidate" => EdgeStatus::Candidate,
        "active" => EdgeStatus::Active,
        "historical" => EdgeStatus::Historical,
        _ => EdgeStatus::Rejected,
    }
}

fn edge_status_name(value: &EdgeStatus) -> &'static str {
    match value {
        EdgeStatus::Candidate => "candidate",
        EdgeStatus::Active => "active",
        EdgeStatus::Historical => "historical",
        EdgeStatus::Rejected => "rejected",
    }
}

fn parse_edge(row: &[grafeo::Value]) -> Option<Edge> {
    let id = parse_string(row.first()?)?;
    let from = parse_string(row.get(1)?)?;
    let to = parse_string(row.get(2)?)?;
    let relation = parse_string(row.get(3)?)?;
    let valid_from = parse_string(row.get(4)?)
        .and_then(|value| DateTime::parse_from_rfc3339(&value).ok())
        .map(|value| value.with_timezone(&Utc));
    let valid_to = parse_string(row.get(5)?)
        .and_then(|value| DateTime::parse_from_rfc3339(&value).ok())
        .map(|value| value.with_timezone(&Utc));
    let confidence = match row.get(6)? {
        grafeo::Value::Float64(value) => *value as f32,
        grafeo::Value::Int64(value) => *value as f32,
        _ => 0.0,
    };
    let status = parse_string(row.get(7)?)?;
    let sources = parse_string(row.get(8)?)
        .and_then(|value| serde_json::from_str(&value).ok())
        .unwrap_or_default();
    let properties = parse_string(row.get(9)?)
        .and_then(|value| serde_json::from_str(&value).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    Some(Edge {
        id,
        from,
        to,
        relation,
        valid_from,
        valid_to,
        confidence,
        status: edge_status(&status),
        sources,
        properties,
    })
}

impl GrafeoMemoryStore {
    pub fn new() -> Self {
        Self::default()
    }

    fn execute(&self, query: &str) -> Result<grafeo::QueryResult, MemoryError> {
        let session = self.db.session();
        session
            .execute(query)
            .map_err(|error| MemoryError::Store(error.to_string()))
    }
}

impl MemoryStore for GrafeoMemoryStore {
    fn upsert_node(&self, node: Node) -> Result<(), MemoryError> {
        let id = quote(&node.id);
        let label = quote(&node.label);
        let kind = quote(node_kind_name(&node.kind));
        let properties =
            quote(&serde_json::to_string(&node.properties).unwrap_or_else(|_| "{}".to_string()));
        let exists = self.execute(&format!("MATCH (n:TwinNode {{id: {id}}}) RETURN n.id"))?;
        if exists.rows().is_empty() {
            self.execute(&format!(
                "INSERT (:TwinNode {{id: {id}, label: {label}, kind: {kind}, props: {properties}}})"
            ))?;
        } else {
            self.execute(&format!(
                "MATCH (n:TwinNode {{id: {id}}}) SET n.label = {label}, n.kind = {kind}, n.props = {properties}"
            ))?;
        }
        Ok(())
    }

    fn upsert_edge(&self, edge: Edge) -> Result<(), MemoryError> {
        let id = quote(&edge.id);
        let from = quote(&edge.from);
        let to = quote(&edge.to);
        let relation = quote(&edge.relation);
        let valid_from = quote(
            &edge
                .valid_from
                .map(|value| value.to_rfc3339())
                .unwrap_or_default(),
        );
        let valid_to = quote(
            &edge
                .valid_to
                .map(|value| value.to_rfc3339())
                .unwrap_or_default(),
        );
        let confidence = edge.confidence.to_string();
        let status = quote(edge_status_name(&edge.status));
        let sources =
            quote(&serde_json::to_string(&edge.sources).unwrap_or_else(|_| "[]".to_string()));
        let properties =
            quote(&serde_json::to_string(&edge.properties).unwrap_or_else(|_| "{}".to_string()));
        let exists = self.execute(&format!(
            "MATCH ()-[e:TwinEdge {{id: {id}}}]->() RETURN e.id"
        ))?;
        if exists.rows().is_empty() {
            self.execute(&format!(
                "MATCH (a:TwinNode {{id: {from}}}), (b:TwinNode {{id: {to}}}) INSERT (a)-[:TwinEdge {{id: {id}, relation: {relation}, valid_from: {valid_from}, valid_to: {valid_to}, confidence: {confidence}, status: {status}, sources: {sources}, props: {properties}}}]->(b)"
            ))?;
        } else {
            self.execute(&format!(
                "MATCH ()-[e:TwinEdge {{id: {id}}}]->() SET e.relation = {relation}, e.valid_from = {valid_from}, e.valid_to = {valid_to}, e.confidence = {confidence}, e.status = {status}, e.sources = {sources}, e.props = {properties}"
            ))?;
        }
        Ok(())
    }

    fn get_node(&self, id: &str) -> Result<Option<Node>, MemoryError> {
        let result = self.execute(&format!(
            "MATCH (n:TwinNode {{id: {}}}) RETURN n.id, n.label, n.kind, n.props",
            quote(id)
        ))?;
        Ok(result.rows().first().and_then(|row| parse_node(row)))
    }

    fn current_edges_from(&self, id: &str, as_of: DateTime<Utc>) -> Result<Vec<Edge>, MemoryError> {
        let result = self.execute(&format!(
            "MATCH (a:TwinNode {{id: {}}})-[e:TwinEdge]->(b:TwinNode) RETURN e.id, a.id, b.id, e.relation, e.valid_from, e.valid_to, e.confidence, e.status, e.sources, e.props",
            quote(id)
        ))?;
        Ok(result
            .rows()
            .iter()
            .filter_map(|row| parse_edge(row))
            .filter(|edge| edge.is_current(as_of))
            .collect())
    }

    fn related_context(
        &self,
        id: &str,
        depth: u8,
        as_of: DateTime<Utc>,
    ) -> Result<GraphContext, MemoryError> {
        let mut visited = HashSet::new();
        visited.insert(id.to_string());
        let mut frontier = vec![id.to_string()];
        let mut edges = Vec::new();
        for _ in 0..depth {
            let mut next = Vec::new();
            for current in frontier {
                let outgoing = self.current_edges_from(&current, as_of)?;
                let incoming = {
                    let result = self.execute(&format!(
                        "MATCH (b:TwinNode)-[e:TwinEdge]->(a:TwinNode {{id: {}}}) RETURN e.id, b.id, a.id, e.relation, e.valid_from, e.valid_to, e.confidence, e.status, e.sources, e.props",
                        quote(&current)
                    ))?;
                    result
                        .rows()
                        .iter()
                        .filter_map(|row| parse_edge(row))
                        .filter(|edge| edge.is_current(as_of))
                        .collect::<Vec<_>>()
                };
                for edge in outgoing.into_iter().chain(incoming) {
                    let other = if edge.from == current {
                        edge.to.clone()
                    } else {
                        edge.from.clone()
                    };
                    if visited.insert(other.clone()) {
                        next.push(other);
                    }
                    edges.push(edge);
                }
            }
            if next.is_empty() {
                break;
            }
            frontier = next;
        }
        edges.sort_by(|a, b| a.id.cmp(&b.id));
        edges.dedup_by(|a, b| a.id == b.id);
        let nodes = visited
            .iter()
            .filter_map(|node_id| self.get_node(node_id).ok().flatten())
            .collect();
        Ok(GraphContext {
            nodes,
            edges,
            conflicts: self.find_conflicts(id)?,
        })
    }

    fn find_conflicts(&self, edge_id: &str) -> Result<Vec<MemoryConflict>, MemoryError> {
        Ok(self
            .conflicts
            .read()
            .map_err(|_| MemoryError::LockPoisoned)?
            .iter()
            .filter(|conflict| {
                conflict.left_edge_id == edge_id || conflict.right_edge_id == edge_id
            })
            .cloned()
            .collect())
    }

    fn remove_node(&self, id: &str) -> Result<(), MemoryError> {
        let id = quote(id);
        self.execute(&format!("MATCH (n:TwinNode {{id: {id}}}) DETACH DELETE n"))?;
        Ok(())
    }

    fn remove_edge(&self, id: &str) -> Result<(), MemoryError> {
        let id = quote(id);
        self.execute(&format!("MATCH ()-[e:TwinEdge {{id: {id}}}]->() DELETE e"))?;
        Ok(())
    }

    fn counts(&self) -> Result<(usize, usize), MemoryError> {
        let nodes = self.execute("MATCH (n:TwinNode) RETURN count(n)")?;
        let edges = self.execute("MATCH ()-[e:TwinEdge]->() RETURN count(e)")?;
        let node_count = nodes
            .rows()
            .first()
            .and_then(|row| row.first())
            .and_then(|value| value.as_int64())
            .unwrap_or(0) as usize;
        let edge_count = edges
            .rows()
            .first()
            .and_then(|row| row.first())
            .and_then(|value| value.as_int64())
            .unwrap_or(0) as usize;
        Ok((node_count, edge_count))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn node(id: &str, label: &str) -> Node {
        Node {
            id: id.to_string(),
            kind: NodeKind::Person,
            label: label.to_string(),
            properties: json!({}),
        }
    }

    #[test]
    fn returns_current_edges_and_neighbors() {
        let store = InMemoryStore::default();
        store.upsert_node(node("me", "我")).unwrap();
        store.upsert_node(node("mo", "mo")).unwrap();
        store
            .upsert_edge(Edge {
                id: "e1".to_string(),
                from: "me".to_string(),
                to: "mo".to_string(),
                relation: "PARTNER_OF".to_string(),
                valid_from: None,
                valid_to: None,
                confidence: 0.9,
                status: EdgeStatus::Active,
                sources: vec!["test".to_string()],
                properties: json!({}),
            })
            .unwrap();

        let context = store.related_context("me", 1, Utc::now()).unwrap();
        assert_eq!(context.nodes.len(), 2);

        assert_eq!(context.edges.len(), 1);
    }

    #[test]
    fn grafeo_store_round_trip() {
        let store = GrafeoMemoryStore::default();
        store.upsert_node(node("me", "我")).unwrap();
        store.upsert_node(node("mo", "mo")).unwrap();
        store
            .upsert_edge(Edge {
                id: "e1".to_string(),
                from: "me".to_string(),
                to: "mo".to_string(),
                relation: "PARTNER_OF".to_string(),
                valid_from: None,
                valid_to: None,
                confidence: 0.9,
                status: EdgeStatus::Active,
                sources: vec!["test".to_string()],
                properties: json!({ "note": "test" }),
            })
            .unwrap();

        let current = store.current_edges_from("me", Utc::now()).unwrap();
        assert_eq!(current.len(), 1);
        assert_eq!(current[0].relation, "PARTNER_OF");
        assert_eq!(store.counts().unwrap(), (2, 1));
        let context = store.related_context("me", 1, Utc::now()).unwrap();
        assert_eq!(context.nodes.len(), 2);
        assert_eq!(context.edges.len(), 1);
    }
}
