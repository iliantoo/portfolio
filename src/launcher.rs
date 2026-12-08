//! Lancement des projets jouables depuis le site.
//!
//! La liste des projets lançables vient de `launchers.json` (à la racine), jamais de
//! l'admin ni d'un visiteur : seules les commandes écrites dans ce fichier peuvent
//! être exécutées. Chaque projet tourne sur son propre port ; une seule instance
//! par projet.

use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Stdio,
    sync::Arc,
    time::Duration,
};
use tokio::{net::TcpStream, process::Child, process::Command, sync::Mutex};

#[derive(Debug, Clone, Deserialize)]
pub struct LaunchSpec {
    /// Dossier du projet (`~/` accepté).
    pub dir: String,
    /// Commande de compilation, lancée avant `run`. `{bin}` = chemin du binaire produit.
    #[serde(default)]
    pub build: Vec<String>,
    /// Commande qui démarre le serveur du projet.
    pub run: Vec<String>,
    /// Port sur lequel le projet écoute.
    pub port: u16,
    /// Chemin à ouvrir une fois le projet prêt.
    #[serde(default = "default_path")]
    pub path: String,
    #[serde(default)]
    pub env: HashMap<String, String>,
}

fn default_path() -> String {
    "/".into()
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "state", content = "message", rename_all = "lowercase")]
pub enum Status {
    Idle,
    Building,
    Starting,
    Ready,
    Failed(String),
}

#[derive(Serialize)]
pub struct StatusReply {
    #[serde(flatten)]
    pub status: Status,
    pub port: u16,
    pub path: String,
}

struct Proc {
    status: Status,
    child: Option<Child>,
}

pub struct Launcher {
    specs: HashMap<String, LaunchSpec>,
    bin_dir: PathBuf,
    procs: Mutex<HashMap<String, Proc>>,
}

fn expand_home(p: &str) -> PathBuf {
    match (p.strip_prefix("~/"), std::env::var_os("HOME")) {
        (Some(rest), Some(home)) => Path::new(&home).join(rest),
        _ => PathBuf::from(p),
    }
}

async fn port_open(port: u16) -> bool {
    matches!(
        tokio::time::timeout(Duration::from_millis(400), TcpStream::connect(("127.0.0.1", port))).await,
        Ok(Ok(_))
    )
}

impl Launcher {
    pub fn load(file: &Path, bin_dir: PathBuf) -> Self {
        let specs: HashMap<String, LaunchSpec> = match std::fs::read_to_string(file) {
            Ok(s) => serde_json::from_str(&s).unwrap_or_else(|e| {
                tracing::error!("{} illisible : {e}", file.display());
                HashMap::new()
            }),
            Err(_) => HashMap::new(),
        };
        for (id, s) in &specs {
            tracing::info!("projet lançable : {id} (port {})", s.port);
        }
        Self { specs, bin_dir, procs: Mutex::new(HashMap::new()) }
    }

    pub fn ids(&self) -> Vec<String> {
        self.specs.keys().cloned().collect()
    }

    pub fn has(&self, id: &str) -> bool {
        self.specs.contains_key(id)
    }

    fn reply(&self, id: &str, status: Status) -> StatusReply {
        let s = &self.specs[id];
        StatusReply { status, port: s.port, path: s.path.clone() }
    }

    /// État courant ; vérifie au passage que le processus tourne encore.
    pub async fn status(&self, id: &str) -> Option<StatusReply> {
        let spec = self.specs.get(id)?;
        let mut procs = self.procs.lock().await;
        let status = match procs.get_mut(id) {
            Some(p) => {
                if let Some(child) = p.child.as_mut() {
                    if let Ok(Some(code)) = child.try_wait() {
                        p.child = None;
                        if p.status == Status::Ready {
                            p.status = Status::Idle;
                        } else if !matches!(p.status, Status::Failed(_)) {
                            p.status = Status::Failed(format!("le projet s'est arrêté ({code})"));
                        }
                    }
                }
                p.status.clone()
            }
            None if port_open(spec.port).await => Status::Ready,
            None => Status::Idle,
        };
        Some(self.reply(id, status))
    }

