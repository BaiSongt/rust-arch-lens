use arch_core::DiffStatus;
use git2::{Repository, Status, StatusOptions};
use std::collections::HashMap;
use std::path::Path;

/// Reads local Git working tree status via `git2` to highlight added/modified files.
pub struct GitDiffTracker;

impl GitDiffTracker {
    /// Returns a map from workspace-relative forward-slash paths to `DiffStatus`.
    /// If the directory is not inside a Git repository, returns an empty map gracefully.
    pub fn collect_statuses(workspace_root: &Path) -> HashMap<String, DiffStatus> {
        let mut out = HashMap::new();
        let Ok(repo) = Repository::discover(workspace_root) else {
            return out;
        };
        let workdir = repo.workdir().map(|p| p.to_path_buf());

        let mut opts = StatusOptions::new();
        opts.include_untracked(true)
            .recurse_untracked_dirs(true)
            .include_ignored(false);

        let Ok(statuses) = repo.statuses(Some(&mut opts)) else {
            return out;
        };

        let canonical_ws = workspace_root
            .canonicalize()
            .unwrap_or_else(|_| workspace_root.to_path_buf());

        for entry in statuses.iter() {
            let Some(path_str) = entry.path() else {
                continue;
            };
            let st = entry.status();
            let diff_status = if st.intersects(Status::WT_NEW | Status::INDEX_NEW) {
                DiffStatus::Added
            } else if st.intersects(
                Status::WT_MODIFIED
                    | Status::INDEX_MODIFIED
                    | Status::WT_RENAMED
                    | Status::INDEX_RENAMED
                    | Status::WT_TYPECHANGE,
            ) {
                DiffStatus::Modified
            } else {
                continue;
            };

            let rel_path = if let Some(ref wd) = workdir {
                let full = wd.join(path_str);
                let canon_full = full.canonicalize().unwrap_or(full);
                canon_full
                    .strip_prefix(&canonical_ws)
                    .map(|p| p.to_string_lossy().replace('\\', "/"))
                    .unwrap_or_else(|_| path_str.replace('\\', "/"))
            } else {
                path_str.replace('\\', "/")
            };

            out.insert(rel_path, diff_status);
        }

        out
    }
}
