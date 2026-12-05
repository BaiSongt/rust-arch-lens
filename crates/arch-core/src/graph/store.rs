use crate::analyzer::ParsedWorkspace;
use crate::model::{
    Diagnostic, DiffStatus, EdgeKind, FileSymbols, GraphEdge, GraphNode, GraphPatch, GraphSnapshot,
    NodeId, NodeKind, NodeMetrics, RawEdgeRef, SourceLocation,
};
use crate::rules::RuleEngine;
use petgraph::stable_graph::{
    EdgeIndex as StableEdgeIndex, NodeIndex as StableNodeIndex, StableDiGraph,
};
use petgraph::visit::{EdgeRef, IntoEdgeReferences};
use std::collections::{HashMap, HashSet};

/// In-memory directed property graph supporting file-level incremental diff-and-patch,
/// cycle detection (Tarjan SCC), rule evaluation, Ego-Graph extraction, and impact analysis.
pub struct CodeGraph {
    pub(super) graph: StableDiGraph<GraphNode, GraphEdge>,
    pub(super) node_indices: HashMap<NodeId, StableNodeIndex>,
    pub(super) edge_indices: HashMap<String, StableEdgeIndex>,
    /// Tracks nodes owned by each source file path for O(file) incremental replacement.
    pub(super) file_nodes: HashMap<String, HashSet<NodeId>>,
    /// Tracks raw unresolved edges originating from each file so re-resolution stays consistent.
    pub(super) file_raw_edges: HashMap<String, Vec<RawEdgeRef>>,
    /// Tracks visibility stats per file: `(pub_count, total_count, module_id)`.
    pub(super) file_visibility_stats: HashMap<String, (usize, usize, NodeId)>,
    /// Tracks static crate-to-crate edges from Cargo metadata.
    pub(super) crate_edges: Vec<GraphEdge>,
    /// Latest computed diagnostics.
    pub(super) diagnostics: Vec<Diagnostic>,
}

impl Default for CodeGraph {
    fn default() -> Self {
        Self::new()
    }
}

impl CodeGraph {
    pub fn new() -> Self {
        Self {
            graph: StableDiGraph::new(),
            node_indices: HashMap::new(),
            edge_indices: HashMap::new(),
            file_nodes: HashMap::new(),
            file_raw_edges: HashMap::new(),
            file_visibility_stats: HashMap::new(),
            crate_edges: Vec::new(),
            diagnostics: Vec::new(),
        }
    }

    /// Build a complete graph from a `ParsedWorkspace` and evaluate diagnostics.
    pub fn from_workspace(parsed: &ParsedWorkspace, rule_engine: &RuleEngine) -> Self {
        let mut cg = Self::new();

        for krate in &parsed.crates {
            let crate_node = GraphNode {
                id: NodeId::new(&krate.id),
                label: krate.id.clone(),
                parent_id: None,
                crate_id: krate.id.clone(),
                kind: NodeKind::Crate {
                    version: krate.version.clone(),
                    layer: krate.layer.clone(),
                },
                location: Some(SourceLocation {
                    file: format!("{}/Cargo.toml", krate.rel_dir),
                    abs_path: Some(krate.root_dir.join("Cargo.toml")),
                    line: 1,
                    col: 1,
                }),
                metrics: NodeMetrics::default(),
                diff_status: DiffStatus::Unchanged,
            };
            cg.upsert_node(crate_node);
        }

        let crate_ids: HashSet<&str> = parsed.crates.iter().map(|c| c.id.as_str()).collect();
        for krate in &parsed.crates {
            for dep in &krate.dependencies {
                if crate_ids.contains(dep.target_crate.as_str())
                    && dep.kind == crate::analyzer::DepKind::Normal
                {
                    let src = NodeId::new(&krate.id);
                    let tgt = NodeId::new(&dep.target_crate);
                    cg.crate_edges.push(GraphEdge {
                        id: GraphEdge::make_id(&src, &tgt, EdgeKind::CrateDep),
                        source: src,
                        target: tgt,
                        kind: EdgeKind::CrateDep,
                        diff_status: DiffStatus::Unchanged,
                        violation: None,
                    });
                }
            }
        }

        for file_syms in &parsed.files {
            cg.insert_file_symbols_raw(file_syms);
        }

        cg.rebuild_edges();
        cg.recompute_metrics();
        cg.evaluate_diagnostics(rule_engine);
        cg
    }

    pub fn upsert_node(&mut self, node: GraphNode) {
        if let Some(&idx) = self.node_indices.get(&node.id) {
            self.graph[idx] = node;
        } else {
            let id = node.id.clone();
            let idx = self.graph.add_node(node);
            self.node_indices.insert(id, idx);
        }
    }

