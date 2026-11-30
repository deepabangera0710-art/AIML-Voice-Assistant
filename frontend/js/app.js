const $ = id => document.getElementById(id);
let adminToken = sessionStorage.getItem("aimlAdminToken") || "";
let studentSession = JSON.parse(sessionStorage.getItem("aimlStudentSession") || "null");
let cachedAdminDocs = [];
let currentKbCategory = "all";
let notifications = [
  { id: 1, type: "announcement", title: "Department Knowledge Base Active", body: "Uploaded PDFs, notes, and study materials are ready for AI Q&A and direct download.", time: "Just now", unread: true },
  { id: 2, type: "event", title: "Voice Assistant Ready", body: "Click the liquid-glass orb or microphone icon to ask questions using voice in multiple languages.", time: "Today", unread: true }
];

function toast(message) {
  const el = $("toast");
  if (!el) return;
  el.textContent = message;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 2800);
}

// ══════════════════════════════════════════════════════════════
// PAGE ROUTING (Login -> Student App | Admin Portal)
// ══════════════════════════════════════════════════════════════
function updatePageRoute() {
  if (adminToken) {
    $("loginPage").classList.add("hidden");
    $("studentApp").classList.add("hidden");
    $("adminApp").classList.remove("hidden");
    loadDocuments();
    checkBackendStatus();
  } else if (studentSession) {
    $("loginPage").classList.add("hidden");
    $("adminApp").classList.add("hidden");
    $("studentApp").classList.remove("hidden");
    const email = studentSession.email || "student@college.edu";
    const namePart = studentSession.displayName || email.split("@")[0].replace(/[._-]/g, " ");
    const display = namePart.replace(/\b\w/g, c => c.toUpperCase());
    $("studentProfileName").textContent = display || "Student";
    $("studentProfileEmail").textContent = email;
    const initials = display.split(/\s+/).filter(Boolean).map(w => w[0]).join("").slice(0, 2).toUpperCase();
    $("studentAvatarInitials").textContent = initials || "ST";
  } else {
    $("loginPage").classList.remove("hidden");
    $("studentApp").classList.add("hidden");
    $("adminApp").classList.add("hidden");
  }
}

// Show/hide password toggles on combined login page
document.querySelectorAll(".toggle-pw").forEach(btn => {
  btn.addEventListener("click", () => {
    const input = $(btn.dataset.target);
    if (!input) return;
    input.type = input.type === "password" ? "text" : "password";
  });
});

let isStudentSignUpMode = false;

function setStudentAuthUser(user) {
  studentSession = {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName || "",
    provider: user.providerData?.[0]?.providerId || "password",
    loggedInAt: Date.now()
  };
  sessionStorage.setItem("aimlStudentSession", JSON.stringify(studentSession));
  updatePageRoute();
}

// Toggle between Sign In and Create Account
$("toggleStudentAuthMode")?.addEventListener("click", () => {
  isStudentSignUpMode = !isStudentSignUpMode;
  $("studentLoginError").textContent = "";
  $("studentLoginHeading").textContent = isStudentSignUpMode ? "Create Account" : "Welcome Back";
  $("studentLoginSub").textContent = isStudentSignUpMode ? "Register with your email" : "Sign in to continue";
  $("studentSubmitBtn").textContent = isStudentSignUpMode ? "Sign Up" : "Login";
  $("toggleStudentAuthMode").textContent = isStudentSignUpMode
    ? "Already have an account? Login"
    : "New student? Create account";
});

// Student Email/Password Login & Sign Up (Firebase Auth)
$("studentLoginForm").onsubmit = async e => {
  e.preventDefault();
  $("studentLoginError").textContent = "";
  const email = $("studentEmail").value.trim();
  const password = $("studentPassword").value;
  if (!email || !password) {
    $("studentLoginError").textContent = "Please enter your email and password.";
    return;
  }

  const submitBtn = $("studentSubmitBtn");
  submitBtn.disabled = true;
  try {
    const user = isStudentSignUpMode
      ? await FirebaseAuthService.signUpWithEmail(email, password)
      : await FirebaseAuthService.signInWithEmail(email, password);
    setStudentAuthUser(user);
    toast(isStudentSignUpMode ? "Account created! Welcome to AIML Assistant." : "Welcome to AIML Assistant!");
  } catch (err) {
    $("studentLoginError").textContent = FirebaseAuthService.formatError(err);
  } finally {
    submitBtn.disabled = false;
  }
};

