/* ══════════════════════════════════════════════════════════════
   Pomodoro Study Timer — Elapsed-Time Accurate (Tab-Safe)
   Default: 25m Study / 5m Short Break / 15m Long Break after 4 sessions
   ══════════════════════════════════════════════════════════════ */
window.PomodoroTimer = {
  MODES: {
    study: { label: "Study Session", defaultMin: 25 },
    short_break: { label: "Short Break", defaultMin: 5 },
    long_break: { label: "Long Break", defaultMin: 15 }
  },

  mode: "study",
  durations: { study: 25, short_break: 5, long_break: 15 },
  completedSessions: Number(localStorage.getItem("aimlPomoCompleted") || 0),
  remainingMs: 25 * 60 * 1000,
  endTimestamp: null,
  status: "idle", // idle | running | paused
  _intervalId: null,
  _bound: false,

  init() {
    const saved = JSON.parse(localStorage.getItem("aimlPomoDurations") || "null");
    if (saved) {
      this.durations = {
        study: Number(saved.study) || 25,
        short_break: Number(saved.short_break) || 5,
        long_break: Number(saved.long_break) || 15
      };
    }
    this.remainingMs = this.durations[this.mode] * 60 * 1000;

    if (!this._bound) {
      this._bound = true;
      document.querySelectorAll(".pomo-mode-btn").forEach(btn => {
        btn.addEventListener("click", () => this.switchMode(btn.dataset.pomoMode));
      });
      document.getElementById("pomoStartBtn")?.addEventListener("click", () => this.start());
      document.getElementById("pomoPauseBtn")?.addEventListener("click", () => this.pause());
      document.getElementById("pomoResumeBtn")?.addEventListener("click", () => this.resume());
      document.getElementById("pomoResetBtn")?.addEventListener("click", () => this.reset());
      document.getElementById("pomoSaveSettingsBtn")?.addEventListener("click", () => this.saveSettings());
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden && this.status === "running") this._tick();
      });
    }
    this._syncSettingsInputs();
    this.render();
  },

  applyServerPrefs(prefs) {
    if (!prefs) return;
    this.durations = {
      study: prefs.study_minutes || 25,
      short_break: prefs.short_break_minutes || 5,
      long_break: prefs.long_break_minutes || 15
    };
    if (typeof prefs.completed_sessions === "number") {
      this.completedSessions = prefs.completed_sessions;
      localStorage.setItem("aimlPomoCompleted", String(this.completedSessions));
    }
    localStorage.setItem("aimlPomoDurations", JSON.stringify(this.durations));
    this._syncSettingsInputs();
    if (this.status === "idle") {
      this.remainingMs = this.durations[this.mode] * 60 * 1000;
    }
    this.render();
  },

  _syncSettingsInputs() {
    const s = document.getElementById("pomoStudyMin");
    const sb = document.getElementById("pomoShortMin");
    const lb = document.getElementById("pomoLongMin");
    if (s) s.value = this.durations.study;
    if (sb) sb.value = this.durations.short_break;
    if (lb) lb.value = this.durations.long_break;
  },

  saveSettings() {
    const study = Math.max(1, Math.min(90, Number(document.getElementById("pomoStudyMin")?.value || 25)));
    const short_break = Math.max(1, Math.min(30, Number(document.getElementById("pomoShortMin")?.value || 5)));
    const long_break = Math.max(1, Math.min(60, Number(document.getElementById("pomoLongMin")?.value || 15)));
    this.durations = { study, short_break, long_break };
    localStorage.setItem("aimlPomoDurations", JSON.stringify(this.durations));
    if (this.status === "idle") {
      this.remainingMs = this.durations[this.mode] * 60 * 1000;
    }
    this.render();
    if (window.ProductivityAPI.getUserId() !== "guest") {
      window.ProductivityAPI.request("/api/preferences", {
        method: "PUT",
        body: JSON.stringify({ study_minutes: study, short_break_minutes: short_break, long_break_minutes: long_break })
      }).catch(() => {});
    }
    if (typeof toast === "function") toast("Pomodoro timer settings saved.");
  },

  switchMode(mode) {
    if (!this.MODES[mode]) return;
    this._clearTimer();
    this.mode = mode;
    this.status = "idle";
    this.endTimestamp = null;
    this.remainingMs = this.durations[mode] * 60 * 1000;
    this.render();
  },

  start() {
    if (this.status === "running") return; // Prevent duplicate timers
    this._clearTimer();
    if (this.remainingMs <= 0) {
      this.remainingMs = this.durations[this.mode] * 60 * 1000;
    }
    this.endTimestamp = Date.now() + this.remainingMs;
    this.status = "running";
    this._intervalId = setInterval(() => this._tick(), 250);
    this.render();
  },

  pause() {
    if (this.status !== "running") return;
    this.remainingMs = Math.max(0, this.endTimestamp - Date.now());
    this.endTimestamp = null;
    this.status = "paused";
    this._clearTimer();
    this.render();
  },

  resume() {
    if (this.status !== "paused") return;
    this.start();
  },

  reset() {
    this._clearTimer();
    this.status = "idle";
    this.endTimestamp = null;
    this.remainingMs = this.durations[this.mode] * 60 * 1000;
    this.render();
  },

  _clearTimer() {
    if (this._intervalId !== null) {
      clearInterval(this._intervalId);
      this._intervalId = null;
    }
  },

  _tick() {
    if (this.status !== "running" || !this.endTimestamp) return;
    const left = this.endTimestamp - Date.now();
    if (left <= 0) {
      this.remainingMs = 0;
      this._completeSession();
    } else {
      this.remainingMs = left;
      this.render();
    }
  },

  _completeSession() {
    this._clearTimer();
    this.status = "idle";
    this.endTimestamp = null;
    const finishedMode = this.mode;
    const mins = this.durations[finishedMode];

    if (finishedMode === "study") {
      this.completedSessions += 1;
      localStorage.setItem("aimlPomoCompleted", String(this.completedSessions));
    }

    this._playBeep();
    if (window.ProductivityAPI.getUserId() !== "guest") {
      window.ProductivityAPI.request("/api/pomodoro/sessions", {
        method: "POST",
        body: JSON.stringify({ session_type: finishedMode, duration_minutes: mins, completed: true })
      }).catch(() => {});
    }

    if (finishedMode === "study") {
      const nextMode = this.completedSessions % 4 === 0 ? "long_break" : "short_break";
      if (typeof toast === "function") {
        toast(`Study session complete! Switching to ${this.MODES[nextMode].label}.`);
      }
      this.switchMode(nextMode);
    } else {
      if (typeof toast === "function") toast("Break complete! Ready for the next study session.");
      this.switchMode("study");
    }
  },

  _playBeep() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = 660;
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.45);
      setTimeout(() => ctx.close().catch(() => {}), 600);
    } catch (_) {}
  },

  render() {
    const totalMs = Math.max(1000, this.durations[this.mode] * 60 * 1000);
    const secs = Math.ceil(this.remainingMs / 1000);
    const mm = String(Math.floor(secs / 60)).padStart(2, "0");
    const ss = String(secs % 60).padStart(2, "0");

    const timeEl = document.getElementById("pomoTimeText");
    const labelEl = document.getElementById("pomoModeLabel");
    if (timeEl) timeEl.textContent = `${mm}:${ss}`;
    if (labelEl) labelEl.textContent = this.MODES[this.mode].label;

    const ring = document.getElementById("pomoProgressRing");
    if (ring) {
      const radius = 96;
      const circ = 2 * Math.PI * radius;
      ring.style.strokeDasharray = `${circ}`;
      const progress = Math.min(1, Math.max(0, this.remainingMs / totalMs));
      ring.style.strokeDashoffset = `${circ * (1 - progress)}`;
    }

    document.querySelectorAll(".pomo-mode-btn").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.pomoMode === this.mode);
    });

    const startBtn = document.getElementById("pomoStartBtn");
    const pauseBtn = document.getElementById("pomoPauseBtn");
    const resumeBtn = document.getElementById("pomoResumeBtn");
    if (startBtn) startBtn.classList.toggle("hidden", this.status !== "idle");
    if (pauseBtn) pauseBtn.classList.toggle("hidden", this.status !== "running");
    if (resumeBtn) resumeBtn.classList.toggle("hidden", this.status !== "paused");

    const countEl = document.getElementById("pomoCompletedCount");
    const cycleEl = document.getElementById("pomoCycleText");
    if (countEl) countEl.textContent = String(this.completedSessions);
    if (cycleEl) cycleEl.textContent = `${(this.completedSessions % 4)} / 4 until Long Break`;
  }
};