    pub fn add_edge(&mut self, edge: GraphEdge) -> bool {
        if edge.source == edge.target {
            return false;
        }
        let Some(&src_idx) = self.node_indices.get(&edge.source) else {
            return false;
        };
        let Some(&tgt_idx) = self.node_indices.get(&edge.target) else {
            return false;
        };
        if let Some(&eidx) = self.edge_indices.get(&edge.id) {
            self.graph[eidx] = edge;
            return true;
        }
        let id = edge.id.clone();
        let eidx = self.graph.add_edge(src_idx, tgt_idx, edge);
        self.edge_indices.insert(id, eidx);
        true
    }

    fn insert_file_symbols_raw(&mut self, file_syms: &FileSymbols) {
        let mut owned = HashSet::new();
        for node in &file_syms.nodes {
            owned.insert(node.id.clone());
            self.upsert_node(node.clone());
        }
        self.file_nodes.insert(file_syms.file_path.clone(), owned);
        self.file_raw_edges
            .insert(file_syms.file_path.clone(), file_syms.raw_edges.clone());
        self.file_visibility_stats.insert(
            file_syms.file_path.clone(),
            (
                file_syms.pub_item_count,
                file_syms.total_item_count,
                file_syms.module_id.clone(),
            ),
        );
    }

    /// Incrementally replace symbols for a single source file (Diff-and-Patch)
    /// and return a `GraphPatch` describing the exact delta.
    pub fn apply_file_symbols(
        &mut self,
        file_syms: FileSymbols,
        rule_engine: &RuleEngine,
        latency_ms: u64,
    ) -> GraphPatch {
        let prev_edges_map: HashMap<String, GraphEdge> = self
            .graph
            .edge_weights()
            .map(|e| (e.id.clone(), e.clone()))
            .collect();

        let prev_file_nodes = self
            .file_nodes
            .get(&file_syms.file_path)
            .cloned()
            .unwrap_or_default();

        let new_node_ids: HashSet<NodeId> = file_syms.nodes.iter().map(|n| n.id.clone()).collect();

        let mut removed_nodes = Vec::new();
        for old_id in &prev_file_nodes {
            if !new_node_ids.contains(old_id) {
                if let Some(idx) = self.node_indices.remove(old_id) {
                    self.graph.remove_node(idx);
                }
                removed_nodes.push(old_id.clone());
            }
        }

        let mut changed_node_ids = HashSet::new();
        for node in &file_syms.nodes {
            let changed = match self.node_indices.get(&node.id) {
                Some(&idx) => self.graph[idx] != *node,
                None => true,
            };
            if changed {
                changed_node_ids.insert(node.id.clone());
            }
        }

        self.insert_file_symbols_raw(&file_syms);
        self.rebuild_edges();
        self.recompute_metrics();
        self.evaluate_diagnostics(rule_engine);

        let (removed_edges, upserted_edges) = self.diff_edges(&prev_edges_map);
        let mut upserted_nodes = Vec::new();
        for nid in &new_node_ids {
            if changed_node_ids.contains(nid) {
                if let Some(node) = self.get_node(nid) {
                    upserted_nodes.push(node.clone());
                }
            }
        }

        removed_nodes.sort();
        upserted_nodes.sort_by(|a, b| a.id.cmp(&b.id));

        GraphPatch::new(
            latency_ms,
            removed_nodes,
            upserted_nodes,
            removed_edges,
            upserted_edges,
            self.diagnostics.clone(),
        )
    }

    /// Remove all symbols owned by a deleted file and return a `GraphPatch`.
    pub fn remove_file(
        &mut self,
        file_path: &str,
        rule_engine: &RuleEngine,
        latency_ms: u64,
    ) -> GraphPatch {
        let prev_edges_map: HashMap<String, GraphEdge> = self
            .graph
            .edge_weights()
            .map(|e| (e.id.clone(), e.clone()))
            .collect();

        let mut removed_nodes = Vec::new();
        if let Some(owned) = self.file_nodes.remove(file_path) {
            for nid in owned {
                if let Some(idx) = self.node_indices.remove(&nid) {
                    self.graph.remove_node(idx);
                }
                removed_nodes.push(nid);
            }
        }
        self.file_raw_edges.remove(file_path);
        self.file_visibility_stats.remove(file_path);

        self.rebuild_edges();
        self.recompute_metrics();
        self.evaluate_diagnostics(rule_engine);

        let (removed_edges, upserted_edges) = self.diff_edges(&prev_edges_map);
        removed_nodes.sort();

        GraphPatch::new(
            latency_ms,
            removed_nodes,
            vec![],
            removed_edges,
            upserted_edges,
            self.diagnostics.clone(),
        )
    }

