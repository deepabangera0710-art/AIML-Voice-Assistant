/* ══════════════════════════════════════════════════════════════
   VTU 2022 Voice-Based SGPA Calculator Frontend Module
   Reuses ChatAssistant & VoiceAssistant without altering them.
   ══════════════════════════════════════════════════════════════ */
window.SGPACalculator = {
  active: false,
  sessionId: `sgpa_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,

  isLikelySGPAQuery(text) {
    const q = (text || "").toLowerCase().trim();
    if (!q) return false;
    return (
      /\b(calculate|compute|find|help me calculate|start)\b.{0,35}\b(sgpa|semester gpa|vtu gpa)\b/.test(q) ||
      /\b(sgpa|semester gpa)\s+calculator\b/.test(q) ||
      /\b(what is|explain|define|meaning of|formula for|how is)\b.{0,20}\b(sgpa|gpa)\b/.test(q)
    );
  },

  async tryHandle(cleanText) {
    if (!this.active && !this.isLikelySGPAQuery(cleanText)) {
      return false;
    }

    window.ChatAssistant._isSending = true;
    document.getElementById("welcome")?.classList.add("hidden");
    window.ChatAssistant.addMessage("user", cleanText);

    const sendButton = document.getElementById("sendButton");
    if (sendButton) sendButton.disabled = true;
    window.ChatAssistant.addTyping("✦ Calculating VTU 2022 SGPA...");
    window.VoiceAssistant?.setState(window.VoiceAssistant.STATES.GENERATING_RESPONSE);

    try {
      const res = await fetch(`${API_BASE}/api/sgpa/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: cleanText,
          session_id: this.sessionId
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || "Could not process SGPA request.");
      }

      window.ChatAssistant.removeTyping();

      if (!data.handled) {
        this.active = false;
        window.ChatAssistant._isSending = false;
        if (sendButton) sendButton.disabled = false;
        return false;
      }

      this.active = Boolean(data.active);
      const msgWrap = window.ChatAssistant.addMessage("assistant", data.answer || "");

      if (data.result && msgWrap) {
        const card = this._buildResultCard(data.result);
        msgWrap.querySelector(".message-body")?.appendChild(card);
        const area = document.getElementById("chatMessages");
        if (area) area.scrollTop = area.scrollHeight;
      }

      window.ChatAssistant._finishResponseSpeech(data.spoken_text || data.answer || "");
      return true;
    } catch (err) {
      window.ChatAssistant._handleRequestError(err);
      return true;
    } finally {
      window.ChatAssistant._isSending = false;
      if (sendButton) sendButton.disabled = false;
    }
  },

  reset() {
    this.active = false;
    fetch(`${API_BASE}/api/sgpa/reset?session_id=${encodeURIComponent(this.sessionId)}`, {
      method: "POST"
    }).catch(() => {});
  },

  _buildResultCard(res) {
    const card = document.createElement("div");
    card.className = "sgpa-result-card";

    const header = document.createElement("div");
    header.className = "sgpa-result-header";
    const title = document.createElement("h4");
    title.textContent = `VTU ${res.scheme || "2022"} · Semester ${res.semester} SGPA Summary`;
    const badge = document.createElement("span");
    badge.className = "sgpa-badge";
    badge.textContent = `SGPA: ${Number(res.sgpa).toFixed(2)}`;
    header.append(title, badge);
    card.appendChild(header);

    if (res.optional_subject) {
      const optLine = document.createElement("div");
      optLine.className = "sgpa-opt-line";
      optLine.textContent = `Selected Optional Subject (0 Credits, excluded from SGPA): ${res.optional_subject.course_code} — ${res.optional_subject.subject_name}`;
      card.appendChild(optLine);
    }

    const tableWrap = document.createElement("div");
    tableWrap.className = "sgpa-table-wrap";
    const table = document.createElement("table");
    table.className = "sgpa-table";

    const thead = document.createElement("thead");
    thead.innerHTML = `
      <tr>
        <th>Code</th>
        <th>Subject</th>
        <th>Credits</th>
        <th>Marks</th>
        <th>Grade</th>
        <th>GP</th>
        <th>C × G</th>
      </tr>
    `;
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    (res.subjects || []).forEach(row => {
      const tr = document.createElement("tr");
      const cells = [
        row.course_code,
        row.subject_name,
        String(row.credits),
        String(row.marks),
        row.grade,
        String(row.grade_points),
        String(row.weighted_points)
      ];
      cells.forEach(val => {
        const td = document.createElement("td");
        td.textContent = val;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    card.appendChild(tableWrap);

    const footer = document.createElement("div");
    footer.className = "sgpa-result-footer";
    footer.innerHTML = `
      <span>Total Credits: <strong>${res.total_credits}</strong></span>
      <span>Total Credit Points (ΣCi×Gi): <strong>${res.total_weighted_points}</strong></span>
      <span>Final SGPA: <strong>${Number(res.sgpa).toFixed(2)}</strong></span>
    `;
    card.appendChild(footer);

    return card;
  }
};
