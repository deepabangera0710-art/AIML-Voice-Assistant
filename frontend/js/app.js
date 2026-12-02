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
    restoreStudentViewFromHash();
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
      if (studentSession?.uid !== user.uid) {
        setStudentAuthUser(user);
      }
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
let currentStudentView = "chat";
const VALID_STUDENT_VIEWS = new Set(["chat", "materials", "tools", "bookmarks", "history", "settings", "notifications"]);

function restoreStudentViewFromHash() {
  const hashView = (window.location.hash || "").replace("#", "").trim();
  const target = VALID_STUDENT_VIEWS.has(hashView) ? hashView : currentStudentView;
  if (!VALID_STUDENT_VIEWS.has(hashView)) {
    try {
      history.replaceState({ studentView: target }, "", `#${target}`);
    } catch (_) {}
  }
  showStudentView(target, false);
}

function showStudentView(view, updateHistory = true) {
  if (!view || !VALID_STUDENT_VIEWS.has(view)) return;
  const isSameView = currentStudentView === view;
  currentStudentView = view;

  if (updateHistory && window.location.hash !== `#${view}`) {
    try {
      history.pushState({ studentView: view }, "", `#${view}`);
    } catch (_) {
      window.location.hash = view;
    }
  }

  $("studentChatSection").classList.toggle("hidden", view !== "chat");
  $("studentMaterialsSection").classList.toggle("hidden", view !== "materials");
  $("studentToolsSection")?.classList.toggle("hidden", view !== "tools");
  $("studentBookmarksSection")?.classList.toggle("hidden", view !== "bookmarks");
  $("studentHistorySection")?.classList.toggle("hidden", view !== "history");
  $("studentSettingsSection").classList.toggle("hidden", view !== "settings");
  $("studentNotificationsSection").classList.toggle("hidden", view !== "notifications");
  document.querySelectorAll(".s-pill").forEach(b => b.classList.toggle("active", b.dataset.sview === view));

  if (view === "materials" && (!isSameView || !window.StudentDrive?.hasLoaded?.())) {
    window.StudentDrive?.onOpen();
  }
  if (view === "tools") {
    window.StudentTodo?.loadTasks?.();
    window.FlashcardManager?.loadSubjects?.();
    window.FlashcardManager?.loadSavedDecks?.();
  }
  if (view === "bookmarks") window.BookmarkManager?.loadBookmarks?.();
  if (view === "history") window.ChatHistoryManager?.loadConversations?.();
  if (view === "settings") syncSettingsUI();
  if (view === "notifications") renderNotifications("studentNotificationsList");
}

document.querySelectorAll(".prod-subtab").forEach(btn => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.toolTab;
    document.querySelectorAll(".prod-subtab").forEach(b => b.classList.toggle("active", b.dataset.toolTab === tab));
    $("toolTabPomodoro")?.classList.toggle("hidden", tab !== "pomodoro");
    $("toolTabTodo")?.classList.toggle("hidden", tab !== "todo");
    $("toolTabFlashcards")?.classList.toggle("hidden", tab !== "flashcards");
  });
});

window.addEventListener("popstate", () => {
  if (!studentSession || adminToken) return;
  const hashView = (window.location.hash || "").replace("#", "").trim();
  if (VALID_STUDENT_VIEWS.has(hashView)) {
    showStudentView(hashView, false);
  }
});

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
  currentStudentView = "chat";
  showStudentView("chat");
  window.StudentDrive?.resetToRoot();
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