    fn diff_edges(
        &self,
        prev_edges_map: &HashMap<String, GraphEdge>,
    ) -> (Vec<String>, Vec<GraphEdge>) {
        let curr_edges_map: HashMap<String, GraphEdge> = self
            .graph
            .edge_weights()
            .map(|e| (e.id.clone(), e.clone()))
            .collect();

        let mut removed_edges: Vec<String> = prev_edges_map
            .keys()
            .filter(|eid| !curr_edges_map.contains_key(*eid))
            .cloned()
            .collect();
        let mut upserted_edges: Vec<GraphEdge> = curr_edges_map
            .into_iter()
            .filter(|(eid, edge)| prev_edges_map.get(eid) != Some(edge))
            .map(|(_, edge)| edge)
            .collect();

        removed_edges.sort();
        upserted_edges.sort_by(|a, b| a.id.cmp(&b.id));
        (removed_edges, upserted_edges)
    }

    pub fn recompute_metrics(&mut self) {
        let mut fan_in: HashMap<StableNodeIndex, usize> = HashMap::new();
        let mut fan_out: HashMap<StableNodeIndex, usize> = HashMap::new();

        for edge in self.graph.edge_references() {
            if edge.weight().kind == EdgeKind::ModDecl {
                continue;
            }
            *fan_out.entry(edge.source()).or_insert(0) += 1;
            *fan_in.entry(edge.target()).or_insert(0) += 1;
        }

        for idx in self.graph.node_indices().collect::<Vec<_>>() {
            if let Some(node) = self.graph.node_weight_mut(idx) {
                node.metrics.fan_in = *fan_in.get(&idx).unwrap_or(&0);
                node.metrics.fan_out = *fan_out.get(&idx).unwrap_or(&0);
            }
        }
    }

    pub fn get_node(&self, id: &NodeId) -> Option<&GraphNode> {
        self.node_indices
            .get(id)
            .and_then(|&idx| self.graph.node_weight(idx))
    }

    pub fn nodes(&self) -> Vec<GraphNode> {
        let mut list: Vec<GraphNode> = self.graph.node_weights().cloned().collect();
        list.sort_by(|a, b| a.id.cmp(&b.id));
        list
    }

    pub fn edges(&self) -> Vec<GraphEdge> {
        let mut list: Vec<GraphEdge> = self.graph.edge_weights().cloned().collect();
        list.sort_by(|a, b| a.id.cmp(&b.id));
        list
    }

    pub fn diagnostics(&self) -> &[Diagnostic] {
        &self.diagnostics
    }

    pub fn node_count(&self) -> usize {
        self.graph.node_count()
    }

    pub fn edge_count(&self) -> usize {
        self.graph.edge_count()
    }

