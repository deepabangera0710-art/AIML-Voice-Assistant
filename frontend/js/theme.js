/* ══════════════════════════════════════════════════════════════
   Theme Controller (Light/Dark) + Shared Student Productivity API
   ══════════════════════════════════════════════════════════════ */
window.ProductivityAPI = {
  getUserId() {
    try {
      const s = JSON.parse(sessionStorage.getItem("aimlStudentSession") || "null");
      return s?.uid || s?.email || "guest";
    } catch (_) {
      return "guest";
    }
  },
  headers(extra = {}) {
    return {
      "Content-Type": "application/json",
      "X-User-Id": this.getUserId(),
      ...extra
    };
  },
  async request(path, options = {}) {
    const res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: this.headers(options.headers || {})
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Request failed");
    return data;
  }
};

window.ThemeController = {
  _theme: localStorage.getItem("aimlTheme") === "dark" ? "dark" : "light",

  init() {
    this.apply(this._theme, false);
    document.getElementById("themeToggleBtn")?.addEventListener("click", () => {
      this.toggle();
    });
    document.getElementById("sSettingsTheme")?.addEventListener("change", e => {
      this.apply(e.target.value, true);
    });
  },

  apply(theme, persistRemote = false) {
    const next = theme === "dark" ? "dark" : "light";
    this._theme = next;
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("aimlTheme", next);

    const btn = document.getElementById("themeToggleBtn");
    if (btn) {
      btn.textContent = next === "dark" ? "☀️" : "🌙";
      btn.title = next === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode";
      btn.setAttribute("aria-label", btn.title);
    }
    const sel = document.getElementById("sSettingsTheme");
    if (sel) sel.value = next;

    if (persistRemote && window.ProductivityAPI.getUserId() !== "guest") {
      window.ProductivityAPI.request("/api/preferences", {
        method: "PUT",
        body: JSON.stringify({ theme: next })
      }).catch(() => {});
    }
  },

  toggle() {
    this.apply(this._theme === "dark" ? "light" : "dark", true);
  },

  async syncFromServer() {
    if (window.ProductivityAPI.getUserId() === "guest") return;
    try {
      const prefs = await window.ProductivityAPI.request("/api/preferences");
      if (prefs?.theme && !localStorage.getItem("aimlTheme")) {
        this.apply(prefs.theme, false);
      }
      window.PomodoroTimer?.applyServerPrefs?.(prefs);
    } catch (_) {}
  }
};
