use anyhow::{Context, Result};
use arch_core::{ArchConfig, CrateDepInfo, CrateInfo, DepKind};
use cargo_metadata::{DependencyKind, MetadataCommand};
use ignore::WalkBuilder;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

/// Discovers Cargo workspace crates and their `.rs` source files.
pub fn discover_workspace(
    workspace_root: &Path,
    config: &ArchConfig,
) -> Result<(String, Vec<CrateInfo>)> {
    let manifest_path = workspace_root.join("Cargo.toml");
    let canonical_ws = workspace_root
        .canonicalize()
        .unwrap_or_else(|_| workspace_root.to_path_buf());

    let workspace_name = canonical_ws
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("workspace")
        .to_string();

    if manifest_path.exists() {
        if let Ok(crates) = discover_via_cargo_metadata(&canonical_ws, &manifest_path, config) {
            if !crates.is_empty() {
                return Ok((workspace_name, crates));
            }
        }
    }

    // Fallback: walk Cargo.toml files directly (useful for minimal synthetic test workspaces).
    let crates = discover_via_toml_walk(&canonical_ws, config)?;
    Ok((workspace_name, crates))
}

fn discover_via_cargo_metadata(
    workspace_root: &Path,
    manifest_path: &Path,
    config: &ArchConfig,
) -> Result<Vec<CrateInfo>> {
    let metadata = MetadataCommand::new()
        .manifest_path(manifest_path)
        .no_deps()
        .exec()
        .context("cargo_metadata execution failed")?;

    let member_ids: HashSet<_> = metadata.workspace_members.iter().collect();
    let mut crates = Vec::new();

    for pkg in &metadata.packages {
        if !member_ids.contains(&pkg.id) {
            continue;
        }
        let manifest_dir = pkg
            .manifest_path
            .parent()
            .map(|p| PathBuf::from(p.as_str()))
            .unwrap_or_else(|| workspace_root.to_path_buf());

        let canon_dir = manifest_dir
            .canonicalize()
            .unwrap_or_else(|_| manifest_dir.clone());

        let rel_dir = canon_dir
            .strip_prefix(workspace_root)
            .map(|p| normalize_rel(p))
            .unwrap_or_else(|_| pkg.name.clone());

        let entry_file = pkg
            .targets
            .iter()
            .find(|t| t.kind.iter().any(|k| k == "lib" || k == "bin"))
            .map(|t| PathBuf::from(t.src_path.as_str()))
            .unwrap_or_else(|| manifest_dir.join("src/lib.rs"));

        let mut dependencies = Vec::new();
        for dep in &pkg.dependencies {
            let kind = match dep.kind {
                DependencyKind::Normal => DepKind::Normal,
                DependencyKind::Development => DepKind::Dev,
                DependencyKind::Build => DepKind::Build,
                _ => DepKind::Normal,
            };
            dependencies.push(CrateDepInfo {
                target_crate: dep.name.clone(),
                kind,
            });
        }

        let ident = pkg.name.replace('-', "_");
        let layer = config.infer_layer(&rel_dir);

        crates.push(CrateInfo {
            id: pkg.name.clone(),
            ident,
            version: pkg.version.to_string(),
            root_dir: canon_dir,
            rel_dir,
            entry_file,
            layer,
            dependencies,
        });
    }

    crates.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(crates)
}

fn discover_via_toml_walk(workspace_root: &Path, config: &ArchConfig) -> Result<Vec<CrateInfo>> {
    let mut crates = Vec::new();
    let walker = WalkBuilder::new(workspace_root)
        .hidden(true)
        .git_ignore(true)
        .build();

    for entry in walker.flatten() {
        let path = entry.path();
        if path.file_name().and_then(|n| n.to_str()) != Some("Cargo.toml") {
            continue;
        }
        let Ok(raw) = std::fs::read_to_string(path) else {
            continue;
        };
        let Ok(val) = raw.parse::<toml::Value>() else {
            continue;
        };
        let Some(pkg) = val.get("package") else {
            continue;
        };
        let Some(name) = pkg.get("name").and_then(|v| v.as_str()) else {
            continue;
        };
        let version = pkg
            .get("version")
            .and_then(|v| v.as_str())
            .unwrap_or("0.1.0")
            .to_string();

        let dir = path.parent().unwrap_or(workspace_root);
        let canon_dir = dir.canonicalize().unwrap_or_else(|_| dir.to_path_buf());
        let rel_dir = canon_dir
            .strip_prefix(workspace_root)
            .map(normalize_rel)
            .unwrap_or_else(|_| name.to_string());

        let lib_rs = canon_dir.join("src/lib.rs");
        let entry_file = if lib_rs.exists() {
            lib_rs
        } else {
            canon_dir.join("src/main.rs")
        };

        let mut dependencies = Vec::new();
        if let Some(deps) = val.get("dependencies").and_then(|v| v.as_table()) {
            for dep_name in deps.keys() {
                dependencies.push(CrateDepInfo {
                    target_crate: dep_name.clone(),
                    kind: DepKind::Normal,
                });
            }
        }

        crates.push(CrateInfo {
            id: name.to_string(),
            ident: name.replace('-', "_"),
            version,
            root_dir: canon_dir,
            rel_dir: rel_dir.clone(),
            entry_file,
            layer: config.infer_layer(&rel_dir),
            dependencies,
        });
    }

    crates.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(crates)
}

/// Collects all `.rs` source files under a crate's `src/` directory, skipping ignored paths.
pub fn collect_crate_rs_files(crate_info: &CrateInfo) -> Vec<PathBuf> {
    let src_dir = crate_info.root_dir.join("src");
    let root = if src_dir.exists() {
        src_dir
    } else {
        crate_info.root_dir.clone()
    };

    let mut files = Vec::new();
    let walker = WalkBuilder::new(&root)
        .hidden(true)
        .git_ignore(true)
        .build();

    for entry in walker.flatten() {
        let path = entry.path();
        if path.is_file() && path.extension().and_then(|e| e.to_str()) == Some("rs") {
            files.push(path.to_path_buf());
        }
    }
    files.sort();
    files
}

/// Derives the Rust canonical module path for a `.rs` file within a crate.
pub fn module_path_for_file(crate_info: &CrateInfo, file_path: &Path) -> String {
    let src_dir = crate_info.root_dir.join("src");
    let rel = file_path
        .strip_prefix(&src_dir)
        .or_else(|_| file_path.strip_prefix(&crate_info.root_dir))
        .unwrap_or(file_path);

    let mut segments: Vec<String> = vec![crate_info.ident.clone()];
    for comp in rel.components() {
        if let Some(s) = comp.as_os_str().to_str() {
            segments.push(s.to_string());
        }
    }

    if let Some(last) = segments.last_mut() {
        if let Some(stripped) = last.strip_suffix(".rs") {
            *last = stripped.to_string();
        }
    }

    // `lib.rs`, `main.rs`, and `mod.rs` map to their enclosing module path.
    if matches!(
        segments.last().map(|s| s.as_str()),
        Some("lib" | "main" | "mod")
    ) && segments.len() > 1
    {
        segments.pop();
    }

    segments.join("::")
}

pub fn normalize_rel(path: &Path) -> String {
    let s = path.to_string_lossy().replace('\\', "/");
    if s.is_empty() {
        ".".to_string()
    } else {
        s
    }
}
