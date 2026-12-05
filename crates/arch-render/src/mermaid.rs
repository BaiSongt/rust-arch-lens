use arch_core::{CodeGraph, EdgeKind, EgoGraph, GraphNode, NodeId, NodeKind};
use std::collections::{BTreeMap, HashMap, HashSet};

pub struct MermaidRenderer;

impl MermaidRenderer {
    /// Render workspace architecture as a Mermaid flowchart.
    /// `max_depth`:
    /// - 1: crates only
    /// - 2: crates + modules (item edges lifted to owning modules)
    /// - >= 3: crates + structs/enums/traits
    pub fn render_workspace(graph: &CodeGraph, max_depth: u8) -> String {
        let mut lines = vec!["graph TD".to_string()];
        let nodes = graph.nodes();
        let edges = graph.edges();

        let node_map: HashMap<NodeId, &GraphNode> =
            nodes.iter().map(|n| (n.id.clone(), n)).collect();

        let mut crates: Vec<&GraphNode> = nodes
            .iter()
            .filter(|n| matches!(n.kind, NodeKind::Crate { .. }))
            .collect();
        crates.sort_by(|a, b| a.id.cmp(&b.id));

        let mut by_crate: BTreeMap<String, Vec<&GraphNode>> = BTreeMap::new();
        let mut visible_ids: HashSet<NodeId> = HashSet::new();

        for node in &nodes {
            if matches!(node.kind, NodeKind::Crate { .. }) {
                if max_depth <= 1 {
                    visible_ids.insert(node.id.clone());
                }
                continue;
            }
            let include = match max_depth {
                0 | 1 => false,
                2 => matches!(node.kind, NodeKind::Module),
                _ => !matches!(node.kind, NodeKind::Module),
            };
            if include {
                visible_ids.insert(node.id.clone());
                by_crate.entry(node.crate_id.clone()).or_default().push(node);
            }
        }

        if max_depth <= 1 {
            for c in &crates {
                let layer = match &c.kind {
                    NodeKind::Crate { layer, .. } => layer.as_str(),
                    _ => "Crate",
                };
                lines.push(format!(
                    "  {}[\"{} ({})\"]",
                    sanitize_id(&c.id.0),
                    c.label,
                    layer
                ));
            }
        } else {
            for c in &crates {
                let layer = match &c.kind {
                    NodeKind::Crate { layer, .. } => layer.as_str(),
                    _ => "Crate",
                };
                let members = by_crate.get(&c.id.0).cloned().unwrap_or_default();
                lines.push(format!(
                    "  subgraph crate_{}[\"{} ({})\"]",
                    sanitize_id(&c.id.0),
                    c.label,
                    layer
                ));
                if members.is_empty() {
                    visible_ids.insert(c.id.clone());
                    lines.push(format!("    {}[\"{}\"]", sanitize_id(&c.id.0), c.label));
                } else {
                    for n in members {
                        lines.push(format!(
                            "    {}[\"{} : {}\"]",
                            sanitize_id(&n.id.0),
                            n.label,
                            n.kind.kind_name()
                        ));
                    }
                }
                lines.push("  end".to_string());
            }
        }

        let mut seen_edges: HashSet<(String, String, &'static str)> = HashSet::new();

        for edge in &edges {
            if edge.kind == EdgeKind::ModDecl {
                continue;
            }
            let (src_id, tgt_id) = match max_depth {
                2 => (
                    lift_to_module(&edge.source, &node_map),
                    lift_to_module(&edge.target, &node_map),
                ),
                _ => (edge.source.clone(), edge.target.clone()),
            };
            if src_id == tgt_id
                || !visible_ids.contains(&src_id)
                || !visible_ids.contains(&tgt_id)
            {
                continue;
            }
            let s_key = sanitize_id(&src_id.0);
            let t_key = sanitize_id(&tgt_id.0);
            let label = edge.kind.short_label();
            if !seen_edges.insert((s_key.clone(), t_key.clone(), label)) {
                continue;
            }
            let arrow = match edge.kind {
                EdgeKind::ImplementsTrait | EdgeKind::SuperTrait => format!("-.->|{label}|"),
                _ => format!("-->|{label}|"),
            };
            let warn = edge
                .violation
                .as_ref()
                .map(|v| format!(" %% [VIOLATION: {v}]"))
                .unwrap_or_default();
            lines.push(format!("  {s_key} {arrow} {t_key}{warn}"));
        }

        lines.join("\n")
    }

    /// Render a compact `graph LR` Mermaid snippet for a focused Ego-Graph.
    pub fn render_ego_graph(ego: &EgoGraph) -> String {
        let mut lines = vec!["graph LR".to_string()];
        for edge in &ego.edges {
            if edge.kind == EdgeKind::ModDecl {
                continue;
            }
            let src = edge.source.short_name();
            let tgt = edge.target.short_name();
            let arrow = match edge.kind {
                EdgeKind::ImplementsTrait | EdgeKind::SuperTrait => {
                    format!("-.->|{}|", edge.kind.short_label())
                }
                _ => format!("-->|{}|", edge.kind.short_label()),
            };
            let warn = edge
                .violation
                .as_ref()
                .map(|v| format!(" %% [VIOLATION: {v}]"))
                .unwrap_or_default();
            lines.push(format!(
                "  {} {} {}{}",
                sanitize_id(src),
                arrow,
                sanitize_id(tgt),
                warn
            ));
        }
        if lines.len() == 1 {
            lines.push(format!(
                "  {}[\"{}\"]",
                sanitize_id(ego.center.short_name()),
                ego.center.short_name()
            ));
        }
        lines.join("\n")
    }
}

fn lift_to_module(id: &NodeId, node_map: &HashMap<NodeId, &GraphNode>) -> NodeId {
    if let Some(node) = node_map.get(id) {
        if matches!(node.kind, NodeKind::Module | NodeKind::Crate { .. }) {
            return node.id.clone();
        }
        if let Some(parent) = &node.parent_id {
            return parent.clone();
        }
    }
    id.clone()
}

fn sanitize_id(raw: &str) -> String {
    raw.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}
