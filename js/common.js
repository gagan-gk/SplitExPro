/* Shared helpers for the app and the admin page */
(function () {
  const cfg = window.SPLITEX_CONFIG || {};
  const configured =
    cfg.SUPABASE_URL && !cfg.SUPABASE_URL.includes("YOUR-PROJECT") &&
    cfg.SUPABASE_KEY && !cfg.SUPABASE_KEY.startsWith("YOUR-");

  const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const COLORS = ["#1cc29f", "#5b8def", "#f2643a", "#a26bfa", "#f5b301", "#e9518c", "#16a3b8", "#7a8b99", "#4caf50", "#ff8f3f"];

  window.SX = {
    configured, cfg,
    db: configured
      ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
        })
      : null,

    esc(v) {
      return String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    },
    money(n) { return inr.format(Math.abs(+n || 0)); },
    round2(n) { return Math.round((+n || 0) * 100) / 100; },

    color(id) {
      let h = 0;
      for (const ch of String(id || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      return COLORS[h % COLORS.length];
    },
    palette: COLORS,

    siteUrl() {
      if (location.hostname === "localhost" && cfg.SITE_URL) return cfg.SITE_URL;   // inside the Android app
      return location.origin + location.pathname.replace(/[^/]*$/, "");
    },

    theme() { return localStorage.getItem("theme") || "system"; },
    applyTheme() {
      const t = SX.theme();
      const dark = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
      document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
      const m = document.querySelector('meta[name="theme-color"]');
      if (m) m.content = dark ? "#0f1215" : "#0b6bff";
    },
    setTheme(t) { localStorage.setItem("theme", t); SX.applyTheme(); },

    toast(msg, kind, action) {
      const box = document.getElementById("toasts") || (() => {
        const b = document.createElement("div"); b.id = "toasts"; b.className = "toast-box"; document.body.appendChild(b); return b;
      })();
      const el = document.createElement("div");
      el.className = "toast" + (kind === "err" ? " err" : "");
      el.textContent = msg;
      if (action) {
        const b = document.createElement("button");
        b.textContent = action.label;
        b.onclick = () => { el.remove(); action.fn(); };
        el.appendChild(b);
      }
      box.appendChild(el);
      while (box.children.length > 2) box.firstChild.remove();
      setTimeout(() => el.remove(), action ? 6000 : 3200);
    },

    cleanError(e) {
      const m = (e && (e.message || e.error_description)) || String(e);
      return m.replace(/^(NOT_FOUND|SUSPENDED|SIGNUPS_CLOSED):\s*/, "");
    }
  };
  SX.applyTheme();
  matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => SX.applyTheme());
})();
