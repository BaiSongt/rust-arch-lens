use arch_core::{CodeGraph, EdgeKind, GraphNode, NodeId, NodeKind};
use std::collections::{BTreeMap, HashSet};

pub struct DotRenderer;

impl DotRenderer {
    /// Render workspace architecture in Graphviz DOT format.
    pub fn render_workspace(graph: &CodeGraph, max_depth: u8) -> String {
        let mut lines = vec![
            "digraph rust_arch_lens {".to_string(),
            "  rankdir=TB;".to_string(),
            "  node [shape=box, style=rounded, fontname=\"monospace\"];".to_string(),
        ];

        let nodes = graph.nodes();
        let edges = graph.edges();

        let crates: Vec<&GraphNode> = nodes
            .iter()
            .filter(|n| matches!(n.kind, NodeKind::Crate { .. }))
            .collect();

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
                lines.push(format!("  \"{}\" [label=\"{}\"];", c.id.0, c.label));
            }
        } else {
            for (idx, c) in crates.iter().enumerate() {
                let layer = match &c.kind {
                    NodeKind::Crate { layer, .. } => layer.as_str(),
                    _ => "Crate",
                };
                lines.push(format!("  subgraph cluster_{idx} {{"));
                lines.push(format!("    label=\"{} ({layer})\";", c.label));
                for n in by_crate.get(&c.id.0).cloned().unwrap_or_default() {
                    lines.push(format!(
                        "    \"{}\" [label=\"{} : {}\"];",
                        n.id.0,
                        n.label,
                        n.kind.kind_name()
                    ));
                }
                lines.push("  }".to_string());
            }
        }

        for edge in &edges {
            if edge.kind == EdgeKind::ModDecl {
                continue;
            }
            if !visible_ids.contains(&edge.source) || !visible_ids.contains(&edge.target) {
                continue;
            }
            let attrs = if edge.violation.is_some() {
                format!(
                    "label=\"{}\", color=\"#f43f5e\", penwidth=2",
                    edge.kind.short_label()
                )
            } else if edge.kind == EdgeKind::ImplementsTrait {
                format!(
                    "label=\"{}\", style=dashed, color=\"#a78bfa\"",
                    edge.kind.short_label()
                )
            } else {
                format!("label=\"{}\"", edge.kind.short_label())
            };
            lines.push(format!(
                "  \"{}\" -> \"{}\" [{attrs}];",
                edge.source.0, edge.target.0
            ));
        }

        lines.push("}".to_string());
        lines.join("\n")
    }
}
