const $ = id => document.getElementById(id);
let adminToken = sessionStorage.getItem("aimlAdminToken") || "";
let currentView = "chat";
function toast(message) {
  const el = $("toast"); el.textContent = message; el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 2600);
}
function showView(view) {
  currentView = view;
  $("chatView").classList.toggle("hidden", view !== "chat");
  $("infoView").classList.toggle("hidden", !["department","academic","faculty","help"].includes(view));
  $("adminView").classList.toggle("hidden", view !== "admin");
  $("pageName").textContent = ({chat:"Assistant",department:"Department information",academic:"Academic information",faculty:"Faculty information",help:"Help & guidance",admin:"Admin dashboard"})[view] || "Assistant";
  document.querySelectorAll(".nav-item[data-view]").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  if (view === "admin") renderAdmin();
  $("sidebar").classList.remove("open");
}
document.querySelectorAll(".nav-item[data-view]").forEach(b => b.addEventListener("click", () => {
  const content = {
    department:["Department information","Ask about the department profile, vision, mission, facilities, and activities included in the uploaded documents."],
    academic:["Academic information","Find academic regulations, timetables, examination notices, assessment details, and project guidelines from indexed files."],
    faculty:["Faculty information","Search the department documents for faculty names, roles, office hours, and contact information."],
    help:["Help & guidance","Ask a question in the chat, or use the microphone to speak. Answers are grounded in documents uploaded by an administrator."]
  };
  if (content[b.dataset.view]) { $("infoTitle").textContent=content[b.dataset.view][0]; $("infoDescription").textContent=content[b.dataset.view][1]; }
  showView(b.dataset.view);
}));
$("newChat").onclick = () => { ChatAssistant.reset(); showView("chat"); };
$("clearChat").onclick = () => { ChatAssistant.reset(); toast("Conversation cleared"); };
$("askFromInfo").onclick = () => showView("chat");
$("mobileMenu").onclick = () => $("sidebar").classList.toggle("open");
document.querySelectorAll(".suggestion").forEach(b => b.onclick = () => { showView("chat"); ChatAssistant.send(b.dataset.question); });
$("sendButton").onclick = () => {
  const input = $("questionInput"); const q = input.value; input.value = ""; input.style.height = "auto"; ChatAssistant.send(q);
};
$("questionInput").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("sendButton").click(); } });
$("questionInput").addEventListener("input", e => { e.target.style.height="auto"; e.target.style.height=Math.min(e.target.scrollHeight,130)+"px"; });
$("micButton").onclick = () => {
  const button = $("micButton");
  if (VoiceAssistant.conversationMode) {
    VoiceAssistant.stop();
    VoiceAssistant.stopSpeaking();
    button.classList.remove("listening");
    toast("Voice conversation stopped");
    return;
  }

  VoiceAssistant.conversationMode = true;
  $("autoSpeak").checked = true;
  VoiceAssistant.start(text => {
    $("questionInput").value = text;
    button.classList.remove("listening");
    toast("Speaking your question");
    VoiceAssistant.stop();
    ChatAssistant.send(text);
  }, state => {
    button.classList.toggle("listening", state === "listening");
    if (state === "unsupported") {
      VoiceAssistant.stop();
      toast("Speech recognition is not supported in this browser. Try Chrome or Edge.");
    } else if (state !== "idle" && state !== "listening") {
      toast("Microphone issue: " + state);
    }
  });
};
$("openAdmin").onclick = () => showView("admin");
$("adminLogout").onclick = () => { adminToken=""; sessionStorage.removeItem("aimlAdminToken"); renderAdmin(); toast("Logged out"); };
$("loginForm").onsubmit = async e => {
  e.preventDefault(); $("loginError").textContent="";
  try {
    const response = await fetch(`${API_BASE}/api/admin/login`, {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({username:$("adminUsername").value,password:$("adminPassword").value})});
    const data=await response.json(); if(!response.ok) throw new Error(data.detail || "Login failed");
    adminToken=data.token; sessionStorage.setItem("aimlAdminToken",adminToken); renderAdmin(); toast("Welcome, administrator");
  } catch(err) {
    $("loginError").textContent = err instanceof TypeError
      ? `Cannot reach the backend at ${API_BASE}. Confirm FastAPI is running and that CORS_ORIGINS allows this frontend.`
      : err.message;
  }
};
async function adminFetch(path, options={}) {
  const headers = {...(options.headers||{}), Authorization:`Bearer ${adminToken}`};
  const response=await fetch(`${API_BASE}${path}`,{...options,headers});
  const data=await response.json().catch(()=>({}));
  if(response.status===401){adminToken="";sessionStorage.removeItem("aimlAdminToken");renderAdmin();}
  if(!response.ok) throw new Error(data.detail || "Admin request failed");
  return data;
}
async function renderAdmin() {
  $("adminLogin").classList.toggle("hidden",!!adminToken);
  $("adminPanel").classList.toggle("hidden",!adminToken);
  $("adminLogout").classList.toggle("hidden",!adminToken);
  if(adminToken) await loadDocuments();
}
async function loadDocuments() {
  try {
    const data=await adminFetch("/api/documents");
    $("docCount").textContent=data.document_count; $("chunkCount").textContent=data.chunk_count;
    const stats=await adminFetch("/api/documents/stats"); $("vectorCount").textContent=stats.vector_count;
    const list=$("documentsList"); list.innerHTML="";
    if(!data.documents.length){list.innerHTML='<p class="muted small">No documents uploaded yet.</p>';return;}
    data.documents.forEach(doc=>{
      const row=document.createElement("div");row.className="document-row";
      const icon=document.createElement("div");icon.className="file-icon";icon.textContent=doc.filename.split(".").pop().toUpperCase();
      const meta=document.createElement("div");meta.className="document-meta";
      const name=document.createElement("strong");name.textContent=doc.filename;
      const detail=document.createElement("small");detail.textContent=`${doc.chunks} indexed chunks`;
      meta.append(name,detail);
      const del=document.createElement("button");del.className="delete-doc";del.textContent="Delete";
      del.onclick=async()=>{if(!confirm(`Delete ${doc.filename}?`))return;try{await adminFetch(`/api/documents/${doc.document_id}`,{method:"DELETE"});await loadDocuments();toast("Document deleted");}catch(e){toast(e.message);}};
      row.append(icon,meta,del);list.append(row);
    });
  } catch(e){toast(e.message);}
}
$("documentFile").onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  $("uploadStatus").textContent="Uploading and indexing document...";
  const form=new FormData();form.append("file",file);
  try{const result=await adminFetch("/api/documents/upload",{method:"POST",body:form});$("uploadStatus").textContent=`Indexed ${result.filename}: ${result.chunks} chunks.`;await loadDocuments();toast("Document indexed");}
  catch(err){$("uploadStatus").textContent=err.message;}finally{e.target.value="";}
};
$("refreshDocs").onclick=loadDocuments;
$("reindexDocs").onclick=async()=>{try{const result=await adminFetch("/api/documents/reindex",{method:"POST"});toast(`Reindexed ${result.documents} documents`);await loadDocuments();}catch(e){toast(e.message);}};
async function checkBackend(){
  try{const r=await fetch(`${API_BASE}/api/health`);if(!r.ok)throw new Error();}catch(_){toast("Backend is offline. Start the FastAPI server first.");}
}
VoiceAssistant.init();
checkBackend();
