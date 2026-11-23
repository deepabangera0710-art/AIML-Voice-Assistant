window.VoiceAssistant = {
  recognition: null,
  selectedVoice: null,
  conversationMode: false,
  conversationCallback: null,
  conversationStateCallback: null,
  init() {
    const loadVoices = () => {
      const select = document.getElementById("voiceSelect");
      if (!select || !("speechSynthesis" in window)) return;

      const voices = window.speechSynthesis.getVoices();
      const language = document.getElementById("languageSelect")?.value || "en-IN";
      const languagePrefix = language.split("-")[0];
      const preferredVoices = voices.filter(voice => voice.lang.toLowerCase().startsWith(languagePrefix));

      select.innerHTML = '<option value="">System voice</option>';
      preferredVoices.forEach((voice, index) => {
        const option = document.createElement("option");
        option.value = String(voices.indexOf(voice));
        option.textContent = `${voice.name} (${voice.lang})`;
        select.appendChild(option);
      });

      const saved = localStorage.getItem("aimlVoiceIndex");
      if (saved !== null && select.querySelector(`option[value="${saved}"]`)) {
        select.value = saved;
      } else if (preferredVoices.length) {
        const natural = preferredVoices.findIndex(voice => /natural|neural|google/i.test(`${voice.name} ${voice.voiceURI}`));
        select.value = String(voices.indexOf(preferredVoices[natural >= 0 ? natural : 0]));
      }
      this.updateSelectedVoice();
    };

    window.speechSynthesis?.getVoices().length
      ? loadVoices()
      : window.speechSynthesis?.addEventListener("voiceschanged", loadVoices);

    const voiceSelect = document.getElementById("voiceSelect");
    voiceSelect?.addEventListener("change", () => {
      localStorage.setItem("aimlVoiceIndex", voiceSelect.value);
      this.updateSelectedVoice();
    });
  },
  updateSelectedVoice() {
    const select = document.getElementById("voiceSelect");
    if (!select || !("speechSynthesis" in window)) return;
    const voices = window.speechSynthesis.getVoices();
    this.selectedVoice = select.value === "" ? null : voices[Number(select.value)] || null;
  },
  start(onText, onState) {
    this.conversationCallback = onText;
    this.conversationStateCallback = onState;
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      onState("unsupported");
      return;
    }
    if (this.recognition) {
      try { this.recognition.stop(); } catch (_) {}
      this.recognition = null;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = document.getElementById("languageSelect").value || "en-IN";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => onState("listening");
    recognition.onresult = event => onText(event.results[0][0].transcript);
    recognition.onerror = event => onState(event.error || "error");
    recognition.onend = () => onState("idle");
    this.recognition = recognition;
    recognition.start();
  },
  stop() {
    this.conversationMode = false;
    if (this.recognition) {
      try { this.recognition.stop(); } catch (_) {}
      this.recognition = null;
    }
  },
  speak(text) {
    if (!("speechSynthesis" in window)) return false;
    window.speechSynthesis.cancel();
    const spokenText = String(text)
      .replace(/\[[^\]]+\]\([^\)]+\)/g, "$1")
      .replace(/[*_~`>#]/g, "")
      .replace(/^\s*[-+]\s+/gm, "")
      .replace(/^\s*\d+[.)]\s+/gm, "")
      .replace(/\r?\n{3,}/g, "\n\n")
      .trim();
    const utterance = new SpeechSynthesisUtterance(spokenText);
    utterance.lang = document.getElementById("languageSelect")?.value || "en-IN";
    utterance.rate = Number(document.getElementById("voiceSpeed")?.value || 1);
    utterance.pitch = Number(document.getElementById("voicePitch")?.value || 1);
    this.updateSelectedVoice();
    if (this.selectedVoice) utterance.voice = this.selectedVoice;
    window.speechSynthesis.speak(utterance);
    return true;
  },
  stopSpeaking() {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }
};
