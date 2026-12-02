/* ══════════════════════════════════════════════════════════════
   Student Portal — Subject-Wise Study Materials Drive + PDF Viewer
   ══════════════════════════════════════════════════════════════ */
(function () {
  const sm$ = id => document.getElementById(id);

  const state = {
    mode: "subjects", // "subjects" | "folder"
    viewMode: localStorage.getItem("smViewMode") || "grid",
    subjects: [],
    hasLoadedSubjects: false,
    isLoadingSubjects: false,
    folderRequestId: 0,
    activeSubject: null,
    documents: [],
    search: "",
    previewBlobUrl: null,
    previewDoc: null,
    previewAbort: null,
  };

  function formatDate(isoStr) {
    if (!isoStr) return "—";
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }

  function formatSize(bytes) {
    if (window.ChatAssistant?._formatSize) return window.ChatAssistant._formatSize(bytes || 0);
    const b = bytes || 0;
    if (b < 1024) return b + " B";
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + " KB";
    return (b / (1024 * 1024)).toFixed(1) + " MB";
  }

  function folderSvg() {
    return `
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M3 6.5C3 5.4 3.9 4.5 5 4.5H9.6C10.2 4.5 10.8 4.8 11.2 5.3L12.4 6.8C12.7 7.2 13.2 7.5 13.8 7.5H19C20.1 7.5 21 8.4 21 9.5V17.5C21 18.6 20.1 19.5 19 19.5H5C3.9 19.5 3 18.6 3 17.5V6.5Z" fill="#B3CFE5" stroke="#0A1931" stroke-width="1.7" stroke-linejoin="round"/>
      </svg>
    `;
  }

  async function loadSubjects(forceShowLoading = false) {
    if (state.isLoadingSubjects) return;
    state.isLoadingSubjects = true;

    const container = sm$("smContent");
    if ((!state.hasLoadedSubjects || forceShowLoading) && container && state.mode === "subjects") {
      container.innerHTML = '<div class="sd-empty-state"><p>Loading subject folders...</p></div>';
    }

    try {
      const res = await fetch(`${API_BASE}/api/drive/public/subjects`);
      if (!res.ok) throw new Error("Failed to load study material folders.");
      const data = await res.json();
      const nextSubjects = data.subjects || [];
      const changed = JSON.stringify(nextSubjects) !== JSON.stringify(state.subjects);
      state.subjects = nextSubjects;
      const firstLoad = !state.hasLoadedSubjects;
      state.hasLoadedSubjects = true;

      if (state.mode === "subjects" && (firstLoad || changed || forceShowLoading)) {
        render(firstLoad);
      }
    } catch (err) {
      if (!state.hasLoadedSubjects && state.mode === "subjects" && container) {
        container.innerHTML = `<div class="sd-empty-state"><p>${err.message || "Could not load study materials."}</p></div>`;
      }
    } finally {
      state.isLoadingSubjects = false;
    }
  }

  async function openSubjectFolder(subjectId) {
    const reqId = ++state.folderRequestId;
    const container = sm$("smContent");
    if (container) container.innerHTML = '<div class="sd-empty-state"><p>Opening subject folder...</p></div>';

    try {
      const res = await fetch(`${API_BASE}/api/drive/public/subjects/${encodeURIComponent(subjectId)}`);
      if (reqId !== state.folderRequestId) return;
      if (!res.ok) throw new Error("Could not open subject folder.");
      const data = await res.json();
      if (reqId !== state.folderRequestId) return;
      state.mode = "folder";
      state.activeSubject = data.subject;
      state.documents = data.documents || [];
      state.search = "";
      if (sm$("studentDocSearch")) sm$("studentDocSearch").value = "";
      render(true);
    } catch (err) {
      if (reqId !== state.folderRequestId) return;
      toast(err.message || "Failed to open folder");
      state.mode = "subjects";
      render(false);
    }
  }

  function backToSubjects() {
    state.folderRequestId++;
    state.mode = "subjects";
    state.activeSubject = null;
    state.documents = [];
    state.search = "";
    if (sm$("studentDocSearch")) sm$("studentDocSearch").value = "";
    render(true);
  }

  function render(animate = false) {
    const isFolder = state.mode === "folder" && state.activeSubject;
    sm$("smBackBtn")?.classList.toggle("hidden", !isFolder);
    sm$("smBreadcrumb")?.classList.toggle("hidden", !isFolder);
    if (isFolder && sm$("smCrumbSubject")) {
      const code = state.activeSubject.subject_code ? ` (${state.activeSubject.subject_code})` : "";
      sm$("smCrumbSubject").textContent = `${state.activeSubject.subject_name}${code}`;
    }

    sm$("smGridBtn")?.classList.toggle("active", state.viewMode === "grid");
    sm$("smListBtn")?.classList.toggle("active", state.viewMode === "list");

    const container = sm$("smContent");
    if (!container) return;
    container.innerHTML = "";
    if (animate) {
      container.classList.remove("sd-fade-enter");
      void container.offsetWidth;
      container.classList.add("sd-fade-enter");
    }

    if (isFolder) {
      renderFolderContents(container);
    } else {
      renderSubjects(container);
    }
  }

  function renderSubjects(container) {
    const q = state.search.trim().toLowerCase();
    const list = state.subjects.filter(s => {
      if (!q) return true;
      return (
        (s.subject_name || "").toLowerCase().includes(q) ||
        (s.subject_code || "").toLowerCase().includes(q) ||
        (s.description || "").toLowerCase().includes(q)
      );
    });

    if (!list.length) {
      container.innerHTML = `
        <div class="sd-empty-state">
          <div class="sd-empty-icon">📁</div>
          <h3>${q ? "No matching subject folders" : "No subject folders available yet"}</h3>
          <p>${q ? "Try a different subject name or code." : "Ask your administrator to create subjects and upload notes in the Subject-Wise Drive."}</p>
        </div>
      `;
      return;
    }

    if (state.viewMode === "list") {
      const wrap = document.createElement("div");
      wrap.className = "sd-table-wrap";
      const table = document.createElement("table");
      table.className = "sd-table";
      table.innerHTML = `
        <thead>
          <tr>
            <th>Subject Folder</th>
            <th>Subject Code</th>
            <th>Documents</th>
            <th>Storage</th>
            <th>Updated</th>
            <th>Open</th>
          </tr>
        </thead>
      `;
      const tbody = document.createElement("tbody");
      list.forEach(subj => {
        const tr = document.createElement("tr");
        tr.style.cursor = "pointer";
        tr.onclick = () => openSubjectFolder(subj.subject_id);

        const tdName = document.createElement("td");
        tdName.innerHTML = `<div class="sd-name-cell">${folderSvg()}<span></span></div>`;
        tdName.querySelector("span").textContent = subj.subject_name;

        const tdCode = document.createElement("td");
        tdCode.innerHTML = subj.subject_code ? `<span class="sd-code-pill"></span>` : "—";
        if (subj.subject_code) tdCode.querySelector("span").textContent = subj.subject_code;

        const tdDocs = document.createElement("td");
        tdDocs.textContent = `${subj.document_count || 0} Document${subj.document_count === 1 ? "" : "s"}`;

        const tdSize = document.createElement("td");
        tdSize.textContent = formatSize(subj.total_size);

        const tdDate = document.createElement("td");
        tdDate.textContent = formatDate(subj.updated_at);

        const tdOpen = document.createElement("td");
        const openBtn = document.createElement("button");
        openBtn.type = "button";
        openBtn.className = "sd-act-btn";
        openBtn.textContent = "Open →";
        openBtn.onclick = e => { e.stopPropagation(); openSubjectFolder(subj.subject_id); };
        tdOpen.appendChild(openBtn);

        tr.append(tdName, tdCode, tdDocs, tdSize, tdDate, tdOpen);
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      wrap.appendChild(table);
      container.appendChild(wrap);
      return;
    }

    const grid = document.createElement("div");
    grid.className = "sd-folder-grid";
    list.forEach(subj => {
      const card = document.createElement("div");
      card.className = "sd-folder-card";
      card.onclick = () => openSubjectFolder(subj.subject_id);

      const top = document.createElement("div");
      top.className = "sd-folder-top";
      const iconBox = document.createElement("div");
      iconBox.className = "sd-folder-icon";
      iconBox.innerHTML = folderSvg();
      top.appendChild(iconBox);

      const title = document.createElement("div");
      title.className = "sd-folder-name";
      title.textContent = subj.subject_name;

      const meta = document.createElement("div");
      meta.className = "sd-folder-meta";
      if (subj.subject_code) {
        const code = document.createElement("span");
        code.className = "sd-code-pill";
        code.textContent = subj.subject_code;
        meta.appendChild(code);
      }
      if (subj.description) {
        const desc = document.createElement("span");
        desc.textContent = subj.description;
        desc.style.overflow = "hidden";
        desc.style.textOverflow = "ellipsis";
        desc.style.whiteSpace = "nowrap";
        meta.appendChild(desc);
      }

      const footer = document.createElement("div");
      footer.className = "sd-folder-footer";
      const countSpan = document.createElement("span");
      countSpan.textContent = `${subj.document_count || 0} Document${subj.document_count === 1 ? "" : "s"} · ${formatSize(subj.total_size)}`;
      const dateSpan = document.createElement("span");
      dateSpan.textContent = formatDate(subj.updated_at);
      footer.append(countSpan, dateSpan);

      card.append(top, title, meta, footer);
      grid.appendChild(card);
    });
    container.appendChild(grid);
  }

  function renderFolderContents(container) {
    const q = state.search.trim().toLowerCase();
    const docs = state.documents.filter(d =>
      !q || (d.document_name || "").toLowerCase().includes(q) || (d.file_type || "").toLowerCase().includes(q)
    );

    if (!docs.length) {
      container.innerHTML = `
        <div class="sd-empty-state">
          <div class="sd-empty-icon">📄</div>
          <h3>${q ? "No matching documents" : "This subject folder is empty"}</h3>
          <p>${q ? "Try a different search term." : "No study materials have been uploaded to this subject yet."}</p>
        </div>
      `;
      return;
    }

    if (state.viewMode === "list") {
      const wrap = document.createElement("div");
      wrap.className = "sd-table-wrap";
      const table = document.createElement("table");
      table.className = "sd-table";
      table.innerHTML = `
        <thead>
          <tr>
            <th>Document Name</th>
            <th>Type</th>
            <th>Size</th>
            <th>Uploaded</th>
            <th>Actions</th>
          </tr>
        </thead>
      `;
      const tbody = document.createElement("tbody");
      docs.forEach(doc => {
        const tr = document.createElement("tr");

        const tdName = document.createElement("td");
        tdName.innerHTML = `<div class="sd-name-cell"><span class="sd-type-badge">${(doc.file_type || "FILE").toUpperCase()}</span><span></span></div>`;
        tdName.querySelector("span:last-child").textContent = doc.document_name;

        const tdType = document.createElement("td");
        tdType.textContent = (doc.file_type || "").toUpperCase();

        const tdSize = document.createElement("td");
        tdSize.textContent = formatSize(doc.file_size);

        const tdDate = document.createElement("td");
        tdDate.textContent = formatDate(doc.uploaded_at);

        const tdAct = document.createElement("td");
        tdAct.appendChild(createDocActions(doc));

        tr.append(tdName, tdType, tdSize, tdDate, tdAct);
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      wrap.appendChild(table);
      container.appendChild(wrap);
      return;
    }

    const grid = document.createElement("div");
    grid.className = "sd-doc-grid";
    docs.forEach(doc => {
      const card = document.createElement("div");
      card.className = "sd-doc-card";

      const top = document.createElement("div");
      top.className = "sd-doc-top";
      const badge = document.createElement("span");
      badge.className = "sd-type-badge";
      badge.textContent = (doc.file_type || "FILE").toUpperCase();
      top.appendChild(badge);

      const title = document.createElement("div");
      title.className = "sd-doc-title";
      title.textContent = doc.document_name;
      title.title = doc.document_name;

      const meta = document.createElement("div");
      meta.className = "sd-doc-meta";
      meta.textContent = `${formatSize(doc.file_size)} · ${formatDate(doc.uploaded_at)}`;

      card.append(top, title, meta, createDocActions(doc));
      grid.appendChild(card);
    });
    container.appendChild(grid);
  }

  function createDocActions(doc) {
    const wrap = document.createElement("div");
    wrap.className = "sd-doc-actions";

    const previewBtn = document.createElement("button");
    previewBtn.type = "button";
    previewBtn.className = "sd-act-btn";
    previewBtn.textContent = "👁 Preview";
    previewBtn.onclick = () => openPreviewModal(doc);

    const downloadLink = document.createElement("a");
    downloadLink.className = "sd-act-btn";
    downloadLink.style.textDecoration = "none";
    downloadLink.href = `${API_BASE}/api/drive/public/documents/${encodeURIComponent(doc.document_id)}/download`;
    downloadLink.download = doc.document_name;
    downloadLink.textContent = "↓ Download";

    wrap.append(previewBtn, downloadLink);
    return wrap;
  }

  async function openPreviewModal(doc) {
    closeStudentPreview(false);
    state.previewDoc = doc;
    state.previewAbort = new AbortController();

    sm$("sdPreviewTitle").textContent = doc.document_name;
    sm$("sdPreviewMeta").textContent = `${(doc.file_type || "").toUpperCase()} · ${formatSize(doc.file_size)} · ${formatDate(doc.uploaded_at)}`;
    const body = sm$("sdPreviewBody");
    body.innerHTML = '<div class="sd-preview-text">Loading document preview...</div>';
    sm$("sdPreviewModal").classList.remove("hidden");

    const dlBtn = sm$("sdPreviewDownloadBtn");
    if (dlBtn) {
      dlBtn.onclick = () => {
        const a = document.createElement("a");
        a.href = `${API_BASE}/api/drive/public/documents/${encodeURIComponent(doc.document_id)}/download`;
        a.download = doc.document_name;
        document.body.appendChild(a);
        a.click();
        a.remove();
      };
    }

    const isPdf = (doc.file_type || "").toLowerCase() === "pdf";

    try {
      if (isPdf) {
        const rawUrl = `${API_BASE}/api/drive/public/documents/${encodeURIComponent(doc.document_id)}/preview?mode=raw`;
        const res = await fetch(rawUrl, { signal: state.previewAbort.signal });
        if (!res.ok) throw new Error("Failed to load PDF preview");
        const blob = await res.blob();
        if (state.previewDoc?.document_id !== doc.document_id) return;
        const blobUrl = URL.createObjectURL(blob);
        state.previewBlobUrl = blobUrl;
        body.innerHTML = "";
        const iframe = document.createElement("iframe");
        iframe.className = "sd-preview-iframe";
        iframe.src = blobUrl;
        iframe.title = doc.document_name;
        body.appendChild(iframe);
      } else {
        const metaRes = await fetch(
          `${API_BASE}/api/drive/public/documents/${encodeURIComponent(doc.document_id)}/preview`,
          { signal: state.previewAbort.signal }
        );
        if (!metaRes.ok) throw new Error("Failed to load document preview");
        const meta = await metaRes.json();
        if (state.previewDoc?.document_id !== doc.document_id) return;
        body.innerHTML = "";
        const pre = document.createElement("div");
        pre.className = "sd-preview-text";
        pre.textContent = meta.content || "(No readable text extracted from this document.)";
        body.appendChild(pre);
      }
    } catch (err) {
      if (err?.name === "AbortError") return;
      body.innerHTML = "";
      const errDiv = document.createElement("div");
      errDiv.className = "sd-preview-text";
      errDiv.textContent = err.message || "Could not preview this document.";
      body.appendChild(errDiv);
    }
  }

  function closeStudentPreview(hideModal = true) {
    if (state.previewAbort) {
      state.previewAbort.abort();
      state.previewAbort = null;
    }
    if (state.previewBlobUrl) {
      URL.revokeObjectURL(state.previewBlobUrl);
      state.previewBlobUrl = null;
    }
    state.previewDoc = null;
    if (hideModal) {
      sm$("sdPreviewModal")?.classList.add("hidden");
      if (sm$("sdPreviewBody")) sm$("sdPreviewBody").innerHTML = "";
    }
    if (sm$("sdPreviewDownloadBtn")) sm$("sdPreviewDownloadBtn").onclick = null;
  }

  function bindEvents() {
    sm$("smBackBtn")?.addEventListener("click", backToSubjects);
    sm$("smCrumbRootBtn")?.addEventListener("click", backToSubjects);
    sm$("smRefreshBtn")?.addEventListener("click", () => {
      if (state.mode === "folder" && state.activeSubject) {
        openSubjectFolder(state.activeSubject.subject_id);
      } else {
        loadSubjects(true);
      }
    });

    sm$("smGridBtn")?.addEventListener("click", () => {
      state.viewMode = "grid";
      localStorage.setItem("smViewMode", "grid");
      render(false);
    });
    sm$("smListBtn")?.addEventListener("click", () => {
      state.viewMode = "list";
      localStorage.setItem("smViewMode", "list");
      render(false);
    });

    sm$("studentDocSearch")?.addEventListener("input", e => {
      state.search = e.target.value;
      render(false);
    });

    sm$("sdPreviewCloseBtn")?.addEventListener("click", () => closeStudentPreview(true));
    sm$("sdPreviewDoneBtn")?.addEventListener("click", () => closeStudentPreview(true));
    sm$("sdPreviewModal")?.addEventListener("click", e => {
      if (e.target === sm$("sdPreviewModal") && state.previewDoc) {
        closeStudentPreview(true);
      }
    });
    document.addEventListener("keydown", e => {
      if (e.key === "Escape" && state.previewDoc) {
        closeStudentPreview(true);
      }
    });
  }

  bindEvents();

  window.StudentDrive = {
    onOpen() {
      if (state.mode === "folder" && state.activeSubject) {
        render(false);
      } else if (state.hasLoadedSubjects) {
        render(false);
        loadSubjects(false);
      } else {
        loadSubjects(true);
      }
    },
    resetToRoot() {
      backToSubjects();
    },
    hasLoaded() {
      return state.hasLoadedSubjects;
    }
  };
})();
