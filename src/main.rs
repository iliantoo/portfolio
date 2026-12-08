mod admin;
mod content;
mod launcher;

use axum::{
    extract::{Path, State},
    http::{header, StatusCode},
    response::{Html, IntoResponse, Response},
    routing::get,
    Json, Router,
};
use launcher::Launcher;
use content::{Content, Project, Store};
use minijinja::{context, Environment};
use rand::RngCore;
use std::{
    collections::HashMap,
    net::SocketAddr,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Instant,
};
use tokio::sync::RwLock;
use tower_http::services::ServeDir;

#[derive(Clone)]
pub struct AppState {
    pub content: Arc<RwLock<Content>>,
    pub store: Arc<Store>,
    pub templates: Arc<Environment<'static>>,
    /// token de session -> date de création
    pub sessions: Arc<Mutex<HashMap<String, Instant>>>,
    pub admin_password: Option<Arc<String>>,
    pub uploads_dir: PathBuf,
    pub cookie_secure: bool,
    pub launcher: Arc<Launcher>,
}

pub fn random_hex(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut buf);
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

fn build_templates() -> Environment<'static> {
    let mut env = Environment::new();
    env.set_loader(minijinja::path_loader("templates"));
    // Découpe un texte en paragraphes (séparés par une ligne vide).
    env.add_filter("paragraphs", |s: String| -> Vec<String> {
        s.replace("\r\n", "\n")
            .split("\n\n")
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty())
            .collect()
    });
    // Initiales pour les visuels de remplacement.
    env.add_filter("initials", |s: String| -> String {
        s.split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty())
            .take(2)
            .filter_map(|w| w.chars().next())
            .flat_map(|c| c.to_uppercase())
            .collect()
    });
    // Liste de mots (pour découper le nom sur plusieurs lignes).
    env.add_filter("words", |s: String| -> Vec<String> {
        s.split_whitespace().map(str::to_string).collect()
    });
    // 1 -> "01"
    env.add_filter("pad2", |n: i64| -> String { format!("{n:02}") });
    env
}

pub fn render(state: &AppState, name: &str, ctx: minijinja::Value) -> Response {
    // En dev (cargo run), on relit les templates à chaque requête : les changements
    // apparaissent sans redémarrer. En release, ils sont gardés en cache.
    let fresh;
    let env: &Environment<'static> = if cfg!(debug_assertions) {
        fresh = build_templates();
        &fresh
    } else {
        &state.templates
    };
    match env
        .get_template(name)
        .and_then(|t| t.render(ctx))
    {
        Ok(html) => Html(html).into_response(),
        Err(e) => {
            tracing::error!("erreur de template {name}: {e:#}");
            (StatusCode::INTERNAL_SERVER_ERROR, "Erreur de rendu").into_response()
        }
    }
}

/// Ordre d'affichage : projets mis en avant d'abord, ordre de l'admin conservé sinon.
fn ordered_projects(c: &Content) -> Vec<Project> {
    let mut projects = c.projects.clone();
    projects.sort_by_key(|p| !p.featured);
    projects
}

async fn not_found(state: &AppState) -> Response {
    let c = state.content.read().await;
    let page = render(state, "404.html", context! { profile => &c.profile, year => 2026 });
    (StatusCode::NOT_FOUND, page).into_response()
}

async fn fallback(State(state): State<AppState>) -> Response {
    not_found(&state).await
}

async fn project_page(State(state): State<AppState>, Path(id): Path<String>) -> Response {
    let c = state.content.read().await;
    let projects = ordered_projects(&c);
    let Some(i) = projects.iter().position(|p| p.id == id) else {
        drop(c);
        return not_found(&state).await;
    };
    let prev = i.checked_sub(1).and_then(|j| projects.get(j));
    let next = projects.get(i + 1);
    render(
        &state,
        "project.html",
        context! {
            profile => &c.profile,
            project => &projects[i],
            prev => prev,
            next => next,
            position => i + 1,
            total => projects.len(),
            launchable => state.launcher.has(&id),
            year => 2026,
        },
    )
}

