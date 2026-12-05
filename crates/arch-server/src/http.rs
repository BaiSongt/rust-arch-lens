use crate::state::AppState;
use crate::web_assets::static_handler;
use crate::ws::handle_socket;
use arch_render::{AiSummaryRenderer, D2Renderer, DotRenderer, MermaidRenderer};
use axum::extract::{Path, Query, State, WebSocketUpgrade};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::get;
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use tower_http::cors::{Any, CorsLayer};

pub fn build_router(state: AppState) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    Router::new()
        .route("/api/snapshot", get(get_snapshot))
        .route("/api/health", get(get_health))
        .route("/api/export/:format", get(get_export))
        .route("/api/ego", get(get_ego))
        .route("/api/impact", get(get_impact))
        .route("/ws", get(ws_upgrade))
        .fallback(static_handler)
        .layer(cors)
        .with_state(state)
}

pub async fn serve_http(addr: &str, state: AppState) -> anyhow::Result<()> {
    let app = build_router(state);
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}

async fn ws_upgrade(ws: WebSocketUpgrade, State(state): State<AppState>) -> impl IntoResponse {
    let snapshot = state.snapshot();
    let hub = state.ws_hub.clone();
    ws.on_upgrade(move |socket| handle_socket(socket, snapshot, hub))
}

async fn get_snapshot(State(state): State<AppState>) -> impl IntoResponse {
    Json(state.snapshot())
}

#[derive(Deserialize)]
struct HealthQuery {
    scope: Option<String>,
}

async fn get_health(
    State(state): State<AppState>,
    Query(q): Query<HealthQuery>,
) -> impl IntoResponse {
    let report = state.read_graph(|g| {
        let md = AiSummaryRenderer::render_health_report(g, q.scope.as_deref(), 4000);
        serde_json::json!({
            "diagnostics": g.diagnostics(),
            "markdown": md,
        })
    });
    Json(report)
}

#[derive(Deserialize)]
struct ExportQuery {
    depth: Option<u8>,
}

async fn get_export(
    State(state): State<AppState>,
    Path(format): Path<String>,
    Query(q): Query<ExportQuery>,
) -> impl IntoResponse {
    let depth = q.depth.unwrap_or(3);
    let rendered = state.read_graph(|g| match format.to_lowercase().as_str() {
        "mermaid" | "mmd" => Ok(MermaidRenderer::render_workspace(g, depth)),
        "d2" => Ok(D2Renderer::render_workspace(g, depth)),
        "dot" | "graphviz" => Ok(DotRenderer::render_workspace(g, depth)),
        _ => Err(format!("unsupported export format: {format}")),
    });

    match rendered {
        Ok(content) => (StatusCode::OK, content).into_response(),
        Err(msg) => (StatusCode::BAD_REQUEST, msg).into_response(),
    }
}

#[derive(Deserialize)]
struct EgoQuery {
    target: String,
    depth: Option<usize>,
    max_nodes: Option<usize>,
}

#[derive(Serialize)]
struct EgoResponse {
    ego: arch_core::EgoGraph,
    markdown: String,
}

async fn get_ego(
    State(state): State<AppState>,
    Query(q): Query<EgoQuery>,
) -> impl IntoResponse {
    let depth = q.depth.unwrap_or(2).clamp(1, 5);
    let max_nodes = q.max_nodes.unwrap_or(60);
    let cfg = state.config();

    let result = state.read_graph(|g| {
        let nid = g.find_node_by_query(&q.target)?;
        let ego = g.ego_graph(&nid, depth, max_nodes)?;
        let markdown = AiSummaryRenderer::render_ego_context(g, &ego, &cfg, 1800);
        Some(EgoResponse { ego, markdown })
    });

    match result {
        Some(resp) => (StatusCode::OK, Json(resp)).into_response(),
        None => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": format!("node not found: {}", q.target) })),
        )
            .into_response(),
    }
}

#[derive(Deserialize)]
struct ImpactQuery {
    symbol: String,
    depth: Option<usize>,
}

async fn get_impact(
    State(state): State<AppState>,
    Query(q): Query<ImpactQuery>,
) -> impl IntoResponse {
    let depth = q.depth.unwrap_or(4).clamp(1, 10);
    let result = state.read_graph(|g| {
        let impact = g.impact_radius(&q.symbol, depth)?;
        let markdown = AiSummaryRenderer::render_impact_report(&impact, 1800);
        Some(serde_json::json!({
            "impact": impact,
            "markdown": markdown,
        }))
    });

    match result {
        Some(val) => (StatusCode::OK, Json(val)).into_response(),
        None => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": format!("symbol not found: {}", q.symbol) })),
        )
            .into_response(),
    }
}
