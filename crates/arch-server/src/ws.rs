use arch_core::{GraphPatch, GraphSnapshot};
use axum::extract::ws::{Message, WebSocket};
use futures_util::{SinkExt, StreamExt};
use tokio::sync::broadcast;
use tracing::{debug, warn};

/// Broadcast hub for pushing `GraphSnapshot` and `GraphPatch` JSON messages to WebSocket clients.
#[derive(Clone)]
pub struct WsHub {
    tx: broadcast::Sender<String>,
}

impl WsHub {
    pub fn new(capacity: usize) -> Self {
        let (tx, _) = broadcast::channel(capacity);
        Self { tx }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<String> {
        self.tx.subscribe()
    }

    pub fn broadcast_patch(&self, patch: &GraphPatch) {
        if let Ok(json) = serde_json::to_string(patch) {
            let _ = self.tx.send(json);
        }
    }

    pub fn broadcast_snapshot(&self, snapshot: &GraphSnapshot) {
        if let Ok(json) = serde_json::to_string(snapshot) {
            let _ = self.tx.send(json);
        }
    }
}

pub async fn handle_socket(socket: WebSocket, initial_snapshot: GraphSnapshot, ws_hub: WsHub) {
    let (mut sender, mut receiver) = socket.split();

    // Send initial full snapshot right after WebSocket upgrade
    if let Ok(init_json) = serde_json::to_string(&initial_snapshot) {
        if sender.send(Message::Text(init_json)).await.is_err() {
            return;
        }
    }

    let mut rx = ws_hub.subscribe();

    let send_task = tokio::spawn(async move {
        loop {
            match rx.recv().await {
                Ok(payload) => {
                    if sender.send(Message::Text(payload)).await.is_err() {
                        break;
                    }
                }
                Err(broadcast::error::RecvError::Lagged(n)) => {
                    warn!("WebSocket client lagged by {n} messages");
                }
                Err(broadcast::error::RecvError::Closed) => break,
            }
        }
    });

    let recv_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = receiver.next().await {
            match msg {
                Message::Close(_) => break,
                Message::Text(txt) => {
                    debug!("received ws client message: {txt}");
                }
                _ => {}
            }
        }
    });

    tokio::select! {
        _ = send_task => {},
        _ = recv_task => {},
    }
}
