use anyhow::{Context, Result};
use ignore::gitignore::{Gitignore, GitignoreBuilder};
use notify::RecursiveMode;
use notify_debouncer_mini::{new_debouncer, DebouncedEventKind, Debouncer};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::sync::mpsc;

#[derive(Debug, Clone)]
pub enum WatchEvent {
    SourceModified(PathBuf),
    SourceRemoved(PathBuf),
    ConfigChanged(PathBuf),
}

/// Debounced filesystem watcher respecting `.gitignore` and skipping build artifacts.
pub struct WorkspaceWatcher {
    _debouncer: Debouncer<notify::RecommendedWatcher>,
}

impl WorkspaceWatcher {
    pub fn start(
        workspace_root: &Path,
        debounce_ms: u64,
        tx: mpsc::UnboundedSender<WatchEvent>,
    ) -> Result<Self> {
        let canonical_ws = workspace_root
            .canonicalize()
            .unwrap_or_else(|_| workspace_root.to_path_buf());
        let gitignore = load_gitignore(&canonical_ws);
        let ws_clone = canonical_ws.clone();

        let mut debouncer = new_debouncer(
            Duration::from_millis(debounce_ms),
            move |res: notify_debouncer_mini::DebounceEventResult| {
                let Ok(events) = res else {
                    return;
                };
                for event in events {
                    if event.kind != DebouncedEventKind::Any {
                        continue;
                    }
                    let path = event.path;
                    if should_ignore(&path, &ws_clone, gitignore.as_ref()) {
                        continue;
                    }

                    let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                    if file_name == "arch.toml" || file_name == "Cargo.toml" {
                        let _ = tx.send(WatchEvent::ConfigChanged(path));
                        continue;
                    }

                    if path.extension().and_then(|e| e.to_str()) != Some("rs") {
                        continue;
                    }

                    if path.exists() {
                        let _ = tx.send(WatchEvent::SourceModified(path));
                    } else {
                        let _ = tx.send(WatchEvent::SourceRemoved(path));
                    }
                }
            },
        )
        .context("failed to initialize file watcher debouncer")?;

        debouncer
            .watcher()
            .watch(&canonical_ws, RecursiveMode::Recursive)
            .with_context(|| format!("failed to watch workspace {}", canonical_ws.display()))?;

        Ok(Self {
            _debouncer: debouncer,
        })
    }
}

fn load_gitignore(workspace_root: &Path) -> Option<Gitignore> {
    let gi_path = workspace_root.join(".gitignore");
    if !gi_path.exists() {
        return None;
    }
    let mut builder = GitignoreBuilder::new(workspace_root);
    builder.add(gi_path);
    builder.build().ok()
}

fn should_ignore(path: &Path, workspace_root: &Path, gitignore: Option<&Gitignore>) -> bool {
    for comp in path.components() {
        if let Some(name) = comp.as_os_str().to_str() {
            if matches!(name, "target" | ".git" | ".arch-lens" | "node_modules") {
                return true;
            }
        }
    }
    if let Some(gi) = gitignore {
        let rel = path.strip_prefix(workspace_root).unwrap_or(path);
        if gi.matched(rel, path.is_dir()).is_ignore() {
            return true;
        }
    }
    false
}
