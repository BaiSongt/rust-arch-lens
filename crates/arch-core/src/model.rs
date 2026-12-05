use serde::{Deserialize, Serialize};
use std::fmt;
use std::path::PathBuf;

/// Canonical identifier for a node in the code graph (e.g. "arch_core::graph::CodeGraph").
#[derive(Debug, Clone, Hash, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize)]
pub struct NodeId(pub String);

impl NodeId {
    pub fn new(id: impl Into<String>) -> Self {
        Self(id.into())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn short_name(&self) -> &str {
        self.0.rsplit("::").next().unwrap_or(&self.0)
    }
}

impl fmt::Display for NodeId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl From<&str> for NodeId {
    fn from(value: &str) -> Self {
        Self(value.to_string())
    }
}

impl From<String> for NodeId {
    fn from(value: String) -> Self {
        Self(value)
    }
}

#[derive(Debug, Clone, Copy, Eq, PartialEq, Hash, Serialize, Deserialize, Default)]
pub enum Visibility {
    Pub,
    PubCrate,
    PubSuper,
    #[default]
    Private,
}

impl Visibility {
    pub fn as_rust_str(self) -> &'static str {
        match self {
            Visibility::Pub => "pub",
            Visibility::PubCrate => "pub(crate)",
            Visibility::PubSuper => "pub(super)",
            Visibility::Private => "private",
        }
    }
}

impl fmt::Display for Visibility {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_rust_str())
    }
}

#[derive(Debug, Clone, Eq, PartialEq, Serialize, Deserialize)]
pub struct SourceLocation {
    /// Workspace-relative path normalized with forward slashes.
    pub file: String,
    /// Absolute filesystem path for IDE jump links (`vscode://file/...`).
    pub abs_path: Option<PathBuf>,
    pub line: usize,
    pub col: usize,
}

#[derive(Debug, Clone, Eq, PartialEq, Serialize, Deserialize)]
pub enum NodeKind {
    Crate { version: String, layer: String },
    Module,
    Struct { visibility: Visibility },
    Enum { visibility: Visibility },
    Trait { visibility: Visibility },
}

impl NodeKind {
    pub fn kind_name(&self) -> &'static str {
        match self {
            NodeKind::Crate { .. } => "Crate",
            NodeKind::Module => "Module",
            NodeKind::Struct { .. } => "Struct",
            NodeKind::Enum { .. } => "Enum",
            NodeKind::Trait { .. } => "Trait",
        }
    }

    pub fn visibility(&self) -> Visibility {
        match self {
            NodeKind::Crate { .. } | NodeKind::Module => Visibility::Pub,
            NodeKind::Struct { visibility }
            | NodeKind::Enum { visibility }
            | NodeKind::Trait { visibility } => *visibility,
        }
    }
}

#[derive(Debug, Clone, Copy, Eq, PartialEq, Hash, Serialize, Deserialize, Default)]
pub enum DiffStatus {
    #[default]
    Unchanged,
    Added,
    Modified,
}

#[derive(Debug, Clone, Eq, PartialEq, Serialize, Deserialize, Default)]
pub struct NodeMetrics {
    pub loc: usize,
    pub fan_in: usize,
    pub fan_out: usize,
    pub mutex_count: usize,
    pub unsafe_count: usize,
}

#[derive(Debug, Clone, Eq, PartialEq, Serialize, Deserialize)]
pub struct GraphNode {
    pub id: NodeId,
    pub label: String,
    pub parent_id: Option<NodeId>,
    pub crate_id: String,
    pub kind: NodeKind,
    pub location: Option<SourceLocation>,
    pub metrics: NodeMetrics,
    #[serde(default)]
    pub diff_status: DiffStatus,
}

#[derive(Debug, Clone, Copy, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub enum EdgeKind {
    CrateDep,
    ModDecl,
    Imports,
    ImplementsTrait,
    SuperTrait,
    ComposesField,
}

impl EdgeKind {
    pub fn short_label(self) -> &'static str {
        match self {
            EdgeKind::CrateDep => "CrateDep",
            EdgeKind::ModDecl => "ModDecl",
            EdgeKind::Imports => "Imports",
            EdgeKind::ImplementsTrait => "Implements",
            EdgeKind::SuperTrait => "SuperTrait",
            EdgeKind::ComposesField => "Composes",
        }
    }
}

