use crate::cache::SqliteCache;
use crate::git_diff::GitDiffTracker;
use crate::rust_syntax::parse_rust_source;
use crate::workspace::{collect_crate_rs_files, discover_workspace, module_path_for_file, normalize_rel};
use anyhow::{Context, Result};
use arch_core::{
    ArchConfig, CrateInfo, DiffStatus, FileSymbols, LanguageAnalyzer, ParsedWorkspace,
};
use rayon::prelude::*;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

/// Parallel, SQLite-cached Rust workspace analyzer implementing `LanguageAnalyzer`.
pub struct RustWorkspaceAnalyzer {
    use_cache: bool,
    cached_crates: RwLock<Vec<CrateInfo>>,
}

impl Default for RustWorkspaceAnalyzer {
    fn default() -> Self {
        Self::new(true)
    }
}

impl RustWorkspaceAnalyzer {
    pub fn new(use_cache: bool) -> Self {
        Self {
            use_cache,
            cached_crates: RwLock::new(Vec::new()),
        }
    }

    pub fn crates_snapshot(&self) -> Vec<CrateInfo> {
        self.cached_crates
            .read()
            .map(|c| c.clone())
            .unwrap_or_default()
    }
}

impl LanguageAnalyzer for RustWorkspaceAnalyzer {
    fn language_name(&self) -> &'static str {
        "rust"
    }

    fn extensions(&self) -> &'static [&'static str] {
        &["rs"]
    }

    fn analyze_workspace(&self, workspace_root: &Path) -> Result<ParsedWorkspace> {
        let canonical_ws = workspace_root
            .canonicalize()
            .unwrap_or_else(|_| workspace_root.to_path_buf());
        let config = ArchConfig::load_from_workspace(&canonical_ws)?;
        let (workspace_name, crates) = discover_workspace(&canonical_ws, &config)?;

        if let Ok(mut guard) = self.cached_crates.write() {
            *guard = crates.clone();
        }

        let git_statuses = GitDiffTracker::collect_statuses(&canonical_ws);

        // Open cache if enabled
        let cache = if self.use_cache {
            SqliteCache::open_for_workspace(&canonical_ws).ok()
        } else {
            None
        };
        let cached_map: HashMap<String, (String, String)> = cache
            .as_ref()
            .and_then(|c| c.load_all_hashes().ok())
            .unwrap_or_default();

        // Collect all (CrateInfo, PathBuf) tasks
        let mut tasks: Vec<(CrateInfo, PathBuf)> = Vec::new();
        for krate in &crates {
            for file in collect_crate_rs_files(krate) {
                tasks.push((krate.clone(), file));
            }
        }

        // Parse in parallel across cores using rayon
        let results: Vec<Option<(FileSymbols, Option<(String, String)>)>> = tasks
            .par_iter()
            .map(|(krate, file_path)| {
                let content = std::fs::read_to_string(file_path).ok()?;
                let canon_file = file_path
                    .canonicalize()
                    .unwrap_or_else(|_| file_path.clone());
                let rel_path = canon_file
                    .strip_prefix(&canonical_ws)
                    .map(normalize_rel)
                    .unwrap_or_else(|_| normalize_rel(file_path));

                let diff_status = git_statuses
                    .get(&rel_path)
                    .copied()
                    .unwrap_or(DiffStatus::Unchanged);
                let hash = SqliteCache::hash_bytes(content.as_bytes());

                // Check SQLite cache snapshot
                if let Some((cached_hash, cached_json)) = cached_map.get(&rel_path) {
                    if cached_hash == &hash {
                        if let Ok(mut symbols) = serde_json::from_str::<FileSymbols>(cached_json) {
                            // Refresh dynamic Git diff status on cached nodes
                            for node in &mut symbols.nodes {
                                node.diff_status = diff_status;
                            }
                            return Some((symbols, None));
                        }
                    }
                }

                let mod_path = module_path_for_file(krate, &canon_file);
                let symbols = parse_rust_source(
                    &content,
                    &rel_path,
                    Some(canon_file),
                    &krate.id,
                    &krate.ident,
                    &mod_path,
                    diff_status,
                );
                Some((symbols, Some((rel_path, hash))))
            })
            .collect();

        let mut files = Vec::with_capacity(results.len());
        let mut to_cache = Vec::new();
        for item in results.into_iter().flatten() {
            let (sym, maybe_update) = item;
            if let Some((rel, hash)) = maybe_update {
                to_cache.push((rel, hash, sym.clone()));
            }
            files.push(sym);
        }

        if let Some(ref c) = cache {
            let _ = c.put_batch(&to_cache);
        }

        files.sort_by(|a, b| a.file_path.cmp(&b.file_path));

        Ok(ParsedWorkspace {
            workspace_name,
            workspace_root: canonical_ws,
            crates,
            files,
        })
    }

    fn analyze_file(&self, workspace_root: &Path, file_path: &Path) -> Result<Option<FileSymbols>> {
        let canonical_ws = workspace_root
            .canonicalize()
            .unwrap_or_else(|_| workspace_root.to_path_buf());
        let canon_file = file_path
            .canonicalize()
            .unwrap_or_else(|_| file_path.to_path_buf());

        if !canon_file.exists() {
            return Ok(None);
        }

        let crates = {
            let existing = self.crates_snapshot();
            if existing.is_empty() {
                let config = ArchConfig::load_from_workspace(&canonical_ws)?;
                let (_, discovered) = discover_workspace(&canonical_ws, &config)?;
                if let Ok(mut guard) = self.cached_crates.write() {
                    *guard = discovered.clone();
                }
                discovered
            } else {
                existing
            }
        };

        // Find owning crate with longest matching root prefix
        let owner = crates
            .iter()
            .filter(|c| canon_file.starts_with(&c.root_dir))
            .max_by_key(|c| c.root_dir.as_os_str().len());

        let Some(krate) = owner else {
            return Ok(None);
        };

        let content = std::fs::read_to_string(&canon_file)
            .with_context(|| format!("failed to read {}", canon_file.display()))?;
        let rel_path = canon_file
            .strip_prefix(&canonical_ws)
            .map(normalize_rel)
            .unwrap_or_else(|_| normalize_rel(&canon_file));

        let git_statuses = GitDiffTracker::collect_statuses(&canonical_ws);
        let diff_status = git_statuses
            .get(&rel_path)
            .copied()
            .unwrap_or(DiffStatus::Modified);

        let mod_path = module_path_for_file(krate, &canon_file);
        let symbols = parse_rust_source(
            &content,
            &rel_path,
            Some(canon_file),
            &krate.id,
            &krate.ident,
            &mod_path,
            diff_status,
        );

        if self.use_cache {
            if let Ok(cache) = SqliteCache::open_for_workspace(&canonical_ws) {
                let hash = SqliteCache::hash_bytes(content.as_bytes());
                let _ = cache.put_one(&rel_path, &hash, &symbols);
            }
        }

        Ok(Some(symbols))
    }
}
