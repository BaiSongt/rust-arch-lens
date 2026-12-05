use crate::scan::load_workspace_graph;
use anyhow::Result;
use arch_core::{ArchConfig, CodeGraph, LanguageAnalyzer, RuleEngine};
use arch_parser::{RustWorkspaceAnalyzer, WatchEvent, WorkspaceWatcher};
use arch_server::{serve_http, AppState, McpServer};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;
use tokio::sync::mpsc;
use tracing::{info, warn};

fn spawn_live_watcher(
    workspace_root: PathBuf,
    debounce_ms: u64,
    analyzer: Arc<RustWorkspaceAnalyzer>,
    state: AppState,
) -> Result<WorkspaceWatcher> {
    let (tx, mut rx) = mpsc::unbounded_channel();
    let watcher = WorkspaceWatcher::start(&workspace_root, debounce_ms, tx)?;

    tokio::spawn(async move {
        while let Some(ev) = rx.recv().await {
            let t0 = Instant::now();
            match ev {
                WatchEvent::SourceModified(path) => {
                    let ws = workspace_root.clone();
                    let an = analyzer.clone();
                    let parsed_res =
                        tokio::task::spawn_blocking(move || an.analyze_file(&ws, &path)).await;
                    if let Ok(Ok(Some(file_syms))) = parsed_res {
                        if let Ok(engine) = state.rule_engine() {
                            let latency = t0.elapsed().as_millis() as u64;
                            let patch = state
                                .write_graph(|g| g.apply_file_symbols(file_syms, &engine, latency));
                            info!(
                                "incremental patch applied in {}ms (+{} nodes, +{} edges, {} diags)",
                                patch.latency_ms,
                                patch.upserted_nodes.len(),
                                patch.upserted_edges.len(),
                                patch.diagnostics.len()
                            );
                            state.broadcast_patch(&patch);
                        }
                    }
                }
                WatchEvent::SourceRemoved(path) => {
                    let rel = path
                        .strip_prefix(&workspace_root)
                        .unwrap_or(&path)
                        .to_string_lossy()
                        .replace('\\', "/");
                    if let Ok(engine) = state.rule_engine() {
                        let latency = t0.elapsed().as_millis() as u64;
                        let patch = state.write_graph(|g| g.remove_file(&rel, &engine, latency));
                        state.broadcast_patch(&patch);
                    }
                }
                WatchEvent::ConfigChanged(_) => {
                    if let Ok(new_cfg) = ArchConfig::load_from_workspace(&workspace_root) {
                        state.update_config(new_cfg.clone());
                        if let Ok(engine) = RuleEngine::new(new_cfg) {
                            let ws = workspace_root.clone();
                            let an = analyzer.clone();
                            if let Ok(Ok(parsed)) =
                                tokio::task::spawn_blocking(move || an.analyze_workspace(&ws)).await
                            {
                                let new_graph = CodeGraph::from_workspace(&parsed, &engine);
                                state.replace_graph(new_graph);
                                info!(
                                    "reloaded full workspace graph in {}ms",
                                    t0.elapsed().as_millis()
                                );
                            }
                        }
                    }
                }
            }
        }
    });

    Ok(watcher)
}

pub async fn run_serve(
    workspace_root: &Path,
    host: &str,
    port: u16,
    debounce_ms: u64,
    open_browser: bool,
) -> Result<()> {
    let canonical = workspace_root.canonicalize()?;
    let t0 = Instant::now();
    let (analyzer, config, graph, ws_name, ws_root) = load_workspace_graph(&canonical, true)?;
    info!(
        "analyzed '{}' in {}ms ({} nodes, {} edges, {} diagnostics)",
        ws_name,
        t0.elapsed().as_millis(),
        graph.node_count(),
        graph.edge_count(),
        graph.diagnostics().len()
    );

    let state = AppState::new(ws_name, ws_root, graph, config);
    let _watcher = spawn_live_watcher(canonical, debounce_ms, Arc::new(analyzer), state.clone())?;

    let addr = format!("{host}:{port}");
    let url = format!("http://{addr}");
    info!("rust-arch-lens dashboard listening at {url}");

    if open_browser {
        if let Err(err) = open::that(&url) {
            warn!("could not open browser automatically: {err}");
        }
    }

    serve_http(&addr, state).await?;
    Ok(())
}

pub async fn run_mcp(workspace_root: &Path, debounce_ms: u64) -> Result<()> {
    let canonical = workspace_root.canonicalize()?;
    let (analyzer, config, graph, ws_name, ws_root) = load_workspace_graph(&canonical, true)?;
    let state = AppState::new(ws_name, ws_root, graph, config);
    let _watcher = spawn_live_watcher(canonical, debounce_ms, Arc::new(analyzer), state.clone())?;

    let mcp = McpServer::new(state);
    mcp.run_stdio().await
}