    /// Démarre le projet s'il ne tourne pas déjà.
    pub async fn start(self: &Arc<Self>, id: &str) -> Option<StatusReply> {
        let spec = self.specs.get(id)?.clone();
        let current = self.status(id).await?;
        if matches!(current.status, Status::Building | Status::Starting | Status::Ready) {
            return Some(current);
        }
        self.procs
            .lock()
            .await
            .insert(id.to_string(), Proc { status: Status::Building, child: None });

        let me = Arc::clone(self);
        let id_owned = id.to_string();
        tokio::spawn(async move {
            if let Err(msg) = me.run(&id_owned, &spec).await {
                tracing::warn!("lancement de {id_owned} échoué : {msg}");
                if let Some(p) = me.procs.lock().await.get_mut(&id_owned) {
                    p.status = Status::Failed(msg);
                    if let Some(mut c) = p.child.take() {
                        let _ = c.start_kill();
                    }
                }
            }
        });
        Some(self.reply(id, Status::Building))
    }

    async fn run(&self, id: &str, spec: &LaunchSpec) -> Result<(), String> {
        let dir = expand_home(&spec.dir);
        if !dir.is_dir() {
            return Err(format!("dossier introuvable : {}", dir.display()));
        }
        let bin = self.bin_dir.join(id);
        let fill = |args: &[String]| -> Vec<String> {
            args.iter().map(|a| a.replace("{bin}", &bin.to_string_lossy())).collect()
        };

        if !spec.build.is_empty() {
            tokio::fs::create_dir_all(&self.bin_dir).await.map_err(|e| e.to_string())?;
            let args = fill(&spec.build);
            let out = Command::new(&args[0])
                .args(&args[1..])
                .current_dir(&dir)
                .envs(&spec.env)
                .output()
                .await
                .map_err(|e| format!("impossible de lancer {} : {e}", args[0]))?;
            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr);
                let tail: Vec<&str> = err.lines().rev().take(6).collect();
                return Err(format!(
                    "la compilation a échoué :\n{}",
                    tail.into_iter().rev().collect::<Vec<_>>().join("\n")
                ));
            }
        }

        let args = fill(&spec.run);
        let child = Command::new(&args[0])
            .args(&args[1..])
            .current_dir(&dir)
            .envs(&spec.env)
            .stdin(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| format!("impossible de démarrer {} : {e}", args[0]))?;
        {
            let mut procs = self.procs.lock().await;
            let p = procs.get_mut(id).ok_or("annulé")?;
            p.child = Some(child);
            p.status = Status::Starting;
        }

        // Attend que le port réponde (60 s max).
        for _ in 0..200 {
            if port_open(spec.port).await {
                if let Some(p) = self.procs.lock().await.get_mut(id) {
                    p.status = Status::Ready;
                }
                tracing::info!("{id} prêt sur le port {}", spec.port);
                return Ok(());
            }
            {
                let mut procs = self.procs.lock().await;
                if let Some(Proc { child: Some(c), .. }) = procs.get_mut(id) {
                    if let Ok(Some(code)) = c.try_wait() {
                        return Err(format!(
                            "le projet s'est arrêté au démarrage ({code}). Le port {} est peut-être déjà pris.",
                            spec.port
                        ));
                    }
                }
            }
            tokio::time::sleep(Duration::from_millis(300)).await;
        }
        Err(format!("le port {} ne répond pas après 60 s", spec.port))
    }

    /// Arrête tous les projets lancés (à la fermeture du portfolio).
    pub async fn stop_all(&self) {
        for (_, p) in self.procs.lock().await.iter_mut() {
            if let Some(c) = p.child.as_mut() {
                let _ = c.kill().await;
            }
        }
    }
}