// Continue with Google (Firebase Auth)
$("googleSignInBtn")?.addEventListener("click", async () => {
  $("studentLoginError").textContent = "";
  const btn = $("googleSignInBtn");
  btn.disabled = true;
  try {
    const user = await FirebaseAuthService.signInWithGoogle();
    if (user) {
      setStudentAuthUser(user);
      toast(`Welcome, ${user.displayName || user.email}!`);
    }
  } catch (err) {
    $("studentLoginError").textContent = FirebaseAuthService.formatError(err);
  } finally {
    btn.disabled = false;
  }
});

// Student Forgot Password (Firebase Auth)
$("forgotStudentBtn")?.addEventListener("click", async () => {
  $("studentLoginError").textContent = "";
  const email = $("studentEmail").value.trim();
  if (!email) {
    $("studentLoginError").textContent = "Enter your email address above first to reset your password.";
    $("studentEmail").focus();
    return;
  }
  try {
    await FirebaseAuthService.resetPassword(email);
    toast("Password reset email sent. Check your inbox.");
  } catch (err) {
    $("studentLoginError").textContent = FirebaseAuthService.formatError(err);
  }
});

// Keep Firebase Auth state synced & handle redirect sign-in if used
if (window.FirebaseAuthService?.init()) {
  FirebaseAuthService.handleRedirectResult()
    .then(user => {
      if (user && !adminToken) {
        setStudentAuthUser(user);
        toast(`Welcome, ${user.displayName || user.email}!`);
      }
    })
    .catch(err => {
      $("studentLoginError").textContent = FirebaseAuthService.formatError(err);
    });

  FirebaseAuthService.onAuthStateChanged(user => {
    if (user && !adminToken) {
      setStudentAuthUser(user);
    } else if (!user && studentSession) {
      studentSession = null;
      sessionStorage.removeItem("aimlStudentSession");
      updatePageRoute();
    }
  });
}

