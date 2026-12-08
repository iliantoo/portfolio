// Portfolio — navigation façon menus de Persona 3 Reload.
(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ─────────── Horloge (date, moment de la journée, lune) ─────────── */
  const DAYS = ["DIM", "LUN", "MAR", "MER", "JEU", "VEN", "SAM"];
  function phaseOf(h) {
    if (h === 0) return "HEURE SOMBRE";
    if (h < 5) return "NUIT";
    if (h < 8) return "TÔT LE MATIN";
    if (h < 11) return "MATIN";
    if (h < 13) return "MIDI";
    if (h < 17) return "APRÈS-MIDI";
    if (h < 19) return "APRÈS LES COURS";
    return "SOIR";
  }
  function tickClock() {
    const d = new Date();
    const md = $(".clock-md");
    if (!md) return;
    md.textContent = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
    const day = $(".clock-day");
    day.textContent = DAYS[d.getDay()];
    day.classList.toggle("weekend", d.getDay() === 0 || d.getDay() === 6);
    $(".clock-phase").textContent = phaseOf(d.getHours());
    // Phase de la lune : 0 = nouvelle, 0.5 = pleine.
    const ref = Date.UTC(2000, 0, 6, 18, 14);
    const f = (((d - ref) / 86400000) % 29.530588 + 29.530588) % 29.530588 / 29.530588;
    $(".clock-moon").style.setProperty("--moon", (16 * (1 - 2 * f)).toFixed(1));
  }
  tickClock();
  setInterval(tickClock, 30000);

  /* ─────────── Transition en volets ─────────── */
  const wipe = $(".wipe");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function cover() {
    if (reduced || !wipe) return;
    wipe.classList.remove("out");
    wipe.classList.add("in");
    await sleep(330);
  }
  function uncover() {
    if (!wipe) return;
    wipe.classList.remove("in");
    wipe.classList.add("out");
    setTimeout(() => wipe.classList.remove("out"), 480);
  }
  // Arrivée sur une page : les volets s'ouvrent.
  if (!reduced && wipe) {
    wipe.classList.add("out");
    setTimeout(() => wipe.classList.remove("out"), 480);
  }
  // Retour arrière depuis le cache du navigateur : ne pas rester couvert.
  addEventListener("pageshow", (e) => { if (e.persisted && wipe) wipe.className = "wipe"; });

  async function leaveTo(href) {
    await cover();
    location.href = href;
  }

  // Les liens internes passent par la transition.
  document.addEventListener("click", (e) => {
    const a = e.target.closest("a[href]");
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.target === "_blank" || a.hasAttribute("download")) return;
    if (a.dataset.go) return; // géré par les écrans
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return;
    if (url.pathname === location.pathname && url.hash) return;
    e.preventDefault();
    leaveTo(url.href);
  });

  /* ─────────── Accueil : écrans ─────────── */
  const screens = new Map($$(".page-home .screen").map((s) => [s.id, s]));
  let current = "menu";
  let busy = false;

  async function go(id, push = true) {
    if (!screens.has(id)) id = "menu";
    if (id === current || busy) return;
    busy = true;
    await cover();
    screens.get(current).classList.remove("is-active");
    const next = screens.get(id);
    next.classList.add("is-active");
    next.scrollTop = 0;
    current = id;
    if (push) history.pushState(null, "", id === "menu" ? location.pathname : `#${id}`);
    if (id === "menu") menuSelect(menuIndex, false);
    if (id === "projets") projectSelect(projIndex, true);
    uncover();
    busy = false;
  }

  if (screens.size) {
    const start = location.hash.slice(1);
    if (screens.has(start) && start !== "menu") {
      screens.get("menu").classList.remove("is-active");
      screens.get(start).classList.add("is-active");
      current = start;
    }
    addEventListener("popstate", () => go(location.hash.slice(1) || "menu", false));
    $$("[data-go]").forEach((a) =>
      a.addEventListener("click", (e) => { e.preventDefault(); go(a.dataset.go); })
    );
  }

  /* Menu principal */
  const rows = $$(".p3-row");
  let menuIndex = 0;
  function menuSelect(i, focus = true) {
    if (!rows.length) return;
    menuIndex = Math.max(0, Math.min(rows.length - 1, i));
    rows.forEach((r, j) => {
      const on = j === menuIndex;
      r.classList.toggle("active", on);
      r.toggleAttribute("aria-current", on);
      r.style.setProperty("--dim", on ? 1 : Math.max(0.5, 1 - Math.abs(j - menuIndex) * 0.2));
    });
    if (focus) rows[menuIndex].focus({ preventScroll: true });
  }
  rows.forEach((r, i) => {
    r.addEventListener("mouseenter", () => { if (!r.classList.contains("active")) menuSelect(i, false); });
    r.addEventListener("focus", () => { if (menuIndex !== i) menuSelect(i, false); });
  });
  menuSelect(0, false);

  /* Projets */
  const bars = $$(".link-bar");
  const dossiers = $$(".dossier");
  let projIndex = 0;
  function projectSelect(i, scroll = true) {
    if (!bars.length) return;
    projIndex = Math.max(0, Math.min(bars.length - 1, i));
    bars.forEach((b, j) => {
      b.classList.toggle("active", j === projIndex);
      b.setAttribute("aria-selected", j === projIndex ? "true" : "false");
    });
    dossiers.forEach((d, j) => d.classList.toggle("active", j === projIndex));
    if (scroll) bars[projIndex].scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
  }
  bars.forEach((b, i) => {
    b.addEventListener("mouseenter", () => { if (projIndex !== i) projectSelect(i, false); });
    b.addEventListener("focus", () => { if (projIndex !== i) projectSelect(i, false); });
  });

  /* Clavier */
  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = (e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    const k = e.key;

    if (screens.size) {
      if (current === "menu") {
        if (k === "ArrowUp" || k === "ArrowDown") {
          e.preventDefault();
          menuSelect(menuIndex + (k === "ArrowUp" ? -1 : 1));
        } else if (k === "Enter" && rows[menuIndex]) {
          e.preventDefault();
          go(rows[menuIndex].dataset.go);
        }
        return;
      }
      if (k === "Escape" || k === "Backspace") { e.preventDefault(); go("menu"); return; }
      if (current === "projets") {
        if (k === "ArrowUp" || k === "ArrowDown") {
          e.preventDefault();
          projectSelect(projIndex + (k === "ArrowUp" ? -1 : 1));
        } else if (k === "Enter" && bars[projIndex] && !e.target.closest(".dossier a")) {
          e.preventDefault();
          leaveTo(bars[projIndex].href);
        }
      }
      return;
    }

    // Autres pages : ÉCHAP pour revenir, flèches pour les dossiers voisins.
    if (k === "Escape") {
      const back = $("[data-esc]");
      if (back) { e.preventDefault(); leaveTo(back.href); }
    } else if (k === "ArrowLeft" || k === "ArrowRight") {
      const link = $(`[data-key="${k}"]`);
      if (link) { e.preventDefault(); leaveTo(link.href); }
    }
  });

  /* ─────────── Lancement d'un projet ─────────── */
  const play = $(".play");
  if (play) {
    const id = play.dataset.id;
    const api = `/api/lancer/${encodeURIComponent(id)}`;
    const loading = $(".loading", play);
    const stateEl = $(".loading-state", play);
    const errEl = $(".loading-error", play);
    const actions = $(".loading-actions", play);
    const player = $(".player", play);
    const frame = $("iframe", play);
    const LABELS = {
      idle: "En attente…",
      building: "Compilation du projet…",
      starting: "Démarrage du serveur…",
      ready: "Prêt !",
    };
    let timer = null;

    const show = (s) => {
      if (s.state === "failed") {
        clearTimeout(timer);
        loading.classList.add("is-error");
        stateEl.textContent = "Le projet n'a pas pu démarrer.";
        errEl.textContent = s.message || "";
        errEl.hidden = !s.message;
        actions.hidden = false;
        return;
      }
      stateEl.textContent = LABELS[s.state] || s.state;
      if (s.state === "ready") {
        clearTimeout(timer);
        const url = `${location.protocol}//${location.hostname}:${s.port}${s.path || "/"}`;
        $("[data-newtab]", play).href = url;
        setTimeout(async () => {
          await cover();
          frame.src = url;
          loading.hidden = true;
          player.hidden = false;
          uncover();
        }, 350);
        return;
      }
      timer = setTimeout(poll, 700);
    };
    const fail = (msg) => show({ state: "failed", message: msg });
    const poll = () =>
      fetch(api, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then(show)
        .catch((e) => fail(e.message));
    const start = () => {
      loading.classList.remove("is-error");
      errEl.hidden = true;
      actions.hidden = true;
      stateEl.textContent = "Connexion…";
      fetch(api, { method: "POST" })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then(show)
        .catch((e) => fail(e.message));
    };
    $("[data-retry]", play).addEventListener("click", start);
    start();
  }
})();
