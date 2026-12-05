use super::store::CodeGraph;
use crate::model::{DiffStatus, GraphEdge, NodeId, NodeKind, RawEdgeRef};
use std::collections::HashMap;

impl CodeGraph {
    /// Resolve all raw edges against the current symbol table.
    pub(super) fn rebuild_edges(&mut self) {
        self.graph.clear_edges();
        self.edge_indices.clear();

        let mut by_short_name: HashMap<String, Vec<NodeId>> = HashMap::new();
        let mut by_suffix2: HashMap<String, Vec<NodeId>> = HashMap::new();

        for node in self.graph.node_weights() {
            if matches!(node.kind, NodeKind::Crate { .. }) {
                continue;
            }
            by_short_name
                .entry(node.label.clone())
                .or_default()
                .push(node.id.clone());

            let parts: Vec<&str> = node.id.0.split("::").collect();
            if parts.len() >= 2 {
                let tail = format!("{}::{}", parts[parts.len() - 2], parts[parts.len() - 1]);
                by_suffix2.entry(tail).or_default().push(node.id.clone());
            }
        }

        let crate_edges = self.crate_edges.clone();
        for edge in crate_edges {
            self.add_edge(edge);
        }

        let all_raw: Vec<RawEdgeRef> = self
            .file_raw_edges
            .values()
            .flat_map(|v| v.iter().cloned())
            .collect();

        for raw in all_raw {
            if !self.node_indices.contains_key(&raw.source) {
                continue;
            }
            let src_crate = self
                .get_node(&raw.source)
                .map(|n| n.crate_id.clone())
                .unwrap_or_default();
            let src_diff = self
                .get_node(&raw.source)
                .map(|n| n.diff_status)
                .unwrap_or(DiffStatus::Unchanged);

            if let Some(target_id) =
                self.resolve_target(&raw.target_hint, &src_crate, &by_short_name, &by_suffix2)
            {
                if target_id == raw.source {
                    continue;
                }
                let tgt_diff = self
                    .get_node(&target_id)
                    .map(|n| n.diff_status)
                    .unwrap_or(DiffStatus::Unchanged);
                let edge_diff = if src_diff == DiffStatus::Added || tgt_diff == DiffStatus::Added {
                    DiffStatus::Added
                } else if src_diff == DiffStatus::Modified {
                    DiffStatus::Modified
                } else {
                    DiffStatus::Unchanged
                };

                let edge = GraphEdge {
                    id: GraphEdge::make_id(&raw.source, &target_id, raw.kind),
                    source: raw.source.clone(),
                    target: target_id,
                    kind: raw.kind,
                    diff_status: edge_diff,
                    violation: None,
                };
                self.add_edge(edge);
            }
        }
    }

    fn resolve_target(
        &self,
        hint: &str,
        source_crate: &str,
        by_short_name: &HashMap<String, Vec<NodeId>>,
        by_suffix2: &HashMap<String, Vec<NodeId>>,
    ) -> Option<NodeId> {
        let cleaned = hint.trim().trim_start_matches("::");
        if cleaned.is_empty() {
            return None;
        }

        let exact = NodeId::new(cleaned);
        if self.node_indices.contains_key(&exact) {
            return Some(exact);
        }

        let parts: Vec<&str> = cleaned.split("::").collect();
        if parts.len() >= 2 {
            let tail = format!("{}::{}", parts[parts.len() - 2], parts[parts.len() - 1]);
            if let Some(cands) = by_suffix2.get(&tail) {
                if cands.len() == 1 {
                    return Some(cands[0].clone());
                }
                let first_crate_kebab = parts[0].replace('_', "-");
                if let Some(found) = cands.iter().find(|id| {
                    self.get_node(id)
                        .map(|n| n.crate_id == first_crate_kebab || n.crate_id == parts[0])
                        .unwrap_or(false)
                }) {
                    return Some(found.clone());
                }
            }

            let first = parts[0];
            let last = *parts.last().unwrap_or(&"");
            if let Some(cands) = by_short_name.get(last) {
                let first_kebab = first.replace('_', "-");
                if let Some(found) = cands.iter().find(|id| {
                    self.get_node(id)
                        .map(|n| n.crate_id == first_kebab || n.crate_id == first)
                        .unwrap_or(false)
                }) {
                    return Some(found.clone());
                }
            }
        }

        let short = parts.last().copied().unwrap_or(cleaned);
        if let Some(cands) = by_short_name.get(short) {
            if cands.len() == 1 {
                return Some(cands[0].clone());
            }
            if let Some(same_crate) = cands.iter().find(|id| {
                self.get_node(id)
                    .map(|n| n.crate_id == source_crate)
                    .unwrap_or(false)
            }) {
                return Some(same_crate.clone());
            }
        }

        None
    }
}
