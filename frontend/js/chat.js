const API_BASE = "http://127.0.0.1:8000";
window.ChatAssistant = {
  history: [],
  _isSending: false,
  _handledRequestIds: new Set(),

  async send(question, requestId = null) {
    const clean = (question || "").trim();
    if (!clean) return;

    // Prevent concurrent duplicate submissions or re-submission of the same voice utterance
    if (this._isSending) return;
    if (requestId && this._handledRequestIds.has(requestId)) return;
    if (requestId) this._handledRequestIds.add(requestId);

    this._isSending = true;
    document.getElementById("welcome").classList.add("hidden");
    this.addMessage("user", clean);

    const historyForRequest = this.history.slice(-8);
    this.history.push({ role: "user", content: clean });

    const sendButton = document.getElementById("sendButton");
    sendButton.disabled = true;
    this.addTyping();
    window.VoiceAssistant?.setState(window.VoiceAssistant.STATES.GENERATING_RESPONSE);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 45000);

    try {
      const response = await fetch(`${API_BASE}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          question: clean,
          history: historyForRequest,
          language: document.getElementById("languageSelect").value
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || "Request failed");

      this.removeTyping();
      this.addMessage("assistant", data.answer, data.sources || [], data.documents || []);
      this.history.push({ role: "assistant", content: data.answer });

      const input = document.getElementById("questionInput");
      if (input) {
        input.value = "";
        input.style.height = "auto";
      }

      if (document.getElementById("autoSpeak")?.checked) {
        window.VoiceAssistant.speak(data.answer);
      } else {
        window.VoiceAssistant?.setState(window.VoiceAssistant.STATES.COMPLETED);
        setTimeout(() => {
          if (window.VoiceAssistant?.state === window.VoiceAssistant.STATES.COMPLETED) {
            window.VoiceAssistant.setState(window.VoiceAssistant.STATES.IDLE);
          }
        }, 600);
      }
    } catch (error) {
      this.removeTyping();
      const isTimeout = error?.name === "AbortError";
      const connectionError = error instanceof TypeError;
      const message = isTimeout
        ? "The server took too long to respond. Please try again."
        : connectionError
          ? `Cannot reach the backend at ${API_BASE}. Confirm FastAPI is running and that CORS_ORIGINS allows this frontend.`
          : error.message;
      const prefix = isTimeout
        ? "Request timed out."
        : connectionError
          ? "I couldn't connect to the assistant service."
          : "The assistant could not process this question.";
      this.addMessage("assistant", `${prefix} ${message}`);
      window.VoiceAssistant?.setState(window.VoiceAssistant.STATES.ERROR, "request-failed");
    } finally {
      clearTimeout(timeoutId);
      this._isSending = false;
      sendButton.disabled = false;
      document.getElementById("questionInput").focus();
    }
  },

  addMessage(role, content, sources = [], documents = []) {
    const area = document.getElementById("chatMessages");
    const wrap = document.createElement("div"); wrap.className = `message ${role}`;
    const avatar = document.createElement("div"); avatar.className = "message-avatar"; avatar.textContent = role === "user" ? "YOU" : "AI";
    const bodyWrap = document.createElement("div");
    const body = document.createElement("div"); body.className = "message-body"; body.textContent = content;
    bodyWrap.appendChild(body);

    if (documents.length > 0) {
      const attachments = document.createElement("div");
      attachments.className = "document-attachments";
      documents.forEach(doc => attachments.appendChild(this._createDocumentCard(doc)));
      bodyWrap.appendChild(attachments);
    }

    if (sources.length) {
      const source = document.createElement("div"); source.className = "source-line"; source.textContent = "Sources: " + sources.join(", ");
      bodyWrap.appendChild(source);
    }
    if (role === "assistant") {
      const actions = document.createElement("div"); actions.className = "message-actions";
      const speak = document.createElement("button"); speak.textContent = "▶ Read aloud"; speak.onclick = () => window.VoiceAssistant.speak(content);
      const stop = document.createElement("button"); stop.textContent = "■ Stop audio"; stop.onclick = () => window.VoiceAssistant.stopSpeaking();
      const copy = document.createElement("button"); copy.textContent = "Copy"; copy.onclick = () => navigator.clipboard?.writeText(content);
      actions.append(speak, stop, copy); bodyWrap.appendChild(actions);
    }
    wrap.append(avatar, bodyWrap); area.appendChild(wrap); area.scrollTop = area.scrollHeight;
  },

  _createDocumentCard(doc) {
    const card = document.createElement("div");
    card.className = "doc-card";

    const iconWrap = document.createElement("div");
    iconWrap.className = "doc-card-icon";
    iconWrap.textContent = (doc.file_type || "PDF").toUpperCase();

    const info = document.createElement("div");
    info.className = "doc-card-info";

    const name = document.createElement("strong");
    name.textContent = doc.filename;

    const meta = document.createElement("small");
    const typePart = (doc.file_type || "pdf").toUpperCase() + " Document";
    const sizePart = doc.file_size ? " · " + this._formatSize(doc.file_size) : "";
    meta.textContent = typePart + sizePart;

    info.appendChild(name);
    info.appendChild(meta);

    const btn = document.createElement("a");
    btn.className = "doc-card-download";
    btn.href = `${API_BASE}/api/documents/${doc.document_id}/download`;
    btn.target = "_blank";
    btn.rel = "noopener";
    btn.download = doc.filename;
    btn.innerHTML = '<span class="dl-icon">↓</span> Download PDF';

    card.appendChild(iconWrap);
    card.appendChild(info);
    card.appendChild(btn);
    return card;
  },

  _formatSize(bytes) {
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  },

  addTyping() {
    const el = document.createElement("div"); el.className = "typing"; el.id = "typingIndicator"; el.textContent = "✦ Searching department documents...";
    document.getElementById("chatMessages").appendChild(el);
  },

  removeTyping() { document.getElementById("typingIndicator")?.remove(); },

  reset() {
    this.history = [];
    document.getElementById("chatMessages").innerHTML = "";
    document.getElementById("welcome").classList.remove("hidden");
  }
};
