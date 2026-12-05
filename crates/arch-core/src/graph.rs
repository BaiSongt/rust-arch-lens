use crate::analyzer::ParsedWorkspace;
use crate::model::{
    Diagnostic, DiagnosticSeverity, DiffStatus, EdgeKind, FileSymbols, GraphEdge, GraphNode,
    GraphPatch, GraphSnapshot, NodeId, NodeKind, NodeMetrics, RawEdgeRef, SourceLocation,
};
use crate::rules::RuleEngine;
use petgraph::algo::tarjan_scc;
use petgraph::graph::{DiGraph, NodeIndex};
use petgraph::stable_graph::{EdgeIndex as StableEdgeIndex, NodeIndex as StableNodeIndex, StableDiGraph};
use petgraph::visit::{EdgeRef, IntoEdgeReferences};
use petgraph::Direction;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EgoGraph {
    pub center: NodeId,
    pub depth: usize,
    pub truncated: bool,
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImpactRadius {
    pub target_symbol: NodeId,
    pub affected_nodes: Vec<GraphNode>,
    pub affected_files: Vec<String>,
    pub affected_crates: Vec<String>,
}

/// In-memory directed property graph supporting file-level incremental diff-and-patch,
/// cycle detection (Tarjan SCC), rule evaluation, Ego-Graph extraction, and impact analysis.
pub struct CodeGraph {
    graph: StableDiGraph<GraphNode, GraphEdge>,
    node_indices: HashMap<NodeId, StableNodeIndex>,
    edge_indices: HashMap<String, StableEdgeIndex>,
    /// Tracks nodes owned by each source file path for O(file) incremental replacement.
    file_nodes: HashMap<String, HashSet<NodeId>>,
    /// Tracks raw unresolved edges originating from each file so re-resolution stays consistent.
    file_raw_edges: HashMap<String, Vec<RawEdgeRef>>,
    /// Tracks visibility stats per file: `(pub_count, total_count, module_id)`.
    file_visibility_stats: HashMap<String, (usize, usize, NodeId)>,
    /// Tracks static crate-to-crate edges from Cargo metadata.
    crate_edges: Vec<GraphEdge>,
    /// Latest computed diagnostics.
    diagnostics: Vec<Diagnostic>,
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

        // 1. Insert crate nodes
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

        // 2. Record crate dependency edges (between workspace members)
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

        // 3. Insert all file nodes and raw edges
        for file_syms in &parsed.files {
            cg.insert_file_symbols_raw(file_syms);
        }

        // 4. Resolve all edges, recompute metrics, and evaluate guardrails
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

        // Compute exact edge diff
        let curr_edges_map: HashMap<String, GraphEdge> = self
            .graph
            .edge_weights()
            .map(|e| (e.id.clone(), e.clone()))
            .collect();

        let mut removed_edges = Vec::new();
        for old_eid in prev_edges_map.keys() {
            if !curr_edges_map.contains_key(old_eid) {
                removed_edges.push(old_eid.clone());
            }
        }

        let mut upserted_edges = Vec::new();
        for (eid, edge) in &curr_edges_map {
            match prev_edges_map.get(eid) {
                Some(prev) if prev == edge => {}
                _ => upserted_edges.push(edge.clone()),
            }
        }

        let mut upserted_nodes = Vec::new();
        for nid in &new_node_ids {
            if changed_node_ids.contains(nid) {
                if let Some(node) = self.get_node(nid) {
                    upserted_nodes.push(node.clone());
                }
            }
        }

        removed_nodes.sort();
        removed_edges.sort();
        upserted_nodes.sort_by(|a, b| a.id.cmp(&b.id));
        upserted_edges.sort_by(|a, b| a.id.cmp(&b.id));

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

        let curr_edges_map: HashMap<String, GraphEdge> = self
            .graph
            .edge_weights()
            .map(|e| (e.id.clone(), e.clone()))
            .collect();

        let removed_edges: Vec<String> = prev_edges_map
            .keys()
            .filter(|eid| !curr_edges_map.contains_key(*eid))
            .cloned()
            .collect();

        let upserted_edges: Vec<GraphEdge> = curr_edges_map
            .into_iter()
            .filter(|(eid, edge)| prev_edges_map.get(eid) != Some(edge))
            .map(|(_, e)| e)
            .collect();

        GraphPatch::new(
            latency_ms,
            removed_nodes,
            vec![],
            removed_edges,
            upserted_edges,
            self.diagnostics.clone(),
        )
    }

    /// Resolve all raw edges against the current symbol table.
    fn rebuild_edges(&mut self) {
        self.graph.clear_edges();
        self.edge_indices.clear();

        // Build fast lookup indices for resolution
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

        // Insert crate-level edges
        let crate_edges = self.crate_edges.clone();
        for edge in crate_edges {
            self.add_edge(edge);
        }

        // Resolve file raw edges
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

            if let Some(target_id) = self.resolve_target(
                &raw.target_hint,
                &src_crate,
                &by_short_name,
                &by_suffix2,
            ) {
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

        // 1. Exact canonical NodeId match
        let exact = NodeId::new(cleaned);
        if self.node_indices.contains_key(&exact) {
            return Some(exact);
        }

        // 2. Try matching suffix of 2 segments (e.g. `graph::CodeGraph`)
        let parts: Vec<&str> = cleaned.split("::").collect();
        if parts.len() >= 2 {
            let tail = format!("{}::{}", parts[parts.len() - 2], parts[parts.len() - 1]);
            if let Some(cands) = by_suffix2.get(&tail) {
                if cands.len() == 1 {
                    return Some(cands[0].clone());
                }
                // Prefer matching crate prefix if first segment matches crate ident
                let first_crate_kebab = parts[0].replace('_', "-");
                if let Some(found) = cands.iter().find(|id| {
                    self.get_node(id)
                        .map(|n| n.crate_id == first_crate_kebab || n.crate_id == parts[0])
                        .unwrap_or(false)
                }) {
                    return Some(found.clone());
                }
            }

            // Try matching module or item inside target crate (`crate_ident::Item` -> `crate_ident::*::Item`)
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

        // 3. Short type name match (e.g. `CodeGraph` from field composition or impl Trait)
        let short = parts.last().copied().unwrap_or(cleaned);
        if let Some(cands) = by_short_name.get(short) {
            if cands.len() == 1 {
                return Some(cands[0].clone());
            }
            // Prefer same-crate definition when ambiguous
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

    /// Detect strongly connected components (cycles) on Crate and Module projection subgraphs
    /// using `petgraph::algo::tarjan_scc`.
    pub fn detect_cycles(&self) -> (Vec<Diagnostic>, HashSet<String>) {
        let mut diagnostics = Vec::new();
        let mut cycle_edge_ids = HashSet::new();

        // Projection 1: Crate-level cycle detection
        let (crate_diags, crate_edges) = self.detect_projection_cycles("crate", |node| {
            matches!(node.kind, NodeKind::Crate { .. }).then(|| node.id.clone())
        });
        diagnostics.extend(crate_diags);
        cycle_edge_ids.extend(crate_edges);

        // Projection 2: Module-level cycle detection (lift item edges to their owning module)
        let (mod_diags, mod_edges) = self.detect_projection_cycles("module", |node| match node.kind {
            NodeKind::Crate { .. } => None,
            NodeKind::Module => Some(node.id.clone()),
            _ => node.parent_id.clone(),
        });
        diagnostics.extend(mod_diags);
        cycle_edge_ids.extend(mod_edges);

        (diagnostics, cycle_edge_ids)
    }

    fn detect_projection_cycles<F>(
        &self,
        scope_label: &str,
        project_node: F,
    ) -> (Vec<Diagnostic>, HashSet<String>)
    where
        F: Fn(&GraphNode) -> Option<NodeId>,
    {
        let mut proj_graph: DiGraph<NodeId, ()> = DiGraph::new();
        let mut proj_map: HashMap<NodeId, NodeIndex> = HashMap::new();
        let mut underlying_edges: HashMap<(NodeId, NodeId), Vec<String>> = HashMap::new();

        for node in self.graph.node_weights() {
            if let Some(pid) = project_node(node) {
                proj_map
                    .entry(pid.clone())
                    .or_insert_with(|| proj_graph.add_node(pid));
            }
        }

        for edge in self.graph.edge_weights() {
            if edge.kind == EdgeKind::ModDecl {
                continue;
            }
            let Some(src_node) = self.get_node(&edge.source) else {
                continue;
            };
            let Some(tgt_node) = self.get_node(&edge.target) else {
                continue;
            };
            let (Some(psrc), Some(ptgt)) = (project_node(src_node), project_node(tgt_node)) else {
                continue;
            };
            if psrc == ptgt {
                continue;
            }
            if let (Some(&s_idx), Some(&t_idx)) = (proj_map.get(&psrc), proj_map.get(&ptgt)) {
                if !proj_graph.contains_edge(s_idx, t_idx) {
                    proj_graph.add_edge(s_idx, t_idx, ());
                }
                underlying_edges
                    .entry((psrc, ptgt))
                    .or_default()
                    .push(edge.id.clone());
            }
        }

        let mut diagnostics = Vec::new();
        let mut cycle_edge_ids = HashSet::new();

        for scc in tarjan_scc(&proj_graph) {
            if scc.len() <= 1 {
                continue;
            }
            let mut members: Vec<NodeId> = scc.iter().map(|&idx| proj_graph[idx].clone()).collect();
            members.sort();
            let member_set: HashSet<NodeId> = members.iter().cloned().collect();

            let mut involved_edges = Vec::new();
            for ((src, tgt), eids) in &underlying_edges {
                if member_set.contains(src) && member_set.contains(tgt) {
                    for eid in eids {
                        involved_edges.push(eid.clone());
                        cycle_edge_ids.insert(eid.clone());
                    }
                }
            }
            involved_edges.sort();

            let chain = members
                .iter()
                .map(|m| m.0.as_str())
                .collect::<Vec<_>>()
                .join(" <-> ");

            diagnostics.push(Diagnostic {
                id: format!("cycle:{scope_label}:{}", members[0].0),
                rule: "CycleViolation".to_string(),
                severity: DiagnosticSeverity::Error,
                title: format!("{chain} 循环依赖"),
                message: format!(
                    "Tarjan SCC 在 {scope_label} 层检测到长度为 {} 的强连通环。",
                    members.len()
                ),
                nodes: members,
                edges: involved_edges,
            });
        }

        (diagnostics, cycle_edge_ids)
    }

    /// Run all diagnostics (layer rules + Tarjan SCC cycles + Rust smells) and annotate offending edges.
    pub fn evaluate_diagnostics(&mut self, rule_engine: &RuleEngine) -> &[Diagnostic] {
        // Clear existing edge violation flags
        for edge in self.graph.edge_weights_mut() {
            edge.violation = None;
        }

        let nodes_map: HashMap<NodeId, GraphNode> = self
            .graph
            .node_weights()
            .map(|n| (n.id.clone(), n.clone()))
            .collect();
        let edges_vec: Vec<GraphEdge> = self.graph.edge_weights().cloned().collect();

        let (rule_diags, rule_edge_violations) = rule_engine.check_layer_rules(&nodes_map, &edges_vec);
        let (cycle_diags, cycle_edge_ids) = self.detect_cycles();
        let smell_diags = rule_engine.check_code_smells(&nodes_map, &self.file_visibility_stats);

        // Annotate edges
        for edge in self.graph.edge_weights_mut() {
            if let Some(code) = rule_edge_violations.get(&edge.id) {
                edge.violation = Some(code.clone());
            } else if cycle_edge_ids.contains(&edge.id) {
                edge.violation = Some("CycleViolation".to_string());
            }
        }

        let mut all = Vec::new();
        all.extend(rule_diags);
        all.extend(cycle_diags);
        all.extend(smell_diags);
        self.diagnostics = all;
        &self.diagnostics
    }

    /// Extract a bounded bidirectional BFS Ego-Graph centered on `center`.
    pub fn ego_graph(&self, center: &NodeId, depth: usize, max_nodes: usize) -> Option<EgoGraph> {
        let &start_idx = self.node_indices.get(center)?;
        let mut visited: HashSet<StableNodeIndex> = HashSet::new();
        let mut queue: VecDeque<(StableNodeIndex, usize)> = VecDeque::new();
        let mut truncated = false;

        visited.insert(start_idx);
        queue.push_back((start_idx, 0));

        while let Some((curr, dist)) = queue.pop_front() {
            if dist >= depth {
                continue;
            }
            let neighbors = self
                .graph
                .neighbors_directed(curr, Direction::Outgoing)
                .chain(self.graph.neighbors_directed(curr, Direction::Incoming))
                .collect::<Vec<_>>();

            for next in neighbors {
                if visited.contains(&next) {
                    continue;
                }
                if visited.len() >= max_nodes {
                    truncated = true;
                    break;
                }
                visited.insert(next);
                queue.push_back((next, dist + 1));
            }
            if truncated {
                break;
            }
        }

        let mut nodes: Vec<GraphNode> = visited
            .iter()
            .filter_map(|&idx| self.graph.node_weight(idx).cloned())
            .collect();
        nodes.sort_by(|a, b| a.id.cmp(&b.id));

        let mut edges: Vec<GraphEdge> = self
            .graph
            .edge_references()
            .filter(|e| visited.contains(&e.source()) && visited.contains(&e.target()))
            .map(|e| e.weight().clone())
            .collect();
        edges.sort_by(|a, b| a.id.cmp(&b.id));

        Some(EgoGraph {
            center: center.clone(),
            depth,
            truncated,
            nodes,
            edges,
        })
    }

    /// Compute downstream impact radius (reverse BFS over incoming dependency edges).
    pub fn impact_radius(&self, symbol_query: &str, max_depth: usize) -> Option<ImpactRadius> {
        let target_id = self.find_node_by_query(symbol_query)?;
        let &start_idx = self.node_indices.get(&target_id)?;

        let mut visited: HashSet<StableNodeIndex> = HashSet::new();
        let mut queue: VecDeque<(StableNodeIndex, usize)> = VecDeque::new();
        visited.insert(start_idx);
        queue.push_back((start_idx, 0));

        let mut affected_nodes = Vec::new();
        while let Some((curr, dist)) = queue.pop_front() {
            if dist >= max_depth {
                continue;
            }
            for incoming in self.graph.neighbors_directed(curr, Direction::Incoming) {
                if visited.insert(incoming) {
                    if let Some(node) = self.graph.node_weight(incoming) {
                        affected_nodes.push(node.clone());
                    }
                    queue.push_back((incoming, dist + 1));
                }
            }
        }

        affected_nodes.sort_by(|a, b| a.id.cmp(&b.id));

        let mut files: HashSet<String> = HashSet::new();
        let mut crates: HashSet<String> = HashSet::new();
        for node in &affected_nodes {
            if let Some(loc) = &node.location {
                files.insert(loc.file.clone());
            }
            crates.insert(node.crate_id.clone());
        }
        let mut affected_files: Vec<String> = files.into_iter().collect();
        affected_files.sort();
        let mut affected_crates: Vec<String> = crates.into_iter().collect();
        affected_crates.sort();

        Some(ImpactRadius {
            target_symbol: target_id,
            affected_nodes,
            affected_files,
            affected_crates,
        })
    }

    /// Find a node by exact ID, file path, suffix, or short label.
    pub fn find_node_by_query(&self, query: &str) -> Option<NodeId> {
        let normalized = query.trim().replace('\\', "/");
        let exact = NodeId::new(&normalized);
        if self.node_indices.contains_key(&exact) {
            return Some(exact);
        }

        // Match by file path (prefer module node for that file, else first symbol in file)
        let mut file_matches: Vec<&GraphNode> = self
            .graph
            .node_weights()
            .filter(|n| {
                n.location
                    .as_ref()
                    .map(|l| l.file == normalized || l.file.ends_with(&normalized))
                    .unwrap_or(false)
            })
            .collect();
        if !file_matches.is_empty() {
            file_matches.sort_by_key(|n| !matches!(n.kind, NodeKind::Module));
            return Some(file_matches[0].id.clone());
        }

        // Match by suffix or short label
        let mut label_matches: Vec<&GraphNode> = self
            .graph
            .node_weights()
            .filter(|n| n.label == normalized || n.id.0.ends_with(&format!("::{normalized}")))
            .collect();
        label_matches.sort_by(|a, b| a.id.cmp(&b.id));
        label_matches.first().map(|n| n.id.clone())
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
        g.upsert_node(mk_module("parser::syntax", "arch-parser", "crates/arch-parser/src/syntax.rs"));
        g.upsert_node(mk_module("parser::cache", "arch-parser", "crates/arch-parser/src/cache.rs"));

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
        assert!(g.edges().iter().all(|e| e.violation.as_deref() == Some("CycleViolation")));
    }

    #[test]
    fn ego_graph_respects_depth_and_truncates_at_max_nodes() {
        let mut g = CodeGraph::new();
        for i in 0..6 {
            g.upsert_node(mk_struct(
                &format!("c::m::N{i}"),
                "c::m",
                "c",
                "src/m.rs",
            ));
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
        assert_eq!(ego_d1.nodes.len(), 3); // N1, N2, N3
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
                mk_struct("demo::a::OldStruct", "demo::a", "demo", "crates/demo/src/a.rs"),
            ],
            raw_edges: vec![],
        };
        let patch1 = g.apply_file_symbols(f1, &engine, 12);
        assert_eq!(patch1.upserted_nodes.len(), 2);
        assert!(g.get_node(&NodeId::new("demo::a::OldStruct")).is_some());

        // Replace OldStruct with NewStruct referencing demo::a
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
                mk_struct("demo::a::NewStruct", "demo::a", "demo", "crates/demo/src/a.rs"),
            ],
            raw_edges: vec![RawEdgeRef {
                source: NodeId::new("demo::a::NewStruct"),
                target_hint: "demo::a".into(),
                kind: EdgeKind::Imports,
            }],
        };
        let patch2 = g.apply_file_symbols(f2, &engine, 8);
        assert_eq!(patch2.removed_nodes, vec![NodeId::new("demo::a::OldStruct")]);
        assert!(patch2.upserted_nodes.iter().any(|n| n.id == NodeId::new("demo::a::NewStruct")));
        assert!(g.get_node(&NodeId::new("demo::a::OldStruct")).is_none());
        assert!(g.get_node(&NodeId::new("demo::a::NewStruct")).is_some());
    }
}