/// Écran de lancement d'un projet jouable.
async fn play_page(State(state): State<AppState>, Path(id): Path<String>) -> Response {
    let c = state.content.read().await;
    if !state.launcher.has(&id) {
        drop(c);
        return not_found(&state).await;
    }
    let project = c.projects.iter().find(|p| p.id == id).cloned().unwrap_or_else(|| Project {
        id: id.clone(),
        title: id.clone(),
        ..Default::default()
    });
    render(
        &state,
        "play.html",
        context! { profile => &c.profile, project => project, year => 2026 },
    )
}

async fn launch_status(State(state): State<AppState>, Path(id): Path<String>) -> Response {
    match state.launcher.status(&id).await {
        Some(s) => Json(s).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn launch_start(State(state): State<AppState>, Path(id): Path<String>) -> Response {
    match state.launcher.start(&id).await {
        Some(s) => Json(s).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn index(State(state): State<AppState>) -> Response {
    let c = state.content.read().await;
    let projects = ordered_projects(&c);
    render(
        &state,
        "index.html",
        context! {
            profile => &c.profile,
            projects => projects,
            skills => &c.skills,
            launchable => state.launcher.ids(),
            year => 2026,
        },
    )
}

async fn robots() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
        "User-agent: *\nDisallow: /admin\n",
    )
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "portfolio=info,tower_http=warn".into()),
        )
        .init();

    let data_dir = PathBuf::from(std::env::var("DATA_DIR").unwrap_or_else(|_| "data".into()));
    let uploads_dir = data_dir.join("uploads");
    tokio::fs::create_dir_all(&uploads_dir)
        .await
        .expect("impossible de créer le dossier uploads");

    let store = Store::new(&data_dir);
    let content = store.load().await;

    let admin_password = std::env::var("ADMIN_PASSWORD")
        .ok()
        .filter(|p| !p.is_empty())
        .map(Arc::new);
    match &admin_password {
        Some(p) if p.len() < 12 => {
            tracing::warn!("ADMIN_PASSWORD fait moins de 12 caractères : choisis-en un plus long")
        }
        None => tracing::warn!("ADMIN_PASSWORD non défini : l'interface /admin est désactivée"),
        _ => {}
    }

    let launchers_file = PathBuf::from(
        std::env::var("LAUNCHERS_FILE").unwrap_or_else(|_| "launchers.json".into()),
    );
    let launcher = Arc::new(Launcher::load(&launchers_file, PathBuf::from("target/launch-bin")));

    let state = AppState {
        content: Arc::new(RwLock::new(content)),
        store: Arc::new(store),
        templates: Arc::new(build_templates()),
        sessions: Arc::new(Mutex::new(HashMap::new())),
        admin_password,
        uploads_dir: uploads_dir.clone(),
        cookie_secure: std::env::var("COOKIE_SECURE").map(|v| v == "1").unwrap_or(false),
        launcher: Arc::clone(&launcher),
    };

    let app = Router::new()
        .route("/", get(index))
        .route("/projets/:id", get(project_page))
        .route("/jouer/:id", get(play_page))
        .route("/api/lancer/:id", get(launch_status).post(launch_start))
        .route("/robots.txt", get(robots))
        .nest("/admin", admin::router())
        .nest_service("/static", ServeDir::new("static"))
        .nest_service("/uploads", ServeDir::new(&uploads_dir))
        .fallback(fallback)
        .layer(tower_http::trace::TraceLayer::new_for_http())
        .with_state(state);

    let host = std::env::var("HOST").unwrap_or_else(|_| "127.0.0.1".into());
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(3000);
    let addr: SocketAddr = format!("{host}:{port}").parse().expect("HOST/PORT invalides");
    tracing::info!("Portfolio en ligne sur http://{addr}");

    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .unwrap();
    // Ferme les projets lancés depuis le site.
    launcher.stop_all().await;
}
