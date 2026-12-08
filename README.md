# Portfolio — Ilian TOUAZI

Portfolio à l'interface inspirée des menus de *Persona 3 Reload* (eau bleu nuit, gros titres italiques penchés, navigation au clavier ↑↓ / Entrée / Échap) servi par un serveur **Rust** (Axum + MiniJinja), avec un back-office caché sur `/admin`.

Les projets terminés se **lancent depuis le site** : un clic sur un projet marqué « ▶ JOUABLE » compile et démarre son serveur, puis l'affiche dans la page.

## Lancer en local

```bash
# 1. Installer Rust (une seule fois)
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
sudo apt install build-essential   # si `cc` est absent (WSL/Ubuntu)

# 2. Lancer
cp .env.example .env               # puis change ADMIN_PASSWORD
set -a; source .env; set +a
cargo run
```

- Site : http://127.0.0.1:3000
- Page d'un projet : http://127.0.0.1:3000/projets/<id>
- Lancer un projet : http://127.0.0.1:3000/jouer/<id>
- Admin : http://127.0.0.1:3000/admin

Sans `ADMIN_PASSWORD`, la route `/admin` renvoie une 404 : le back-office est éteint.

## Projets jouables (`launchers.json`)

Chaque entrée associe l'identifiant d'un projet (le même que dans `data/content.json`) à la façon de le démarrer :

```json
"puissance-4": {
  "dir": "~/Power_4",
  "build": ["go", "build", "-o", "{bin}", "server.go"],
  "run": ["{bin}"],
  "port": 8080
}
```

| Champ | Rôle |
|---|---|
| `dir` | dossier du projet (`~/` accepté) |
| `build` | compilation, lancée avant `run` ; `{bin}` = binaire produit dans `target/launch-bin/` |
| `run` | commande qui démarre le serveur du projet |
| `port` | port d'écoute du projet (un port différent par projet) |
| `env`, `path` | variables d'environnement, page à ouvrir (`/` par défaut) |

Au clic, le portfolio compile et démarre le projet (une seule instance à la fois), attend que le port réponde, puis l'affiche dans un cadre avec un bouton « Nouvel onglet ». Si le projet tourne déjà sur ce port, il est affiché directement. `Ctrl+C` sur le portfolio arrête aussi les projets qu'il a lancés.

Seules les commandes écrites dans ce fichier peuvent être exécutées : il n'est modifiable ni depuis l'admin ni par un visiteur. Go doit être installé (`go version`).

Le projet est ouvert sur `http://<même hôte>:<port>` : en production derrière HTTPS, il faudra un reverse proxy (un sous-domaine par projet) au lieu d'un port nu.

## Back-office (`/admin`)

| Onglet | Rôle |
|---|---|
| Profil | nom, titre, école, accroche, texte « à propos », portrait, liens |
| Projets | ajout, édition, ordre, mise en avant, image (téléversement), liens code et démo |
| Compétences | catégories et listes |
| Import GitHub | charge les dépôts publics d'un compte, tu coches ceux à transformer en projets |

Chaque projet a sa page `/projets/<id>` (lien « Voir la page du projet » dans l'admin). Les projets importés depuis GitHub prennent le nom du dépôt comme identifiant.

Rien n'est publié avant d'avoir cliqué sur **Enregistrer** (ou `Ctrl+S`).

## Où sont les données

- `data/content.json` : tout le texte (modifiable à la main aussi)
- `data/uploads/` : les images téléversées (PNG, JPG, WEBP, GIF ; 8 Mo max ; le SVG est refusé)

## Sécurité

- Mot de passe comparé en temps constant, avec 1,2 s de délai après chaque échec.
- Session dans un cookie `HttpOnly` + `SameSite=Strict`, valable 12 h, gardée en mémoire (un redémarrage déconnecte).
- Les requêtes qui modifient des données exigent l'en-tête `X-Admin: 1` (protection CSRF).
- Les URLs saisies sont filtrées (`http(s)://`, `mailto:` ou chemin local uniquement).
- En production derrière HTTPS : `COOKIE_SECURE=1`.

## Structure

```
src/main.rs        serveur, routes publiques, templates
src/admin.rs       authentification et API de l'admin
src/content.rs     modèle de données et sauvegarde JSON
src/launcher.rs    lancement des projets jouables
launchers.json     projets lançables depuis le site
templates/         base.html (gabarit), index.html (menu + écrans), project.html, play.html, 404.html, login.html, admin.html
static/css, js/    style du site et logique de l'admin
data/              contenu et images
```

## Build de production

```bash
cargo build --release
./target/release/portfolio     # à lancer depuis la racine du projet (templates/ et static/ y sont lus)
```
# portfolio
