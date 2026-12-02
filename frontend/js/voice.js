/* ══════════════════════════════════════════════════════════════
   AIML Assistant — Continuous Voice Pipeline, Endpointing & TTS
   State Machine:
     IDLE -> LISTENING -> SPEECH_DETECTED -> PROCESSING_SPEECH
     -> GENERATING_RESPONSE -> SPEAKING -> COMPLETED -> IDLE (or ERROR)
   ══════════════════════════════════════════════════════════════ */
window.VoiceAssistant = {
  STATES: {
    IDLE: "IDLE",
    LISTENING: "LISTENING",
    SPEECH_DETECTED: "SPEECH_DETECTED",
    PROCESSING_SPEECH: "PROCESSING_SPEECH",
    GENERATING_RESPONSE: "GENERATING_RESPONSE",
    SPEAKING: "SPEAKING",
    COMPLETED: "COMPLETED",
    ERROR: "ERROR",
  },

  state: "IDLE",
  recognition: null,
  mediaStream: null,
  selectedVoice: null,
  conversationMode: false,

  // Endpointing & utterance accumulation
  silenceThresholdMs: 1100, // 1.1s silence after interim speech = utterance complete
  finalSilenceMs: 650,      // 0.65s after a finalized phrase with no interim
  maxRecordingMs: 90000,    // 90s safety ceiling for long academic questions
  _silenceTimer: null,
  _maxTimer: null,
  _finalTranscript: "",
  _interimTranscript: "",
  _lastResultSignature: "",
  _isFinalizing: false,
  _manualStop: false,
  _restartCount: 0,
  _maxRestarts: 4,
  _requestCounter: 0,
  _activeUtteranceId: null,
  _submittedUtteranceIds: new Set(),

  // TTS queue state
  _ttsSessionId: 0,
  _ttsQueue: [],
  _isSpeaking: false,
  _ttsWatchdog: null,
  _ttsStartTimer: null,

  // Callbacks
  conversationCallback: null,
  conversationStateCallback: null,

  init() {
    const loadVoices = () => {
      const select = document.getElementById("voiceSelect");
      if (!select || !("speechSynthesis" in window)) return;

      const voices = window.speechSynthesis.getVoices();
      const language = document.getElementById("languageSelect")?.value || "en-IN";
      const languagePrefix = language.split("-")[0].toLowerCase();
      const preferredVoices = voices.filter(v => v.lang.toLowerCase().startsWith(languagePrefix));

      select.innerHTML = '<option value="">System voice</option>';
      preferredVoices.forEach(voice => {
        const option = document.createElement("option");
        option.value = String(voices.indexOf(voice));
        option.textContent = `${voice.name} (${voice.lang})`;
        select.appendChild(option);
      });

      const saved = localStorage.getItem("aimlVoiceIndex");
      if (saved !== null && select.querySelector(`option[value="${saved}"]`)) {
        select.value = saved;
      } else if (preferredVoices.length) {
        const naturalIdx = preferredVoices.findIndex(v =>
          /natural|neural|google|aria|jenny|neerja|prabhat|rishi|veena/i.test(`${v.name} ${v.voiceURI}`)
        );
        select.value = String(voices.indexOf(preferredVoices[naturalIdx >= 0 ? naturalIdx : 0]));
      }
      this.updateSelectedVoice();
    };

    if (window.speechSynthesis) {
      if (window.speechSynthesis.getVoices().length) loadVoices();
      window.speechSynthesis.addEventListener("voiceschanged", loadVoices);
    }

    const voiceSelect = document.getElementById("voiceSelect");
    voiceSelect?.addEventListener("change", () => {
      localStorage.setItem("aimlVoiceIndex", voiceSelect.value);
      this.updateSelectedVoice();
    });

    document.getElementById("languageSelect")?.addEventListener("change", loadVoices);
  },

  updateSelectedVoice() {
    const select = document.getElementById("voiceSelect");
    if (!select || !("speechSynthesis" in window)) return;
    const voices = window.speechSynthesis.getVoices();
    this.selectedVoice = select.value === "" ? null : voices[Number(select.value)] || null;
  },

  setState(nextState, detail = "") {
    const valid = Object.values(this.STATES);
    if (!valid.includes(nextState)) return;

    this.state = nextState;

    // Sync UI status text & orb animation state accurately
    const statusText = document.getElementById("orbStatusText");
    const statusMap = {
      IDLE: "Ready...",
      LISTENING: "Listening...",
      SPEECH_DETECTED: "Speech detected...",
      PROCESSING_SPEECH: "Processing speech...",
      GENERATING_RESPONSE: "Thinking...",
      SPEAKING: "Speaking...",
      COMPLETED: "Completed",
      ERROR: detail || "Microphone error",
    };

    const orbMap = {
      IDLE: "idle",
      LISTENING: "listening",
      SPEECH_DETECTED: "listening",
      PROCESSING_SPEECH: "thinking",
      GENERATING_RESPONSE: "thinking",
      SPEAKING: "speaking",
      COMPLETED: "idle",
      ERROR: "idle",
    };

    if (window.OrbController) {
      window.OrbController.setState(orbMap[nextState] || "idle");
    }
    if (statusText) {
      statusText.textContent = statusMap[nextState] || "Ready...";
    }

    const micBtn = document.getElementById("micButton");
    if (micBtn) {
      micBtn.classList.toggle(
        "listening",
        nextState === this.STATES.LISTENING || nextState === this.STATES.SPEECH_DETECTED
      );
    }

    if (typeof this.conversationStateCallback === "function") {
      this.conversationStateCallback(nextState, detail);
    }
  },

  isBusy() {
    return (
      this.state === this.STATES.PROCESSING_SPEECH ||
      this.state === this.STATES.GENERATING_RESPONSE
    );
  },

  async start(onText, onState) {
    // Prevent starting a new recording while an utterance is actively being processed
    if (this.isBusy()) {
      return;
    }

    this.conversationCallback = onText;
    this.conversationStateCallback = onState;

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      this.setState(this.STATES.ERROR, "unsupported");
      return;
    }

    // Stop any overlapping TTS playback before listening
    this.stopSpeaking();
    this._cleanupRecognition();

    this.conversationMode = true;
    this._manualStop = false;
    this._isFinalizing = false;
    this._restartCount = 0;
    this._finalTranscript = "";
    this._interimTranscript = "";
    this._lastResultSignature = "";
    this._activeUtteranceId = `utt-${Date.now()}-${++this._requestCounter}`;

    // Start SpeechRecognition synchronously in user gesture for instant mic activation
    this.setState(this.STATES.LISTENING);
    this._startRecognitionInstance(SpeechRecognition);

    // Optional non-blocking mic stream for audio-reactive orb visualization (delayed slightly to avoid mic contention)
    if (navigator.mediaDevices?.getUserMedia) {
      setTimeout(() => {
        if (!this.conversationMode || this._isFinalizing || this._manualStop) return;
        navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        }).then(stream => {
          if (!this.conversationMode || this._isFinalizing || this._manualStop) {
            stream.getTracks().forEach(t => t.stop());
            return;
          }
          this.mediaStream = stream;
          window.OrbController?.attachAudioStream?.(stream);
        }).catch(() => {
          this.mediaStream = null;
        });
      }, 250);
    }

    // Safety ceiling for very long sessions
    clearTimeout(this._maxTimer);
    this._maxTimer = setTimeout(() => {
      if (this.conversationMode && !this._isFinalizing) {
        this._finalizeUtterance();
      }
    }, this.maxRecordingMs);
  },

  _startRecognitionInstance(SpeechRecognition) {
    if (!this.conversationMode || this._isFinalizing || this._manualStop) return;

    const recognition = new SpeechRecognition();
    recognition.lang = document.getElementById("languageSelect")?.value || "en-IN";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      if (!this._isFinalizing && this.state === this.STATES.IDLE) {
        this.setState(this.STATES.LISTENING);
      }
    };

    recognition.onresult = event => {
      if (this._isFinalizing || !this.conversationMode) return;

      let sessionFinal = "";
      let sessionInterim = "";

      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = (res[0]?.transcript || "").trim();
        if (!transcript) continue;
        if (res.isFinal) {
          sessionFinal += (sessionFinal ? " " : "") + transcript;
        } else {
          sessionInterim += (sessionInterim ? " " : "") + transcript;
        }
      }

      // Deduplicate repeated identical recognition payloads
      const sig = `${sessionFinal}|${sessionInterim}`;
      if (sig === this._lastResultSignature) return;
      this._lastResultSignature = sig;

      if (sessionFinal) {
        this._segmentFinal = sessionFinal;
      }
      this._interimTranscript = sessionInterim;

      const combinedPreview = this._combineTranscript(
        this._finalTranscript,
        this._segmentFinal || "",
        this._interimTranscript
      );

      if (combinedPreview) {
        this._restartCount = 0;
        this.setState(this.STATES.SPEECH_DETECTED);
        const input = document.getElementById("questionInput");
        if (input) {
          input.value = combinedPreview;
          input.style.height = "auto";
          input.style.height = Math.min(input.scrollHeight, 130) + "px";
        }
        // Finalize faster when a complete final segment is received with no pending interim speech
        const waitMs = (sessionFinal && !sessionInterim) ? this.finalSilenceMs : this.silenceThresholdMs;
        this._resetSilenceTimer(waitMs);
      }
    };

    recognition.onerror = event => {
      const err = event?.error || "error";
      if (err === "no-speech") {
        const captured = this._combineTranscript(this._finalTranscript, this._segmentFinal || "", this._interimTranscript);
        if (captured) {
          this._finalizeUtterance();
        }
        return;
      }
      if (err === "aborted" && !this._manualStop) {
        return;
      }
      this._manualStop = true;
      this.conversationMode = false;
      this._cleanupAll();
      this.setState(this.STATES.ERROR, err);
      setTimeout(() => {
        if (this.state === this.STATES.ERROR) {
          this.setState(this.STATES.IDLE);
        }
      }, 2500);
    };

    recognition.onend = () => {
      // Commit any final segment from this recognition instance before restarting or finishing
      if (this._segmentFinal) {
        this._finalTranscript = this._combineTranscript(this._finalTranscript, this._segmentFinal, "");
        this._segmentFinal = "";
      }

      if (this._manualStop || this._isFinalizing || !this.conversationMode) {
        return;
      }

      // If we already captured speech and no interim is pending, finalize promptly
      if (this._finalTranscript && !this._interimTranscript) {
        this._finalizeUtterance();
        return;
      }

      // Browser ended recognition early -> seamlessly restart up to _maxRestarts
      if (this._restartCount < this._maxRestarts) {
        this._restartCount += 1;
        setTimeout(() => {
          if (this.conversationMode && !this._isFinalizing && !this._manualStop) {
            this._startRecognitionInstance(SpeechRecognition);
          }
        }, 100);
      } else {
        this._finalizeUtterance();
      }
    };

    this._segmentFinal = "";
    this.recognition = recognition;
    try {
      recognition.start();
    } catch (_) {
      this._manualStop = true;
      this.conversationMode = false;
      this._cleanupAll();
      this.setState(this.STATES.ERROR, "start-failed");
    }
  },

  _combineTranscript(base, segment, interim) {
    return [base, segment, interim]
      .map(s => (s || "").trim())
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  },

  _resetSilenceTimer(delayMs = this.silenceThresholdMs) {
    clearTimeout(this._silenceTimer);
    this._silenceTimer = setTimeout(() => {
      if (this.conversationMode && !this._isFinalizing) {
        this._finalizeUtterance();
      }
    }, delayMs);
  },

  _finalizeUtterance() {
    if (this._isFinalizing) return;
    this._isFinalizing = true;
    this.conversationMode = false;

    clearTimeout(this._silenceTimer);
    clearTimeout(this._maxTimer);

    const fullText = this._combineTranscript(
      this._finalTranscript,
      this._segmentFinal || "",
      this._interimTranscript
    );

    const utteranceId = this._activeUtteranceId;
    this._cleanupAll();

    if (!fullText) {
      this.setState(this.STATES.IDLE);
      return;
    }

    // Strict deduplication: never submit the same utterance ID twice
    if (!utteranceId || this._submittedUtteranceIds.has(utteranceId)) {
      this.setState(this.STATES.IDLE);
      return;
    }
    this._submittedUtteranceIds.add(utteranceId);

    this.setState(this.STATES.PROCESSING_SPEECH);

    if (typeof this.conversationCallback === "function") {
      this.conversationCallback(fullText, utteranceId);
    }
  },

  stop(submitIfCaptured = false) {
    if (submitIfCaptured && !this._isFinalizing) {
      const captured = this._combineTranscript(
        this._finalTranscript,
        this._segmentFinal || "",
        this._interimTranscript
      );
      if (captured) {
        this._finalizeUtterance();
        return;
      }
    }

    this._manualStop = true;
    this.conversationMode = false;
    this._isFinalizing = false;
    this._cleanupAll();
    if (!this._isSpeaking) {
      this.setState(this.STATES.IDLE);
    }
  },

  _cleanupRecognition() {
    if (this.recognition) {
      try {
        this.recognition.onresult = null;
        this.recognition.onerror = null;
        this.recognition.onend = null;
        this.recognition.stop();
      } catch (_) {}
      this.recognition = null;
    }
  },

  _cleanupAll() {
    clearTimeout(this._silenceTimer);
    clearTimeout(this._maxTimer);
    this._silenceTimer = null;
    this._maxTimer = null;
    this._cleanupRecognition();
    if (this.mediaStream) {
      try {
        this.mediaStream.getTracks().forEach(track => track.stop());
      } catch (_) {}
      this.mediaStream = null;
    }
  },

  // ── Natural Chunked Text-to-Speech ─────────────────────────────

  _prepareSpokenText(rawText) {
    return String(rawText || "")
      .replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1") // markdown links
      .replace(/```[\s\S]*?```/g, " code snippet ") // code blocks
      .replace(/[*_~`>#]/g, "")                 // markdown formatting
      .replace(/^\s*[-+•]\s+/gm, "")             // bullet markers
      .replace(/^\s*\d+[.)]\s+/gm, "")           // numbered list prefixes
      .replace(/\be\.g\.,?/gi, "for example,")
      .replace(/\bi\.e\.,?/gi, "that is,")
      .replace(/\betc\./gi, "and so on.")
      .replace(/\s&\s/g, " and ")
      .replace(/\r?\n{2,}/g, ". ")
      .replace(/\r?\n/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  },

  _splitIntoSpeechChunks(text, maxLen = 210) {
    const sentences = text.match(/[^.!?]+[.!?]*\s*/g) || [text];
    const chunks = [];
    let current = "";

    for (const s of sentences) {
      const clean = s.trim();
      if (!clean) continue;
      if ((current + " " + clean).trim().length <= maxLen) {
        current = (current + " " + clean).trim();
      } else {
        if (current) chunks.push(current);
        current = clean;
      }
    }
    if (current) chunks.push(current);
    return chunks.length ? chunks : [text];
  },

  speak(text) {
    if (!("speechSynthesis" in window)) return false;
    const spokenText = this._prepareSpokenText(text);
    if (!spokenText) return false;

    this.stopSpeaking();

    const sessionId = ++this._ttsSessionId;
    this._ttsQueue = this._splitIntoSpeechChunks(spokenText);
    this._isSpeaking = true;
    this.setState(this.STATES.SPEAKING);

    const lang = document.getElementById("languageSelect")?.value || "en-IN";
    const rate = Number(document.getElementById("voiceSpeed")?.value || 1);
    this.updateSelectedVoice();

    const speakNext = index => {
      clearTimeout(this._ttsWatchdog);
      if (sessionId !== this._ttsSessionId || !this._isSpeaking) return;
      if (index >= this._ttsQueue.length) {
        this._isSpeaking = false;
        this.setState(this.STATES.COMPLETED);
        setTimeout(() => {
          if (this.state === this.STATES.COMPLETED) {
            this.setState(this.STATES.IDLE);
          }
        }, 700);
        return;
      }

      const chunkText = this._ttsQueue[index];
      const utterance = new SpeechSynthesisUtterance(chunkText);
      utterance.lang = lang;
      utterance.rate = rate;
      utterance.pitch = 1.0;
      if (this.selectedVoice) utterance.voice = this.selectedVoice;

      let advanced = false;
      const advance = () => {
        if (advanced || sessionId !== this._ttsSessionId) return;
        advanced = true;
        clearTimeout(this._ttsWatchdog);
        speakNext(index + 1);
      };

      utterance.onend = advance;
      utterance.onerror = () => {
        if (sessionId === this._ttsSessionId) {
          clearTimeout(this._ttsWatchdog);
          this._isSpeaking = false;
          this.setState(this.STATES.IDLE);
        }
      };

      // Watchdog in case Chrome drops speechSynthesis.onend
      const maxChunkMs = Math.max(8000, Math.round((chunkText.length * 140) / Math.max(0.5, rate)));
      this._ttsWatchdog = setTimeout(advance, maxChunkMs);

      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      window.speechSynthesis.speak(utterance);
    };

    // Brief yield after speechSynthesis.cancel() so Chrome never swallows the first utterance
    this._ttsStartTimer = setTimeout(() => {
      if (sessionId === this._ttsSessionId && this._isSpeaking) {
        speakNext(0);
      }
    }, 60);
    return true;
  },

  stopSpeaking() {
    this._ttsSessionId++;
    clearTimeout(this._ttsWatchdog);
    clearTimeout(this._ttsStartTimer);
    this._ttsWatchdog = null;
    this._ttsStartTimer = null;
    this._ttsQueue = [];
    this._isSpeaking = false;
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (this.state === this.STATES.SPEAKING || this.state === this.STATES.COMPLETED) {
      this.setState(this.STATES.IDLE);
    }
  }
};
