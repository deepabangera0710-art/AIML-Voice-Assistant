/* ══════════════════════════════════════════════════════════════
   AI Flashcard Generator — Grounded in Uploaded Study Materials
   ══════════════════════════════════════════════════════════════ */
window.FlashcardManager = {
  deck: null,
  cards: [],
  index: 0,
  flipped: false,
  savedDecks: [],
  _bound: false,
  _generating: false,

  init() {
    if (!this._bound) {
      this._bound = true;
      document.getElementById("fcSubjectSelect")?.addEventListener("change", () => this.loadDocumentsForSubject());
      document.getElementById("fcGenerateBtn")?.addEventListener("click", () => this.generate());
      document.getElementById("fcCardStage")?.addEventListener("click", () => this.flip());
      document.getElementById("fcPrevBtn")?.addEventListener("click", () => this.prev());
      document.getElementById("fcNextBtn")?.addEventListener("click", () => this.next());
      document.getElementById("fcShuffleBtn")?.addEventListener("click", () => this.shuffle());
      document.getElementById("fcRestartBtn")?.addEventListener("click", () => this.restart());
      document.getElementById("fcSaveDeckBtn")?.addEventListener("click", () => this.saveDeck());
    }
    this.loadSubjects();
    this.loadSavedDecks();
  },

  async loadSubjects() {
    try {
      const res = await fetch(`${API_BASE}/api/drive/public/subjects`);
      if (!res.ok) return;
      const data = await res.json();
      const sel = document.getElementById("fcSubjectSelect");
      if (!sel) return;
      const prev = sel.value;
      sel.innerHTML = "";
      const subjects = (data.subjects || []).filter(s => (s.document_count || 0) > 0);
      if (!subjects.length) {
        sel.innerHTML = '<option value="">No subjects with uploaded documents</option>';
        return;
      }
      subjects.forEach(s => {
        const opt = document.createElement("option");
        opt.value = s.subject_id;
        opt.textContent = s.subject_code ? `${s.subject_name} (${s.subject_code})` : s.subject_name;
        sel.appendChild(opt);
      });
      if (prev && sel.querySelector(`option[value="${prev}"]`)) sel.value = prev;
      await this.loadDocumentsForSubject();
    } catch (_) {}
  },

  async loadDocumentsForSubject() {
    const subjId = document.getElementById("fcSubjectSelect")?.value;
    const docSel = document.getElementById("fcDocumentSelect");
    if (!docSel) return;
    docSel.innerHTML = '<option value="">All Subject Documents</option>';
    if (!subjId) return;
    try {
      const res = await fetch(`${API_BASE}/api/drive/public/subjects/${encodeURIComponent(subjId)}`);
      if (!res.ok) return;
      const data = await res.json();
      (data.documents || []).forEach(d => {
        const opt = document.createElement("option");
        opt.value = d.document_id;
        opt.textContent = d.document_name;
        docSel.appendChild(opt);
      });
    } catch (_) {}
  },

  async generate() {
    if (this._generating) return;
    const subjectId = document.getElementById("fcSubjectSelect")?.value;
    if (!subjectId) {
      if (typeof toast === "function") toast("Please select a subject with uploaded documents.");
      return;
    }
    const documentId = document.getElementById("fcDocumentSelect")?.value || null;
    const numCards = Number(document.getElementById("fcCountSelect")?.value || 8);
    const difficulty = document.getElementById("fcDifficultySelect")?.value || "Medium";

    const btn = document.getElementById("fcGenerateBtn");
    this._generating = true;
    if (btn) { btn.disabled = true; btn.textContent = "Generating..."; }

    try {
      const data = await window.ProductivityAPI.request("/api/flashcards/generate", {
        method: "POST",
        body: JSON.stringify({ subject_id: subjectId, document_id: documentId, num_cards: numCards, difficulty })
      });
      this.deck = data;
      this.cards = [...(data.cards || [])];
      this.index = 0;
      this.flipped = false;
      this.renderStage();
      if (typeof toast === "function") toast(`Generated ${this.cards.length} flashcards!`);
    } catch (err) {
      if (typeof toast === "function") toast(err.message || "Could not generate flashcards.");
    } finally {
      this._generating = false;
      if (btn) { btn.disabled = false; btn.textContent = "Generate Flashcards"; }
    }
  },

  flip() {
    if (!this.cards.length) return;
    this.flipped = !this.flipped;
    document.getElementById("fcCardInner")?.classList.toggle("is-flipped", this.flipped);
  },

  prev() {
    if (!this.cards.length) return;
    this.index = (this.index - 1 + this.cards.length) % this.cards.length;
    this.flipped = false;
    this.renderStage();
  },

  next() {
    if (!this.cards.length) return;
    this.index = (this.index + 1) % this.cards.length;
    this.flipped = false;
    this.renderStage();
  },

  shuffle() {
    if (this.cards.length < 2) return;
    for (let i = this.cards.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.cards[i], this.cards[j]] = [this.cards[j], this.cards[i]];
    }
    this.index = 0;
    this.flipped = false;
    this.renderStage();
    if (typeof toast === "function") toast("Flashcards shuffled.");
  },

  restart() {
    if (!this.cards.length) return;
    this.index = 0;
    this.flipped = false;
    this.renderStage();
  },

  async saveDeck() {
    if (!this.deck || !this.cards.length) return;
    try {
      const saved = await window.ProductivityAPI.request("/api/flashcards/decks", {
        method: "POST",
        body: JSON.stringify({
          title: this.deck.title || "Study Flashcards",
          subject_id: this.deck.subject_id || "",
          subject_name: this.deck.subject_name || "",
          document_id: this.deck.document_id || "",
          document_name: this.deck.document_name || "",
          difficulty: this.deck.difficulty || "Medium",
          cards: this.cards
        })
      });
      this.savedDecks.unshift(saved);
      this.renderSavedDecks();
      if (typeof toast === "function") toast("Flashcard deck saved!");
    } catch (err) {
      if (typeof toast === "function") toast(err.message || "Could not save deck.");
    }
  },

  async loadSavedDecks() {
    if (window.ProductivityAPI.getUserId() === "guest") return;
    try {
      const data = await window.ProductivityAPI.request("/api/flashcards/decks");
      this.savedDecks = data.decks || [];
      this.renderSavedDecks();
    } catch (_) {}
  },

  openSavedDeck(deck) {
    this.deck = deck;
    this.cards = [...(deck.cards || [])];
    this.index = 0;
    this.flipped = false;
    this.renderStage();
    if (typeof toast === "function") toast(`Opened deck: ${deck.title}`);
  },

  async deleteSavedDeck(deckId) {
    try {
      await window.ProductivityAPI.request(`/api/flashcards/decks/${encodeURIComponent(deckId)}`, { method: "DELETE" });
      this.savedDecks = this.savedDecks.filter(d => d.deck_id !== deckId);
      this.renderSavedDecks();
      if (typeof toast === "function") toast("Deck deleted.");
    } catch (err) {
      if (typeof toast === "function") toast(err.message || "Could not delete deck.");
    }
  },

  renderStage() {
    const emptyEl = document.getElementById("fcEmptyState");
    const deckWrap = document.getElementById("fcDeckWorkspace");
    if (!this.cards.length) {
      emptyEl?.classList.remove("hidden");
      deckWrap?.classList.add("hidden");
      return;
    }
    emptyEl?.classList.add("hidden");
    deckWrap?.classList.remove("hidden");

    const card = this.cards[this.index];
    document.getElementById("fcDeckTitle").textContent = `${this.deck?.title || "Flashcards"} (${this.deck?.difficulty || "Medium"})`;
    document.getElementById("fcProgressText").textContent = `Card ${this.index + 1} of ${this.cards.length}`;
    document.getElementById("fcQuestionText").textContent = card.question;
    document.getElementById("fcAnswerText").textContent = card.answer;
    document.getElementById("fcCardInner")?.classList.toggle("is-flipped", this.flipped);
  },

  renderSavedDecks() {
    const listEl = document.getElementById("fcSavedDecksList");
    if (!listEl) return;
    listEl.innerHTML = "";
    if (!this.savedDecks.length) {
      listEl.innerHTML = '<div class="sd-empty-state"><p>No saved flashcard decks yet.</p></div>';
      return;
    }
    this.savedDecks.forEach(deck => {
      const card = document.createElement("div");
      card.className = "history-item-card";
      card.style.display = "flex";
      card.style.justifyContent = "space-between";
      card.style.alignItems = "center";
      card.style.gap = "10px";
      card.style.flexWrap = "wrap";

      const info = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = deck.title;
      const meta = document.createElement("div");
      meta.style.fontSize = "0.78rem";
      meta.style.opacity = "0.75";
      meta.textContent = `${(deck.cards || []).length} cards · ${deck.difficulty} · ${new Date(deck.created_at).toLocaleDateString()}`;
      info.append(title, meta);

      const actions = document.createElement("div");
      actions.style.display = "flex";
      actions.style.gap = "8px";
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "prod-btn-primary";
      openBtn.textContent = "Open Deck";
      openBtn.addEventListener("click", () => this.openSavedDeck(deck));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "prod-btn-danger";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", () => this.deleteSavedDeck(deck.deck_id));

      actions.append(openBtn, delBtn);
      card.append(info, actions);
      listEl.appendChild(card);
    });
  }
};
