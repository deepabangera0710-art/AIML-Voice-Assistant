/* ══════════════════════════════════════════════════════════════
   Chat History Manager — Auto-Save, Search, Reopen, Delete
   ══════════════════════════════════════════════════════════════ */
window.ChatHistoryManager = {
  conversations: [],
  currentConversationId: `conv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  _bound: false,

  init() {
    if (!this._bound) {
      this._bound = true;
      document.getElementById("chatHistorySearch")?.addEventListener("input", () => this.render());
      document.getElementById("clearChatHistoryBtn")?.addEventListener("click", () => this.clearAll());
    }
    this.loadConversations();
  },

  startNewConversation() {
    this.currentConversationId = `conv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  },

  async loadConversations() {
    if (window.ProductivityAPI.getUserId() === "guest") return;
    try {
      const data = await window.ProductivityAPI.request("/api/conversations");
      this.conversations = data.conversations || [];
      this.render();
    } catch (_) {}
  },

  async saveCurrentConversation(messages) {
    if (!messages?.length || window.ProductivityAPI.getUserId() === "guest") return;
    const firstUser = messages.find(m => m.role === "user");
    const title = firstUser ? firstUser.content.slice(0, 80) : "Study Conversation";

    try {
      const saved = await window.ProductivityAPI.request(`/api/conversations/${encodeURIComponent(this.currentConversationId)}`, {
        method: "PUT",
        body: JSON.stringify({ title, messages })
      });
      const idx = this.conversations.findIndex(c => c.conversation_id === saved.conversation_id);
      if (idx >= 0) {
        this.conversations[idx] = saved;
      } else {
        this.conversations.unshift(saved);
      }
      this.conversations.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
      this.render();
    } catch (_) {}
  },

  openConversationById(conversationId) {
    const conv = this.conversations.find(c => c.conversation_id === conversationId);
    if (!conv) {
      if (typeof toast === "function") toast("Original conversation is no longer in history.");
      return;
    }
    this.currentConversationId = conv.conversation_id;
    const area = document.getElementById("chatMessages");
    const welcome = document.getElementById("welcome");
    if (area) area.innerHTML = "";
    if (welcome) welcome.classList.add("hidden");

    window.ChatAssistant.history = (conv.messages || []).map(m => ({ role: m.role, content: m.content }));
    window.ChatAssistant._pendingMode = null;

    (conv.messages || []).forEach((m, idx) => {
      const prevUser = m.role === "assistant" && idx > 0 && conv.messages[idx - 1].role === "user"
        ? conv.messages[idx - 1].content
        : "";
      window.ChatAssistant.addMessage(m.role, m.content, m.sources || [], m.documents || [], { questionText: prevUser });
    });

    if (typeof showStudentView === "function") showStudentView("chat");
    if (typeof toast === "function") toast(`Loaded: ${conv.title}`);
  },

  async deleteConversation(conversationId) {
    try {
      await window.ProductivityAPI.request(`/api/conversations/${encodeURIComponent(conversationId)}`, {
        method: "DELETE"
      });
      this.conversations = this.conversations.filter(c => c.conversation_id !== conversationId);
      if (this.currentConversationId === conversationId) {
        this.startNewConversation();
      }
      this.render();
      if (typeof toast === "function") toast("Conversation deleted.");
    } catch (err) {
      if (typeof toast === "function") toast(err.message || "Could not delete conversation.");
    }
  },

  async clearAll() {
    if (!this.conversations.length) return;
    if (!window.confirm("Are you sure you want to clear all saved chat history?")) return;
    try {
      await window.ProductivityAPI.request("/api/conversations", { method: "DELETE" });
      this.conversations = [];
      this.startNewConversation();
      this.render();
      if (typeof toast === "function") toast("Chat history cleared.");
    } catch (err) {
      if (typeof toast === "function") toast(err.message || "Could not clear chat history.");
    }
  },

  render() {
    const container = document.getElementById("chatHistoryList");
    if (!container) return;

    const q = (document.getElementById("chatHistorySearch")?.value || "").trim().toLowerCase();
    const list = this.conversations.filter(c => {
      if (!q) return true;
      if ((c.title || "").toLowerCase().includes(q)) return true;
      return (c.messages || []).some(m => (m.content || "").toLowerCase().includes(q));
    });

    container.innerHTML = "";
    if (!list.length) {
      container.innerHTML = `<div class="sd-empty-state"><p>${q ? "No conversations match your search." : "No saved conversations yet."}</p></div>`;
      return;
    }

    list.forEach(conv => {
      const card = document.createElement("div");
      card.className = "history-item-card";

      const top = document.createElement("div");
      top.style.display = "flex";
      top.style.justifyContent = "space-between";
      top.style.gap = "12px";
      top.style.alignItems = "center";
      top.style.flexWrap = "wrap";

      const info = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = conv.title || "Conversation";
      const meta = document.createElement("div");
      meta.style.fontSize = "0.78rem";
      meta.style.opacity = "0.75";
      meta.textContent = `${(conv.messages || []).length} messages · ${new Date(conv.updated_at || conv.created_at).toLocaleString()}`;
      info.append(title, meta);

      const actions = document.createElement("div");
      actions.style.display = "flex";
      actions.style.gap = "8px";
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "prod-btn-primary";
      openBtn.textContent = "Open";
      openBtn.addEventListener("click", () => this.openConversationById(conv.conversation_id));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "prod-btn-danger";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", () => this.deleteConversation(conv.conversation_id));

      actions.append(openBtn, delBtn);
      top.append(info, actions);
      card.appendChild(top);
      container.appendChild(card);
    });
  }
};
