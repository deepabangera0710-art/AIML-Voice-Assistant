const API_BASE = "http://127.0.0.1:8000";
window.ChatAssistant = {
  history: [],
  _isSending: false,
  _handledRequestIds: new Set(),
  _pendingMode: null, // null | "summarize" | "quiz"

  async send(question, requestId = null) {
    const clean = (question || "").trim();
    if (!clean) return;

    if (this._isSending) return;
    if (requestId && this._handledRequestIds.has(requestId)) return;
    if (requestId) this._handledRequestIds.add(requestId);

    // If the assistant just asked "Which subject would you like me to summarize / quiz?",
    // route typed/spoken subject name directly to the matching workflow.
    if (this._pendingMode === "summarize") {
      this._pendingMode = null;
      document.getElementById("welcome").classList.add("hidden");
      this.addMessage("user", clean);
      await this.runSummarize(null, clean);
      return;
    }
    if (this._pendingMode === "quiz") {
      this._pendingMode = null;
      document.getElementById("welcome").classList.add("hidden");
      this.addMessage("user", clean);
      // Resolve subject by name from public drive list
      try {
        const res = await fetch(`${API_BASE}/api/drive/public/subjects`);
        const data = await res.json();
        const q = clean.toLowerCase();
        const match = (data.subjects || []).find(
          s => s.subject_name.toLowerCase() === q ||
               (s.subject_code && s.subject_code.toLowerCase() === q) ||
               s.subject_name.toLowerCase().includes(q)
        );
        await this.runQuiz(match ? match.subject_id : null);
      } catch (_) {
        await this.runQuiz(null);
      }
      return;
    }

    this._isSending = true;
    document.getElementById("welcome").classList.add("hidden");
    this.addMessage("user", clean);

    const historyForRequest = this.history.slice(-8);
    this.history.push({ role: "user", content: clean });

    const sendButton = document.getElementById("sendButton");
    sendButton.disabled = true;
    this.addTyping("✦ Searching department documents...");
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

      this._finishResponseSpeech(data.answer);
    } catch (error) {
      this._handleRequestError(error);
    } finally {
      clearTimeout(timeoutId);
      this._isSending = false;
      sendButton.disabled = false;
      document.getElementById("questionInput").focus();
    }
  },

  async startSummarizeFlow() {
    if (this._isSending) return;
    document.getElementById("welcome").classList.add("hidden");
    this._pendingMode = "summarize";

    const subjects = await this._fetchSubjectsSafe();
    const msgWrap = this.addMessage(
      "assistant",
      "Sure! Which subject would you like me to summarize?"
    );

    const pills = document.createElement("div");
    pills.className = "action-subject-pills";

    subjects.forEach(s => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "subject-choice-pill";
      const code = s.subject_code ? ` (${s.subject_code})` : "";
      btn.textContent = `${s.subject_name}${code} · ${s.document_count || 0} doc${s.document_count === 1 ? "" : "s"}`;
      btn.onclick = () => {
        pills.querySelectorAll("button").forEach(b => (b.disabled = true));
        this._pendingMode = null;
        this.addMessage("user", `Summarize ${s.subject_name}${code}`);
        this.runSummarize(s.subject_id, s.subject_name);
      };
      pills.appendChild(btn);
    });

    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "subject-choice-pill";
    allBtn.textContent = "All Uploaded Notes";
    allBtn.onclick = () => {
      pills.querySelectorAll("button").forEach(b => (b.disabled = true));
      this._pendingMode = null;
      this.addMessage("user", "Summarize all uploaded notes");
      this.runSummarize("__all__", "All Uploaded Notes");
    };
    pills.appendChild(allBtn);

    msgWrap.querySelector(".message-body").appendChild(pills);
    const area = document.getElementById("chatMessages");
    area.scrollTop = area.scrollHeight;
  },

  async runSummarize(subjectId, subjectName) {
    if (this._isSending) return;
    this._isSending = true;
    const sendButton = document.getElementById("sendButton");
    sendButton.disabled = true;
    this.addTyping("✦ Reading and summarizing uploaded notes...");
    window.VoiceAssistant?.setState(window.VoiceAssistant.STATES.GENERATING_RESPONSE);

    try {
      const res = await fetch(`${API_BASE}/api/chat/summarize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject_id: subjectId, subject_name: subjectName })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Could not summarize notes.");
      this.removeTyping();
      this.addMessage("assistant", data.answer, data.sources || []);
      this.history.push({ role: "assistant", content: data.answer });
      this._finishResponseSpeech(data.answer);
    } catch (error) {
      this._handleRequestError(error);
    } finally {
      this._isSending = false;
      sendButton.disabled = false;
    }
  },

  async startQuizFlow() {
    if (this._isSending) return;
    document.getElementById("welcome").classList.add("hidden");
    this._pendingMode = "quiz";

    const subjects = await this._fetchSubjectsSafe();
    const withDocs = subjects.filter(s => (s.document_count || 0) > 0);

    if (!withDocs.length && !subjects.length) {
      this._pendingMode = null;
      await this.runQuiz(null);
      return;
    }

    const msgWrap = this.addMessage(
      "assistant",
      "Sure! Which subject would you like a quiz on? Pick a subject below or click Auto-select to generate questions from your uploaded notes."
    );

    const pills = document.createElement("div");
    pills.className = "action-subject-pills";

    withDocs.forEach(s => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "subject-choice-pill";
      const code = s.subject_code ? ` (${s.subject_code})` : "";
      btn.textContent = `${s.subject_name}${code}`;
      btn.onclick = () => {
        pills.querySelectorAll("button").forEach(b => (b.disabled = true));
        this._pendingMode = null;
        this.addMessage("user", `Generate quiz for ${s.subject_name}${code}`);
        this.runQuiz(s.subject_id);
      };
      pills.appendChild(btn);
    });

    const autoBtn = document.createElement("button");
    autoBtn.type = "button";
    autoBtn.className = "subject-choice-pill";
    autoBtn.textContent = "🎲 Auto-select Subject";
    autoBtn.onclick = () => {
      pills.querySelectorAll("button").forEach(b => (b.disabled = true));
      this._pendingMode = null;
      this.addMessage("user", "Generate quiz from uploaded notes");
      this.runQuiz(null);
    };
    pills.appendChild(autoBtn);

    msgWrap.querySelector(".message-body").appendChild(pills);
    const area = document.getElementById("chatMessages");
    area.scrollTop = area.scrollHeight;
  },

  async runQuiz(subjectId = null, numQuestions = 5) {
    if (this._isSending) return;
    this._isSending = true;
    const sendButton = document.getElementById("sendButton");
    sendButton.disabled = true;
    this.addTyping("✦ Generating quiz questions from your notes...");
    window.VoiceAssistant?.setState(window.VoiceAssistant.STATES.GENERATING_RESPONSE);

    try {
      const res = await fetch(`${API_BASE}/api/chat/quiz`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subject_id: subjectId, num_questions: numQuestions })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Could not generate quiz.");
      this.removeTyping();

      if (!data.found || !data.questions?.length) {
        this.addMessage("assistant", data.answer || "No uploaded study materials were found to generate a quiz.");
        this._finishResponseSpeech(data.answer || "");
        return;
      }

      const intro = `Here is a ${data.questions.length}-question quiz generated from your ${data.subject_name} notes. Select your answers below and submit to check your score!`;
      const msgWrap = this.addMessage("assistant", intro, data.sources || []);
      const quizEl = this._createInteractiveQuizCard(data, subjectId);
      msgWrap.querySelector(".message-body").appendChild(quizEl);

      const area = document.getElementById("chatMessages");
      area.scrollTop = area.scrollHeight;
      this._finishResponseSpeech(intro);
    } catch (error) {
      this._handleRequestError(error);
    } finally {
      this._isSending = false;
      sendButton.disabled = false;
    }
  },

  _createInteractiveQuizCard(quizData, subjectId) {
    const card = document.createElement("div");
    card.className = "quiz-card";

    const header = document.createElement("div");
    header.className = "quiz-header";
    const h3 = document.createElement("h3");
    h3.textContent = quizData.title || "Practice Quiz";
    const sub = document.createElement("small");
    sub.textContent = `${quizData.questions.length} MCQs · ${quizData.subject_name || ""}`;
    header.append(h3, sub);
    card.appendChild(header);

    const quizUid = `quiz_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const questionEls = [];

    quizData.questions.forEach((q, qi) => {
      const qWrap = document.createElement("div");
      qWrap.className = "quiz-question";

      const qTitle = document.createElement("div");
      qTitle.className = "quiz-q-title";
      qTitle.textContent = `${qi + 1}. ${q.question}`;

      const optsWrap = document.createElement("div");
      optsWrap.className = "quiz-options";
      const optLabels = [];

      q.options.forEach((optText, oi) => {
        const label = document.createElement("label");
        label.className = "quiz-option";
        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = `${quizUid}_q${qi}`;
        radio.value = String(oi);
        const span = document.createElement("span");
        span.textContent = optText;
        label.append(radio, span);
        optsWrap.appendChild(label);
        optLabels.push({ label, radio });
      });

      const exp = document.createElement("div");
      exp.className = "quiz-explanation hidden";
      exp.textContent = q.explanation ? `Explanation: ${q.explanation}` : "";

      qWrap.append(qTitle, optsWrap, exp);
      card.appendChild(qWrap);
      questionEls.push({ q, optLabels, exp });
    });

    const resultBanner = document.createElement("div");
    resultBanner.className = "quiz-result-banner hidden";

    const actions = document.createElement("div");
    actions.className = "quiz-actions";

    const submitBtn = document.createElement("button");
    submitBtn.type = "button";
    submitBtn.className = "quiz-btn-primary";
    submitBtn.textContent = "Submit Quiz";

    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "quiz-btn-secondary hidden";
    retryBtn.textContent = "Retry Quiz";

    const newQuizBtn = document.createElement("button");
    newQuizBtn.type = "button";
    newQuizBtn.className = "quiz-btn-secondary";
    newQuizBtn.textContent = "Generate New Quiz";

    submitBtn.onclick = () => {
      let score = 0;
      questionEls.forEach(({ q, optLabels, exp }) => {
        const selected = optLabels.find(o => o.radio.checked);
        const selectedIdx = selected ? Number(selected.radio.value) : -1;
        optLabels.forEach(({ label, radio }, idx) => {
          radio.disabled = true;
          label.classList.remove("is-correct", "is-wrong");
          if (idx === q.correct_index) label.classList.add("is-correct");
          else if (idx === selectedIdx && idx !== q.correct_index) label.classList.add("is-wrong");
        });
        if (selectedIdx === q.correct_index) score++;
        if (q.explanation) exp.classList.remove("hidden");
      });
      const pct = Math.round((score / quizData.questions.length) * 100);
      resultBanner.innerHTML = `<span>Your Score: ${score} / ${quizData.questions.length} (${pct}%)</span><span>${pct >= 70 ? "Great job!" : "Keep revising!"}</span>`;
      resultBanner.classList.remove("hidden");
      submitBtn.classList.add("hidden");
      retryBtn.classList.remove("hidden");
    };

    retryBtn.onclick = () => {
      questionEls.forEach(({ optLabels, exp }) => {
        optLabels.forEach(({ label, radio }) => {
          radio.disabled = false;
          radio.checked = false;
          label.classList.remove("is-correct", "is-wrong");
        });
        exp.classList.add("hidden");
      });
      resultBanner.classList.add("hidden");
      submitBtn.classList.remove("hidden");
      retryBtn.classList.add("hidden");
    };

    newQuizBtn.onclick = () => {
      this.runQuiz(subjectId, quizData.questions.length);
    };

    actions.append(submitBtn, retryBtn, newQuizBtn);
    card.append(resultBanner, actions);
    return card;
  },

  async _fetchSubjectsSafe() {
    try {
      const res = await fetch(`${API_BASE}/api/drive/public/subjects`);
      if (!res.ok) return [];
      const data = await res.json();
      return data.subjects || [];
    } catch (_) {
      return [];
    }
  },

  _finishResponseSpeech(text) {
    if (document.getElementById("autoSpeak")?.checked && text) {
      window.VoiceAssistant.speak(text);
    } else {
      window.VoiceAssistant?.setState(window.VoiceAssistant.STATES.COMPLETED);
      setTimeout(() => {
        if (window.VoiceAssistant?.state === window.VoiceAssistant.STATES.COMPLETED) {
          window.VoiceAssistant.setState(window.VoiceAssistant.STATES.IDLE);
        }
      }, 600);
    }
  },

  _handleRequestError(error) {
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
        : "The assistant could not process this request.";
    this.addMessage("assistant", `${prefix} ${message}`);
    window.VoiceAssistant?.setState(window.VoiceAssistant.STATES.ERROR, "request-failed");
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
    return wrap;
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

  addTyping(label = "✦ Searching department documents...") {
    this.removeTyping();
    const el = document.createElement("div");
    el.className = "typing";
    el.id = "typingIndicator";
    el.textContent = label;
    document.getElementById("chatMessages").appendChild(el);
  },

  removeTyping() { document.getElementById("typingIndicator")?.remove(); },

  reset() {
    this.history = [];
    this._pendingMode = null;
    document.getElementById("chatMessages").innerHTML = "";
    document.getElementById("welcome").classList.remove("hidden");
  }
};
