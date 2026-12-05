use crate::mermaid::MermaidRenderer;
use arch_core::{ArchConfig, CodeGraph, DiagnosticSeverity, EgoGraph, ImpactRadius};

/// Generates token-budgeted architecture summaries for AI coding assistants via MCP.
pub struct AiSummaryRenderer;

impl AiSummaryRenderer {
    pub fn render_workspace_arch(
        graph: &CodeGraph,
        config: &ArchConfig,
        max_depth: u8,
        max_tokens: usize,
    ) -> String {
        let mut out = String::new();
        out.push_str("# Workspace Architecture Overview\n\n");
        out.push_str(&format!(
            "- Nodes: {}, Edges: {}, Diagnostics: {}\n\n",
            graph.node_count(),
            graph.edge_count(),
            graph.diagnostics().len()
        ));

        out.push_str("## Architecture Rules (`arch.toml`)\n");
        for rule in config.rules_summary() {
            out.push_str(&format!("- {rule}\n"));
        }

        out.push_str("\n## Topology (Mermaid)\n```mermaid\n");
        out.push_str(&MermaidRenderer::render_workspace(graph, max_depth.clamp(1, 3)));
        out.push_str("\n```\n");

        truncate_to_token_budget(out, max_tokens)
    }

    pub fn render_ego_context(
        graph: &CodeGraph,
        ego: &EgoGraph,
        config: &ArchConfig,
        max_tokens: usize,
    ) -> String {
        let mut out = String::new();
        out.push_str(&format!("# Ego-Graph Context: {}\n", ego.center));

        if let Some(center_node) = graph.get_node(&ego.center) {
            if let Some(loc) = &center_node.location {
                out.push_str(&format!("- File: {}:{}\n", loc.file, loc.line));
            }
            let layer = config.infer_layer(
                center_node
                    .location
                    .as_ref()
                    .map(|l| l.file.as_str())
                    .unwrap_or(&center_node.crate_id),
            );
            out.push_str(&format!(
                "- Kind: {} ({}) · Crate: {} · Layer: {}\n",
                center_node.kind.kind_name(),
                center_node.kind.visibility(),
                center_node.crate_id,
                layer
            ));
            out.push_str(&format!(
                "- Metrics: LOC={}, FanIn={}, FanOut={}, Arc<Mutex>={}, Unsafe={}\n",
                center_node.metrics.loc,
                center_node.metrics.fan_in,
                center_node.metrics.fan_out,
                center_node.metrics.mutex_count,
                center_node.metrics.unsafe_count
            ));
        }

        if ego.truncated {
            out.push_str("- Note: Ego-graph was truncated to fit token budget.\n");
        }

        out.push_str("\n```mermaid\n");
        out.push_str(&MermaidRenderer::render_ego_graph(ego));
        out.push_str("\n```\n");

        // Include any diagnostics involving ego nodes
        let ego_node_set: std::collections::HashSet<_> = ego.nodes.iter().map(|n| &n.id).collect();
        let related_diags: Vec<_> = graph
            .diagnostics()
            .iter()
            .filter(|d| d.nodes.iter().any(|nid| ego_node_set.contains(nid)))
            .collect();
        if !related_diags.is_empty() {
            out.push_str("\n## Related Guardrail Alerts\n");
            for d in related_diags {
                out.push_str(&format!(
                    "- [{}] {}: {}\n",
                    d.severity.as_upper(),
                    d.rule,
                    d.title
                ));
            }
        }

        truncate_to_token_budget(out, max_tokens)
    }

    pub fn render_impact_report(impact: &ImpactRadius, max_tokens: usize) -> String {
        let mut out = String::new();
        out.push_str(&format!("# Impact Radius: {}\n\n", impact.target_symbol));
        out.push_str(&format!(
            "- Downstream Affected Symbols: {}\n- Affected Files: {}\n- Affected Crates: {}\n\n",
            impact.affected_nodes.len(),
            impact.affected_files.len(),
            if impact.affected_crates.is_empty() {
                "none".to_string()
            } else {
                impact.affected_crates.join(", ")
            }
        ));

        if !impact.affected_files.is_empty() {
            out.push_str("## Affected Files\n");
            for f in &impact.affected_files {
                out.push_str(&format!("- `{f}`\n"));
            }
            out.push('\n');
        }

        if !impact.affected_nodes.is_empty() {
            out.push_str("## Affected Symbols\n");
            for n in &impact.affected_nodes {
                out.push_str(&format!(
                    "- `{}` ({}, crate `{}`)\n",
                    n.id,
                    n.kind.kind_name(),
                    n.crate_id
                ));
            }
        }

        truncate_to_token_budget(out, max_tokens)
    }

