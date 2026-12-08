//! Back-office caché : /admin
//!
//! - Désactivé (404) tant que la variable d'environnement ADMIN_PASSWORD n'est pas définie.
//! - Session : cookie HttpOnly + SameSite=Strict, token aléatoire gardé en mémoire (12 h).
//! - Les requêtes qui modifient des données exigent l'en-tête `X-Admin: 1`
//!   (un site tiers ne peut pas l'envoyer sans preflight CORS, qu'on n'autorise pas).

use crate::{content::Content, random_hex, render, AppState};
use axum::{
    extract::{DefaultBodyLimit, Multipart, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Redirect, Response},
    routing::{get, post},
    Form, Json, Router,
};
use axum_extra::extract::cookie::{Cookie, CookieJar, SameSite};
use minijinja::context;
use serde::Deserialize;
use std::time::Duration;
use subtle::ConstantTimeEq;

const COOKIE: &str = "admin_session";
const SESSION_TTL: Duration = Duration::from_secs(12 * 3600);
const MAX_UPLOAD: usize = 8 * 1024 * 1024;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(page))
        .route("/login", post(login))
        .route("/logout", post(logout))
        .route("/api/content", get(get_content).put(put_content))
        .route(
            "/api/upload",
            post(upload).layer(DefaultBodyLimit::max(MAX_UPLOAD + 64 * 1024)),
        )
}

fn is_authed(state: &AppState, jar: &CookieJar) -> bool {
    let Some(cookie) = jar.get(COOKIE) else {
        return false;
    };
    let mut sessions = state.sessions.lock().unwrap();
    sessions.retain(|_, created| created.elapsed() < SESSION_TTL);
    sessions.contains_key(cookie.value())
}

fn guard(state: &AppState, jar: &CookieJar, headers: &HeaderMap, mutating: bool) -> Result<(), StatusCode> {
    if state.admin_password.is_none() {
        return Err(StatusCode::NOT_FOUND);
    }
    if !is_authed(state, jar) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    if mutating && headers.get("x-admin").and_then(|v| v.to_str().ok()) != Some("1") {
        return Err(StatusCode::FORBIDDEN);
    }
    Ok(())
}

async fn page(State(state): State<AppState>, jar: CookieJar) -> Response {
    if state.admin_password.is_none() {
        return StatusCode::NOT_FOUND.into_response();
    }
    if is_authed(&state, &jar) {
        render(&state, "admin.html", context! {})
    } else {
        render(&state, "login.html", context! { error => false })
    }
}

#[derive(Deserialize)]
struct LoginForm {
    password: String,
}

async fn login(State(state): State<AppState>, jar: CookieJar, Form(form): Form<LoginForm>) -> Response {
    let Some(expected) = state.admin_password.clone() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let ok: bool = form.password.as_bytes().ct_eq(expected.as_bytes()).into();
    if !ok {
        // Ralentit le brute-force.
        tokio::time::sleep(Duration::from_millis(1200)).await;
        tracing::warn!("échec de connexion admin");
        return (
            StatusCode::UNAUTHORIZED,
            render(&state, "login.html", context! { error => true }),
        )
            .into_response();
    }

    let token = random_hex(32);
    state
        .sessions
        .lock()
        .unwrap()
        .insert(token.clone(), std::time::Instant::now());

    let cookie = Cookie::build((COOKIE, token))
        .path("/admin")
        .http_only(true)
        .same_site(SameSite::Strict)
        .secure(state.cookie_secure);
    (jar.add(cookie), Redirect::to("/admin")).into_response()
}

async fn logout(State(state): State<AppState>, jar: CookieJar) -> Response {
    if let Some(c) = jar.get(COOKIE) {
        state.sessions.lock().unwrap().remove(c.value());
    }
    let jar = jar.remove(Cookie::build(COOKIE).path("/admin"));
    (jar, Redirect::to("/admin")).into_response()
}

async fn get_content(State(state): State<AppState>, jar: CookieJar, headers: HeaderMap) -> Result<Json<Content>, StatusCode> {
    guard(&state, &jar, &headers, false)?;
    Ok(Json(state.content.read().await.clone()))
}

async fn put_content(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    Json(mut new_content): Json<Content>,
) -> Result<Json<Content>, StatusCode> {
    guard(&state, &jar, &headers, true)?;
    new_content.sanitize();
    state.store.save(&new_content).await.map_err(|e| {
        tracing::error!("sauvegarde impossible: {e}");
        StatusCode::INTERNAL_SERVER_ERROR
    })?;
    *state.content.write().await = new_content.clone();
    tracing::info!("contenu mis à jour depuis l'admin");
    Ok(Json(new_content))
}

/// Détecte le format réel à partir des premiers octets (le SVG est refusé : risque XSS).
fn sniff_image(data: &[u8]) -> Option<&'static str> {
    if data.starts_with(&[0x89, b'P', b'N', b'G']) {
        Some("png")
    } else if data.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpg")
    } else if data.starts_with(b"GIF8") {
        Some("gif")
    } else if data.len() > 12 && &data[0..4] == b"RIFF" && &data[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
}

async fn upload(
    State(state): State<AppState>,
    jar: CookieJar,
    headers: HeaderMap,
    mut multipart: Multipart,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    guard(&state, &jar, &headers, true).map_err(|s| (s, String::new()))?;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?
    {
        if field.name() != Some("file") {
            continue;
        }
        let data = field
            .bytes()
            .await
            .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
        if data.len() > MAX_UPLOAD {
            return Err((StatusCode::PAYLOAD_TOO_LARGE, "Image trop lourde (8 Mo max)".into()));
        }
        let ext = sniff_image(&data).ok_or((
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Formats acceptés : PNG, JPG, WEBP, GIF".to_string(),
        ))?;
        let name = format!("{}.{}", random_hex(12), ext);
        tokio::fs::write(state.uploads_dir.join(&name), &data)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        return Ok(Json(serde_json::json!({ "url": format!("/uploads/{name}") })));
    }
    Err((StatusCode::BAD_REQUEST, "Champ `file` manquant".into()))
}
