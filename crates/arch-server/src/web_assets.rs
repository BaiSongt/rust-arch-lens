use axum::http::{header, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use rust_embed::RustEmbed;

#[derive(RustEmbed)]
#[folder = "../../web/dist"]
struct EmbeddedWebAssets;

/// Serves static files embedded from `web/dist` with SPA `index.html` fallback.
pub async fn static_handler(uri: Uri) -> Response {
    let raw_path = uri.path().trim_start_matches('/');
    let path = if raw_path.is_empty() {
        "index.html"
    } else {
        raw_path
    };

    if let Some(file) = EmbeddedWebAssets::get(path) {
        return asset_response(path, file.data.into_owned());
    }

    // SPA fallback to index.html for client-side routes
    if let Some(index) = EmbeddedWebAssets::get("index.html") {
        return asset_response("index.html", index.data.into_owned());
    }

    (StatusCode::NOT_FOUND, "Embedded web assets not found").into_response()
}

fn asset_response(path: &str, bytes: Vec<u8>) -> Response {
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, mime.as_ref().to_string())],
        bytes,
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embeds_built_react_index_html() {
        let index = EmbeddedWebAssets::get("index.html").expect("index.html must be embedded");
        let html = std::str::from_utf8(&index.data).expect("valid utf-8 html");
        assert!(html.contains("id=\"root\""));
        assert!(html.contains("/assets/"));
    }
}