    pub fn render_health_report(
        graph: &CodeGraph,
        scope: Option<&str>,
        max_tokens: usize,
    ) -> String {
        let scope_norm = scope.map(|s| s.trim().replace('\\', "/"));
        let filtered: Vec<_> = graph
            .diagnostics()
            .iter()
            .filter(|d| match &scope_norm {
                None => true,
                Some(sc) if sc.is_empty() => true,
                Some(sc) => {
                    d.title.contains(sc)
                        || d.message.contains(sc)
                        || d.nodes.iter().any(|n| n.0.contains(sc))
                }
            })
            .collect();

        let errors = filtered
            .iter()
            .filter(|d| d.severity == DiagnosticSeverity::Error)
            .count();
        let warnings = filtered
            .iter()
            .filter(|d| d.severity == DiagnosticSeverity::Warning)
            .count();

        let mut out = String::new();
        out.push_str("# Architecture Health Report\n\n");
        if let Some(sc) = scope_norm.as_deref().filter(|s| !s.is_empty()) {
            out.push_str(&format!("- Scope: `{sc}`\n"));
        }
        out.push_str(&format!(
            "- Status: {}\n- Errors: {}, Warnings: {}\n\n",
            if errors == 0 { "PASS" } else { "FAIL" },
            errors,
            warnings
        ));

        if filtered.is_empty() {
            out.push_str("No architectural violations, cycles, or Rust smells detected.\n");
        } else {
            for d in filtered {
                out.push_str(&format!(
                    "- **[{}] {}**: {} — {}\n",
                    d.severity.as_upper(),
                    d.rule,
                    d.title,
                    d.message
                ));
            }
        }

        truncate_to_token_budget(out, max_tokens)
    }
}

fn truncate_to_token_budget(text: String, max_tokens: usize) -> String {
    let max_chars = max_tokens.saturating_mul(3);
    if text.len() <= max_chars || max_chars == 0 {
        return text;
    }
    let mut end = max_chars;
    while !text.is_char_boundary(end) && end > 0 {
        end -= 1;
    }
    let mut truncated = text[..end].to_string();
    truncated.push_str("\n\n... [truncated to fit MCP token budget]\n");
    truncated
}

#[cfg(test)]
mod tests {
    use super::*;
    use arch_core::{ArchConfig, DiffStatus, GraphNode, NodeId, NodeKind, NodeMetrics, Visibility};

    #[test]
    fn renders_mermaid_d2_dot_and_respects_token_budget() {
        let mut g = CodeGraph::new();
        g.upsert_node(GraphNode {
            id: NodeId::new("arch-core"),
            label: "arch-core".into(),
            parent_id: None,
            crate_id: "arch-core".into(),
            kind: NodeKind::Crate {
                version: "0.1.0".into(),
                layer: "Domain".into(),
            },
            location: None,
            metrics: NodeMetrics::default(),
            diff_status: DiffStatus::Unchanged,
        });
        g.upsert_node(GraphNode {
            id: NodeId::new("arch_core::CodeGraph"),
            label: "CodeGraph".into(),
            parent_id: Some(NodeId::new("arch-core")),
            crate_id: "arch-core".into(),
            kind: NodeKind::Struct {
                visibility: Visibility::Pub,
            },
            location: None,
            metrics: NodeMetrics::default(),
            diff_status: DiffStatus::Added,
        });

        let mmd = MermaidRenderer::render_workspace(&g, 3);
        assert!(mmd.contains("subgraph crate_arch_core"));
        assert!(mmd.contains("CodeGraph"));

        let d2 = crate::D2Renderer::render_workspace(&g, 3);
        assert!(d2.contains("direction: down"));
        assert!(d2.contains("arch-core"));

        let dot = crate::DotRenderer::render_workspace(&g, 3);
        assert!(dot.contains("digraph rust_arch_lens"));

        let summary = AiSummaryRenderer::render_workspace_arch(&g, &ArchConfig::default(), 3, 25);
        assert!(summary.contains("truncated to fit MCP token budget"));
    }
}