// 4 Quick-action buttons below composer
$("quickAskBtn")?.addEventListener("click", () => {
  showStudentView("chat");
  const input = $("questionInput");
  if (input?.value.trim()) {
    $("sendButton").click();
  } else {
    input?.focus();
    toast("Type or speak your academic question!");
  }
});
$("quickSummarizeBtn")?.addEventListener("click", () => {
  showStudentView("chat");
  ChatAssistant.startSummarizeFlow();
});
$("quickQuizBtn")?.addEventListener("click", () => {
  showStudentView("chat");
  ChatAssistant.startQuizFlow();
});
$("quickStudyMaterialsBtn")?.addEventListener("click", () => {
  showStudentView("materials");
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

// Student Study Materials delegating to StudentDrive (frontend/js/student-drive.js)
function loadPublicMaterials() {
  window.StudentDrive?.onOpen();
}

// ══════════════════════════════════════════════════════════════
// VOICE & ORB STATE INTEGRATION
// ══════════════════════════════════════════════════════════════
$("micButton").onclick = () => {
  const S = VoiceAssistant.STATES;

  // If currently speaking, stop TTS cleanly
  if (VoiceAssistant.state === S.SPEAKING) {
    VoiceAssistant.stopSpeaking();
    toast("Audio stopped");
    return;
  }

  // If currently listening, manual stop: submit captured speech if present, else cancel
  if (VoiceAssistant.conversationMode) {
    VoiceAssistant.stop(true);
    toast("Microphone stopped");
    return;
  }

  // Do not start a new recording while a response is still being generated
  if (VoiceAssistant.isBusy()) {
    toast("Please wait for the current answer to finish.");
    return;
  }

  $("autoSpeak").checked = true;

  VoiceAssistant.start(
    (fullTranscript, utteranceId) => {
      ChatAssistant.send(fullTranscript, utteranceId);
    },
    (state, detail) => {
      if (state === S.ERROR) {
        if (detail === "unsupported") {
          toast("Speech recognition is not supported in this browser. Try Chrome or Edge.");
        } else if (detail === "not-allowed" || detail === "service-not-allowed") {
          toast("Microphone permission denied. Please allow microphone access.");
        } else if (detail === "audio-capture") {
          toast("No microphone was detected on this device.");
        } else if (detail === "network") {
          toast("Speech service network error. Check your internet connection.");
        } else if (detail) {
          toast("Voice error: " + detail);
        }
      }
    }
  );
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
function clearAdminSession() {
  adminToken = "";
  sessionStorage.removeItem("aimlAdminToken");
  showAdminView("dashboard");
  sessionStorage.removeItem("aimlAdminView");
  window.SubjectDrive?.resetSession();
  updatePageRoute();
}

async function adminFetch(path, options = {}) {
  const headers = { ...(options.headers || {}), Authorization: `Bearer ${adminToken}` };
  const response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    clearAdminSession();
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
  $("aview-subject-drive")?.classList.toggle("hidden", aview !== "subject-drive");
  $("aview-settings").classList.toggle("hidden", aview !== "settings");
  $("aview-notifications").classList.toggle("hidden", aview !== "notifications");
  $("aview-security").classList.toggle("hidden", aview !== "security");
  sessionStorage.setItem("aimlAdminView", aview);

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
  if (aview === "subject-drive") window.SubjectDrive?.onOpen();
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
  clearAdminSession();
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

async function handleDashboardFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  if (files.length === 1) {
    await handleFileUpload(files[0]);
    return;
  }
  let ok = 0;
  let fail = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if ($("uploadStatus")) $("uploadStatus").textContent = `Uploading (${i + 1}/${files.length}): ${f.name}...`;
    const form = new FormData();
    form.append("file", f);
    try {
      await adminFetch("/api/documents/upload", { method: "POST", body: form });
      ok++;
    } catch (_) {
      fail++;
    }
  }
  await loadDocuments();
  const msg = fail ? `Uploaded ${ok} of ${files.length} files (${fail} failed).` : `Uploaded and indexed ${ok} files!`;
  if ($("uploadStatus")) $("uploadStatus").textContent = msg;
  toast(msg);
}

// ── Knowledge Base Multi-File Upload Queue ────────────────────
let kbUploadQueue = [];
let kbUploadRunning = false;

function kbFormatStatusLabel(item) {
  if (item.status === "waiting") return "Waiting to upload";
  if (item.status === "uploading") return `Uploading ${item.progress}%`;
  if (item.status === "processing") return "Processing...";
  if (item.status === "success") return `Successfully uploaded (${item.chunks || 0} chunks)`;
  return "Failed";
}

function addFilesToKbQueue(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  let added = 0;
  files.forEach(file => {
    const duplicate = kbUploadQueue.some(
      q => q.file.name === file.name && q.file.size === file.size && q.status !== "success"
    );
    if (duplicate) return;
    const ext = file.name.includes(".") ? file.name.split(".").pop().toUpperCase() : "FILE";
    kbUploadQueue.push({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      file,
      name: file.name,
      ext,
      size: file.size,
      status: "waiting", // waiting | uploading | processing | success | failed
      progress: 0,
      chunks: 0,
      error: ""
    });
    added++;
  });
  if (!added && files.length) {
    toast("Selected file(s) are already in the upload list.");
  }
  if ($("kbUploadSummary")) $("kbUploadSummary").classList.add("hidden");
  renderKbUploadQueue();
}

function renderKbUploadQueue() {
  const panel = $("kbMultiUploadPanel");
  const list = $("kbUploadList");
  if (!panel || !list) return;

  if (!kbUploadQueue.length) {
    panel.classList.add("hidden");
    list.innerHTML = "";
    return;
  }
  panel.classList.remove("hidden");

  const waitingCount = kbUploadQueue.filter(q => q.status === "waiting").length;
  const failedCount = kbUploadQueue.filter(q => q.status === "failed").length;
  const successCount = kbUploadQueue.filter(q => q.status === "success").length;

  if ($("kbQueueTitle")) {
    $("kbQueueTitle").textContent = `Selected Documents (${kbUploadQueue.length})`;
  }
  if ($("kbUploadAllBtn")) {
    $("kbUploadAllBtn").disabled = kbUploadRunning || waitingCount === 0;
  }
  if ($("kbClearAllBtn")) {
    $("kbClearAllBtn").disabled = kbUploadRunning;
  }
  if ($("kbRetryFailedBtn")) {
    $("kbRetryFailedBtn").classList.toggle("hidden", failedCount === 0);
    $("kbRetryFailedBtn").disabled = kbUploadRunning;
  }

  // Overall progress
  const progressWrap = $("kbOverallProgressWrap");
  if (progressWrap) {
    const activeOrDone = kbUploadRunning || successCount > 0 || failedCount > 0;
    progressWrap.classList.toggle("hidden", !activeOrDone);
    if (activeOrDone) {
      const totalPct = Math.round(
        kbUploadQueue.reduce((sum, q) => sum + (q.progress || 0), 0) / kbUploadQueue.length
      );
      const completed = successCount + failedCount;
      $("kbOverallLabel").textContent = kbUploadRunning
        ? `Uploading & processing (${completed}/${kbUploadQueue.length} completed)...`
        : `Completed ${completed} of ${kbUploadQueue.length} files`;
      $("kbOverallPct").textContent = `${totalPct}%`;
      $("kbOverallFill").style.width = `${totalPct}%`;
    }
  }

  list.innerHTML = "";
  kbUploadQueue.forEach(item => {
    const rowWrap = document.createElement("div");
    rowWrap.className = "kb-queue-item";

    const row = document.createElement("div");
    row.className = "kb-queue-row";

    const badge = document.createElement("div");
    badge.className = "kb-q-badge";
    badge.textContent = item.ext;

    const info = document.createElement("div");
    info.className = "kb-q-info";
    const title = document.createElement("strong");
    title.textContent = item.name;
    const meta = document.createElement("small");
    meta.textContent = `${item.ext} · ${ChatAssistant._formatSize(item.size)}`;
    info.append(title, meta);

    const statusPill = document.createElement("span");
    statusPill.className = `kb-q-status ${item.status}`;
    statusPill.textContent = kbFormatStatusLabel(item);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "kb-q-remove";
    removeBtn.textContent = "Remove";
    removeBtn.disabled = kbUploadRunning || item.status === "uploading" || item.status === "processing";
    removeBtn.onclick = () => {
      kbUploadQueue = kbUploadQueue.filter(q => q.id !== item.id);
      renderKbUploadQueue();
    };

    row.append(badge, info, statusPill, removeBtn);
    rowWrap.appendChild(row);

    if (item.status !== "waiting") {
      const track = document.createElement("div");
      track.className = "kb-progress-track";
      const fill = document.createElement("div");
      fill.className = `kb-progress-fill ${item.status === "failed" ? "kb-failed" : ""}`;
      fill.style.width = `${item.progress}%`;
      track.appendChild(fill);
      rowWrap.appendChild(track);
    }

    if (item.status === "failed" && item.error) {
      const errBox = document.createElement("div");
      errBox.className = "kb-q-err";
      errBox.textContent = item.error;
      rowWrap.appendChild(errBox);
    }

    list.appendChild(rowWrap);
  });
}

function uploadKbQueueItem(item) {
  return new Promise(resolve => {
    item.status = "uploading";
    item.progress = 5;
    item.error = "";
    renderKbUploadQueue();

    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}/api/documents/upload`);
    xhr.setRequestHeader("Authorization", `Bearer ${adminToken}`);

    xhr.upload.onprogress = e => {
      if (e.lengthComputable) {
        const pct = Math.max(5, Math.round((e.loaded / e.total) * 85));
        item.progress = pct;
        item.status = pct >= 85 ? "processing" : "uploading";
        renderKbUploadQueue();
      }
    };

    xhr.upload.onload = () => {
      if (item.status === "uploading") {
        item.status = "processing";
        item.progress = 90;
        renderKbUploadQueue();
      }
    };

    xhr.onload = () => {
      let payload = {};
      try {
        payload = JSON.parse(xhr.responseText || "{}");
      } catch (_) {}

      if (xhr.status === 401) {
        clearAdminSession();
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        item.status = "success";
        item.progress = 100;
        item.chunks = payload.chunks || 0;
        item.error = "";
      } else {
        item.status = "failed";
        item.progress = 100;
        item.error = payload.detail || "Upload failed";
      }
      renderKbUploadQueue();
      resolve();
    };

    xhr.onerror = () => {
      item.status = "failed";
      item.progress = 100;
      item.error = "Network error — could not reach backend.";
      renderKbUploadQueue();
      resolve();
    };

    const form = new FormData();
    form.append("file", item.file);
    xhr.send(form);
  });
}

async function startKbUpload(retryOnlyFailed = false) {
  if (kbUploadRunning) return;
  const targets = kbUploadQueue.filter(q =>
    retryOnlyFailed ? q.status === "failed" : q.status === "waiting"
  );
  if (!targets.length) return;

  if ($("kbUploadSummary")) $("kbUploadSummary").classList.add("hidden");
  kbUploadRunning = true;
  if (retryOnlyFailed) {
    targets.forEach(t => {
      t.status = "waiting";
      t.progress = 0;
      t.error = "";
    });
  }
  renderKbUploadQueue();

  // Controlled concurrent uploads (2 at a time)
  for (let i = 0; i < targets.length; i += 2) {
    const batch = targets.slice(i, i + 2);
    await Promise.all(batch.map(item => uploadKbQueueItem(item)));
  }

  kbUploadRunning = false;
  await loadDocuments();
  renderKbUploadQueue();

  const succeeded = targets.filter(t => t.status === "success");
  const failed = targets.filter(t => t.status === "failed");

  if (succeeded.length) {
    notifications.unshift({
      id: Date.now(),
      type: "announcement",
      title: succeeded.length === 1 ? "New Study Material Uploaded" : `${succeeded.length} Study Materials Uploaded`,
      body: succeeded.map(s => s.name).slice(0, 3).join(", ") + (succeeded.length > 3 ? ` +${succeeded.length - 3} more` : "") + " indexed in Knowledge Base.",
      time: "Just now",
      unread: true
    });
  }

  const summary = $("kbUploadSummary");
  if (summary) {
    summary.textContent = failed.length
      ? `${succeeded.length} document(s) uploaded successfully, ${failed.length} failed. You can click "Retry Failed" to re-upload only failed files.`
      : `All ${succeeded.length} document(s) uploaded and indexed successfully!`;
    summary.classList.remove("hidden");
  }
  toast(failed.length ? `${succeeded.length} uploaded, ${failed.length} failed` : `${succeeded.length} document(s) indexed!`);
}

$("kbUploadAllBtn")?.addEventListener("click", () => startKbUpload(false));
$("kbRetryFailedBtn")?.addEventListener("click", () => startKbUpload(true));
$("kbClearAllBtn")?.addEventListener("click", () => {
  if (kbUploadRunning) return;
  kbUploadQueue = [];
  if ($("kbUploadSummary")) $("kbUploadSummary").classList.add("hidden");
  renderKbUploadQueue();
});

$("documentFile")?.addEventListener("change", async e => {
  await handleDashboardFiles(e.target.files);
  e.target.value = "";
});
$("documentFileKB")?.addEventListener("change", e => {
  addFilesToKbQueue(e.target.files);
  e.target.value = "";
});

// Drag & Drop support on Knowledge Base dropzone
const dzKB = $("dropZoneKB");
if (dzKB) {
  let kbDragCounter = 0;
  dzKB.addEventListener("dragenter", e => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    kbDragCounter++;
    dzKB.classList.add("kb-dragover");
  });
  dzKB.addEventListener("dragover", e => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    dzKB.classList.add("kb-dragover");
  });
  dzKB.addEventListener("dragleave", e => {
    e.preventDefault();
    kbDragCounter = Math.max(0, kbDragCounter - 1);
    if (kbDragCounter === 0) dzKB.classList.remove("kb-dragover");
  });
  dzKB.addEventListener("drop", e => {
    e.preventDefault();
    kbDragCounter = 0;
    dzKB.classList.remove("kb-dragover");
    if (e.dataTransfer.files?.length) addFilesToKbQueue(e.dataTransfer.files);
  });
}

// Drag & Drop support on dashboard dropzone
const dz = $("dropZoneDashboard");
if (dz) {
  dz.addEventListener("dragover", e => { e.preventDefault(); dz.style.borderColor = "#0A1931"; });
  dz.addEventListener("dragleave", () => { dz.style.borderColor = ""; });
  dz.addEventListener("drop", async e => {
    e.preventDefault();
    dz.style.borderColor = "";
    if (e.dataTransfer.files?.length) await handleDashboardFiles(e.dataTransfer.files);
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
window.ThemeController?.init();
window.PomodoroTimer?.init();
window.StudentTodo?.init();
window.BookmarkManager?.init();
window.ChatHistoryManager?.init();
window.FlashcardManager?.init();
updatePageRoute();
window.ThemeController?.syncFromServer();
checkBackendStatus();
