use arch_core::{CodeGraph, DiffStatus, EdgeKind, GraphNode, NodeId, NodeKind};
use std::collections::{BTreeMap, HashMap, HashSet};

pub struct D2Renderer;

impl D2Renderer {
    /// Render workspace architecture as a D2 diagram with native container nesting.
    pub fn render_workspace(graph: &CodeGraph, max_depth: u8) -> String {
        let mut lines = vec!["direction: down".to_string()];
        let nodes = graph.nodes();
        let edges = graph.edges();

        let mut crates: Vec<&GraphNode> = nodes
            .iter()
            .filter(|n| matches!(n.kind, NodeKind::Crate { .. }))
            .collect();
        crates.sort_by(|a, b| a.id.cmp(&b.id));

        let mut by_crate: BTreeMap<String, Vec<&GraphNode>> = BTreeMap::new();
        let mut d2_paths: HashMap<NodeId, String> = HashMap::new();
        let mut visible_ids: HashSet<NodeId> = HashSet::new();

        for node in &nodes {
            if matches!(node.kind, NodeKind::Crate { .. }) {
                d2_paths.insert(node.id.clone(), sanitize_d2(&node.id.0));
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
                    "{}: \"{} ({})\"",
                    sanitize_d2(&c.id.0),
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
                let c_key = sanitize_d2(&c.id.0);
                lines.push(format!("{c_key}: \"{} ({layer})\" {{", c.label));
                let members = by_crate.get(&c.id.0).cloned().unwrap_or_default();
                let mut used_keys: HashSet<String> = HashSet::new();
                for n in members {
                    let mut n_key = sanitize_d2(&n.label);
                    if !used_keys.insert(n_key.clone()) {
                        n_key = sanitize_d2(&n.id.0);
                        used_keys.insert(n_key.clone());
                    }
                    d2_paths.insert(n.id.clone(), format!("{c_key}.{n_key}"));
                    let style = if n.diff_status == DiffStatus::Added {
                        " { style.stroke: \"#34d399\" }"
                    } else {
                        ""
                    };
                    lines.push(format!(
                        "  {n_key}: \"{} ({})\"{style}",
                        n.label,
                        n.kind.kind_name()
                    ));
                }
                lines.push("}".to_string());
            }
        }

        let node_map: HashMap<NodeId, &GraphNode> =
            nodes.iter().map(|n| (n.id.clone(), n)).collect();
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
            let (Some(src), Some(tgt)) = (d2_paths.get(&src_id), d2_paths.get(&tgt_id)) else {
                continue;
            };
            let label = edge.kind.short_label();
            if !seen_edges.insert((src.clone(), tgt.clone(), label)) {
                continue;
            }
            let style = if edge.violation.is_some() {
                " { style.stroke: \"#f43f5e\"; style.stroke-width: 2 }"
            } else if edge.diff_status == DiffStatus::Added {
                " { style.stroke: \"#34d399\"; style.stroke-dash: 4 }"
            } else if edge.kind == EdgeKind::ImplementsTrait {
                " { style.stroke: \"#a78bfa\"; style.stroke-dash: 3 }"
            } else {
                ""
            };
            lines.push(format!("{src} -> {tgt}: \"{label}\"{style}"));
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

fn sanitize_d2(raw: &str) -> String {
    raw.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect()
}
