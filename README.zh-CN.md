# rust-arch-lens

[English](README.md) | 简体中文

面向大型 Rust 代码库的实时代码图谱引擎、交互式架构看板与 AI Coding 防跑偏（Drift Guardrails）工具。

---

## 核心特性

* **实时增量解析引擎（`arch-parser`）**
  * 通过 `cargo_metadata` 提取 Workspace 宏观 Crate 拓扑与依赖边（区分 `Normal` / `Dev` / `Build`）。
  * 基于 `ra_ap_syntax` 实现容错 AST 解析，即使代码正在被 AI 流式写入、存在语法不完整或未闭合括号，依然可提取 `mod`、`use` / `pub use`、`struct` / `enum` / `trait`、`impl Trait for Type`、超 Trait、字段组合以及 `Arc<Mutex/RwLock>` / `unsafe` 指标。
  * 基于 `rayon` 多核并行解析 + 本地 SQLite（`.arch-lens/cache.db` + `blake3` 哈希）缓存加速二次冷启动。
  * 通过 `git2` 叠加工作区变更 Diff 状态，并结合 `notify` + `notify-debouncer-mini`（默认 300ms 防抖）与 `.gitignore` 过滤实现百毫秒级增量更新。
* **内存代码图谱与防跑偏引擎（`arch-core`）**
  * 基于 `petgraph::StableDiGraph` 维护有向属性图，支持按单文件粒度的子图增量替换（Diff-and-Patch）。
  * 自动运行 **Tarjan SCC** 强连通分量检测，识别 Crate 与 Module 层级循环依赖（`CycleViolation`）。
  * 解析根目录 `arch.toml`，使用 `globset` 校验分层依赖边界（`ArchRuleViolation`）。
  * 实时监控 Rust 专属代码异味：单文件过大（`FileBloatWarning`）、`Arc<Mutex/RwLock>` 锁泛滥（`LockProliferationWarning`）、高扇出上帝模块（`MaxFanOutWarning`）、非入口模块过度 `pub` 暴露（`VisibilityLeakWarning`）。
  * 提供双向 BFS 局部焦点图（`Ego-Graph`）与下游影响面（`Impact Radius`）分析，并预留 `LanguageAnalyzer` Trait 以便扩展 C++ / Go 等多语言支持。
* **多格式架构图导出与 AI 摘要（`arch-render`）**
  * 一键导出 **Mermaid (`.mmd`)**、**D2 (`.d2`)**、**Graphviz DOT (`.dot`)** 与完整 JSON 快照。
  * 内置 Token 预算控制，面向 AI 编程助手生成精简的架构上下文摘要。
* **单二进制交互式看板与 MCP Server（`arch-server` + `web/`）**
  * 前端通过 Vite 构建并由 `rust-embed` 内嵌至单一二进制 `arch-lens`，执行 `arch-lens serve` 即可开箱即用。
  * 支持 WebSocket 实时增量 `GraphPatch` 推送、**三层显示层级**（`总体架构 Crate` / `局部架构 Module` / `类型关系 Type`）与 Crate 范围/关系类型过滤、折线/曲线/贝塞尔连线切换、AI/Git Diff 高亮、红线脉冲违规告警、复杂度热度着色、中英双语与暗色/浅色主题切换、光标中心滚轮缩放、Crate 容器拖拽与语义缩放折叠、焦点模式（Ego-Graph）以及 `vscode://` 源码一键跳转。
  * 内置标准 JSON-RPC 2.0 stdio **MCP Server**，向 Cursor / Claude Code / Codex 等 AI 工具暴露 4 个核心工具：
    * `get_workspace_arch`：获取宏观 Crate / 模块拓扑与 `arch.toml` 分层约束
    * `get_ego_graph`：获取指定文件或符号的 N 跳上下游局部架构图
    * `get_impact_radius`：分析修改公共 Struct / Trait 所影响的下游文件与模块清单
    * `check_arch_health`：实时执行循环依赖、分层违规与 Rust 异味自检

---

## 工程目录结构

```text
rust-arch-lens/
├── Cargo.toml                  # Workspace 根配置
├── arch.toml                   # 自举用的架构守卫规则示例
├── crates/
│   ├── arch-core/              # 核心领域层：图谱模型、petgraph 封装、规则校验、Ego-Graph 算法
│   ├── arch-parser/            # 解析基础设施层：cargo_metadata、ra_ap_syntax、SQLite 缓存、git2、notify
│   ├── arch-render/            # 文本渲染层：Mermaid、D2、DOT 与 AI 精简摘要生成器
│   ├── arch-server/            # 服务层：Axum HTTP/WebSocket、rust-embed 前端托管、stdio MCP Server
│   └── arch-cli/               # 命令行入口（arch-lens）：scan / watch / serve / mcp 子命令
└── web/                        # 前端交互看板（Vite + React + TypeScript + Tailwind CSS）
```

---

## 快速开始

### 1. 构建前端资源与 Rust 二进制

```bash
cd web && npm install && npm run build
cd .. && cargo build --release --bin arch-lens
```

### 2. 常用 CLI 命令

```bash
# 静态扫描工作区并输出架构健康报告（--strict 存在 ERROR 时返回非零退出码）
arch-lens scan --path . --format report --strict

# 导出 Mermaid / D2 / DOT 架构图（depth: 1=Crate, 2=Module, 3=Type）
arch-lens scan --path . --format mermaid --depth 2
arch-lens scan --path . --format d2 --depth 3 --output arch.d2
arch-lens scan --path . --format dot --depth 2 --output arch.dot

# 启动内嵌交互式 Web 看板（监听源码变更并通过 WebSocket 实时增量刷新）
arch-lens serve --path . --port 7878 --open

# 在终端实时监听文件变更并打印增量补丁与防跑偏告警
arch-lens watch --path .

# 启动标准 stdio MCP Server 供 AI 编程助手接入
arch-lens mcp --path .
```

### 3. 配置架构守卫规则（`arch.toml`）

在项目根目录创建 `arch.toml`：

```toml
[metrics]
max_file_lines = 1000
max_fan_out = 15
warn_on_arc_mutex_density = 3
max_pub_ratio = 0.90

[layers]
"crates/arch-cli/**" = "App"
"crates/arch-server/**" = "Interface"
"crates/arch-render/**" = "Interface"
"crates/arch-core/**" = "Domain"
"crates/arch-parser/**" = "Infra"

[[rules]]
name = "domain-must-not-depend-on-outer-layers"
from = "crates/arch-core/**"
forbid = ["crates/arch-parser/**", "crates/arch-server/**", "crates/arch-cli/**"]
severity = "error"
```

### 4. 接入 MCP 客户端示例

在支持 MCP 的 AI 编程助手配置中添加：

```json
{
  "mcpServers": {
    "rust-arch-lens": {
      "command": "arch-lens",
      "args": ["mcp", "--path", "/path/to/your/rust-workspace"]
    }
  }
}
```

---

## 开源协议

本项目采用 [MIT License](LICENSE) 开源协议。
