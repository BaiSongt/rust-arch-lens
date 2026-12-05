use crate::state::AppState;
use anyhow::Result;
use arch_render::AiSummaryRenderer;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

const DEFAULT_TOKEN_BUDGET: usize = 2000;

#[derive(Debug, Deserialize)]
struct JsonRpcRequest {
    #[allow(dead_code)]
    jsonrpc: Option<String>,
    id: Option<Value>,
    method: String,
    #[serde(default)]
    params: Value,
}

#[derive(Debug, Serialize)]
struct JsonRpcResponse {
    jsonrpc: &'static str,
    id: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<JsonRpcError>,
}

#[derive(Debug, Serialize)]
struct JsonRpcError {
    code: i32,
    message: String,
}

/// Standard stdio Model Context Protocol (MCP) Server exposing 4 architecture guardrail tools:
/// - `get_workspace_arch`
/// - `get_ego_graph`
/// - `get_impact_radius`
/// - `check_arch_health`
pub struct McpServer {
    state: AppState,
}

impl McpServer {
    pub fn new(state: AppState) -> Self {
        Self { state }
    }

    /// Run JSON-RPC 2.0 loop over stdin/stdout (newline-delimited JSON messages).
    pub async fn run_stdio(&self) -> Result<()> {
        let stdin = tokio::io::stdin();
        let mut stdout = tokio::io::stdout();
        let mut lines = BufReader::new(stdin).lines();

        while let Some(line) = lines.next_line().await? {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some(resp) = self.handle_line(trimmed) {
                let mut payload = serde_json::to_string(&resp)?;
                payload.push('\n');
                stdout.write_all(payload.as_bytes()).await?;
                stdout.flush().await?;
            }
        }
        Ok(())
    }

    pub fn handle_line(&self, raw_json: &str) -> Option<Value> {
        let req: JsonRpcRequest = match serde_json::from_str(raw_json) {
            Ok(r) => r,
            Err(err) => {
                return Some(json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": {
                        "code": -32700,
                        "message": format!("Parse error: {err}")
                    }
                }));
            }
        };

        // Notifications have no `id` and expect no reply.
        let id = req.id?;

        let response = match req.method.as_str() {
            "initialize" => JsonRpcResponse {
                jsonrpc: "2.0",
                id,
                result: Some(json!({
                    "protocolVersion": "2024-11-05",
                    "capabilities": {
                        "tools": {}
                    },
                    "serverInfo": {
                        "name": "rust-arch-lens",
                        "version": env!("CARGO_PKG_VERSION")
                    }
                })),
                error: None,
            },
            "ping" => JsonRpcResponse {
                jsonrpc: "2.0",
                id,
                result: Some(json!({})),
                error: None,
            },
            "tools/list" => JsonRpcResponse {
                jsonrpc: "2.0",
                id,
                result: Some(json!({
                    "tools": tool_definitions()
                })),
                error: None,
            },
            "tools/call" => self.handle_tool_call(id, &req.params),
            other => JsonRpcResponse {
                jsonrpc: "2.0",
                id,
                result: None,
                error: Some(JsonRpcError {
                    code: -32601,
                    message: format!("Method not found: {other}"),
                }),
            },
        };

        serde_json::to_value(response).ok()
    }

    fn handle_tool_call(&self, id: Value, params: &Value) -> JsonRpcResponse {
        let tool_name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
        let args = params
            .get("arguments")
            .cloned()
            .unwrap_or_else(|| json!({}));

        let (text, is_error) = match tool_name {
            "get_workspace_arch" => {
                let max_depth = args
                    .get("max_depth")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(2)
                    .clamp(1, 3) as u8;
                let max_tokens = args
                    .get("max_tokens")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(DEFAULT_TOKEN_BUDGET as u64) as usize;
                let cfg = self.state.config();
                let summary = self.state.read_graph(|g| {
                    AiSummaryRenderer::render_workspace_arch(g, &cfg, max_depth, max_tokens)
                });
                (summary, false)
            }
            "get_ego_graph" => {
                let file_path = args
                    .get("file_path")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let depth = args
                    .get("depth")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(2)
                    .clamp(1, 5) as usize;
                let max_tokens = args
                    .get("max_tokens")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(DEFAULT_TOKEN_BUDGET as u64) as usize;
                let cfg = self.state.config();
                let res = self.state.read_graph(|g| {
                    let nid = g.find_node_by_query(file_path)?;
                    let ego = g.ego_graph(&nid, depth, 50)?;
                    Some(AiSummaryRenderer::render_ego_context(
                        g, &ego, &cfg, max_tokens,
                    ))
                });
                match res {
                    Some(txt) => (txt, false),
                    None => (
                        format!("Could not find node or file matching `{file_path}`."),
                        true,
                    ),
                }
            }
            "get_impact_radius" => {
                let symbol_name = args
                    .get("symbol_name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let max_tokens = args
                    .get("max_tokens")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(DEFAULT_TOKEN_BUDGET as u64) as usize;
                let res = self.state.read_graph(|g| {
                    let impact = g.impact_radius(symbol_name, 5)?;
                    Some(AiSummaryRenderer::render_impact_report(&impact, max_tokens))
                });
                match res {
                    Some(txt) => (txt, false),
                    None => (
                        format!("Could not find symbol matching `{symbol_name}`."),
                        true,
                    ),
                }
            }
            "check_arch_health" => {
                let scope = args.get("scope").and_then(|v| v.as_str());
                let max_tokens = args
                    .get("max_tokens")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(DEFAULT_TOKEN_BUDGET as u64) as usize;
                let txt = self.state.read_graph(|g| {
                    AiSummaryRenderer::render_health_report(g, scope, max_tokens)
                });
                (txt, false)
            }
            unknown => {
                return JsonRpcResponse {
                    jsonrpc: "2.0",
                    id,
                    result: None,
                    error: Some(JsonRpcError {
                        code: -32602,
                        message: format!("Unknown tool: {unknown}"),
                    }),
                };
            }
        };

        JsonRpcResponse {
            jsonrpc: "2.0",
            id,
            result: Some(json!({
                "content": [
                    {
                        "type": "text",
                        "text": text
                    }
                ],
                "isError": is_error
            })),
            error: None,
        }
    }
}

