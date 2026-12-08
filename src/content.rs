//! Modèle de contenu du portfolio + persistance dans `data/content.json`.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Content {
    pub profile: Profile,
    pub projects: Vec<Project>,
    pub skills: Vec<SkillGroup>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Profile {
    pub name: String,
    pub title: String,
    pub school: String,
    pub location: String,
    pub tagline: String,
    /// Paragraphes séparés par une ligne vide.
    pub about: String,
    pub avatar: Option<String>,
    pub email: String,
    pub github: String,
    pub linkedin: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Project {
    pub id: String,
    pub title: String,
    pub summary: String,
    pub description: String,
    pub tags: Vec<String>,
    pub image: Option<String>,
    pub repo_url: String,
    pub demo_url: String,
    pub year: String,
    pub featured: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct SkillGroup {
    pub name: String,
    pub items: Vec<String>,
}

/// N'accepte que des liens sûrs (pas de `javascript:` ni `data:` dans un href/src).
fn safe_url(url: &str) -> String {
    let u = url.trim();
    let lower = u.to_ascii_lowercase();
    let ok = u.is_empty()
        || lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("mailto:")
        || (u.starts_with('/') && !u.starts_with("//"));
    if ok {
        u.to_string()
    } else {
        String::new()
    }
}

fn safe_opt(url: &Option<String>) -> Option<String> {
    url.as_deref().map(safe_url).filter(|s| !s.is_empty())
}

impl Content {
    /// Nettoie les URLs et complète les identifiants manquants avant sauvegarde.
    pub fn sanitize(&mut self) {
        let p = &mut self.profile;
        p.avatar = safe_opt(&p.avatar);
        p.github = safe_url(&p.github);
        p.linkedin = safe_url(&p.linkedin);
        p.email = p.email.trim().to_string();

        for (i, proj) in self.projects.iter_mut().enumerate() {
            proj.image = safe_opt(&proj.image);
            proj.repo_url = safe_url(&proj.repo_url);
            proj.demo_url = safe_url(&proj.demo_url);
            proj.tags = proj
                .tags
                .iter()
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
                .collect();
            if proj.id.trim().is_empty() {
                proj.id = format!("p{}-{}", i, crate::random_hex(4));
            }
        }
        for g in self.skills.iter_mut() {
            g.items = g
                .items
                .iter()
                .map(|t| t.trim().to_string())
                .filter(|t| !t.is_empty())
                .collect();
        }
    }
}

pub struct Store {
    path: PathBuf,
}

impl Store {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            path: data_dir.join("content.json"),
        }
    }

    pub async fn load(&self) -> Content {
        match tokio::fs::read_to_string(&self.path).await {
            Ok(raw) => serde_json::from_str(&raw).unwrap_or_else(|e| {
                tracing::error!("content.json invalide ({e}), contenu vide utilisé");
                Content::default()
            }),
            Err(_) => {
                tracing::warn!("{} introuvable, création d'un contenu vide", self.path.display());
                let c = Content::default();
                let _ = self.save(&c).await;
                c
            }
        }
    }

    /// Écriture atomique : fichier temporaire puis renommage.
    pub async fn save(&self, content: &Content) -> std::io::Result<()> {
        let json = serde_json::to_string_pretty(content)?;
        let tmp = self.path.with_extension("json.tmp");
        tokio::fs::write(&tmp, json).await?;
        tokio::fs::rename(&tmp, &self.path).await
    }
}