// Admin Login (authenticates with real backend POST /api/admin/login)
$("loginForm").onsubmit = async e => {
  e.preventDefault();
  $("loginError").textContent = "";
  try {
    const response = await fetch(`${API_BASE}/api/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: $("adminUsername").value.trim(),
        password: $("adminPassword").value
      })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || "Invalid credentials");
    adminToken = data.token;
    sessionStorage.setItem("aimlAdminToken", adminToken);
    studentSession = null;
    sessionStorage.removeItem("aimlStudentSession");
    window.FirebaseAuthService?.signOut().catch(() => {});
    $("secAdminUser").textContent = $("adminUsername").value.trim();
    updatePageRoute();
    toast("Welcome, administrator");
  } catch (err) {
    $("loginError").textContent = err instanceof TypeError
      ? `Cannot reach backend at ${API_BASE}. Confirm FastAPI is running.`
      : err.message;
  }
};

$("forgotAdminBtn").onclick = () => {
  toast("Admin credentials are configured via ADMIN_USERNAME and ADMIN_PASSWORD in .env");
};

// ══════════════════════════════════════════════════════════════
// STUDENT NAVIGATION & SUBVIEWS
// ══════════════════════════════════════════════════════════════
function showStudentView(view) {
  $("studentChatSection").classList.toggle("hidden", view !== "chat");
  $("studentMaterialsSection").classList.toggle("hidden", view !== "materials");
  $("studentSettingsSection").classList.toggle("hidden", view !== "settings");
  $("studentNotificationsSection").classList.toggle("hidden", view !== "notifications");
  document.querySelectorAll(".s-pill").forEach(b => b.classList.toggle("active", b.dataset.sview === view));

  if (view === "materials") loadPublicMaterials();
  if (view === "settings") syncSettingsUI();
  if (view === "notifications") renderNotifications("studentNotificationsList");
}

document.querySelectorAll(".s-pill").forEach(b => {
  b.addEventListener("click", () => showStudentView(b.dataset.sview));
});
$("studentHomeLogo").onclick = () => showStudentView("chat");
$("studentSettingsBtn").onclick = () => showStudentView("settings");
$("studentNotifBtn").onclick = () => showStudentView("notifications");
$("studentBackToChat").onclick = () => showStudentView("chat");
$("studentGoSettings").onclick = () => {
  $("studentProfileMenu").classList.add("hidden");
  showStudentView("settings");
};

$("studentProfileBtn").onclick = e => {
  e.stopPropagation();
  $("studentProfileMenu").classList.toggle("hidden");
};
document.addEventListener("click", () => $("studentProfileMenu")?.classList.add("hidden"));

$("studentLogoutBtn").onclick = async () => {
  try { await window.FirebaseAuthService?.signOut(); } catch (_) {}
  studentSession = null;
  sessionStorage.removeItem("aimlStudentSession");
  ChatAssistant.reset();
  updatePageRoute();
  toast("Signed out");
};

$("studentClearBtn").onclick = () => {
  ChatAssistant.reset();
  showStudentView("chat");
  toast("Started a new conversation");
};

$("attachBrowseBtn").onclick = () => showStudentView("materials");
$("quickSearchDocBtn").onclick = () => {
  showStudentView("materials");
  setTimeout(() => $("studentDocSearch")?.focus(), 100);
};
$("quickViewAnnouncements").onclick = () => showStudentView("notifications");

// Quick-action pills below composer
document.querySelectorAll(".quick-pill.suggestion").forEach(btn => {
  btn.addEventListener("click", () => {
    showStudentView("chat");
    ChatAssistant.send(btn.dataset.question);
  });
});

// Composer send & textarea auto-resize
$("sendButton").onclick = () => {
  const input = $("questionInput");
  const q = input.value;
  input.value = "";
  input.style.height = "auto";
  ChatAssistant.send(q);
};
$("questionInput").addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $("sendButton").click();
  }
});
$("questionInput").addEventListener("input", e => {
  e.target.style.height = "auto";
  e.target.style.height = Math.min(e.target.scrollHeight, 130) + "px";
});

// ─── Public Study Materials (for students) ───
async function loadPublicMaterials(query = "") {
  const grid = $("studentMaterialsGrid");
  grid.innerHTML = '<p class="muted small">Loading study materials...</p>';
  try {
    const endpoint = query.trim()
      ? `/api/documents/search?q=${encodeURIComponent(query.trim())}`
      : "/api/documents/available";
    const res = await fetch(`${API_BASE}${endpoint}`);
    const data = await res.json();
    const docs = data.documents || [];
    grid.innerHTML = "";
    if (!docs.length) {
      grid.innerHTML = '<p class="muted small">No study materials found.</p>';
      return;
    }
    docs.forEach(doc => grid.appendChild(ChatAssistant._createDocumentCard(doc)));
  } catch (err) {
    grid.innerHTML = '<p class="error-text">Could not load study materials. Confirm backend is running.</p>';
  }
}

let searchTimer = null;
$("studentDocSearch")?.addEventListener("input", e => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadPublicMaterials(e.target.value), 250);
});

// ══════════════════════════════════════════════════════════════
// VOICE & ORB STATE INTEGRATION
// ══════════════════════════════════════════════════════════════
$("micButton").onclick = () => {
  const button = $("micButton");
  if (VoiceAssistant.conversationMode) {
    VoiceAssistant.stop();
    VoiceAssistant.stopSpeaking();
    button.classList.remove("listening");
    window.OrbController?.setState("idle");
    toast("Voice conversation stopped");
    return;
  }

  VoiceAssistant.conversationMode = true;
  $("autoSpeak").checked = true;
  window.OrbController?.setState("listening");

  VoiceAssistant.start(
    text => {
      $("questionInput").value = text;
      button.classList.remove("listening");
      window.OrbController?.setState("thinking");
      toast("Sending your question");
      VoiceAssistant.stop();
      ChatAssistant.send(text);
    },
    state => {
      button.classList.toggle("listening", state === "listening");
      if (state === "listening") window.OrbController?.setState("listening");
      else if (state === "unsupported") {
        VoiceAssistant.stop();
        window.OrbController?.setState("idle");
        toast("Speech recognition is not supported in this browser. Try Chrome or Edge.");
      } else if (state === "idle") {
        if (!window.speechSynthesis?.speaking) window.OrbController?.setState("idle");
      } else if (state !== "listening") {
        toast("Microphone issue: " + state);
      }
    }
  );
};

// Wrap ChatAssistant.send & VoiceAssistant.speak to drive orb states smoothly
const _origChatSend = ChatAssistant.send.bind(ChatAssistant);
ChatAssistant.send = async function (question) {
  window.OrbController?.setState("thinking");
  try {
    await _origChatSend(question);
  } finally {
    if (!window.speechSynthesis?.speaking && !VoiceAssistant.conversationMode) {
      window.OrbController?.setState("idle");
    }
  }
};

const _origSpeak = VoiceAssistant.speak.bind(VoiceAssistant);
VoiceAssistant.speak = function (text) {
  window.OrbController?.setState("speaking");
  const result = _origSpeak(text);
  if ("speechSynthesis" in window) {
    const checkEnd = setInterval(() => {
      if (!window.speechSynthesis.speaking) {
        clearInterval(checkEnd);
        window.OrbController?.setState("idle");
      }
    }, 200);
  }
  return result;
};

// ══════════════════════════════════════════════════════════════
// SETTINGS SYNC (Composer <-> Student Settings <-> Admin Settings)
// ══════════════════════════════════════════════════════════════
function syncSettingsUI() {
  if ($("sSettingsSpeed")) $("sSettingsSpeed").value = $("voiceSpeed").value;
  if ($("aSettingsSpeed")) $("aSettingsSpeed").value = $("voiceSpeed").value;
  if ($("sSettingsLang")) $("sSettingsLang").value = $("languageSelect").value;
  if ($("aSettingsLang")) $("aSettingsLang").value = $("languageSelect").value;
  if ($("sSettingsAutoSpeak")) $("sSettingsAutoSpeak").checked = $("autoSpeak").checked;
  if ($("aSettingsAutoSpeak")) $("aSettingsAutoSpeak").checked = $("autoSpeak").checked;
  if ($("sSettingsVoice") && $("voiceSelect")) {
    $("sSettingsVoice").innerHTML = $("voiceSelect").innerHTML;
    $("sSettingsVoice").value = $("voiceSelect").value;
  }
}

$("sSettingsSpeed")?.addEventListener("change", e => { $("voiceSpeed").value = e.target.value; toast("Voice speed updated"); });
$("aSettingsSpeed")?.addEventListener("change", e => { $("voiceSpeed").value = e.target.value; toast("Voice speed updated"); });
$("sSettingsLang")?.addEventListener("change", e => { $("languageSelect").value = e.target.value; VoiceAssistant.init(); toast("Language updated"); });
$("aSettingsLang")?.addEventListener("change", e => { $("languageSelect").value = e.target.value; VoiceAssistant.init(); toast("Language updated"); });
$("sSettingsVoice")?.addEventListener("change", e => { $("voiceSelect").value = e.target.value; VoiceAssistant.updateSelectedVoice(); toast("Voice updated"); });
$("sSettingsAutoSpeak")?.addEventListener("change", e => { $("autoSpeak").checked = e.target.checked; });
$("aSettingsAutoSpeak")?.addEventListener("change", e => { $("autoSpeak").checked = e.target.checked; });

// ══════════════════════════════════════════════════════════════
// ADMIN PORTAL
// ══════════════════════════════════════════════════════════════
async function adminFetch(path, options = {}) {
  const headers = { ...(options.headers || {}), Authorization: `Bearer ${adminToken}` };
  const response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    adminToken = "";
    sessionStorage.removeItem("aimlAdminToken");
    updatePageRoute();
  }
  if (!response.ok) throw new Error(data.detail || "Admin request failed");
  return data;
}

function showAdminView(aview) {
  document.querySelectorAll(".admin-nav-item").forEach(b => b.classList.toggle("active", b.dataset.aview === aview));
  $("adminSidebar").classList.remove("open");

  const isKbLike = ["upload-notes", "question-banks", "assignments", "announcements", "knowledge-base", "uploaded-files"].includes(aview);
  $("aview-dashboard").classList.toggle("hidden", aview !== "dashboard");
  $("aview-knowledge").classList.toggle("hidden", !isKbLike);
  $("aview-settings").classList.toggle("hidden", aview !== "settings");
  $("aview-notifications").classList.toggle("hidden", aview !== "notifications");
  $("aview-security").classList.toggle("hidden", aview !== "security");

  if (isKbLike) {
    const titles = {
      "upload-notes": ["Upload Notes", "Upload and manage subject notes"],
      "question-banks": ["Question Banks", "Manage question papers and banks"],
      "assignments": ["Assignments", "Manage course assignments"],
      "announcements": ["Announcements", "Manage department announcements"],
      "knowledge-base": ["Knowledge Base", "Manage academic documents and resources"],
      "uploaded-files": ["Uploaded Files", "All files stored in the knowledge base"]
    };
    const [t, s] = titles[aview] || titles["knowledge-base"];
    $("kbViewTitle").textContent = t;
    $("kbViewSub").textContent = s;

    const catMap = { "upload-notes": "notes", "question-banks": "qb", "assignments": "assignments" };
    currentKbCategory = catMap[aview] || "all";
    document.querySelectorAll(".kb-tab").forEach(tab => tab.classList.toggle("active", tab.dataset.cat === currentKbCategory));
    renderKnowledgeTable();
  }
  if (aview === "settings") syncSettingsUI();
  if (aview === "notifications") renderNotifications("adminNotificationsList");
}

document.querySelectorAll(".admin-nav-item[data-aview]").forEach(btn => {
  btn.addEventListener("click", () => showAdminView(btn.dataset.aview));
});
$("adminMobileMenu")?.addEventListener("click", () => $("adminSidebar").classList.toggle("open"));
$("dashViewAllBtn")?.addEventListener("click", () => showAdminView("knowledge-base"));
$("adminNotifBtn")?.addEventListener("click", () => showAdminView("notifications"));

$("adminLogout").onclick = () => {
  adminToken = "";
  sessionStorage.removeItem("aimlAdminToken");
  updatePageRoute();
  toast("Logged out");
};

function classifyDoc(filename) {
  const f = filename.toLowerCase();
  if (f.includes("question") || f.includes("qb") || f.includes("exam") || f.includes("paper")) return "qb";
  if (f.includes("assign")) return "assignments";
  if (f.includes("note") || f.includes("module") || f.includes("unit") || f.includes("chapter") || f.endsWith(".pdf")) return "notes";
  return "others";
}

async function loadDocuments() {
  try {
    const [adminData, statsData, publicData] = await Promise.all([
      adminFetch("/api/documents"),
      adminFetch("/api/documents/stats"),
      fetch(`${API_BASE}/api/documents/available`).then(r => r.json()).catch(() => ({ documents: [] }))
    ]);

    const sizeMap = {};
    let totalBytes = 0;
    (publicData.documents || []).forEach(d => {
      sizeMap[d.document_id] = d.file_size || 0;
      totalBytes += d.file_size || 0;
    });

    cachedAdminDocs = (adminData.documents || []).map(d => ({
      ...d,
      file_size: sizeMap[d.document_id] || 0,
      category: classifyDoc(d.filename)
    }));

    $("docCount").textContent = adminData.document_count;
    $("chunkCount").textContent = adminData.chunk_count;
    $("vectorCount").textContent = statsData.vector_count;
    $("storageUsed").textContent = ChatAssistant._formatSize(totalBytes);

    // Category counts
    $("countAll").textContent = cachedAdminDocs.length;
    $("countNotes").textContent = cachedAdminDocs.filter(d => d.category === "notes").length;
    $("countQb").textContent = cachedAdminDocs.filter(d => d.category === "qb").length;
    $("countAssign").textContent = cachedAdminDocs.filter(d => d.category === "assignments").length;
    $("countOthers").textContent = cachedAdminDocs.filter(d => d.category === "others").length;

    renderRecentActivity();
    renderKnowledgeTable();
  } catch (e) {
    toast(e.message);
  }
}

function renderRecentActivity() {
  const list = $("recentActivityList");
  if (!list) return;
  list.innerHTML = "";
  if (!cachedAdminDocs.length) {
    list.innerHTML = '<p class="muted small">No documents uploaded yet.</p>';
    return;
  }
  cachedAdminDocs.slice(0, 5).forEach(doc => {
    const ext = doc.filename.split(".").pop().toUpperCase();
    const item = document.createElement("div");
    item.className = "ra-item";
    item.innerHTML = `
      <div class="ra-icon">${ext}</div>
      <div class="ra-info">
        <strong></strong>
        <small>${doc.chunks} chunks · ${ChatAssistant._formatSize(doc.file_size)}</small>
      </div>
    `;
    item.querySelector("strong").textContent = doc.filename;
    list.appendChild(item);
  });
}

function renderKnowledgeTable() {
  const tbody = $("kbTableBody");
  if (!tbody) return;
  const search = ($("adminGlobalSearch")?.value || "").trim().toLowerCase();
  const filtered = cachedAdminDocs.filter(doc => {
    const matchCat = currentKbCategory === "all" || doc.category === currentKbCategory;
    const matchSearch = !search || doc.filename.toLowerCase().includes(search);
    return matchCat && matchSearch;
  });

  tbody.innerHTML = "";
  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="muted">No matching documents found.</td></tr>';
    return;
  }

  filtered.forEach(doc => {
    const ext = doc.filename.split(".").pop().toUpperCase();
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><strong></strong></td>
      <td>${ext}</td>
      <td>${ChatAssistant._formatSize(doc.file_size)}</td>
      <td>${doc.chunks}</td>
      <td><span class="status-badge-indexed">Indexed</span></td>
      <td>
        <div class="table-actions">
          <a class="tbl-btn" href="${API_BASE}/api/documents/${doc.document_id}/download" target="_blank" rel="noopener">↓ Download</a>
          <button type="button" class="tbl-btn tbl-btn-del">Delete</button>
        </div>
      </td>
    `;
    tr.querySelector("strong").textContent = doc.filename;
    tr.querySelector(".tbl-btn-del").onclick = async () => {
      if (!confirm(`Delete ${doc.filename}?`)) return;
      try {
        await adminFetch(`/api/documents/${doc.document_id}`, { method: "DELETE" });
        await loadDocuments();
        toast("Document deleted");
      } catch (e) {
        toast(e.message);
      }
    };
    tbody.appendChild(tr);
  });
}

