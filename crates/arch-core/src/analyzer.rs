use crate::model::FileSymbols;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, Eq, PartialEq, Hash, Serialize, Deserialize)]
pub enum DepKind {
    Normal,
    Dev,
    Build,
}

#[derive(Debug, Clone, Eq, PartialEq, Serialize, Deserialize)]
pub struct CrateDepInfo {
    pub target_crate: String,
    pub kind: DepKind,
}

#[derive(Debug, Clone, Eq, PartialEq, Serialize, Deserialize)]
pub struct CrateInfo {
    pub id: String,
    pub ident: String,
    pub version: String,
    pub root_dir: PathBuf,
    pub rel_dir: String,
    pub entry_file: PathBuf,
    pub layer: String,
    pub dependencies: Vec<CrateDepInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ParsedWorkspace {
    pub workspace_name: String,
    pub workspace_root: PathBuf,
    pub crates: Vec<CrateInfo>,
    pub files: Vec<FileSymbols>,
}

/// Language-agnostic analyzer trait (Phase 4 extensibility for C++, Go, etc.).
pub trait LanguageAnalyzer: Send + Sync {
    /// Human-readable language identifier (e.g. "rust", "cpp", "go").
    fn language_name(&self) -> &'static str;

    /// File extensions recognized by this analyzer (e.g. `["rs"]`).
    fn extensions(&self) -> &'static [&'static str];

    /// Analyze an entire workspace from scratch (utilizing cache when available).
    fn analyze_workspace(&self, workspace_root: &Path) -> Result<ParsedWorkspace>;

    /// Incrementally re-parse a single modified source file.
    fn analyze_file(&self, workspace_root: &Path, file_path: &Path) -> Result<Option<FileSymbols>>;
}