fn tool_definitions() -> Value {
    json!([
        {
            "name": "get_workspace_arch",
            "description": "Returns the macro Crate and top-level Module topology (compact Mermaid) plus arch.toml layer boundary rules.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "max_depth": {
                        "type": "integer",
                        "description": "1=Crates, 2=Crates+Modules, 3=Crates+Types (default 2)",
                        "default": 2
                    },
                    "max_tokens": {
                        "type": "integer",
                        "description": "Maximum token budget for the returned summary (default 2000)",
                        "default": 2000
                    }
                }
            }
        },
        {
            "name": "get_ego_graph",
            "description": "Returns an N-hop upstream/downstream Ego-Graph, Trait implementations, and layer boundaries for a specific file or symbol.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "file_path": {
                        "type": "string",
                        "description": "Workspace-relative file path or canonical symbol name"
                    },
                    "depth": {
                        "type": "integer",
                        "description": "Bidirectional BFS hop depth (default 2)",
                        "default": 2
                    }
                },
                "required": ["file_path"]
            }
        },
        {
            "name": "get_impact_radius",
            "description": "Computes downstream files, modules, and symbols impacted when modifying a public Struct, Enum, or Trait.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "symbol_name": {
                        "type": "string",
                        "description": "Symbol name or canonical NodeId"
                    }
                },
                "required": ["symbol_name"]
            }
        },
        {
            "name": "check_arch_health",
            "description": "Checks the workspace for dependency cycles (Tarjan SCC), arch.toml layer violations, and Rust code smells.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "scope": {
                        "type": "string",
                        "description": "Optional crate or module prefix filter"
                    }
                }
            }
        }
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use arch_core::{
        ArchConfig, CodeGraph, DiffStatus, EdgeKind, GraphEdge, GraphNode, NodeId, NodeKind,
        NodeMetrics, SourceLocation, Visibility,
    };

    fn sample_server() -> McpServer {
        let mut g = CodeGraph::new();
        g.upsert_node(GraphNode {
            id: NodeId::new("arch-core"),
            label: "arch-core".into(),
            parent_id: None,
            crate_id: "arch-core".into(),
            kind: NodeKind::Crate {
                version: "0.1.0".into(),
                layer: "Domain".into(),
            },
            location: None,
            metrics: NodeMetrics::default(),
            diff_status: DiffStatus::Unchanged,
        });
        g.upsert_node(GraphNode {
            id: NodeId::new("arch_core::CodeGraph"),
            label: "CodeGraph".into(),
            parent_id: Some(NodeId::new("arch-core")),
            crate_id: "arch-core".into(),
            kind: NodeKind::Struct {
                visibility: Visibility::Pub,
            },
            location: Some(SourceLocation {
                file: "crates/arch-core/src/graph.rs".into(),
                abs_path: None,
                line: 10,
                col: 1,
            }),
            metrics: NodeMetrics::default(),
            diff_status: DiffStatus::Unchanged,
        });
        g.upsert_node(GraphNode {
            id: NodeId::new("arch_server::McpServer"),
            label: "McpServer".into(),
            parent_id: Some(NodeId::new("arch-server")),
            crate_id: "arch-server".into(),
            kind: NodeKind::Struct {
                visibility: Visibility::Pub,
            },
            location: Some(SourceLocation {
                file: "crates/arch-server/src/mcp.rs".into(),
                abs_path: None,
                line: 15,
                col: 1,
            }),
            metrics: NodeMetrics::default(),
            diff_status: DiffStatus::Unchanged,
        });
        g.add_edge(GraphEdge {
            id: "e1".into(),
            source: NodeId::new("arch_server::McpServer"),
            target: NodeId::new("arch_core::CodeGraph"),
            kind: EdgeKind::ComposesField,
            diff_status: DiffStatus::Unchanged,
            violation: None,
        });
        g.recompute_metrics();

        let state = AppState::new("rust-arch-lens", ".", g, ArchConfig::default());
        McpServer::new(state)
    }

    #[test]
    fn mcp_handles_initialize_list_and_all_four_tools() {
        let srv = sample_server();

        let init = srv
            .handle_line(r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#)
            .unwrap();
        assert_eq!(init["result"]["serverInfo"]["name"], "rust-arch-lens");

        let list = srv
            .handle_line(r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#)
            .unwrap();
        assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 4);

        let arch = srv
            .handle_line(r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_workspace_arch","arguments":{"max_depth":3}}}"#)
            .unwrap();
        assert!(arch["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("CodeGraph"));

        let ego = srv
            .handle_line(r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_ego_graph","arguments":{"file_path":"crates/arch-core/src/graph.rs","depth":2}}}"#)
            .unwrap();
        assert!(ego["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("McpServer"));

        let impact = srv
            .handle_line(r#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"get_impact_radius","arguments":{"symbol_name":"CodeGraph"}}}"#)
            .unwrap();
        assert!(impact["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("crates/arch-server/src/mcp.rs"));

        let health = srv
            .handle_line(r#"{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"check_arch_health","arguments":{}}}"#)
            .unwrap();
        assert!(health["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("PASS"));
    }
}
