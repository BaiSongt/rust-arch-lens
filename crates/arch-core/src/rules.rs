use crate::model::{
    Diagnostic, DiagnosticSeverity, EdgeKind, GraphEdge, GraphNode, NodeId, NodeKind,
};
use anyhow::{Context, Result};
use globset::{Glob, GlobMatcher};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MetricsConfig {
    #[serde(default = "default_max_file_lines")]
    pub max_file_lines: usize,
    #[serde(default = "default_max_fan_out")]
    pub max_fan_out: usize,
    #[serde(default = "default_warn_on_arc_mutex_density")]
    pub warn_on_arc_mutex_density: usize,
    #[serde(default = "default_max_pub_ratio")]
    pub max_pub_ratio: f64,
    #[serde(default)]
    pub ignore_visibility_files: Vec<String>,
}

fn default_max_file_lines() -> usize {
    1000
}
fn default_max_fan_out() -> usize {
    15
}
fn default_warn_on_arc_mutex_density() -> usize {
    3
}
fn default_max_pub_ratio() -> f64 {
    0.85
}

impl Default for MetricsConfig {
    fn default() -> Self {
        Self {
            max_file_lines: default_max_file_lines(),
            max_fan_out: default_max_fan_out(),
            warn_on_arc_mutex_density: default_warn_on_arc_mutex_density(),
            max_pub_ratio: default_max_pub_ratio(),
            ignore_visibility_files: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Copy, Eq, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum RuleSeverity {
    #[default]
    Error,
    Warning,
}

impl From<RuleSeverity> for DiagnosticSeverity {
    fn from(value: RuleSeverity) -> Self {
        match value {
            RuleSeverity::Error => DiagnosticSeverity::Error,
            RuleSeverity::Warning => DiagnosticSeverity::Warning,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArchRule {
    pub name: String,
    pub from: String,
    pub forbid: Vec<String>,
    #[serde(default)]
    pub severity: RuleSeverity,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ArchConfig {
    #[serde(default)]
    pub metrics: MetricsConfig,
    #[serde(default)]
    pub layers: BTreeMap<String, String>,
    #[serde(default)]
    pub rules: Vec<ArchRule>,
}

impl ArchConfig {
    pub fn load_from_workspace(workspace_root: &Path) -> Result<Self> {
        let config_path = workspace_root.join("arch.toml");
        if !config_path.exists() {
            return Ok(Self::default());
        }
        let raw = std::fs::read_to_string(&config_path)
            .with_context(|| format!("failed to read {}", config_path.display()))?;
        Self::parse_toml(&raw)
    }

    pub fn parse_toml(content: &str) -> Result<Self> {
        toml::from_str(content).context("failed to parse arch.toml")
    }

    pub fn infer_layer(&self, rel_path: &str) -> String {
        let normalized = normalize_path(rel_path);
        for (pattern, layer) in &self.layers {
            if let Ok(glob) = Glob::new(pattern) {
                let matcher = glob.compile_matcher();
                if matcher.is_match(&normalized)
                    || matcher.is_match(format!("{normalized}/src/lib.rs"))
                {
                    return layer.clone();
                }
            }
        }
        let lower = normalized.to_lowercase();
        if lower.contains("cli") || lower.contains("app") || lower.contains("bin") {
            "App".to_string()
        } else if lower.contains("core") || lower.contains("domain") {
            "Domain".to_string()
        } else if lower.contains("server") || lower.contains("api") || lower.contains("render") {
            "Interface".to_string()
        } else if lower.contains("parser") || lower.contains("infra") || lower.contains("db") {
            "Infra".to_string()
        } else {
            "Module".to_string()
        }
    }

    pub fn rules_summary(&self) -> Vec<String> {
        let mut out = Vec::new();
        for rule in &self.rules {
            out.push(format!(
                "[{}] {}: '{}' forbids [{}]",
                match rule.severity {
                    RuleSeverity::Error => "error",
                    RuleSeverity::Warning => "warning",
                },
                rule.name,
                rule.from,
                rule.forbid.join(", ")
            ));
        }
        out.push(format!(
            "[metrics] max_file_lines={}, max_fan_out={}, warn_on_arc_mutex_density={}",
            self.metrics.max_file_lines,
            self.metrics.max_fan_out,
            self.metrics.warn_on_arc_mutex_density
        ));
        out
    }
}

struct CompiledRule {
    rule: ArchRule,
    from: GlobMatcher,
    forbid: Vec<GlobMatcher>,
}

pub struct RuleEngine {
    config: ArchConfig,
    compiled_rules: Vec<CompiledRule>,
}

impl RuleEngine {
    pub fn new(config: ArchConfig) -> Result<Self> {
        let mut compiled_rules = Vec::with_capacity(config.rules.len());
        for rule in &config.rules {
            let from = Glob::new(&rule.from)
                .with_context(|| format!("invalid `from` glob '{}' in rule '{}'", rule.from, rule.name))?
                .compile_matcher();
            let mut forbid = Vec::with_capacity(rule.forbid.len());
            for pattern in &rule.forbid {
                let matcher = Glob::new(pattern)
                    .with_context(|| {
                        format!("invalid `forbid` glob '{}' in rule '{}'", pattern, rule.name)
                    })?
                    .compile_matcher();
                forbid.push(matcher);
            }
            compiled_rules.push(CompiledRule {
                rule: rule.clone(),
                from,
                forbid,
            });
        }
        Ok(Self {
            config,
            compiled_rules,
        })
    }

    pub fn config(&self) -> &ArchConfig {
        &self.config
    }

    /// Evaluate layered boundary rules against all edges.
    /// Returns diagnostics and the set of offending edge IDs -> rule code.
    pub fn check_layer_rules(
        &self,
        nodes: &HashMap<NodeId, GraphNode>,
        edges: &[GraphEdge],
    ) -> (Vec<Diagnostic>, HashMap<String, String>) {
        let mut diagnostics = Vec::new();
        let mut edge_violations = HashMap::new();

        for edge in edges {
            if edge.kind == EdgeKind::ModDecl {
                continue;
            }
            let Some(src) = nodes.get(&edge.source) else {
                continue;
            };
            let Some(tgt) = nodes.get(&edge.target) else {
                continue;
            };

            let src_candidates = node_match_paths(src);
            let tgt_candidates = node_match_paths(tgt);

            for compiled in &self.compiled_rules {
                let src_matches = src_candidates.iter().any(|p| compiled.from.is_match(p));
                if !src_matches {
                    continue;
                }
                let tgt_matches = tgt_candidates
                    .iter()
                    .any(|p| compiled.forbid.iter().any(|m| m.is_match(p)));
                if !tgt_matches {
                    continue;
                }

                edge_violations.insert(edge.id.clone(), "ArchRuleViolation".to_string());
                diagnostics.push(Diagnostic {
                    id: format!("rule:{}:{}", compiled.rule.name, edge.id),
                    rule: "ArchRuleViolation".to_string(),
                    severity: compiled.rule.severity.into(),
                    title: format!(
                        "{} -> {} 违反分层规则 ({})",
                        src.label, tgt.label, compiled.rule.name
                    ),
                    message: format!(
                        "规则 `{}` 禁止 `{}` 依赖 `{}`（边类型: {}）",
                        compiled.rule.name,
                        src.id,
                        tgt.id,
                        edge.kind.short_label()
                    ),
                    nodes: vec![src.id.clone(), tgt.id.clone()],
                    edges: vec![edge.id.clone()],
                });
            }
        }

        (diagnostics, edge_violations)
    }

    /// Evaluate Rust-specific architectural code smells.
    pub fn check_code_smells(
        &self,
        nodes: &HashMap<NodeId, GraphNode>,
        file_visibility_stats: &HashMap<String, (usize, usize, NodeId)>,
    ) -> Vec<Diagnostic> {
        let mut diagnostics = Vec::new();
        let m = &self.config.metrics;

        // Track already-reported files for FileBloatWarning to avoid duplicates per file.
        let mut reported_bloated_files = std::collections::HashSet::new();

        let mut sorted_nodes: Vec<&GraphNode> = nodes.values().collect();
        sorted_nodes.sort_by(|a, b| a.id.cmp(&b.id));

        for node in sorted_nodes {
            if matches!(node.kind, NodeKind::Crate { .. }) {
                continue;
            }

            // 1. File bloat (> max_file_lines)
            if node.metrics.loc > m.max_file_lines {
                let file_key = node
                    .location
                    .as_ref()
                    .map(|l| l.file.clone())
                    .unwrap_or_else(|| node.id.0.clone());
                if matches!(node.kind, NodeKind::Module) && reported_bloated_files.insert(file_key.clone()) {
                    diagnostics.push(Diagnostic {
                        id: format!("bloat:{}", node.id),
                        rule: "FileBloatWarning".to_string(),
                        severity: DiagnosticSeverity::Warning,
                        title: format!("{} 文件过大 ({} 行)", node.label, node.metrics.loc),
                        message: format!(
                            "文件 `{}` 当前 {} 行，超过阈值 {} 行，建议拆分子模块。",
                            file_key, node.metrics.loc, m.max_file_lines
                        ),
                        nodes: vec![node.id.clone()],
                        edges: vec![],
                    });
                }
            }

            // 2. Lock proliferation (Arc<Mutex / RwLock> density)
            if node.metrics.mutex_count >= m.warn_on_arc_mutex_density
                && !matches!(node.kind, NodeKind::Module)
            {
                diagnostics.push(Diagnostic {
                    id: format!("lock:{}", node.id),
                    rule: "LockProliferationWarning".to_string(),
                    severity: DiagnosticSeverity::Warning,
                    title: format!(
                        "{} 检测到 {} 处 Arc<Mutex/RwLock>",
                        node.label, node.metrics.mutex_count
                    ),
                    message: format!(
                        "超过阈值 ({})，建议评估使用消息通道 (mpsc) 或无锁数据结构替代。",
                        m.warn_on_arc_mutex_density
                    ),
                    nodes: vec![node.id.clone()],
                    edges: vec![],
                });
            }

            // 3. High fan-out (skip crate-root re-export facades like lib.rs / mod.rs)
            let is_reexport_facade = matches!(node.kind, NodeKind::Module)
                && node
                    .location
                    .as_ref()
                    .map(|l| l.file.ends_with("/lib.rs") || l.file == "lib.rs")
                    .unwrap_or(false);
            if !is_reexport_facade && node.metrics.fan_out > m.max_fan_out {
                diagnostics.push(Diagnostic {
                    id: format!("fanout:{}", node.id),
                    rule: "MaxFanOutWarning".to_string(),
                    severity: DiagnosticSeverity::Warning,
                    title: format!("{} 扇出过高 (fan_out={})", node.label, node.metrics.fan_out),
                    message: format!(
                        "节点 `{}` 直接依赖 {} 个目标，超过阈值 {}，存在上帝模块风险。",
                        node.id, node.metrics.fan_out, m.max_fan_out
                    ),
                    nodes: vec![node.id.clone()],
                    edges: vec![],
                });
            }
        }

        // 4. Visibility leak in non-entrypoint files
        let vis_ignore_matchers: Vec<GlobMatcher> = m
            .ignore_visibility_files
            .iter()
            .filter_map(|p| Glob::new(p).ok().map(|g| g.compile_matcher()))
            .collect();

        let mut sorted_files: Vec<(&String, &(usize, usize, NodeId))> =
            file_visibility_stats.iter().collect();
        sorted_files.sort_by(|a, b| a.0.cmp(b.0));

        for (file_path, (pub_count, total_count, module_id)) in sorted_files {
            if file_path.ends_with("/lib.rs")
                || file_path.ends_with("/main.rs")
                || file_path.ends_with("/mod.rs")
                || file_path == "lib.rs"
                || file_path == "main.rs"
                || vis_ignore_matchers.iter().any(|gm| gm.is_match(file_path))
            {
                continue;
            }
            if *total_count >= 5 {
                let ratio = *pub_count as f64 / *total_count as f64;
                if ratio > m.max_pub_ratio {
                    diagnostics.push(Diagnostic {
                        id: format!("vis:{file_path}"),
                        rule: "VisibilityLeakWarning".to_string(),
                        severity: DiagnosticSeverity::Warning,
                        title: format!(
                            "{} 存在过度 pub 暴露 ({}/{})",
                            module_id.short_name(),
                            pub_count,
                            total_count
                        ),
                        message: format!(
                            "非入口文件 `{}` 中 {:.0}% 的顶层类型为 `pub`（阈值 {:.0}%），建议收窄为 `pub(crate)`。",
                            file_path,
                            ratio * 100.0,
                            m.max_pub_ratio * 100.0
                        ),
                        nodes: vec![module_id.clone()],
                        edges: vec![],
                    });
                }
            }
        }

        diagnostics
    }
}

fn normalize_path(path: &str) -> String {
    path.replace('\\', "/").trim_start_matches("./").to_string()
}

fn node_match_paths(node: &GraphNode) -> Vec<String> {
    let mut paths = Vec::new();
    if let Some(loc) = &node.location {
        paths.push(normalize_path(&loc.file));
    }
    paths.push(format!("crates/{}/src/lib.rs", node.crate_id));
    paths.push(node.crate_id.clone());
    paths.push(node.id.0.clone());
    paths
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{DiffStatus, NodeMetrics, SourceLocation, Visibility};

    #[test]
    fn parses_arch_toml_and_matches_forbidden_layer_edge() {
        let toml_str = r#"
[metrics]
max_file_lines = 500
max_fan_out = 10
warn_on_arc_mutex_density = 2

[[rules]]
name = "domain-must-not-depend-on-infra"
from = "crates/domain/**"
forbid = ["crates/infra/**", "crates/api/**"]
severity = "error"
"#;
        let cfg = ArchConfig::parse_toml(toml_str).unwrap();
        assert_eq!(cfg.metrics.max_file_lines, 500);
        let engine = RuleEngine::new(cfg).unwrap();

        let mut nodes = HashMap::new();
        let src = GraphNode {
            id: NodeId::new("domain::OrderService"),
            label: "OrderService".into(),
            parent_id: Some(NodeId::new("domain")),
            crate_id: "domain".into(),
            kind: NodeKind::Struct {
                visibility: Visibility::Pub,
            },
            location: Some(SourceLocation {
                file: "crates/domain/src/order.rs".into(),
                abs_path: None,
                line: 10,
                col: 1,
            }),
            metrics: NodeMetrics::default(),
            diff_status: DiffStatus::Unchanged,
        };
        let tgt = GraphNode {
            id: NodeId::new("infra::SqlRepo"),
            label: "SqlRepo".into(),
            parent_id: Some(NodeId::new("infra")),
            crate_id: "infra".into(),
            kind: NodeKind::Struct {
                visibility: Visibility::Pub,
            },
            location: Some(SourceLocation {
                file: "crates/infra/src/sql.rs".into(),
                abs_path: None,
                line: 5,
                col: 1,
            }),
            metrics: NodeMetrics::default(),
            diff_status: DiffStatus::Unchanged,
        };
        nodes.insert(src.id.clone(), src.clone());
        nodes.insert(tgt.id.clone(), tgt.clone());

        let edge = GraphEdge {
            id: GraphEdge::make_id(&src.id, &tgt.id, EdgeKind::Imports),
            source: src.id.clone(),
            target: tgt.id.clone(),
            kind: EdgeKind::Imports,
            diff_status: DiffStatus::Unchanged,
            violation: None,
        };

        let (diags, violations) = engine.check_layer_rules(&nodes, &[edge.clone()]);
        assert_eq!(diags.len(), 1);
        assert_eq!(diags[0].rule, "ArchRuleViolation");
        assert_eq!(diags[0].severity, DiagnosticSeverity::Error);
        assert!(violations.contains_key(&edge.id));
    }

    #[test]
    fn detects_lock_proliferation_and_file_bloat() {
        let cfg = ArchConfig::default();
        let engine = RuleEngine::new(cfg).unwrap();

        let mut nodes = HashMap::new();
        nodes.insert(
            NodeId::new("srv::Hub"),
            GraphNode {
                id: NodeId::new("srv::Hub"),
                label: "Hub".into(),
                parent_id: Some(NodeId::new("srv")),
                crate_id: "srv".into(),
                kind: NodeKind::Struct {
                    visibility: Visibility::Pub,
                },
                location: Some(SourceLocation {
                    file: "crates/srv/src/hub.rs".into(),
                    abs_path: None,
                    line: 1,
                    col: 1,
                }),
                metrics: NodeMetrics {
                    loc: 120,
                    fan_in: 1,
                    fan_out: 2,
                    mutex_count: 4,
                    unsafe_count: 0,
                },
                diff_status: DiffStatus::Unchanged,
            },
        );
        nodes.insert(
            NodeId::new("srv::giant"),
            GraphNode {
                id: NodeId::new("srv::giant"),
                label: "giant".into(),
                parent_id: Some(NodeId::new("srv")),
                crate_id: "srv".into(),
                kind: NodeKind::Module,
                location: Some(SourceLocation {
                    file: "crates/srv/src/giant.rs".into(),
                    abs_path: None,
                    line: 1,
                    col: 1,
                }),
                metrics: NodeMetrics {
                    loc: 1250,
                    fan_in: 0,
                    fan_out: 0,
                    mutex_count: 0,
                    unsafe_count: 0,
                },
                diff_status: DiffStatus::Unchanged,
            },
        );

        let diags = engine.check_code_smells(&nodes, &HashMap::new());
        assert!(diags.iter().any(|d| d.rule == "LockProliferationWarning"));
        assert!(diags.iter().any(|d| d.rule == "FileBloatWarning"));
    }
}
