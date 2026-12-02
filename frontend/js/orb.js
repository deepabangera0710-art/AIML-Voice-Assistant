/* ══════════════════════════════════════════════════════════════
   AIML Assistant — Neon Circular Voice Ring (Canvas 2D)
   Matches reference neon blue/violet fluid ring on #F6FAFD
   States: idle | listening | thinking | speaking
   ══════════════════════════════════════════════════════════════ */
(function () {
  const canvas = document.getElementById("orbCanvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");

  const DPR = Math.min(window.devicePixelRatio || 1, 2);
  const SIZE = 240;
  canvas.width = SIZE * DPR;
  canvas.height = SIZE * DPR;
  canvas.style.width = SIZE + "px";
  canvas.style.height = SIZE + "px";
  ctx.scale(DPR, DPR);

  const CX = SIZE / 2;
  const CY = SIZE / 2;
  const BASE_R = 82;

  let time = 0;
  let state = "idle";
  let currentAmp = 0;
  let targetAmp = 0;

  let audioCtx = null;
  let audioSource = null;
  let audioAnalyser = null;
  let audioData = null;

  window.OrbController = {
    setState(newState) {
      state = newState || "idle";
      const statusText = document.getElementById("orbStatusText");
      if (statusText) {
        const labels = {
          idle: "Ready...",
          listening: "Listening...",
          thinking: "Thinking...",
          speaking: "Speaking...",
        };
        statusText.textContent = labels[state] || "Ready...";
      }
    },
    getState() {
      return state;
    },
    attachAudioStream(stream) {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (audioSource) {
          try { audioSource.disconnect(); } catch (_) {}
          audioSource = null;
        }
        if (!audioCtx || audioCtx.state === "closed") {
          audioCtx = new AudioCtx();
        } else if (audioCtx.state === "suspended") {
          audioCtx.resume().catch(() => {});
        }
        audioSource = audioCtx.createMediaStreamSource(stream);
        audioAnalyser = audioCtx.createAnalyser();
        audioAnalyser.fftSize = 64;
        audioSource.connect(audioAnalyser);
        audioData = new Uint8Array(audioAnalyser.frequencyBinCount);
      } catch (_) {
        audioAnalyser = null;
      }
    },
  };

  canvas.addEventListener("click", () => {
    document.getElementById("micButton")?.click();
  });

  function getAudioEnergy() {
    if (audioAnalyser && audioData && state === "listening") {
      audioAnalyser.getByteFrequencyData(audioData);
      let sum = 0;
      for (let i = 0; i < audioData.length; i++) sum += audioData[i];
      return Math.min(1, sum / (audioData.length * 140));
    }
    return 0;
  }

  function drawRingTrail(cx, cy, radius, t, phase, freq, ampScale, color, lineWidth, alpha) {
    const steps = 128;
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      const wave =
        Math.sin(a * freq + t * 2.1 + phase) * 3.2 * ampScale +
        Math.cos(a * (freq + 1) - t * 1.6 + phase * 1.4) * 2.1 * ampScale;
      const r = radius + wave;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = lineWidth;
    ctx.shadowColor = color;
    ctx.shadowBlur = 14 + ampScale * 8;
    ctx.stroke();
    ctx.restore();
  }

  function draw() {
    time += 0.018;
    ctx.clearRect(0, 0, SIZE, SIZE);

    const liveAudio = getAudioEnergy();

    if (state === "speaking") {
      const voiceWave =
        Math.abs(Math.sin(time * 6.2)) * 0.50 +
        Math.abs(Math.sin(time * 9.8 + 1.1)) * 0.32 +
        Math.abs(Math.cos(time * 3.7)) * 0.18;
      targetAmp = 0.55 + voiceWave * 0.85;
    } else if (state === "listening") {
      targetAmp = 0.45 + liveAudio * 0.90 + Math.sin(time * 3.4) * 0.15;
    } else if (state === "thinking") {
      targetAmp = 0.38 + Math.sin(time * 2.6) * 0.12;
    } else {
      targetAmp = 0.14 + Math.sin(time * 1.3) * 0.05;
    }

    currentAmp += (targetAmp - currentAmp) * 0.14;

    const speed =
      state === "speaking" ? 2.5 :
      state === "listening" ? 2.0 :
      state === "thinking" ? 1.8 : 0.75;
    const t = time * speed;
    const floatY = state === "idle" ? Math.sin(time * 1.4) * 2.5 : 0;
    const cy = CY + floatY;
    const r = BASE_R + currentAmp * 4.5;

    // 1. Soft outer halo using palette (#4A7FA7 / #B3CFE5 -> #F6FAFD)
    const halo = ctx.createRadialGradient(CX, cy, r * 0.75, CX, cy, r * 1.38);
    halo.addColorStop(0, `rgba(74, 127, 167, ${0.26 + currentAmp * 0.18})`);
    halo.addColorStop(0.5, `rgba(179, 207, 229, ${0.20 + currentAmp * 0.14})`);
    halo.addColorStop(1, "rgba(246, 250, 253, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(CX, cy, r * 1.38, 0, Math.PI * 2);
    ctx.fill();

    // 2. Deep #0A1931 -> #1A3D63 -> #4A7FA7 translucent spherical core
    const core = ctx.createRadialGradient(
      CX, cy - r * 0.22, r * 0.1,
      CX, cy + r * 0.18, r * 1.02
    );
    core.addColorStop(0, "rgba(10, 25, 49, 0.94)");
    core.addColorStop(0.55, "rgba(10, 25, 49, 0.90)");
    core.addColorStop(0.82, "rgba(26, 61, 99, 0.88)");
    core.addColorStop(1, "rgba(74, 127, 167, 0.82)");
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(CX, cy, r - 1, 0, Math.PI * 2);
    ctx.fill();

    // 3. Internal bottom #4A7FA7 / #B3CFE5 luminous crescent
    const innerGlow = ctx.createRadialGradient(
      CX, cy + r * 0.45, r * 0.08,
      CX, cy + r * 0.35, r * 0.9
    );
    innerGlow.addColorStop(0, `rgba(179, 207, 229, ${0.42 + currentAmp * 0.24})`);
    innerGlow.addColorStop(0.6, `rgba(74, 127, 167, ${0.24 + currentAmp * 0.14})`);
    innerGlow.addColorStop(1, "rgba(10, 25, 49, 0)");
    ctx.fillStyle = innerGlow;
    ctx.beginPath();
    ctx.arc(CX, cy, r - 2, 0, Math.PI * 2);
    ctx.fill();

    // 4. Overlapping fluid ring trails strictly using the 5-colour palette
    const ampScale = 0.65 + currentAmp * 1.45;
    drawRingTrail(CX, cy, r + 1, t, 0.0, 2, ampScale, "#1A3D63", 4.5, 0.85);
    drawRingTrail(CX, cy, r - 1, t, 1.4, 3, ampScale, "#4A7FA7", 3.5, 0.88);
    drawRingTrail(CX, cy, r + 0.5, t, 2.7, 2, ampScale * 0.9, "#B3CFE5", 2.8, 0.90);
    drawRingTrail(CX, cy, r - 0.5, t, 4.1, 4, ampScale * 0.75, "#4A7FA7", 2.0, 0.82);
    drawRingTrail(CX, cy, r, t, 5.2, 3, ampScale * 0.65, "#F6FAFD", 1.3, 0.90);

    requestAnimationFrame(draw);
  }

  draw();
})();
