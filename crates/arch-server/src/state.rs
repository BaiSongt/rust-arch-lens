use crate::ws::WsHub;
use arch_core::{ArchConfig, CodeGraph, GraphPatch, GraphSnapshot, RuleEngine};
use std::sync::{Arc, RwLock};

/// Shared application state for HTTP, WebSocket, and MCP handlers.
#[derive(Clone)]
pub struct AppState {
    pub workspace_name: String,
    pub workspace_root: String,
    graph: Arc<RwLock<CodeGraph>>,
    config: Arc<RwLock<ArchConfig>>,
    pub ws_hub: WsHub,
}

impl AppState {
    pub fn new(
        workspace_name: impl Into<String>,
        workspace_root: impl Into<String>,
        graph: CodeGraph,
        config: ArchConfig,
    ) -> Self {
        Self {
            workspace_name: workspace_name.into(),
            workspace_root: workspace_root.into(),
            graph: Arc::new(RwLock::new(graph)),
            config: Arc::new(RwLock::new(config)),
            ws_hub: WsHub::new(128),
        }
    }

    pub fn read_graph<R>(&self, f: impl FnOnce(&CodeGraph) -> R) -> R {
        let guard = self.graph.read().expect("graph lock poisoned");
        f(&guard)
    }

    pub fn write_graph<R>(&self, f: impl FnOnce(&mut CodeGraph) -> R) -> R {
        let mut guard = self.graph.write().expect("graph lock poisoned");
        f(&mut guard)
    }

    pub fn config(&self) -> ArchConfig {
        self.config.read().expect("config lock poisoned").clone()
    }

    pub fn update_config(&self, new_config: ArchConfig) {
        if let Ok(mut guard) = self.config.write() {
            *guard = new_config;
        }
    }

    pub fn snapshot(&self) -> GraphSnapshot {
        let cfg = self.config();
        self.read_graph(|g| {
            g.snapshot(
                self.workspace_name.clone(),
                self.workspace_root.clone(),
                cfg.rules_summary(),
            )
        })
    }

    pub fn broadcast_patch(&self, patch: &GraphPatch) {
        self.ws_hub.broadcast_patch(patch);
    }

    pub fn broadcast_snapshot(&self) {
        let snap = self.snapshot();
        self.ws_hub.broadcast_snapshot(&snap);
    }

    pub fn replace_graph(&self, new_graph: CodeGraph) {
        self.write_graph(|g| *g = new_graph);
        self.broadcast_snapshot();
    }

    pub fn rule_engine(&self) -> anyhow::Result<RuleEngine> {
        RuleEngine::new(self.config())
    }
}
