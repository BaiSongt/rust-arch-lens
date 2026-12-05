use crate::scan::load_workspace_graph;
use anyhow::Result;
use arch_core::{ArchConfig, CodeGraph, DiagnosticSeverity, LanguageAnalyzer, RuleEngine};
use arch_parser::{WatchEvent, WorkspaceWatcher};
use std::path::Path;
use std::time::Instant;
use tokio::sync::mpsc;

pub async fn run_watch(workspace_root: &Path, debounce_ms: u64) -> Result<()> {
    let canonical = workspace_root.canonicalize()?;
    let (analyzer, mut config, mut graph, ws_name, _) = load_workspace_graph(&canonical, true)?;
    let mut engine = RuleEngine::new(config.clone())?;

    eprintln!(
        "[arch-lens watch] Watching '{}' ({} nodes, {} edges, {} diagnostics)...",
        ws_name,
        graph.node_count(),
        graph.edge_count(),
        graph.diagnostics().len()
    );

    let (tx, mut rx) = mpsc::unbounded_channel();
    let _watcher = WorkspaceWatcher::start(&canonical, debounce_ms, tx)?;

    while let Some(ev) = rx.recv().await {
        let t0 = Instant::now();
        match ev {
            WatchEvent::SourceModified(path) => {
                if let Ok(Some(file_syms)) = analyzer.analyze_file(&canonical, &path) {
                    let latency = t0.elapsed().as_millis() as u64;
                    let patch = graph.apply_file_symbols(file_syms, &engine, latency);
                    let errors = patch
                        .diagnostics
                        .iter()
                        .filter(|d| d.severity == DiagnosticSeverity::Error)
                        .count();
                    eprintln!(
                        "[patch {}ms] {} | +{} nodes -{} nodes +{} edges -{} edges | errors={}",
                        patch.latency_ms,
                        path.display(),
                        patch.upserted_nodes.len(),
                        patch.removed_nodes.len(),
                        patch.upserted_edges.len(),
                        patch.removed_edges.len(),
                        errors
                    );
                    for d in &patch.diagnostics {
                        if d.severity == DiagnosticSeverity::Error {
                            eprintln!("  [ERROR] {}: {}", d.rule, d.title);
                        }
                    }
                }
            }
            WatchEvent::SourceRemoved(path) => {
                let rel = path
                    .strip_prefix(&canonical)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .replace('\\', "/");
                let latency = t0.elapsed().as_millis() as u64;
                let patch = graph.remove_file(&rel, &engine, latency);
                eprintln!(
                    "[remove {}ms] {} | -{} nodes -{} edges",
                    patch.latency_ms,
                    rel,
                    patch.removed_nodes.len(),
                    patch.removed_edges.len()
                );
            }
            WatchEvent::ConfigChanged(path) => {
                if let Ok(new_cfg) = ArchConfig::load_from_workspace(&canonical) {
                    if let Ok(new_engine) = RuleEngine::new(new_cfg.clone()) {
                        config = new_cfg;
                        engine = new_engine;
                        if let Ok(parsed) = analyzer.analyze_workspace(&canonical) {
                            graph = CodeGraph::from_workspace(&parsed, &engine);
                            eprintln!(
                                "[reload {}ms] {} updated | nodes={} edges={} diagnostics={}",
                                t0.elapsed().as_millis(),
                                path.display(),
                                graph.node_count(),
                                graph.edge_count(),
                                graph.diagnostics().len()
                            );
                        }
                    }
                }
            }
        }
    }

    let _ = config;
    Ok(())
}
