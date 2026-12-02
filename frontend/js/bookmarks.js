/* ══════════════════════════════════════════════════════════════
   Bookmark AI Answers & Saved Answers View
   ══════════════════════════════════════════════════════════════ */
window.BookmarkManager = {
  bookmarks: [],
  _bound: false,

  init() {
    if (!this._bound) {
      this._bound = true;
      document.getElementById("savedAnswersSearch")?.addEventListener("input", () => this.render());
    }
    this.loadBookmarks();
  },

  async loadBookmarks() {
    if (window.ProductivityAPI.getUserId() === "guest") return;
    try {
      const data = await window.ProductivityAPI.request("/api/bookmarks");
      this.bookmarks = data.bookmarks || [];
      this.render();
    } catch (_) {}
  },

  findBookmark(question, answer) {
    const q = (question || "").trim();
    const a = (answer || "").trim();
    return this.bookmarks.find(b => b.question === q && b.answer === a) || null;
  },

  async toggleBookmark(question, answer, buttonEl) {
    const q = (question || "Academic Question").trim();
    const a = (answer || "").trim();
    if (!a) return;

    const existing = this.findBookmark(q, a);
    try {
      if (existing) {
        await window.ProductivityAPI.request(`/api/bookmarks/${encodeURIComponent(existing.bookmark_id)}`, {
          method: "DELETE"
        });
        this.bookmarks = this.bookmarks.filter(b => b.bookmark_id !== existing.bookmark_id);
        if (buttonEl) {
          buttonEl.classList.remove("is-saved");
          buttonEl.textContent = "☆ Save";
        }
        if (typeof toast === "function") toast("Bookmark removed.");
      } else {
        const convId = window.ChatHistoryManager?.currentConversationId || "";
        const res = await window.ProductivityAPI.request("/api/bookmarks", {
          method: "POST",
          body: JSON.stringify({ question: q, answer: a, conversation_id: convId })
        });
        if (res.bookmark && !this.bookmarks.some(b => b.bookmark_id === res.bookmark.bookmark_id)) {
          this.bookmarks.unshift(res.bookmark);
        }
        if (buttonEl) {
          buttonEl.classList.add("is-saved");
          buttonEl.textContent = "★ Saved";
        }
        if (typeof toast === "function") toast(res.created ? "Answer saved to Saved Answers!" : "Already saved.");
      }
      this.render();
    } catch (err) {
      if (typeof toast === "function") toast(err.message || "Could not update bookmark.");
    }
  },

  async removeBookmark(bookmarkId) {
    try {
      await window.ProductivityAPI.request(`/api/bookmarks/${encodeURIComponent(bookmarkId)}`, { method: "DELETE" });
      this.bookmarks = this.bookmarks.filter(b => b.bookmark_id !== bookmarkId);
      this.render();
      if (typeof toast === "function") toast("Bookmark deleted.");
    } catch (err) {
      if (typeof toast === "function") toast(err.message || "Could not delete bookmark.");
    }
  },

  render() {
    const container = document.getElementById("savedAnswersList");
    if (!container) return;

    const q = (document.getElementById("savedAnswersSearch")?.value || "").trim().toLowerCase();
    const list = this.bookmarks.filter(b => {
      if (!q) return true;
      return b.question.toLowerCase().includes(q) || b.answer.toLowerCase().includes(q);
    });

    container.innerHTML = "";
    if (!list.length) {
      container.innerHTML = `<div class="sd-empty-state"><p>${q ? "No saved answers match your search." : "No saved answers yet. Click ☆ Save on any AI response in the Assistant."}</p></div>`;
      return;
    }

    list.forEach(item => {
      const card = document.createElement("div");
      card.className = "saved-item-card";

      const qEl = document.createElement("strong");
      qEl.textContent = `Q: ${item.question}`;

      const dateEl = document.createElement("div");
      dateEl.style.fontSize = "0.78rem";
      dateEl.style.opacity = "0.75";
      dateEl.style.margin = "4px 0 8px";
      dateEl.textContent = new Date(item.created_at).toLocaleString();

      const aEl = document.createElement("div");
      aEl.className = "message-body";
      aEl.style.marginBottom = "10px";
      if (window.ChatAssistant?._renderMarkdown) {
        aEl.innerHTML = window.ChatAssistant._renderMarkdown(item.answer);
      } else {
        aEl.textContent = item.answer;
      }

      const actions = document.createElement("div");
      actions.style.display = "flex";
      actions.style.flexWrap = "wrap";
      actions.style.gap = "8px";

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "prod-btn-secondary";
      copyBtn.textContent = "Copy Answer";
      copyBtn.addEventListener("click", () => {
        navigator.clipboard?.writeText(item.answer);
        if (typeof toast === "function") toast("Copied to clipboard.");
      });

      if (item.conversation_id) {
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "prod-btn-secondary";
        openBtn.textContent = "Open Conversation";
        openBtn.addEventListener("click", () => {
          window.ChatHistoryManager?.openConversationById(item.conversation_id);
        });
        actions.appendChild(openBtn);
      }

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "prod-btn-danger";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", () => this.removeBookmark(item.bookmark_id));

      actions.append(copyBtn, delBtn);
      card.append(qEl, dateEl, aEl, actions);
      container.appendChild(card);
    });
  }
};
