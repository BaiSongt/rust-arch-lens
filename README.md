# rust-arch-lens

English | [简体中文](README.zh-CN.md)

Real-time code graph engine, interactive architecture dashboard, and AI coding drift guardrails for Rust workspaces.

## Features

- **Incremental Parsing Engine (`arch-parser`)**: Extracts workspace topology via `cargo_metadata`, fault-tolerant AST parsing via `ra_ap_syntax`, parallel cold-start parsing with `rayon` + SQLite (`blake3`) cache, `git2` working-tree diff overlay, and debounced `notify` file watching.
- **In-Memory Code Graph & Guardrails (`arch-core`)**: Directed property graph (`petgraph`), single-file incremental diff-and-patch, Tarjan SCC cycle detection, `arch.toml` layered boundary enforcement (`globset`), Rust code smell checks, bidirectional BFS Ego-Graph, and downstream impact radius analysis.
- **Multi-Format Export & AI Summaries (`arch-render`)**: Exports Mermaid (`.mmd`), D2 (`.d2`), Graphviz DOT (`.dot`), and token-budgeted AI context summaries.
- **Embedded Interactive Dashboard & MCP Server (`arch-server` + `web/`)**: Single-binary `rust-embed` React dashboard with WebSocket incremental updates, 3 display hierarchy levels (`Overview` / `Local Modules` / `Type Relations`) with Crate scoping and edge-kind filtering, polyline/curve/bezier edge routing, semantic zoom crate collapsing, focus mode, heatmap, violation highlighting, Chinese/English bilingual UI, dark/light themes, cursor-centered mouse wheel zoom, VS Code `vscode://` jump links, and a standard JSON-RPC 2.0 stdio MCP server exposing:
  - `get_workspace_arch`
  - `get_ego_graph`
  - `get_impact_radius`
  - `check_arch_health`

## Quick Start

### Build Web UI & Rust Binary

```bash
cd web && npm install && npm run build
cd .. && cargo build --release --bin arch-lens
```

### CLI Usage

```bash
# Static scan and architecture health report
arch-lens scan --path . --format report --strict

# Export Mermaid / D2 / DOT diagram
arch-lens scan --path . --format mermaid --depth 2
arch-lens scan --path . --format d2 --depth 3 --output arch.d2

# Launch live interactive web dashboard with file watching
arch-lens serve --path . --port 7878 --open

# Watch workspace changes in terminal
arch-lens watch --path .

# Run stdio MCP server for AI coding assistants
arch-lens mcp --path .
```

## License

This project is licensed under the [MIT License](LICENSE).
