// Animations du portfolio. Tout est désactivé ou réduit si l'utilisateur
// demande moins de mouvement (prefers-reduced-motion).
(() => {
  "use strict";
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const canHover = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  // ─── barre de progression + nav au scroll ───
  const nav = $(".nav");
  const progress = $(".progress");
  let ticking = false;
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      const max = document.documentElement.scrollHeight - innerHeight;
      progress.style.transform = `scaleX(${max > 0 ? scrollY / max : 0})`;
      nav.classList.toggle("scrolled", scrollY > 30);
      ticking = false;
    });
  };
  onScroll();
  addEventListener("scroll", onScroll, { passive: true });

  // ─── menu mobile ───
  const burger = $(".burger");
  const menu = $("#menu");
  const setMenu = (open) => {
    burger.setAttribute("aria-expanded", String(open));
    burger.setAttribute("aria-label", open ? "Fermer le menu" : "Ouvrir le menu");
    document.body.classList.toggle("menu-open", open);
  };
  burger.addEventListener("click", () => setMenu(burger.getAttribute("aria-expanded") !== "true"));
  menu.addEventListener("click", (e) => { if (e.target.closest("a")) setMenu(false); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") setMenu(false); });
  matchMedia("(min-width: 861px)").addEventListener("change", (e) => { if (e.matches) setMenu(false); });

  // ─── lien de nav actif selon la section visible ───
  const links = $$('.menu a[href^="/#"]');
  const sections = links.map((a) => document.getElementById(a.hash.slice(1))).filter(Boolean);
  if (sections.length && "IntersectionObserver" in window) {
    const spy = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        links.forEach((a) => a.toggleAttribute("aria-current", a.hash === `#${e.target.id}`));
      });
    }, { rootMargin: "-45% 0px -50% 0px" });
    sections.forEach((s) => spy.observe(s));
  }

  // ─── apparition au scroll (en cascade) ───
  const reveals = $$(".reveal, .sec-head");
  if (reduce || !("IntersectionObserver" in window)) {
    reveals.forEach((el) => el.classList.add("visible"));
  } else {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        const el = e.target;
        // décalage selon la position parmi ses voisins visibles
        const siblings = [...el.parentElement.children].filter((c) => c.classList.contains("reveal"));
        el.style.transitionDelay = `${Math.min(Math.max(siblings.indexOf(el), 0), 5) * 70}ms`;
        el.classList.add("visible");
        io.unobserve(el);
        setTimeout(() => (el.style.transitionDelay = ""), 1200);
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    reveals.forEach((el) => io.observe(el));
  }

  // ─── compteurs ───
  $$("[data-count]").forEach((el) => {
    const target = parseInt(el.dataset.count, 10) || 0;
    if (reduce || target === 0) return;
    el.textContent = "0";
    const start = performance.now() + 500;
    const dur = 1100;
    const step = (now) => {
      const t = Math.min(Math.max((now - start) / dur, 0), 1);
      el.textContent = String(Math.round(target * (1 - Math.pow(1 - t, 3))));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });

  // ─── rôles qui s'écrivent ───
  const roleEl = $(".role-text");
  if (roleEl && !reduce) {
    let roles = [];
    try { roles = JSON.parse(roleEl.dataset.roles); } catch { /* garde le texte initial */ }
    if (roles.length > 1) {
      let i = 0, n = roles[0].length, deleting = false;
      const tick = () => {
        const word = roles[i];
        n += deleting ? -1 : 1;
        roleEl.textContent = word.slice(0, n);
        let delay = deleting ? 35 : 70;
        if (!deleting && n >= word.length) { deleting = true; delay = 2200; }
        else if (deleting && n <= 0) { deleting = false; i = (i + 1) % roles.length; delay = 300; }
        setTimeout(tick, delay);
      };
      setTimeout(() => { deleting = true; tick(); }, 2600);
    }
  }

  // ─── cartes : inclinaison 3D + halo qui suit la souris ───
  if (canHover && !reduce) {
    $$(".card").forEach((card) => {
      card.addEventListener("pointermove", (e) => {
        const r = card.getBoundingClientRect();
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        card.style.setProperty("--mx", `${x * 100}%`);
        card.style.setProperty("--my", `${y * 100}%`);
        card.style.setProperty("--ry", `${(x - 0.5) * 6}deg`);
        card.style.setProperty("--rx", `${(0.5 - y) * 6}deg`);
      });
      card.addEventListener("pointerleave", () => {
        card.style.setProperty("--rx", "0deg");
        card.style.setProperty("--ry", "0deg");
      });
    });
  }

  // ─── réseau de neurones animé (accueil) ───
  const canvas = $("#network");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  let w = 0, h = 0, dpr = 1, nodes = [], running = false, raf = 0;
  const mouse = { x: -9999, y: -9999 };

  function resize() {
    const r = canvas.getBoundingClientRect();
    dpr = Math.min(devicePixelRatio || 1, 2);
    w = r.width; h = r.height;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.round(Math.min(80, Math.max(28, (w * h) / 9000)));
    nodes = Array.from({ length: count }, () => ({
      x: Math.random() * w, y: Math.random() * h,
      vx: (Math.random() - 0.5) * 0.35, vy: (Math.random() - 0.5) * 0.35,
      r: Math.random() * 1.6 + 1, hot: Math.random() < 0.12, phase: Math.random() * Math.PI * 2,
    }));
    if (!running) draw(0);
  }

  function draw(t) {
    ctx.clearRect(0, 0, w, h);
    const link = Math.min(140, w / 5);
    for (const n of nodes) {
      if (running) {
        n.x += n.vx; n.y += n.vy;
        if (n.x < 0 || n.x > w) n.vx *= -1;
        if (n.y < 0 || n.y > h) n.vy *= -1;
        const dx = n.x - mouse.x, dy = n.y - mouse.y, d = Math.hypot(dx, dy);
        if (d < 120 && d > 0) { n.x += (dx / d) * 0.6; n.y += (dy / d) * 0.6; }
      }
    }
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < link) {
          ctx.strokeStyle = `rgba(79, 209, 255, ${(1 - d / link) * 0.35})`;
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        }
      }
      const md = Math.hypot(a.x - mouse.x, a.y - mouse.y);
      if (md < 170) {
        ctx.strokeStyle = `rgba(244, 248, 255, ${(1 - md / 170) * 0.5})`;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(mouse.x, mouse.y); ctx.stroke();
      }
    }
    for (const n of nodes) {
      const pulse = n.hot ? 1 + Math.sin(t / 500 + n.phase) * 0.6 : 1;
      ctx.fillStyle = n.hot ? "#4fd1ff" : "rgba(214, 225, 246, .75)";
      ctx.beginPath(); ctx.arc(n.x, n.y, n.r * pulse, 0, Math.PI * 2); ctx.fill();
      if (n.hot) {
        ctx.fillStyle = "rgba(79, 209, 255, .12)";
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r * 5 * pulse, 0, Math.PI * 2); ctx.fill();
      }
    }
    if (running) raf = requestAnimationFrame(draw);
  }

  const start = () => { if (!running && !reduce) { running = true; raf = requestAnimationFrame(draw); } };
  const stop = () => { running = false; cancelAnimationFrame(raf); };

  const host = canvas.closest(".hero") || canvas.parentElement;
  host.addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect();
    mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top;
  });
  host.addEventListener("pointerleave", () => { mouse.x = mouse.y = -9999; });
  new ResizeObserver(resize).observe(canvas);
  // pause quand l'accueil n'est plus visible ou que l'onglet est caché
  new IntersectionObserver(([e]) => (e.isIntersecting ? start() : stop())).observe(canvas);
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
})();
