// Back-office du portfolio : édition du profil, des projets, des compétences
// et import depuis GitHub. Tout le texte saisi est inséré via textContent / value
// (jamais innerHTML) pour éviter toute injection.
(() => {
  "use strict";

  let data = null;
  let dirty = false;
  const openProjects = new Set();

  const $ = (sel, root = document) => root.querySelector(sel);
  const saveBtn = $("#save");
  const statusEl = $("#status");

  // ─── utilitaires DOM ───
  function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k in el && k !== "list") el[k] = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  let uid = 0;
  const nextId = () => `f${++uid}`;

  function setStatus(msg, kind = "") {
    statusEl.textContent = msg;
    statusEl.className = `status ${kind}`;
  }

  function markDirty() {
    dirty = true;
    saveBtn.disabled = false;
    setStatus("Modifications non enregistrées", "warn");
  }

  window.addEventListener("beforeunload", (e) => {
    if (dirty) { e.preventDefault(); e.returnValue = ""; }
  });

  // ─── champs ───
  function textField(label, obj, key, opts = {}) {
    const id = nextId();
    const input = opts.multiline
      ? h("textarea", { id, rows: opts.rows || 4, placeholder: opts.placeholder || "" })
      : h("input", { id, type: opts.type || "text", placeholder: opts.placeholder || "" });
    input.value = obj[key] ?? "";
    input.addEventListener("input", () => {
      obj[key] = input.value;
      markDirty();
      if (opts.onInput) opts.onInput(input.value);
    });
    return h("div", { class: "field" },
      h("label", { htmlFor: id }, label),
      input,
      opts.hint ? h("p", { class: "hint" }, opts.hint) : null);
  }

  function listField(label, obj, key, hint) {
    const id = nextId();
    const input = h("input", { id, type: "text", placeholder: "Séparés par des virgules" });
    input.value = (obj[key] || []).join(", ");
    input.addEventListener("input", () => {
      obj[key] = input.value.split(",").map((s) => s.trim()).filter(Boolean);
      markDirty();
    });
    return h("div", { class: "field" }, h("label", { htmlFor: id }, label), input,
      hint ? h("p", { class: "hint" }, hint) : null);
  }

  function checkField(label, obj, key, onChange) {
    const id = nextId();
    const input = h("input", { id, type: "checkbox" });
    input.checked = !!obj[key];
    input.addEventListener("change", () => {
      obj[key] = input.checked;
      markDirty();
      if (onChange) onChange();
    });
    return h("div", { class: "field field-check" }, input, h("label", { htmlFor: id }, label));
  }

  function imageField(label, obj, key) {
    const id = nextId();
    const preview = h("div", { class: "img-preview" });
    const urlInput = h("input", { id, type: "text", placeholder: "/uploads/… ou https://…" });
    urlInput.value = obj[key] || "";

    const refresh = () => {
      preview.replaceChildren(
        obj[key] ? h("img", { src: obj[key], alt: "" }) : h("span", { class: "muted" }, "Aucune image")
      );
    };
    urlInput.addEventListener("change", () => {
      obj[key] = urlInput.value.trim() || null;
      markDirty();
      refresh();
    });

    const fileInput = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif", hidden: true });
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files[0];
      if (!file) return;
      setStatus("Envoi de l'image…");
      try {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/admin/api/upload", { method: "POST", headers: { "X-Admin": "1" }, body: fd });
        if (res.status === 401) return location.reload();
        if (!res.ok) throw new Error((await res.text()) || `Erreur ${res.status}`);
        const { url } = await res.json();
        obj[key] = url;
        urlInput.value = url;
        markDirty();
        refresh();
      } catch (err) {
        setStatus(`Échec de l'envoi : ${err.message}`, "error");
      } finally {
        fileInput.value = "";
      }
    });

    refresh();
    return h("div", { class: "field" },
      h("label", { htmlFor: id }, label),
      h("div", { class: "img-field" },
        preview,
        h("div", { class: "img-controls" },
          urlInput,
          h("div", { class: "row" },
            h("button", { type: "button", class: "btn btn-ghost btn-sm", onclick: () => fileInput.click() }, "Téléverser une image"),
            h("button", { type: "button", class: "btn btn-ghost btn-sm", onclick: () => { obj[key] = null; urlInput.value = ""; markDirty(); refresh(); } }, "Retirer")),
          fileInput)));
  }

  // ─── onglet Profil ───
  function renderProfile() {
    const p = data.profile;
    $("#tab-profile").replaceChildren(
      h("h2", {}, "Profil"),
      h("div", { class: "cols" },
        h("div", {},
          textField("Nom", p, "name"),
          textField("Titre", p, "title"),
          textField("École", p, "school"),
          textField("Ville", p, "location"),
          textField("Accroche", p, "tagline"),
          textField("À propos", p, "about", { multiline: true, rows: 10, hint: "Laisse une ligne vide entre deux paragraphes." })),
        h("div", {},
          imageField("Portrait", p, "avatar"),
          textField("E-mail", p, "email", { type: "email" }),
          textField("GitHub", p, "github", { placeholder: "https://github.com/…" }),
          textField("LinkedIn", p, "linkedin", { placeholder: "https://www.linkedin.com/in/…" })))
    );
  }

  // ─── onglet Projets ───
  function newProject(fields = {}) {
    return {
      id: `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      title: "Nouveau projet", summary: "", description: "", tags: [], image: null,
      repo_url: "", demo_url: "", year: String(new Date().getFullYear()), featured: false,
      ...fields,
    };
  }

  function moveProject(i, delta) {
    const j = i + delta;
    if (j < 0 || j >= data.projects.length) return;
    [data.projects[i], data.projects[j]] = [data.projects[j], data.projects[i]];
    markDirty();
    renderProjects();
  }

  function renderProjects() {
    const list = h("div", { class: "project-list" });
    data.projects.forEach((proj, i) => {
      const titleSpan = h("span", { class: "proj-title" }, proj.title || "Sans titre");
      const details = h("details", { class: "proj", open: openProjects.has(proj.id) });
      details.addEventListener("toggle", () => {
        details.open ? openProjects.add(proj.id) : openProjects.delete(proj.id);
      });
      const stop = (fn) => (e) => { e.preventDefault(); e.stopPropagation(); fn(); };

      details.append(
        h("summary", {},
          titleSpan,
          proj.featured ? h("span", { class: "pill" }, "Mis en avant") : null,
          h("span", { class: "proj-actions" },
            h("button", { type: "button", class: "icon-btn", title: "Monter", "aria-label": "Monter", disabled: i === 0, onclick: stop(() => moveProject(i, -1)) }, "↑"),
            h("button", { type: "button", class: "icon-btn", title: "Descendre", "aria-label": "Descendre", disabled: i === data.projects.length - 1, onclick: stop(() => moveProject(i, 1)) }, "↓"),
            h("button", { type: "button", class: "icon-btn danger", title: "Supprimer", "aria-label": "Supprimer",
              onclick: stop(() => {
                if (!confirm(`Supprimer « ${proj.title} » ?`)) return;
                data.projects.splice(i, 1);
                markDirty();
                renderProjects();
              }) }, "✕"))),
        h("div", { class: "proj-body cols" },
          h("div", {},
            textField("Titre", proj, "title", { onInput: (v) => (titleSpan.textContent = v || "Sans titre") }),
            textField("Résumé (une phrase)", proj, "summary", { multiline: true, rows: 2 }),
            textField("Description", proj, "description", { multiline: true, rows: 5 }),
            listField("Technologies", proj, "tags"),
            h("div", { class: "row" },
              textField("Année", proj, "year"),
              checkField("Mettre en avant", proj, "featured", renderProjects))),
          h("div", {},
            h("p", {}, h("a", { class: "view-link", href: `/projets/${encodeURIComponent(proj.id)}`, target: "_blank", rel: "noopener" }, "Voir la page du projet ↗")),
            imageField("Image", proj, "image"),
            textField("Lien du code", proj, "repo_url", { placeholder: "https://github.com/…" }),
            textField("Lien de démo", proj, "demo_url", { placeholder: "https://…" })))
      );
      list.append(details);
    });

    $("#tab-projects").replaceChildren(
      h("div", { class: "panel-head" },
        h("h2", {}, `Projets (${data.projects.length})`),
        h("button", { type: "button", class: "btn btn-blood", onclick: () => {
          const p = newProject();
          data.projects.unshift(p);
          openProjects.add(p.id);
          markDirty();
          renderProjects();
        } }, "+ Nouveau projet")),
      h("p", { class: "hint" }, "L'ordre ici est l'ordre d'affichage. Les projets mis en avant passent en premier et prennent deux colonnes."),
      data.projects.length ? list : h("p", { class: "muted" }, "Aucun projet. Crée-en un ou importe-les depuis GitHub.")
    );
  }

  // ─── onglet Compétences ───
  function renderSkills() {
    const list = h("div", { class: "skill-list" });
    data.skills.forEach((g, i) => {
      list.append(h("div", { class: "skill-row" },
        textField("Catégorie", g, "name"),
        listField("Éléments", g, "items"),
        h("button", { type: "button", class: "icon-btn danger", "aria-label": "Supprimer la catégorie", title: "Supprimer",
          onclick: () => { data.skills.splice(i, 1); markDirty(); renderSkills(); } }, "✕")));
    });
    $("#tab-skills").replaceChildren(
      h("div", { class: "panel-head" },
        h("h2", {}, "Compétences"),
        h("button", { type: "button", class: "btn btn-blood", onclick: () => {
          data.skills.push({ name: "Nouvelle catégorie", items: [] });
          markDirty();
          renderSkills();
        } }, "+ Catégorie")),
      list);
  }

  // ─── onglet Import GitHub ───
  const prettify = (name) => {
    const s = name.replace(/[-_]+/g, " ").trim();
    return s.charAt(0).toUpperCase() + s.slice(1);
  };

  function renderGithub() {
    const panel = $("#tab-github");
    const guess = (data.profile.github || "").match(/github\.com\/([^/?#]+)/i);
    const userInput = h("input", { id: "gh-user", type: "text", value: guess ? guess[1] : "" });
    const results = h("div", { class: "gh-results" });

    async function load() {
      const user = userInput.value.trim();
      if (!user) return;
      results.replaceChildren(h("p", { class: "muted" }, "Chargement…"));
      try {
        const res = await fetch(`https://api.github.com/users/${encodeURIComponent(user)}/repos?per_page=100&sort=updated`);
        if (!res.ok) throw new Error(res.status === 404 ? "Utilisateur introuvable" : `GitHub a répondu ${res.status}`);
        const repos = (await res.json()).filter((r) => !r.fork);
        showRepos(repos);
      } catch (err) {
        results.replaceChildren(h("p", { class: "error" }, err.message));
      }
    }

    function showRepos(repos) {
      const known = new Set(data.projects.map((p) => (p.repo_url || "").toLowerCase().replace(/\/$/, "")));
      const checks = [];
      const rows = repos.map((r) => {
        const already = known.has(r.html_url.toLowerCase());
        const cb = h("input", { type: "checkbox", disabled: already, id: nextId() });
        checks.push([cb, r]);
        return h("label", { class: `gh-repo${already ? " is-known" : ""}`, htmlFor: cb.id },
          cb,
          h("span", { class: "gh-name" }, r.name),
          h("span", { class: "gh-lang" }, r.language || "—"),
          h("span", { class: "gh-desc" }, r.description || ""),
          h("span", { class: "gh-date" }, already ? "déjà ajouté" : (r.pushed_at || "").slice(0, 10)));
      });

      const addBtn = h("button", { type: "button", class: "btn btn-blood", onclick: async () => {
        const picked = checks.filter(([cb]) => cb.checked).map(([, r]) => r);
        if (!picked.length) return;
        addBtn.disabled = true;
        setStatus(`Import de ${picked.length} dépôt(s)…`);
        for (const r of picked) {
          let tags = r.language ? [r.language] : [];
          try {
            const langs = await (await fetch(r.languages_url)).json();
            const top = Object.entries(langs).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => k);
            if (top.length) tags = top;
          } catch { /* on garde le langage principal */ }
          const ids = new Set(data.projects.map((p) => p.id));
          let slug = r.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "projet";
          for (let n = 2; ids.has(slug); n++) slug = `${slug.replace(/-\d+$/, "")}-${n}`;
          data.projects.push(newProject({
            id: slug,
            title: prettify(r.name),
            summary: r.description || "",
            tags,
            repo_url: r.html_url,
            demo_url: r.homepage || "",
            year: (r.created_at || "").slice(0, 4),
          }));
        }
        markDirty();
        renderProjects();
        selectTab("projects");
        setStatus(`${picked.length} projet(s) ajouté(s) — pense à enregistrer`, "warn");
      } }, "Ajouter la sélection");

      results.replaceChildren(
        repos.length ? h("div", { class: "gh-list" }, rows) : h("p", { class: "muted" }, "Aucun dépôt public."),
        repos.length ? h("div", { class: "row" }, addBtn) : null);
    }

    panel.replaceChildren(
      h("h2", {}, "Importer depuis GitHub"),
      h("p", { class: "hint" }, "Charge tes dépôts publics, coche ceux à ajouter. Ils arrivent dans Projets, où tu peux les retoucher (texte, image) avant d'enregistrer."),
      h("form", { class: "row gh-form", onsubmit: (e) => { e.preventDefault(); load(); } },
        h("div", { class: "field" }, h("label", { htmlFor: "gh-user" }, "Utilisateur GitHub"), userInput),
        h("button", { type: "submit", class: "btn btn-ghost" }, "Charger les dépôts")),
      results);
  }

  // ─── onglets ───
  function selectTab(name) {
    document.querySelectorAll("[role=tab]").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.tab === name)));
    document.querySelectorAll("[role=tabpanel]").forEach((p) => (p.hidden = p.id !== `tab-${name}`));
  }
  document.querySelectorAll("[role=tab]").forEach((t) => t.addEventListener("click", () => selectTab(t.dataset.tab)));

  function renderAll() {
    renderProfile();
    renderProjects();
    renderSkills();
    renderGithub();
  }

  // ─── chargement / sauvegarde ───
  async function save() {
    saveBtn.disabled = true;
    setStatus("Enregistrement…");
    try {
      const res = await fetch("/admin/api/content", {
        method: "PUT",
        headers: { "Content-Type": "application/json", "X-Admin": "1" },
        body: JSON.stringify(data),
      });
      if (res.status === 401) { dirty = false; return location.reload(); }
      if (!res.ok) throw new Error(`Erreur ${res.status}`);
      data = await res.json();
      dirty = false;
      renderAll();
      setStatus("Enregistré ✓", "ok");
    } catch (err) {
      saveBtn.disabled = false;
      setStatus(`Échec : ${err.message}`, "error");
    }
  }
  saveBtn.addEventListener("click", save);
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); if (dirty) save(); }
  });

  (async () => {
    const res = await fetch("/admin/api/content");
    if (res.status === 401) return location.reload();
    data = await res.json();
    data.projects ||= [];
    data.skills ||= [];
    renderAll();
    setStatus("Prêt");
  })();
})();
