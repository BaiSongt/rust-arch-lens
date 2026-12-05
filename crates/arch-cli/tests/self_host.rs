use arch_core::{ArchConfig, CodeGraph, DiagnosticSeverity, LanguageAnalyzer, RuleEngine};
use arch_parser::RustWorkspaceAnalyzer;
use arch_render::{AiSummaryRenderer, D2Renderer, MermaidRenderer};
use std::path::PathBuf;

/// Self-hosting integration test: runs `rust-arch-lens` on its own workspace.
#[test]
fn self_host_analyzes_rust_arch_lens_workspace_cleanly() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let workspace_root = manifest_dir
        .parent()
        .and_then(|p| p.parent())
        .expect("workspace root")
        .to_path_buf();

    let config = ArchConfig::load_from_workspace(&workspace_root).expect("load arch.toml");
    let engine = RuleEngine::new(config.clone()).expect("compile rule engine");
    let analyzer = RustWorkspaceAnalyzer::new(false);
    let parsed = analyzer
        .analyze_workspace(&workspace_root)
        .expect("analyze self workspace");

    let crate_ids: Vec<&str> = parsed.crates.iter().map(|c| c.id.as_str()).collect();
    assert!(crate_ids.contains(&"arch-core"), "missing arch-core");
    assert!(crate_ids.contains(&"arch-parser"), "missing arch-parser");
    assert!(crate_ids.contains(&"arch-render"), "missing arch-render");
    assert!(crate_ids.contains(&"arch-server"), "missing arch-server");
    assert!(crate_ids.contains(&"arch-cli"), "missing arch-cli");

    let graph = CodeGraph::from_workspace(&parsed, &engine);
    assert!(graph.find_node_by_query("CodeGraph").is_some());
    assert!(graph.find_node_by_query("RustWorkspaceAnalyzer").is_some());
    assert!(graph.find_node_by_query("MermaidRenderer").is_some());
    assert!(graph.find_node_by_query("McpServer").is_some());

    // Self-hosting architecture must have zero ERROR violations (no layer breaches, no cycles)
    let errors: Vec<_> = graph
        .diagnostics()
        .iter()
        .filter(|d| d.severity == DiagnosticSeverity::Error)
        .collect();
    assert!(
        errors.is_empty(),
        "self-hosting workspace should have 0 ERROR diagnostics, found: {errors:#?}"
    );

    // Verify Mermaid, D2, and AI summary outputs
    let mmd = MermaidRenderer::render_workspace(&graph, 3);
    assert!(mmd.contains("graph TD"));
    assert!(mmd.contains("CodeGraph"));

    let d2 = D2Renderer::render_workspace(&graph, 3);
    assert!(d2.contains("direction: down"));
    assert!(d2.contains("arch-core"));

    let summary = AiSummaryRenderer::render_workspace_arch(&graph, &config, 2, 1500);
    assert!(summary.contains("Workspace Architecture Overview"));
}