document.querySelectorAll(".kb-tab").forEach(tab => {
  tab.addEventListener("click", () => {
    currentKbCategory = tab.dataset.cat;
    document.querySelectorAll(".kb-tab").forEach(t => t.classList.toggle("active", t === tab));
    renderKnowledgeTable();
  });
});

$("adminGlobalSearch")?.addEventListener("input", () => {
  if ($("aview-knowledge").classList.contains("hidden")) showAdminView("knowledge-base");
  else renderKnowledgeTable();
});

async function handleFileUpload(file) {
  if (!file) return;
  if ($("uploadStatus")) $("uploadStatus").textContent = `Uploading and indexing ${file.name}...`;
  toast(`Uploading ${file.name}...`);
  const form = new FormData();
  form.append("file", file);
  try {
    const result = await adminFetch("/api/documents/upload", { method: "POST", body: form });
    if ($("uploadStatus")) $("uploadStatus").textContent = `Indexed ${result.filename}: ${result.chunks} chunks.`;
    notifications.unshift({
      id: Date.now(),
      type: "announcement",
      title: "New Study Material Uploaded",
      body: `${result.filename} (${result.chunks} sections) is now available in the Knowledge Base.`,
      time: "Just now",
      unread: true
    });
    await loadDocuments();
    toast("Document indexed successfully!");
  } catch (err) {
    if ($("uploadStatus")) $("uploadStatus").textContent = err.message;
    toast(err.message);
  }
}

