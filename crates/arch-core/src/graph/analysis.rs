use super::store::CodeGraph;
use crate::model::{
    Diagnostic, DiagnosticSeverity, EdgeKind, GraphEdge, GraphNode, NodeId, NodeKind,
};
use crate::rules::RuleEngine;
use petgraph::algo::tarjan_scc;
use petgraph::graph::{DiGraph, NodeIndex};
use petgraph::stable_graph::NodeIndex as StableNodeIndex;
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

impl CodeGraph {
    /// Detect strongly connected components (cycles) on Crate and Module projection subgraphs
    /// using `petgraph::algo::tarjan_scc`.
    pub fn detect_cycles(&self) -> (Vec<Diagnostic>, HashSet<String>) {
        let mut diagnostics = Vec::new();
        let mut cycle_edge_ids = HashSet::new();

        let (crate_diags, crate_edges) = self.detect_projection_cycles("crate", |node| {
            matches!(node.kind, NodeKind::Crate { .. }).then(|| node.id.clone())
        });
        diagnostics.extend(crate_diags);
        cycle_edge_ids.extend(crate_edges);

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
        for edge in self.graph.edge_weights_mut() {
            edge.violation = None;
        }

        let nodes_map: HashMap<NodeId, GraphNode> = self
            .graph
            .node_weights()
            .map(|n| (n.id.clone(), n.clone()))
            .collect();
        let edges_vec: Vec<GraphEdge> = self.graph.edge_weights().cloned().collect();

        let (rule_diags, rule_edge_violations) =
            rule_engine.check_layer_rules(&nodes_map, &edges_vec);
        let (cycle_diags, cycle_edge_ids) = self.detect_cycles();
        let smell_diags = rule_engine.check_code_smells(&nodes_map, &self.file_visibility_stats);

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

        let mut label_matches: Vec<&GraphNode> = self
            .graph
            .node_weights()
            .filter(|n| n.label == normalized || n.id.0.ends_with(&format!("::{normalized}")))
            .collect();
        label_matches.sort_by(|a, b| a.id.cmp(&b.id));
        label_matches.first().map(|n| n.id.clone())
    }
}
