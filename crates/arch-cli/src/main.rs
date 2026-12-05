mod scan;
mod serve;
mod watch;

use anyhow::Result;
use clap::{Parser, Subcommand, ValueEnum};
use std::path::PathBuf;

#[derive(Parser, Debug)]
#[command(
    name = "arch-lens",
    version,
    about = "Real-time Rust code graph engine, interactive architecture dashboard, and AI coding drift guardrails"
)]
pub struct CliApp {
    #[command(subcommand)]
    pub command: Commands,
}

#[derive(Debug, Clone, Copy, ValueEnum)]
pub enum ExportFormat {
    Mermaid,
    D2,
    Dot,
    Json,
    Report,
}

#[derive(Subcommand, Debug)]
pub enum Commands {
    /// Run a static scan of a Rust workspace, export diagrams, and report guardrail diagnostics.
    Scan {
        /// Path to the workspace root directory.
        #[arg(short, long, default_value = ".")]
        path: PathBuf,
        /// Output format (mermaid, d2, dot, json, report).
        #[arg(short, long, value_enum, default_value = "report")]
        format: ExportFormat,
        /// Topology detail depth: 1=Crates, 2=Crates+Modules, 3=Crates+Types.
        #[arg(short, long, default_value_t = 3)]
        depth: u8,
        /// Optional file path to write exported output instead of stdout.
        #[arg(short, long)]
        output: Option<PathBuf>,
        /// Disable SQLite symbol cache for a clean cold parse.
        #[arg(long, default_value_t = false)]
        no_cache: bool,
        /// Exit with non-zero status if any ERROR diagnostics are found.
        #[arg(long, default_value_t = false)]
        strict: bool,
    },
    /// Watch local source changes and stream incremental graph patches and guardrail alerts to the terminal.
    Watch {
        /// Path to the workspace root directory.
        #[arg(short, long, default_value = ".")]
        path: PathBuf,
        /// File watcher debounce window in milliseconds.
        #[arg(long, default_value_t = 300)]
        debounce_ms: u64,
    },
    /// Launch the embedded real-time interactive architecture dashboard (HTTP + WebSocket + file watcher).
    Serve {
        /// Path to the workspace root directory.
        #[arg(short, long, default_value = ".")]
        path: PathBuf,
        /// Host address to bind.
        #[arg(long, default_value = "127.0.0.1")]
        host: String,
        /// TCP port to listen on.
        #[arg(long, default_value_t = 7878)]
        port: u16,
        /// File watcher debounce window in milliseconds.
        #[arg(long, default_value_t = 300)]
        debounce_ms: u64,
        /// Automatically open the dashboard in the default browser.
        #[arg(long, default_value_t = false)]
        open: bool,
    },
    /// Run the standard stdio Model Context Protocol (MCP) Server for AI coding assistants.
    Mcp {
        /// Path to the workspace root directory.
        #[arg(short, long, default_value = ".")]
        path: PathBuf,
        /// File watcher debounce window in milliseconds.
        #[arg(long, default_value_t = 300)]
        debounce_ms: u64,
    },
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = CliApp::parse();

    // Always log to stderr so stdout remains clean for diagram exports and stdio MCP JSON-RPC.
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .without_time()
        .init();

    match cli.command {
        Commands::Scan {
            path,
            format,
            depth,
            output,
            no_cache,
            strict,
        } => scan::run_scan(&path, format, depth, output.as_deref(), !no_cache, strict),
        Commands::Watch { path, debounce_ms } => watch::run_watch(&path, debounce_ms).await,
        Commands::Serve {
            path,
            host,
            port,
            debounce_ms,
            open,
        } => serve::run_serve(&path, &host, port, debounce_ms, open).await,
        Commands::Mcp { path, debounce_ms } => serve::run_mcp(&path, debounce_ms).await,
    }
}