$("documentFile")?.addEventListener("change", async e => {
  await handleFileUpload(e.target.files[0]);
  e.target.value = "";
});
$("documentFileKB")?.addEventListener("change", async e => {
  await handleFileUpload(e.target.files[0]);
  e.target.value = "";
});

// Drag & Drop support on dashboard dropzone
const dz = $("dropZoneDashboard");
if (dz) {
  dz.addEventListener("dragover", e => { e.preventDefault(); dz.style.borderColor = "#0A1931"; });
  dz.addEventListener("dragleave", () => { dz.style.borderColor = ""; });
  dz.addEventListener("drop", async e => {
    e.preventDefault();
    dz.style.borderColor = "";
    if (e.dataTransfer.files?.length) await handleFileUpload(e.dataTransfer.files[0]);
  });
}

$("refreshDocs")?.addEventListener("click", loadDocuments);
$("reindexDocs")?.addEventListener("click", async () => {
  try {
    const result = await adminFetch("/api/documents/reindex", { method: "POST" });
    toast(`Reindexed ${result.documents} documents`);
    await loadDocuments();
  } catch (e) {
    toast(e.message);
  }
});

// ══════════════════════════════════════════════════════════════
// NOTIFICATIONS
// ══════════════════════════════════════════════════════════════
function renderNotifications(containerId) {
  const box = $(containerId);
  if (!box) return;
  box.innerHTML = "";
  notifications.forEach(n => {
    const card = document.createElement("div");
    card.className = `notif-card ${n.unread ? "unread" : ""}`;
    card.innerHTML = `
      <div class="notif-icon-box">${n.type === "event" ? "📅" : "📢"}</div>
      <div class="notif-body">
        <strong></strong>
        <p></p>
      </div>
      <span class="notif-time">${n.time}</span>
    `;
    card.querySelector("strong").textContent = n.title;
    card.querySelector("p").textContent = n.body;
    box.appendChild(card);
  });
  const hasUnread = notifications.some(n => n.unread);
  $("studentNotifDot")?.classList.toggle("hidden", !hasUnread);
  $("adminNotifDot")?.classList.toggle("hidden", !hasUnread);
}

function markAllNotificationsRead() {
  notifications.forEach(n => (n.unread = false));
  renderNotifications("studentNotificationsList");
  renderNotifications("adminNotificationsList");
  toast("All notifications marked as read");
}
$("studentMarkAllRead")?.addEventListener("click", markAllNotificationsRead);
$("adminMarkAllRead")?.addEventListener("click", markAllNotificationsRead);

async function checkBackendStatus() {
  try {
    const r = await fetch(`${API_BASE}/api/health`);
    if (!r.ok) throw new Error();
    if ($("secBackendStatus")) $("secBackendStatus").textContent = "Online";
  } catch (_) {
    if ($("secBackendStatus")) $("secBackendStatus").textContent = "Offline";
    toast("Backend is offline. Start the FastAPI server first.");
  }
}

VoiceAssistant.init();
updatePageRoute();
checkBackendStatus();