#[derive(Debug, Clone, Eq, PartialEq, Serialize, Deserialize)]
pub struct GraphEdge {
    pub id: String,
    pub source: NodeId,
    pub target: NodeId,
    pub kind: EdgeKind,
    #[serde(default)]
    pub diff_status: DiffStatus,
    #[serde(default)]
    pub violation: Option<String>,
}

impl GraphEdge {
    pub fn make_id(source: &NodeId, target: &NodeId, kind: EdgeKind) -> String {
        format!("{}->{}:{:?}", source.0, target.0, kind)
    }
}

#[derive(Debug, Clone, Copy, Eq, PartialEq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiagnosticSeverity {
    Error,
    Warning,
    Info,
}

impl DiagnosticSeverity {
    pub fn as_upper(self) -> &'static str {
        match self {
            DiagnosticSeverity::Error => "ERROR",
            DiagnosticSeverity::Warning => "WARN",
            DiagnosticSeverity::Info => "INFO",
        }
    }
}

#[derive(Debug, Clone, Eq, PartialEq, Serialize, Deserialize)]
pub struct Diagnostic {
    pub id: String,
    pub rule: String,
    pub severity: DiagnosticSeverity,
    pub title: String,
    pub message: String,
    pub nodes: Vec<NodeId>,
    #[serde(default)]
    pub edges: Vec<String>,
}

/// Raw unresolved reference extracted from a source file before graph-level symbol resolution.
#[derive(Debug, Clone, Eq, PartialEq, Serialize, Deserialize)]
pub struct RawEdgeRef {
    pub source: NodeId,
    /// Target path or type name (may be a crate-relative path, full path, or short type name).
    pub target_hint: String,
    pub kind: EdgeKind,
}

/// All symbols and references extracted from a single source file.
/// Serializable so it can be cached directly in SQLite.
#[derive(Debug, Clone, Eq, PartialEq, Serialize, Deserialize)]
pub struct FileSymbols {
    /// Workspace-relative path using forward slashes.
    pub file_path: String,
    pub crate_id: String,
    pub crate_ident: String,
    pub module_id: NodeId,
    pub file_loc: usize,
    pub pub_item_count: usize,
    pub total_item_count: usize,
    pub nodes: Vec<GraphNode>,
    pub raw_edges: Vec<RawEdgeRef>,
}

/// Incremental graph patch pushed over WebSocket when files change.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GraphPatch {
    #[serde(rename = "type")]
    pub message_type: String,
    pub timestamp: i64,
    pub latency_ms: u64,
    pub removed_nodes: Vec<NodeId>,
    pub upserted_nodes: Vec<GraphNode>,
    pub removed_edges: Vec<String>,
    pub upserted_edges: Vec<GraphEdge>,
    pub diagnostics: Vec<Diagnostic>,
}

impl GraphPatch {
    pub fn new(
        latency_ms: u64,
        removed_nodes: Vec<NodeId>,
        upserted_nodes: Vec<GraphNode>,
        removed_edges: Vec<String>,
        upserted_edges: Vec<GraphEdge>,
        diagnostics: Vec<Diagnostic>,
    ) -> Self {
        Self {
            message_type: "GraphPatch".to_string(),
            timestamp: chrono::Utc::now().timestamp(),
            latency_ms,
            removed_nodes,
            upserted_nodes,
            removed_edges,
            upserted_edges,
            diagnostics,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.removed_nodes.is_empty()
            && self.upserted_nodes.is_empty()
            && self.removed_edges.is_empty()
            && self.upserted_edges.is_empty()
    }
}

/// Full architecture snapshot returned by `/api/snapshot` or initial WebSocket handshake.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GraphSnapshot {
    #[serde(rename = "type")]
    pub message_type: String,
    pub workspace_name: String,
    pub workspace_root: String,
    pub timestamp: i64,
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
    pub diagnostics: Vec<Diagnostic>,
    pub rules_summary: Vec<String>,
}