    pub fn snapshot(
        &self,
        workspace_name: impl Into<String>,
        workspace_root: impl Into<String>,
        rules_summary: Vec<String>,
    ) -> GraphSnapshot {
        GraphSnapshot {
            message_type: "GraphSnapshot".to_string(),
            workspace_name: workspace_name.into(),
            workspace_root: workspace_root.into(),
            timestamp: chrono::Utc::now().timestamp(),
            nodes: self.nodes(),
            edges: self.edges(),
            diagnostics: self.diagnostics.clone(),
            rules_summary,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{RawEdgeRef, Visibility};
    use crate::rules::ArchConfig;

    fn mk_module(id: &str, crate_id: &str, file: &str) -> GraphNode {
        GraphNode {
            id: NodeId::new(id),
            label: id.rsplit("::").next().unwrap_or(id).to_string(),
            parent_id: Some(NodeId::new(crate_id)),
            crate_id: crate_id.to_string(),
            kind: NodeKind::Module,
            location: Some(SourceLocation {
                file: file.to_string(),
                abs_path: None,
                line: 1,
                col: 1,
            }),
            metrics: NodeMetrics::default(),
            diff_status: DiffStatus::Unchanged,
        }
    }

    fn mk_struct(id: &str, parent: &str, crate_id: &str, file: &str) -> GraphNode {
        GraphNode {
            id: NodeId::new(id),
            label: id.rsplit("::").next().unwrap_or(id).to_string(),
            parent_id: Some(NodeId::new(parent)),
            crate_id: crate_id.to_string(),
            kind: NodeKind::Struct {
                visibility: Visibility::Pub,
            },
            location: Some(SourceLocation {
                file: file.to_string(),
                abs_path: None,
                line: 10,
                col: 1,
            }),
            metrics: NodeMetrics::default(),
            diff_status: DiffStatus::Unchanged,
        }
    }

    #[test]
    fn detects_tarjan_scc_cycle_between_modules() {
        let mut g = CodeGraph::new();
        g.upsert_node(mk_module(
            "parser::syntax",
            "arch-parser",
            "crates/arch-parser/src/syntax.rs",
        ));
        g.upsert_node(mk_module(
            "parser::cache",
            "arch-parser",
            "crates/arch-parser/src/cache.rs",
        ));

        g.add_edge(GraphEdge {
            id: "e1".into(),
            source: NodeId::new("parser::syntax"),
            target: NodeId::new("parser::cache"),
            kind: EdgeKind::Imports,
            diff_status: DiffStatus::Unchanged,
            violation: None,
        });
        g.add_edge(GraphEdge {
            id: "e2".into(),
            source: NodeId::new("parser::cache"),
            target: NodeId::new("parser::syntax"),
            kind: EdgeKind::Imports,
            diff_status: DiffStatus::Unchanged,
            violation: None,
        });

        let engine = RuleEngine::new(ArchConfig::default()).unwrap();
        let diags = g.evaluate_diagnostics(&engine);
        assert!(diags.iter().any(|d| d.rule == "CycleViolation"));
        assert!(g
            .edges()
            .iter()
            .all(|e| e.violation.as_deref() == Some("CycleViolation")));
    }

    #[test]
    fn ego_graph_respects_depth_and_truncates_at_max_nodes() {
        let mut g = CodeGraph::new();
        for i in 0..6 {
            g.upsert_node(mk_struct(&format!("c::m::N{i}"), "c::m", "c", "src/m.rs"));
        }
        for i in 0..5 {
            g.add_edge(GraphEdge {
                id: format!("e{i}"),
                source: NodeId::new(format!("c::m::N{i}")),
                target: NodeId::new(format!("c::m::N{}", i + 1)),
                kind: EdgeKind::Imports,
                diff_status: DiffStatus::Unchanged,
                violation: None,
            });
        }

        let ego_d1 = g.ego_graph(&NodeId::new("c::m::N2"), 1, 50).unwrap();
        assert_eq!(ego_d1.nodes.len(), 3);
        assert!(!ego_d1.truncated);

        let ego_trunc = g.ego_graph(&NodeId::new("c::m::N0"), 5, 3).unwrap();
        assert_eq!(ego_trunc.nodes.len(), 3);
        assert!(ego_trunc.truncated);
    }

    #[test]
    fn incremental_file_patch_adds_and_removes_symbols_cleanly() {
        let mut g = CodeGraph::new();
        let engine = RuleEngine::new(ArchConfig::default()).unwrap();

        let f1 = FileSymbols {
            file_path: "crates/demo/src/a.rs".into(),
            crate_id: "demo".into(),
            crate_ident: "demo".into(),
            module_id: NodeId::new("demo::a"),
            file_loc: 20,
            pub_item_count: 1,
            total_item_count: 1,
            nodes: vec![
                mk_module("demo::a", "demo", "crates/demo/src/a.rs"),
                mk_struct(
                    "demo::a::OldStruct",
                    "demo::a",
                    "demo",
                    "crates/demo/src/a.rs",
                ),
            ],
            raw_edges: vec![],
        };
        let patch1 = g.apply_file_symbols(f1, &engine, 12);
        assert_eq!(patch1.upserted_nodes.len(), 2);
        assert!(g.get_node(&NodeId::new("demo::a::OldStruct")).is_some());

        let f2 = FileSymbols {
            file_path: "crates/demo/src/a.rs".into(),
            crate_id: "demo".into(),
            crate_ident: "demo".into(),
            module_id: NodeId::new("demo::a"),
            file_loc: 25,
            pub_item_count: 1,
            total_item_count: 1,
            nodes: vec![
                mk_module("demo::a", "demo", "crates/demo/src/a.rs"),
                mk_struct(
                    "demo::a::NewStruct",
                    "demo::a",
                    "demo",
                    "crates/demo/src/a.rs",
                ),
            ],
            raw_edges: vec![RawEdgeRef {
                source: NodeId::new("demo::a::NewStruct"),
                target_hint: "demo::a".into(),
                kind: EdgeKind::Imports,
            }],
        };
        let patch2 = g.apply_file_symbols(f2, &engine, 8);
        assert_eq!(patch2.removed_nodes, vec![NodeId::new("demo::a::OldStruct")]);
        assert!(patch2
            .upserted_nodes
            .iter()
            .any(|n| n.id == NodeId::new("demo::a::NewStruct")));
        assert!(g.get_node(&NodeId::new("demo::a::OldStruct")).is_none());
        assert!(g.get_node(&NodeId::new("demo::a::NewStruct")).is_some());
    }
}
