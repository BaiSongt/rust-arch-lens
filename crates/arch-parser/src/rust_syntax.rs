use arch_core::{
    DiffStatus, EdgeKind, FileSymbols, GraphNode, NodeId, NodeKind, NodeMetrics, RawEdgeRef,
    SourceLocation, Visibility,
};
use ra_ap_syntax::ast::{
    self, HasGenericParams, HasModuleItem, HasName, HasTypeBounds, HasVisibility,
};
use ra_ap_syntax::{AstNode, Edition, SourceFile, SyntaxKind, SyntaxNode, TextSize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

/// Fault-tolerant Rust AST parser built on `ra_ap_syntax`.
/// Extracts modules, structs, enums, traits, imports (`use`/`pub use`), trait impls,
/// supertraits, field compositions, and Rust-specific code smell metrics even from
/// partially written or syntactically incomplete source files.
pub fn parse_rust_source(
    source: &str,
    rel_file_path: &str,
    abs_path: Option<PathBuf>,
    crate_id: &str,
    crate_ident: &str,
    module_path: &str,
    diff_status: DiffStatus,
) -> FileSymbols {
    let parse = SourceFile::parse(source, Edition::Edition2021);
    let file = parse.tree();

    let line_starts = compute_line_starts(source);
    let file_loc = source.lines().count().max(1);
    let module_id = NodeId::new(module_path);
    let mod_label = module_path
        .rsplit("::")
        .next()
        .unwrap_or(module_path)
        .to_string();

    let parent_module = parent_module_id(module_path, crate_id);

    let mut nodes: Vec<GraphNode> = Vec::new();
    let mut raw_edges: Vec<RawEdgeRef> = Vec::new();

    // Index of local types declared in this file so `impl` blocks can enrich their metrics & edges.
    let mut local_type_indices: HashMap<String, usize> = HashMap::new();
    let mut file_imports: Vec<String> = Vec::new();

    let module_mutex_count = count_lock_patterns(source);
    let module_unsafe_count = count_unsafe_blocks(file.syntax());

    // Push module node representing this file (for non-root modules or if file has standalone module role)
    let module_node_idx = nodes.len();
    nodes.push(GraphNode {
        id: module_id.clone(),
        label: mod_label,
        parent_id: Some(parent_module),
        crate_id: crate_id.to_string(),
        kind: NodeKind::Module,
        location: Some(SourceLocation {
            file: rel_file_path.to_string(),
            abs_path: abs_path.clone(),
            line: 1,
            col: 1,
        }),
        metrics: NodeMetrics {
            loc: file_loc,
            fan_in: 0,
            fan_out: 0,
            mutex_count: module_mutex_count,
            unsafe_count: module_unsafe_count,
        },
        diff_status,
    });

    let mut pub_item_count = 0usize;
    let mut total_item_count = 0usize;

    // Pass 1: Extract items (mod, use, struct, enum, trait)
    for item in file.items() {
        match item {
            ast::Item::Module(m) => {
                if let Some(name) = m.name() {
                    let child_mod = format!("{module_path}::{}", name.text());
                    raw_edges.push(RawEdgeRef {
                        source: module_id.clone(),
                        target_hint: child_mod,
                        kind: EdgeKind::ModDecl,
                    });
                }
            }
            ast::Item::Use(u) => {
                if let Some(tree) = u.use_tree() {
                    let mut paths = Vec::new();
                    flatten_use_tree(&tree, "", &mut paths);
                    for path in paths {
                        let resolved = resolve_use_path(&path, crate_ident, module_path);
                        if !resolved.is_empty() && !is_std_like(&resolved) {
                            file_imports.push(resolved.clone());
                            raw_edges.push(RawEdgeRef {
                                source: module_id.clone(),
                                target_hint: resolved,
                                kind: EdgeKind::Imports,
                            });
                        }
                    }
                }
            }
            ast::Item::Struct(s) => {
                if let Some(name) = s.name() {
                    let vis = extract_visibility(s.visibility());
                    total_item_count += 1;
                    if vis == Visibility::Pub {
                        pub_item_count += 1;
                    }
                    let label = name.text().to_string();
                    let nid = NodeId::new(format!("{module_path}::{label}"));
                    let (line, col) = offset_to_line_col(&line_starts, s.syntax().text_range().start());
                    let item_text = s.syntax().text().to_string();
                    let loc = item_text.lines().count().max(1);
                    let mutex_count = count_lock_patterns(&item_text);
                    let unsafe_count = count_unsafe_blocks(s.syntax());

                    // Extract composed field types
                    if let Some(field_list) = s.field_list() {
                        let mut field_types = HashSet::new();
                        collect_type_refs(field_list.syntax(), &mut field_types);
                        for ty in field_types {
                            if !is_builtin_type(&ty) {
                                raw_edges.push(RawEdgeRef {
                                    source: nid.clone(),
                                    target_hint: resolve_type_hint(&ty, &file_imports),
                                    kind: EdgeKind::ComposesField,
                                });
                            }
                        }
                    }

                    let idx = nodes.len();
                    local_type_indices.insert(label.clone(), idx);
                    nodes.push(GraphNode {
                        id: nid,
                        label,
                        parent_id: Some(module_id.clone()),
                        crate_id: crate_id.to_string(),
                        kind: NodeKind::Struct { visibility: vis },
                        location: Some(SourceLocation {
                            file: rel_file_path.to_string(),
                            abs_path: abs_path.clone(),
                            line,
                            col,
                        }),
                        metrics: NodeMetrics {
                            loc,
                            fan_in: 0,
                            fan_out: 0,
                            mutex_count,
                            unsafe_count,
                        },
                        diff_status,
                    });
                }
            }
            ast::Item::Enum(e) => {
                if let Some(name) = e.name() {
                    let vis = extract_visibility(e.visibility());
                    total_item_count += 1;
                    if vis == Visibility::Pub {
                        pub_item_count += 1;
                    }
                    let label = name.text().to_string();
                    let nid = NodeId::new(format!("{module_path}::{label}"));
                    let (line, col) = offset_to_line_col(&line_starts, e.syntax().text_range().start());
                    let item_text = e.syntax().text().to_string();
                    let loc = item_text.lines().count().max(1);
                    let mutex_count = count_lock_patterns(&item_text);
                    let unsafe_count = count_unsafe_blocks(e.syntax());

                    if let Some(vlist) = e.variant_list() {
                        let mut variant_types = HashSet::new();
                        collect_type_refs(vlist.syntax(), &mut variant_types);
                        for ty in variant_types {
                            if !is_builtin_type(&ty) {
                                raw_edges.push(RawEdgeRef {
                                    source: nid.clone(),
                                    target_hint: resolve_type_hint(&ty, &file_imports),
                                    kind: EdgeKind::ComposesField,
                                });
                            }
                        }
                    }

                    let idx = nodes.len();
                    local_type_indices.insert(label.clone(), idx);
                    nodes.push(GraphNode {
                        id: nid,
                        label,
                        parent_id: Some(module_id.clone()),
                        crate_id: crate_id.to_string(),
                        kind: NodeKind::Enum { visibility: vis },
                        location: Some(SourceLocation {
                            file: rel_file_path.to_string(),
                            abs_path: abs_path.clone(),
                            line,
                            col,
                        }),
                        metrics: NodeMetrics {
                            loc,
                            fan_in: 0,
                            fan_out: 0,
                            mutex_count,
                            unsafe_count,
                        },
                        diff_status,
                    });
                }
            }
            ast::Item::Trait(t) => {
                if let Some(name) = t.name() {
                    let vis = extract_visibility(t.visibility());
                    total_item_count += 1;
                    if vis == Visibility::Pub {
                        pub_item_count += 1;
                    }
                    let label = name.text().to_string();
                    let nid = NodeId::new(format!("{module_path}::{label}"));
                    let (line, col) = offset_to_line_col(&line_starts, t.syntax().text_range().start());
                    let item_text = t.syntax().text().to_string();
                    let loc = item_text.lines().count().max(1);
                    let unsafe_count = count_unsafe_blocks(t.syntax());

                    if let Some(bounds) = t.type_bound_list() {
                        let mut super_types = HashSet::new();
                        collect_type_refs(bounds.syntax(), &mut super_types);
                        for st in super_types {
                            if !is_builtin_type(&st) {
                                raw_edges.push(RawEdgeRef {
                                    source: nid.clone(),
                                    target_hint: resolve_type_hint(&st, &file_imports),
                                    kind: EdgeKind::SuperTrait,
                                });
                            }
                        }
                    }

                    let idx = nodes.len();
                    local_type_indices.insert(label.clone(), idx);
                    nodes.push(GraphNode {
                        id: nid,
                        label,
                        parent_id: Some(module_id.clone()),
                        crate_id: crate_id.to_string(),
                        kind: NodeKind::Trait { visibility: vis },
                        location: Some(SourceLocation {
                            file: rel_file_path.to_string(),
                            abs_path: abs_path.clone(),
                            line,
                            col,
                        }),
                        metrics: NodeMetrics {
                            loc,
                            fan_in: 0,
                            fan_out: 0,
                            mutex_count: 0,
                            unsafe_count,
                        },
                        diff_status,
                    });
                }
            }
            _ => {}
        }
    }

    // Pass 2: Extract `impl` blocks (trait implementations, impl LOC/lock/unsafe metrics, type refs)
    for item in file.items() {
        if let ast::Item::Impl(imp) = item {
            let self_ty_name = imp
                .self_ty()
                .and_then(|ty| extract_primary_type_name(&ty));

            let impl_text = imp.syntax().text().to_string();
            let impl_loc = impl_text.lines().count();
            let impl_mutex = count_lock_patterns(&impl_text);
            let impl_unsafe = count_unsafe_blocks(imp.syntax());

            let source_id = if let Some(ref ty_name) = self_ty_name {
                if let Some(&idx) = local_type_indices.get(ty_name) {
                    nodes[idx].metrics.loc += impl_loc;
                    nodes[idx].metrics.mutex_count += impl_mutex;
                    nodes[idx].metrics.unsafe_count += impl_unsafe;
                    nodes[idx].id.clone()
                } else {
                    module_id.clone()
                }
            } else {
                module_id.clone()
            };

            // `impl Trait for Type`
            if let Some(trait_ty) = imp.trait_() {
                if let Some(trait_path) = extract_type_path_string(&trait_ty) {
                    if !is_builtin_type(&trait_path) {
                        raw_edges.push(RawEdgeRef {
                            source: source_id.clone(),
                            target_hint: resolve_type_hint(&trait_path, &file_imports),
                            kind: EdgeKind::ImplementsTrait,
                        });
                    }
                }
            }

            // Collect referenced types inside method signatures / bodies in `impl`
            if let Some(assoc_list) = imp.assoc_item_list() {
                let mut ref_types = HashSet::new();
                collect_type_refs(assoc_list.syntax(), &mut ref_types);
                for ty in ref_types {
                    if !is_builtin_type(&ty)
                        && self_ty_name.as_deref() != Some(ty.as_str())
                        && ty != "Self"
                    {
                        raw_edges.push(RawEdgeRef {
                            source: source_id.clone(),
                            target_hint: resolve_type_hint(&ty, &file_imports),
                            kind: EdgeKind::Imports,
                        });
                    }
                }
            }

            // Also inspect generic bounds if present
            if let Some(gp) = imp.generic_param_list() {
                let mut bound_types = HashSet::new();
                collect_type_refs(gp.syntax(), &mut bound_types);
                for ty in bound_types {
                    if !is_builtin_type(&ty) {
                        raw_edges.push(RawEdgeRef {
                            source: source_id.clone(),
                            target_hint: resolve_type_hint(&ty, &file_imports),
                            kind: EdgeKind::Imports,
                        });
                    }
                }
            }
        }
    }

    // Ensure module node isn't dropped even if empty; keep accurate LOC
    nodes[module_node_idx].metrics.loc = file_loc;

    // Deduplicate raw edges
    let mut seen_edges = HashSet::new();
    raw_edges.retain(|e| seen_edges.insert((e.source.clone(), e.target_hint.clone(), e.kind)));

    FileSymbols {
        file_path: rel_file_path.to_string(),
        crate_id: crate_id.to_string(),
        crate_ident: crate_ident.to_string(),
        module_id,
        file_loc,
        pub_item_count,
        total_item_count,
        nodes,
        raw_edges,
    }
}

fn parent_module_id(module_path: &str, crate_id: &str) -> NodeId {
    if let Some((parent, _)) = module_path.rsplit_once("::") {
        NodeId::new(parent)
    } else {
        NodeId::new(crate_id)
    }
}

fn extract_visibility(vis: Option<ast::Visibility>) -> Visibility {
    let Some(v) = vis else {
        return Visibility::Private;
    };
    let text = v.syntax().text().to_string();
    let trimmed = text.trim();
    if trimmed == "pub" {
        Visibility::Pub
    } else if trimmed.contains("crate") {
        Visibility::PubCrate
    } else if trimmed.contains("super") {
        Visibility::PubSuper
    } else if trimmed.starts_with("pub") {
        Visibility::PubCrate
    } else {
        Visibility::Private
    }
}

fn flatten_use_tree(tree: &ast::UseTree, prefix: &str, out: &mut Vec<String>) {
    let current = match tree.path() {
        Some(p) => {
            let p_str = clean_path(&p.syntax().text().to_string());
            if prefix.is_empty() {
                p_str
            } else if p_str == "self" {
                prefix.to_string()
            } else {
                format!("{prefix}::{p_str}")
            }
        }
        None => prefix.to_string(),
    };

    if let Some(list) = tree.use_tree_list() {
        for sub in list.use_trees() {
            flatten_use_tree(&sub, &current, out);
        }
    } else if !current.is_empty() {
        out.push(current);
    }
}

fn resolve_use_path(raw: &str, crate_ident: &str, module_path: &str) -> String {
    let path = clean_path(raw);
    if let Some(rest) = path.strip_prefix("crate::") {
        format!("{crate_ident}::{rest}")
    } else if path == "crate" {
        crate_ident.to_string()
    } else if let Some(rest) = path.strip_prefix("self::") {
        format!("{module_path}::{rest}")
    } else if let Some(rest) = path.strip_prefix("super::") {
        let parent = module_path
            .rsplit_once("::")
            .map(|(p, _)| p)
            .unwrap_or(crate_ident);
        format!("{parent}::{rest}")
    } else {
        path
    }
}

fn resolve_type_hint(type_name: &str, file_imports: &[String]) -> String {
    if type_name.contains("::") {
        return type_name.to_string();
    }
    let suffix = format!("::{type_name}");
    if let Some(imported) = file_imports
        .iter()
        .find(|p| p.ends_with(&suffix) || *p == type_name)
    {
        return imported.clone();
    }
    type_name.to_string()
}

fn collect_type_refs(node: &SyntaxNode, out: &mut HashSet<String>) {
    for desc in node.descendants() {
        if desc.kind() == SyntaxKind::PATH_TYPE {
            if let Some(pt) = ast::PathType::cast(desc) {
                if let Some(path) = pt.path() {
                    let mut segments = Vec::new();
                    for seg in path.segments() {
                        if let Some(nr) = seg.name_ref() {
                            segments.push(nr.text().to_string());
                        }
                    }
                    if !segments.is_empty() {
                        let joined = segments.join("::");
                        if !is_builtin_type(&joined) {
                            out.insert(joined);
                        }
                    }
                }
            }
        }
    }
}

fn extract_primary_type_name(ty: &ast::Type) -> Option<String> {
    if let ast::Type::PathType(pt) = ty {
        if let Some(path) = pt.path() {
            return path
                .segment()
                .and_then(|s| s.name_ref())
                .map(|nr| nr.text().to_string());
        }
    }
    None
}

fn extract_type_path_string(ty: &ast::Type) -> Option<String> {
    if let ast::Type::PathType(pt) = ty {
        if let Some(path) = pt.path() {
            let mut segments = Vec::new();
            for seg in path.segments() {
                if let Some(nr) = seg.name_ref() {
                    segments.push(nr.text().to_string());
                }
            }
            if !segments.is_empty() {
                return Some(segments.join("::"));
            }
        }
    }
    None
}

fn clean_path(raw: &str) -> String {
    raw.split_whitespace()
        .collect::<String>()
        .trim_start_matches("::")
        .to_string()
}

fn count_lock_patterns(text: &str) -> usize {
    let compact: String = text.chars().filter(|c| !c.is_whitespace()).collect();
    let patterns = [
        "Arc<Mutex<",
        "Arc<RwLock<",
        "Arc<tokio::sync::Mutex<",
        "Arc<tokio::sync::RwLock<",
        "Arc<std::sync::Mutex<",
        "Arc<std::sync::RwLock<",
    ];
    patterns.iter().map(|p| compact.matches(p).count()).sum()
}

fn count_unsafe_blocks(node: &SyntaxNode) -> usize {
    node.descendants()
        .filter(|d| d.kind() == SyntaxKind::BLOCK_EXPR)
        .filter(|d| {
            d.children_with_tokens()
                .any(|t| t.kind() == SyntaxKind::UNSAFE_KW)
        })
        .count()
}

fn compute_line_starts(source: &str) -> Vec<usize> {
    let mut starts = vec![0];
    for (idx, b) in source.bytes().enumerate() {
        if b == b'\n' {
            starts.push(idx + 1);
        }
    }
    starts
}

fn offset_to_line_col(line_starts: &[usize], offset: TextSize) -> (usize, usize) {
    let off = usize::from(offset);
    let idx = match line_starts.binary_search(&off) {
        Ok(i) => i,
        Err(i) => i.saturating_sub(1),
    };
    let line = idx + 1;
    let col = off.saturating_sub(line_starts[idx]) + 1;
    (line, col)
}

fn is_std_like(path: &str) -> bool {
    let first = path.split("::").next().unwrap_or(path);
    matches!(first, "std" | "core" | "alloc" | "proc_macro")
}

fn is_builtin_type(ty: &str) -> bool {
    let short = ty.rsplit("::").next().unwrap_or(ty);
    if short.len() == 1 && short.chars().all(|c| c.is_ascii_uppercase()) {
        return true; // Generic type parameter like T, E, K, V
    }
    matches!(
        short,
        "bool"
            | "char"
            | "str"
            | "u8"
            | "u16"
            | "u32"
            | "u64"
            | "u128"
            | "usize"
            | "i8"
            | "i16"
            | "i32"
            | "i64"
            | "i128"
            | "isize"
            | "f32"
            | "f64"
            | "Self"
            | "String"
            | "Vec"
            | "Option"
            | "Result"
            | "Box"
            | "Arc"
            | "Rc"
            | "Mutex"
            | "RwLock"
            | "Cell"
            | "RefCell"
            | "HashMap"
            | "HashSet"
            | "BTreeMap"
            | "BTreeSet"
            | "VecDeque"
            | "Path"
            | "PathBuf"
            | "Duration"
            | "Cow"
            | "PhantomData"
            | "Pin"
            | "Future"
            | "Send"
            | "Sync"
            | "Clone"
            | "Copy"
            | "Debug"
            | "Default"
            | "Display"
            | "PartialEq"
            | "Eq"
            | "PartialOrd"
            | "Ord"
            | "Hash"
            | "From"
            | "Into"
            | "TryFrom"
            | "TryInto"
            | "AsRef"
            | "AsMut"
            | "Deref"
            | "Drop"
            | "Iterator"
            | "IntoIterator"
            | "Serialize"
            | "Deserialize"
            | "Error"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_generics_pub_use_traits_and_locks() {
        let code = r#"
use crate::model::{GraphNode, EdgeKind};
pub use arch_core::analyzer::LanguageAnalyzer;

pub trait ExtendedAnalyzer: LanguageAnalyzer {
    fn extra(&self);
}

pub struct RustParser<T> {
    pub graph: std::sync::Arc<std::sync::Mutex<GraphNode>>,
    pub state: Arc<RwLock<EdgeKind>>,
    inner: T,
}

impl<T> LanguageAnalyzer for RustParser<T> {
    fn language_name(&self) -> &'static str {
        let _x = unsafe { 1 + 1 };
        "rust"
    }
}
"#;
        let sym = parse_rust_source(
            code,
            "crates/arch-parser/src/rust.rs",
            None,
            "arch-parser",
            "arch_parser",
            "arch_parser::rust",
            DiffStatus::Unchanged,
        );

        let parser_node = sym
            .nodes
            .iter()
            .find(|n| n.label == "RustParser")
            .expect("RustParser struct should be extracted");
        assert_eq!(parser_node.metrics.mutex_count, 2);
        assert_eq!(parser_node.metrics.unsafe_count, 1);

        assert!(sym.raw_edges.iter().any(|e| {
            e.source.as_str() == "arch_parser::rust::RustParser"
                && e.kind == EdgeKind::ImplementsTrait
                && e.target_hint.contains("LanguageAnalyzer")
        }));
        assert!(sym.raw_edges.iter().any(|e| {
            e.source.as_str() == "arch_parser::rust::ExtendedAnalyzer"
                && e.kind == EdgeKind::SuperTrait
                && e.target_hint.contains("LanguageAnalyzer")
        }));
        assert!(sym.raw_edges.iter().any(|e| {
            e.source.as_str() == "arch_parser::rust::RustParser"
                && e.kind == EdgeKind::ComposesField
                && e.target_hint.contains("GraphNode")
        }));
    }

    #[test]
    fn tolerates_incomplete_streaming_syntax_from_ai() {
        let broken = r#"
use crate::graph::CodeGraph;

pub struct StreamingStruct {
    graph: CodeGraph,
    incomplete_field: Option<
}

pub enum PartialEnum {
    Ready,
    Pending(CodeGraph
"#;
        let sym = parse_rust_source(
            broken,
            "crates/arch-core/src/streaming.rs",
            None,
            "arch-core",
            "arch_core",
            "arch_core::streaming",
            DiffStatus::Added,
        );

        assert!(sym.nodes.iter().any(|n| n.label == "StreamingStruct"));
        assert!(sym.nodes.iter().any(|n| n.label == "PartialEnum"));
        assert!(sym.raw_edges.iter().any(|e| {
            e.source.as_str() == "arch_core::streaming::StreamingStruct"
                && e.kind == EdgeKind::ComposesField
                && e.target_hint.contains("CodeGraph")
        }));
    }
}
