use crate::ExportFormat;
use anyhow::{bail, Context, Result};
use arch_core::{ArchConfig, CodeGraph, DiagnosticSeverity, LanguageAnalyzer, RuleEngine};
use arch_parser::RustWorkspaceAnalyzer;
use arch_render::{AiSummaryRenderer, D2Renderer, DotRenderer, MermaidRenderer};
use std::path::Path;
use std::time::Instant;

pub fn load_workspace_graph(
    workspace_root: &Path,
    use_cache: bool,
) -> Result<(RustWorkspaceAnalyzer, ArchConfig, CodeGraph, String, String)> {
    let canonical = workspace_root
        .canonicalize()
        .with_context(|| format!("workspace path does not exist: {}", workspace_root.display()))?;
    let config = ArchConfig::load_from_workspace(&canonical)?;
    let engine = RuleEngine::new(config.clone())?;
    let analyzer = RustWorkspaceAnalyzer::new(use_cache);
    let parsed = analyzer.analyze_workspace(&canonical)?;
    let graph = CodeGraph::from_workspace(&parsed, &engine);
    let ws_root_str = canonical.to_string_lossy().replace('\\', "/");
    Ok((analyzer, config, graph, parsed.workspace_name, ws_root_str))
}

pub fn run_scan(
    workspace_root: &Path,
    format: ExportFormat,
    depth: u8,
    output: Option<&Path>,
    use_cache: bool,
    strict: bool,
) -> Result<()> {
    let start = Instant::now();
    let (_analyzer, config, graph, ws_name, ws_root) =
        load_workspace_graph(workspace_root, use_cache)?;
    let elapsed_ms = start.elapsed().as_millis();

    let rendered = match format {
        ExportFormat::Mermaid => MermaidRenderer::render_workspace(&graph, depth),
        ExportFormat::D2 => D2Renderer::render_workspace(&graph, depth),
        ExportFormat::Dot => DotRenderer::render_workspace(&graph, depth),
        ExportFormat::Json => {
            let snap = graph.snapshot(ws_name.clone(), ws_root, config.rules_summary());
            serde_json::to_string_pretty(&snap)?
        }
        ExportFormat::Report => {
            let mut report = String::new();
            report.push_str(&format!(
                "rust-arch-lens scan: {} ({elapsed_ms}ms)\n",
                ws_name
            ));
            report.push_str(&format!(
                "Graph: {} nodes, {} edges, {} diagnostics\n\n",
                graph.node_count(),
                graph.edge_count(),
                graph.diagnostics().len()
            ));
            report.push_str(&AiSummaryRenderer::render_health_report(&graph, None, 8000));
            report
        }
    };

    if let Some(out_path) = output {
        std::fs::write(out_path, &rendered)
            .with_context(|| format!("failed to write output to {}", out_path.display()))?;
        eprintln!(
            "Wrote {} export ({} bytes) to {} in {elapsed_ms}ms",
            format!("{format:?}").to_lowercase(),
            rendered.len(),
            out_path.display()
        );
    } else {
        println!("{rendered}");
    }

    // Print concise diagnostics summary to stderr when exporting diagram formats
    if !matches!(format, ExportFormat::Report) {
        let errors = graph
            .diagnostics()
            .iter()
            .filter(|d| d.severity == DiagnosticSeverity::Error)
            .count();
        let warnings = graph
            .diagnostics()
            .iter()
            .filter(|d| d.severity == DiagnosticSeverity::Warning)
            .count();
        eprintln!(
            "[arch-lens] Scanned '{}' in {elapsed_ms}ms | nodes={} edges={} errors={} warnings={}",
            ws_name,
            graph.node_count(),
            graph.edge_count(),
            errors,
            warnings
        );
    }

    let error_count = graph
        .diagnostics()
        .iter()
        .filter(|d| d.severity == DiagnosticSeverity::Error)
        .count();

    if strict && error_count > 0 {
        bail!("architecture check failed with {error_count} error(s)");
    }

    Ok(())
}
