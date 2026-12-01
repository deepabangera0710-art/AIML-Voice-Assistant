/* ══════════════════════════════════════════════════════════════
   Subject-Wise Drive — Independent Admin Module
   ══════════════════════════════════════════════════════════════ */
(function () {
  const sd$ = id => document.getElementById(id);

  const state = {
    mode: "subjects", // "subjects" | "folder"
    viewMode: localStorage.getItem("sdViewMode") || "grid", // "grid" | "list"
    subjects: [],
    totalSubjects: 0,
    totalDocuments: 0,
    totalSize: 0,
    activeSubject: null,
    documents: [],
    subjectSearch: "",
    subjectSortBy: "name",
    subjectSortDir: "asc",
    docSearch: "",
    docSortBy: "date",
    docSortDir: "desc",
    openMenuId: null,
    modalSubjectId: null,
    deleteTargetSubject: null,
    deleteTargetDoc: null,
    moveTargetDoc: null,
    replaceTargetDoc: null,
    previewBlobUrl: null,
    previewDoc: null,
    uploadQueue: []
  };

  function getAdminToken() {
    return sessionStorage.getItem("aimlAdminToken") || "";
  }

  function formatDate(isoStr) {
    if (!isoStr) return "—";
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric"
    });
  }

  function formatSize(bytes) {
    if (window.ChatAssistant?._formatSize) {
      return window.ChatAssistant._formatSize(bytes || 0);
    }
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

  function closeAllMenus() {
    if (state.openMenuId !== null) {
      state.openMenuId = null;
      document.querySelectorAll(".sd-dropdown-menu").forEach(m => {
        m.classList.add("hidden");
        m.classList.remove("sd-flip-up");
      });
      document.querySelectorAll(".sd-menu-open").forEach(el => el.classList.remove("sd-menu-open"));
      document.querySelectorAll(".sd-scroll-menu-open").forEach(el => el.classList.remove("sd-scroll-menu-open"));
    }
  }

  document.addEventListener("click", closeAllMenus);

  // ── Data Loading ──────────────────────────────────────────────

  async function loadSubjects(preserveFolder = true) {
    try {
      const data = await adminFetch("/api/drive/subjects");
      state.subjects = data.subjects || [];
      state.totalSubjects = data.total_subjects ?? state.subjects.length;
      state.totalDocuments = data.total_documents ?? 0;
      state.totalSize = data.total_size ?? 0;

      const savedSubjectId = sessionStorage.getItem("aimlDriveSubjectId");
      if (preserveFolder && state.mode === "folder" && state.activeSubject) {
        const stillExists = state.subjects.find(s => s.subject_id === state.activeSubject.subject_id);
        if (stillExists) {
          await openSubjectFolder(stillExists.subject_id, false);
          return;
        }
        state.mode = "subjects";
        state.activeSubject = null;
        sessionStorage.removeItem("aimlDriveSubjectId");
      } else if (preserveFolder && savedSubjectId && state.mode === "subjects") {
        const match = state.subjects.find(s => s.subject_id === savedSubjectId);
        if (match) {
          await openSubjectFolder(match.subject_id, false);
          return;
        }
        sessionStorage.removeItem("aimlDriveSubjectId");
      }

      render();
    } catch (err) {
      toast(err.message || "Failed to load subjects");
    }
  }

  async function openSubjectFolder(subjectId, saveSession = true) {
    try {
      const data = await adminFetch(`/api/drive/subjects/${encodeURIComponent(subjectId)}`);
      state.mode = "folder";
      state.activeSubject = data.subject;
      state.documents = data.documents || [];
      state.docSearch = "";
      if (sd$("sdSearchInput")) sd$("sdSearchInput").value = "";
      if (saveSession) sessionStorage.setItem("aimlDriveSubjectId", subjectId);
      render();
    } catch (err) {
      sessionStorage.removeItem("aimlDriveSubjectId");
      state.mode = "subjects";
      state.activeSubject = null;
      toast(err.message || "Could not open subject folder");
      render();
    }
  }

  function returnToSubjectsRoot() {
    state.mode = "subjects";
    state.activeSubject = null;
    state.documents = [];
    state.subjectSearch = "";
    if (sd$("sdSearchInput")) sd$("sdSearchInput").value = "";
    sessionStorage.removeItem("aimlDriveSubjectId");
    loadSubjects(false);
  }

  // ── Sorting & Filtering ───────────────────────────────────────

  function getFilteredSubjects() {
    const q = state.subjectSearch.trim().toLowerCase();
    let list = state.subjects.filter(s => {
      if (!q) return true;
      return (
        s.subject_name.toLowerCase().includes(q) ||
        (s.subject_code || "").toLowerCase().includes(q) ||
        (s.description || "").toLowerCase().includes(q)
      );
    });

    const dir = state.subjectSortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      if (state.subjectSortBy === "date") {
        return (new Date(a.updated_at) - new Date(b.updated_at)) * dir;
      }
      if (state.subjectSortBy === "count") {
        return ((a.document_count || 0) - (b.document_count || 0)) * dir;
      }
      if (state.subjectSortBy === "size") {
        return ((a.total_size || 0) - (b.total_size || 0)) * dir;
      }
      return a.subject_name.localeCompare(b.subject_name, undefined, { sensitivity: "base" }) * dir;
    });
    return list;
  }

  function getFilteredDocuments() {
    const q = state.docSearch.trim().toLowerCase();
    let list = state.documents.filter(d => {
      if (!q) return true;
      return (
        d.document_name.toLowerCase().includes(q) ||
        (d.file_type || "").toLowerCase().includes(q) ||
        (d.processing_status || "").toLowerCase().includes(q)
      );
    });

    const dir = state.docSortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      if (state.docSortBy === "name") {
        return a.document_name.localeCompare(b.document_name, undefined, { sensitivity: "base" }) * dir;
      }
      if (state.docSortBy === "size") {
        return ((a.file_size || 0) - (b.file_size || 0)) * dir;
      }
      return (new Date(a.uploaded_at) - new Date(b.uploaded_at)) * dir;
    });
    return list;
  }

  // ── Rendering ─────────────────────────────────────────────────

  function render() {
    const isFolder = state.mode === "folder" && state.activeSubject;

    sd$("sdRootHeader")?.classList.toggle("hidden", Boolean(isFolder));
    sd$("sdFolderHeader")?.classList.toggle("hidden", !isFolder);
    sd$("sdStatsRow")?.classList.toggle("hidden", Boolean(isFolder));
    sd$("sdFolderUploadWrap")?.classList.toggle("hidden", !isFolder);

    if (sd$("sdTotalSubjects")) sd$("sdTotalSubjects").textContent = String(state.totalSubjects);
    if (sd$("sdTotalDocs")) sd$("sdTotalDocs").textContent = String(state.totalDocuments);
    if (sd$("sdTotalSize")) sd$("sdTotalSize").textContent = formatSize(state.totalSize);

    // Sync view toggle buttons
    sd$("sdGridViewBtn")?.classList.toggle("active", state.viewMode === "grid");
    sd$("sdListViewBtn")?.classList.toggle("active", state.viewMode === "list");

    // Sync search placeholder & sort dropdown options
    const searchInput = sd$("sdSearchInput");
    const sortSelect = sd$("sdSortSelect");
    const sortDirBtn = sd$("sdSortDirBtn");

    if (isFolder) {
      if (searchInput) searchInput.placeholder = `Search documents in ${state.activeSubject.subject_name}...`;
      if (sortSelect) {
        sortSelect.innerHTML = `
          <option value="date">Sort by: Upload Date</option>
          <option value="name">Sort by: Name</option>
          <option value="size">Sort by: File Size</option>
        `;
        sortSelect.value = state.docSortBy;
      }
      if (sortDirBtn) sortDirBtn.textContent = state.docSortDir === "asc" ? "↑" : "↓";

      sd$("sdCrumbSubject").textContent = state.activeSubject.subject_name;
      sd$("sdFolderTitle").textContent = state.activeSubject.subject_name;
      const codeEl = sd$("sdFolderCodeBadge");
      if (codeEl) {
        if (state.activeSubject.subject_code) {
          codeEl.textContent = state.activeSubject.subject_code;
          codeEl.classList.remove("hidden");
        } else {
          codeEl.classList.add("hidden");
        }
      }
      const descEl = sd$("sdFolderDesc");
      if (descEl) {
        descEl.textContent = state.activeSubject.description || `${state.documents.length} document(s) in this subject`;
      }

      renderUploadQueue();
      renderDocumentsArea();
    } else {
      if (searchInput) searchInput.placeholder = "Search subjects by name or code...";
      if (sortSelect) {
        sortSelect.innerHTML = `
          <option value="name">Sort by: Name</option>
          <option value="date">Sort by: Last Updated</option>
          <option value="count">Sort by: Documents</option>
          <option value="size">Sort by: Storage Size</option>
        `;
        sortSelect.value = state.subjectSortBy;
      }
      if (sortDirBtn) sortDirBtn.textContent = state.subjectSortDir === "asc" ? "↑" : "↓";

      renderUploadQueue();
      renderSubjectsArea();
    }
  }

  function attachFolderDragHandlers(el, subject) {
    let dragCounter = 0;

    el.addEventListener("dragenter", e => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
      e.stopPropagation();
      dragCounter++;
      el.classList.add("sd-folder-dragover");
    });

    el.addEventListener("dragover", e => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
      el.classList.add("sd-folder-dragover");
    });

    el.addEventListener("dragleave", e => {
      e.preventDefault();
      e.stopPropagation();
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) {
        el.classList.remove("sd-folder-dragover");
      }
    });

    el.addEventListener("drop", async e => {
      e.preventDefault();
      e.stopPropagation();
      dragCounter = 0;
      el.classList.remove("sd-folder-dragover");
      const files = Array.from(e.dataTransfer?.files || []);
      if (!files.length) return;
      await uploadMultipleToSubject(subject.subject_id, subject.subject_name, files);
    });
  }

  function createSubjectMenu(subject) {
    const wrap = document.createElement("div");
    wrap.className = "sd-menu-wrap";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sd-menu-btn";
    btn.setAttribute("aria-label", `Actions for ${subject.subject_name}`);
    btn.textContent = "⋮";

    const menu = document.createElement("div");
    menu.className = "sd-dropdown-menu hidden";

    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.textContent = "📂 Open Folder";
    openBtn.onclick = e => {
      e.stopPropagation();
      closeAllMenus();
      openSubjectFolder(subject.subject_id);
    };

    const renameBtn = document.createElement("button");
    renameBtn.type = "button";
    renameBtn.textContent = "✏ Rename Subject";
    renameBtn.onclick = e => {
      e.stopPropagation();
      closeAllMenus();
      openSubjectModal(subject);
    };

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "sd-danger-item";
    delBtn.textContent = "🗑 Delete Subject";
    delBtn.onclick = e => {
      e.stopPropagation();
      closeAllMenus();
      openDeleteSubjectModal(subject);
    };

    menu.append(openBtn, renameBtn, delBtn);

    btn.onclick = e => {
      e.stopPropagation();
      const wasOpen = !menu.classList.contains("hidden");
      closeAllMenus();
      if (!wasOpen) {
        menu.classList.remove("hidden");
        btn.closest(".sd-folder-card, .sd-folder-row")?.classList.add("sd-menu-open");
        btn.closest(".sd-table-scroll")?.classList.add("sd-scroll-menu-open");
        const rect = menu.getBoundingClientRect();
        if (rect.bottom > window.innerHeight - 16) {
          menu.classList.add("sd-flip-up");
        }
        state.openMenuId = subject.subject_id;
      }
    };

    wrap.append(btn, menu);
    return wrap;
  }

  function renderSubjectsArea() {
    const container = sd$("sdContentArea");
    if (!container) return;
    container.innerHTML = "";

    const subjects = getFilteredSubjects();
    if (!subjects.length) {
      const empty = document.createElement("div");
      empty.className = "sd-empty-state";
      const hasAny = state.subjects.length > 0;
      empty.innerHTML = `
        <div class="sd-empty-icon">🗂</div>
        <h3></h3>
        <p></p>
      `;
      empty.querySelector("h3").textContent = hasAny ? "No matching subjects" : "No subject folders yet";
      empty.querySelector("p").textContent = hasAny
        ? "Try clearing or adjusting your search query."
        : "Create your first subject folder to organize academic materials and drag-and-drop documents.";
      if (!hasAny) {
        const cta = document.createElement("button");
        cta.type = "button";
        cta.className = "sd-btn-primary";
        cta.textContent = "+ Create Subject";
        cta.onclick = () => openSubjectModal(null);
        empty.appendChild(cta);
      }
      container.appendChild(empty);
      return;
    }

    if (state.viewMode === "list") {
      const listCard = document.createElement("div");
      listCard.className = "sd-list-card";
      const scroll = document.createElement("div");
      scroll.className = "sd-table-scroll";
      const table = document.createElement("table");
      table.className = "sd-table";
      table.innerHTML = `
        <thead>
          <tr>
            <th>Subject Folder</th>
            <th>Code</th>
            <th>Documents</th>
            <th>Size</th>
            <th>Last Updated</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody></tbody>
      `;
      const tbody = table.querySelector("tbody");
      subjects.forEach(subj => {
        const tr = document.createElement("tr");
        tr.className = "sd-folder-row";

        const tdName = document.createElement("td");
        const nameWrap = document.createElement("div");
        nameWrap.className = "sd-row-name-cell";
        const iconSpan = document.createElement("span");
        iconSpan.innerHTML = folderSvg();
        const nameText = document.createElement("strong");
        nameText.textContent = subj.subject_name;
        const dropHint = document.createElement("span");
        dropHint.className = "sd-row-drop-hint";
        dropHint.textContent = `Drop files to upload to ${subj.subject_name}`;
        nameWrap.append(iconSpan, nameText, dropHint);
        tdName.appendChild(nameWrap);

        const tdCode = document.createElement("td");
        if (subj.subject_code) {
          const pill = document.createElement("span");
          pill.className = "sd-code-pill";
          pill.textContent = subj.subject_code;
          tdCode.appendChild(pill);
        } else {
          tdCode.textContent = "—";
        }

        const tdDocs = document.createElement("td");
        tdDocs.textContent = `${subj.document_count} ${subj.document_count === 1 ? "document" : "documents"}`;

        const tdSize = document.createElement("td");
        tdSize.textContent = formatSize(subj.total_size);

        const tdDate = document.createElement("td");
        tdDate.textContent = formatDate(subj.updated_at);

        const tdActions = document.createElement("td");
        tdActions.appendChild(createSubjectMenu(subj));

        tr.append(tdName, tdCode, tdDocs, tdSize, tdDate, tdActions);
        tr.addEventListener("click", () => openSubjectFolder(subj.subject_id));
        attachFolderDragHandlers(tr, subj);
        tbody.appendChild(tr);
      });
      scroll.appendChild(table);
      listCard.appendChild(scroll);
      container.appendChild(listCard);
      return;
    }

    // Grid View
    const grid = document.createElement("div");
    grid.className = "sd-folders-grid";

    subjects.forEach(subj => {
      const card = document.createElement("div");
      card.className = "sd-folder-card";
      card.setAttribute("data-subject-id", subj.subject_id);

      const overlay = document.createElement("div");
      overlay.className = "sd-drop-overlay";
      const ovIcon = document.createElement("span");
      ovIcon.textContent = "☁↑";
      ovIcon.style.fontSize = "22px";
      const ovTitle = document.createElement("strong");
      ovTitle.textContent = `Drop files to upload to ${subj.subject_name}`;
      const ovSub = document.createElement("span");
      ovSub.textContent = "Uploads directly into this subject folder";
      overlay.append(ovIcon, ovTitle, ovSub);

      const top = document.createElement("div");
      top.className = "sd-folder-top";
      const iconWrap = document.createElement("div");
      iconWrap.className = "sd-folder-icon-wrap";
      iconWrap.innerHTML = folderSvg();
      top.append(iconWrap, createSubjectMenu(subj));

      const titleRow = document.createElement("div");
      titleRow.className = "sd-folder-title-row";
      const nameEl = document.createElement("div");
      nameEl.className = "sd-folder-name";
      nameEl.textContent = subj.subject_name;
      titleRow.appendChild(nameEl);

      if (subj.subject_code) {
        const codePill = document.createElement("span");
        codePill.className = "sd-code-pill";
        codePill.style.alignSelf = "flex-start";
        codePill.textContent = subj.subject_code;
        titleRow.appendChild(codePill);
      }

      const descEl = document.createElement("div");
      descEl.className = "sd-folder-desc";
      descEl.textContent = subj.description || "Drag files here or click to open";

      const meta = document.createElement("div");
      meta.className = "sd-folder-meta";
      const countSpan = document.createElement("span");
      countSpan.textContent = `${subj.document_count} ${subj.document_count === 1 ? "document" : "documents"}`;
      const dateSpan = document.createElement("span");
      dateSpan.textContent = `Updated ${formatDate(subj.updated_at)}`;
      meta.append(countSpan, dateSpan);

      card.append(overlay, top, titleRow, descEl, meta);
      card.addEventListener("click", () => openSubjectFolder(subj.subject_id));
      attachFolderDragHandlers(card, subj);
      grid.appendChild(card);
    });

    container.appendChild(grid);
  }

  function createStatusBadge(doc) {
    const span = document.createElement("span");
    const st = (doc.processing_status || "indexed").toLowerCase();
    if (st === "indexed") {
      span.className = "sd-status-pill sd-status-indexed";
      span.textContent = `✓ Indexed (${doc.chunks || 0})`;
    } else if (st === "processing") {
      span.className = "sd-status-pill sd-status-processing";
      span.textContent = "⏳ Processing";
    } else {
      span.className = "sd-status-pill sd-status-failed";
      span.textContent = "⚠ Indexing Failed";
      if (doc.processing_error) span.title = doc.processing_error;
    }
    return span;
  }

  function createDocActionButtons(doc) {
    const wrap = document.createElement("div");
    wrap.className = "sd-doc-actions";

    const previewBtn = document.createElement("button");
    previewBtn.type = "button";
    previewBtn.className = "sd-act-btn";
    previewBtn.textContent = "👁 Preview";
    previewBtn.onclick = () => openPreviewModal(doc);

    const downloadBtn = document.createElement("button");
    downloadBtn.type = "button";
    downloadBtn.className = "sd-act-btn";
    downloadBtn.textContent = "↓ Download";
    downloadBtn.onclick = () => downloadDriveDoc(doc);

    const replaceBtn = document.createElement("button");
    replaceBtn.type = "button";
    replaceBtn.className = "sd-act-btn";
    replaceBtn.textContent = "↻ Replace";
    replaceBtn.onclick = () => triggerReplaceDoc(doc);

    const moveBtn = document.createElement("button");
    moveBtn.type = "button";
    moveBtn.className = "sd-act-btn";
    moveBtn.textContent = "⇄ Move";
    moveBtn.onclick = () => openMoveDocModal(doc);

    wrap.append(previewBtn, downloadBtn, replaceBtn, moveBtn);

    if (doc.processing_status === "failed") {
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "sd-act-btn";
      retryBtn.textContent = "⟳ Retry";
      retryBtn.onclick = () => retryIndexDoc(doc);
      wrap.appendChild(retryBtn);
    }

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "sd-act-btn sd-act-del";
    delBtn.textContent = "Delete";
    delBtn.onclick = () => openDeleteDocModal(doc);
    wrap.appendChild(delBtn);

    return wrap;
  }

  function renderDocumentsArea() {
    const container = sd$("sdContentArea");
    if (!container) return;
    container.innerHTML = "";

    const docs = getFilteredDocuments();
    if (!docs.length) {
      const empty = document.createElement("div");
      empty.className = "sd-empty-state";
      const hasAny = state.documents.length > 0;
      empty.innerHTML = `
        <div class="sd-empty-icon">📄</div>
        <h3></h3>
        <p></p>
      `;
      empty.querySelector("h3").textContent = hasAny
        ? "No matching documents"
        : `${state.activeSubject.subject_name} is empty`;
      empty.querySelector("p").textContent = hasAny
        ? "Try another search keyword to find documents in this folder."
        : "Drag and drop PDF, DOCX, PPTX, or TXT files into the upload area above to add materials to this subject.";
      container.appendChild(empty);
      return;
    }

    if (state.viewMode === "list") {
      const listCard = document.createElement("div");
      listCard.className = "sd-list-card";
      const scroll = document.createElement("div");
      scroll.className = "sd-table-scroll";
      const table = document.createElement("table");
      table.className = "sd-table";
      table.innerHTML = `
        <thead>
          <tr>
            <th>Document Name</th>
            <th>Type</th>
            <th>Size</th>
            <th>Uploaded</th>
            <th>Status</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody></tbody>
      `;
      const tbody = table.querySelector("tbody");
      docs.forEach(doc => {
        const tr = document.createElement("tr");

        const tdName = document.createElement("td");
        const nameStrong = document.createElement("strong");
        nameStrong.textContent = doc.document_name;
        tdName.appendChild(nameStrong);
        if (doc.processing_status === "failed" && doc.processing_error) {
          const errNote = document.createElement("div");
          errNote.className = "sd-error-note";
          errNote.style.marginTop = "4px";
          errNote.textContent = doc.processing_error;
          tdName.appendChild(errNote);
        }

        const tdType = document.createElement("td");
        tdType.textContent = (doc.file_type || "").toUpperCase();

        const tdSize = document.createElement("td");
        tdSize.textContent = formatSize(doc.file_size);

        const tdDate = document.createElement("td");
        tdDate.textContent = formatDate(doc.uploaded_at);

        const tdStatus = document.createElement("td");
        tdStatus.appendChild(createStatusBadge(doc));

        const tdActions = document.createElement("td");
        tdActions.appendChild(createDocActionButtons(doc));

        tr.append(tdName, tdType, tdSize, tdDate, tdStatus, tdActions);
        tbody.appendChild(tr);
      });
      scroll.appendChild(table);
      listCard.appendChild(scroll);
      container.appendChild(listCard);
      return;
    }

    // Document Grid View
    const grid = document.createElement("div");
    grid.className = "sd-docs-grid";
    docs.forEach(doc => {
      const card = document.createElement("div");
      card.className = "sd-doc-card";

      const head = document.createElement("div");
      head.className = "sd-doc-head";
      const badge = document.createElement("div");
      badge.className = "sd-file-badge";
      badge.textContent = (doc.file_type || "DOC").toUpperCase();
      const titleWrap = document.createElement("div");
      titleWrap.className = "sd-doc-title-wrap";
      const title = document.createElement("span");
      title.className = "sd-doc-title";
      title.textContent = doc.document_name;
      const sub = document.createElement("span");
      sub.className = "sd-doc-sub";
      sub.textContent = `${(doc.file_type || "").toUpperCase()} · ${formatSize(doc.file_size)} · ${formatDate(doc.uploaded_at)}`;
      titleWrap.append(title, sub);
      head.append(badge, titleWrap);

      const statusRow = document.createElement("div");
      statusRow.appendChild(createStatusBadge(doc));

      card.append(head, statusRow);

      if (doc.processing_status === "failed" && doc.processing_error) {
        const errNote = document.createElement("div");
        errNote.className = "sd-error-note";
        errNote.textContent = doc.processing_error;
        card.appendChild(errNote);
      }

      card.appendChild(createDocActionButtons(doc));
      grid.appendChild(card);
    });
    container.appendChild(grid);
  }

  function renderUploadQueue() {
    const queueEl = sd$("sdUploadQueue");
    if (!queueEl) return;
    queueEl.innerHTML = "";
    if (!state.uploadQueue.length) {
      queueEl.classList.add("hidden");
      return;
    }
    queueEl.classList.remove("hidden");
    state.uploadQueue.forEach(item => {
      const row = document.createElement("div");
      row.className = "sd-upload-item";

      const head = document.createElement("div");
      head.className = "sd-upload-item-head";
      const label = document.createElement("strong");
      label.textContent = `${item.subjectName ? `[${item.subjectName}] ` : ""}${item.filename}`;
      const status = document.createElement("span");
      status.textContent = item.statusText;
      head.append(label, status);

      const track = document.createElement("div");
      track.className = "sd-progress-track";
      const fill = document.createElement("div");
      fill.className = `sd-progress-fill ${item.error ? "sd-error" : ""}`;
      fill.style.width = `${item.progress}%`;
      track.appendChild(fill);

      row.append(head, track);
      queueEl.appendChild(row);
    });
  }

  // ── Upload Logic (Single & Multi-file with XHR Progress) ─────

  function uploadFileWithProgress(subjectId, file, queueItem) {
    return new Promise(resolve => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${API_BASE}/api/drive/subjects/${encodeURIComponent(subjectId)}/upload`);
      xhr.setRequestHeader("Authorization", `Bearer ${getAdminToken()}`);

      xhr.upload.onprogress = e => {
        if (e.lengthComputable) {
          const pct = Math.round((e.loaded / e.total) * 85);
          queueItem.progress = pct;
          queueItem.statusText = pct < 85 ? `Uploading ${pct}%` : "Indexing...";
          renderUploadQueue();
        }
      };

      xhr.onload = () => {
        let payload = {};
        try {
          payload = JSON.parse(xhr.responseText || "{}");
        } catch (_) {}

        if (xhr.status === 401) {
          if (typeof clearAdminSession === "function") {
            clearAdminSession();
          } else {
            sessionStorage.removeItem("aimlAdminToken");
            if (typeof updatePageRoute === "function") updatePageRoute();
          }
        }

        if (xhr.status >= 200 && xhr.status < 300) {
          queueItem.progress = 100;
          if (payload.processing_status === "failed") {
            queueItem.error = true;
            queueItem.statusText = `Saved, indexing failed: ${payload.processing_error || "No readable text"}`;
          } else {
            queueItem.statusText = `✓ Indexed (${payload.chunks || 0} chunks)`;
          }
          renderUploadQueue();
          resolve({ ok: true, doc: payload });
        } else {
          queueItem.progress = 100;
          queueItem.error = true;
          queueItem.statusText = `✕ ${payload.detail || "Upload failed"}`;
          renderUploadQueue();
          resolve({ ok: false, error: payload.detail || "Upload failed" });
        }
      };

      xhr.onerror = () => {
        queueItem.progress = 100;
        queueItem.error = true;
        queueItem.statusText = "✕ Network error — check backend connection";
        renderUploadQueue();
        resolve({ ok: false, error: "Network error" });
      };

      const form = new FormData();
      form.append("file", file);
      xhr.send(form);
    });
  }

  async function uploadMultipleToSubject(subjectId, subjectName, files) {
    if (!files || !files.length) return;
    const queueBatch = files.map(file => ({
      id: `${Date.now()}_${Math.random()}`,
      filename: file.name,
      subjectName,
      progress: 5,
      statusText: "Starting...",
      error: false
    }));
    state.uploadQueue = [...queueBatch, ...state.uploadQueue].slice(0, 12);
    renderUploadQueue();

    let successCount = 0;
    let warnCount = 0;
    let failCount = 0;

    // Upload files concurrently in small batches of 3 to stay fast and responsive.
    const results = [];
    for (let i = 0; i < files.length; i += 3) {
      const slice = files.slice(i, i + 3);
      const batchRes = await Promise.all(
        slice.map((file, idx) => uploadFileWithProgress(subjectId, file, queueBatch[i + idx]))
      );
      results.push(...batchRes);
    }

    results.forEach(r => {
      if (!r.ok) failCount++;
      else if (r.doc?.processing_status === "failed") warnCount++;
      else successCount++;
    });

    await loadSubjects(true);
    window.loadDocuments?.();

    if (failCount === 0 && warnCount === 0) {
      toast(`Uploaded ${successCount} document${successCount === 1 ? "" : "s"} to ${subjectName}`);
    } else if (successCount > 0 || warnCount > 0) {
      toast(`Uploaded ${successCount + warnCount} file(s) to ${subjectName} (${failCount} failed, ${warnCount} indexing warnings)`);
    } else {
      toast(results[0]?.error || "Document upload failed");
    }

    setTimeout(() => {
      const ids = new Set(queueBatch.filter((_, i) => results[i]?.ok && results[i]?.doc?.processing_status !== "failed").map(q => q.id));
      state.uploadQueue = state.uploadQueue.filter(q => !ids.has(q.id));
      renderUploadQueue();
    }, 4500);
  }

  // ── Document Actions (Download, Preview, Replace, Move, Delete, Retry) ──

  async function downloadDriveDoc(doc) {
    try {
      const res = await fetch(`${API_BASE}/api/drive/documents/${encodeURIComponent(doc.document_id)}/download`, {
        headers: { Authorization: `Bearer ${getAdminToken()}` }
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || "Download failed");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.document_name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      toast(err.message || "Could not download document");
    }
  }

  async function openPreviewModal(doc) {
    closePreviewModal();
    state.previewDoc = doc;
    sd$("sdPreviewTitle").textContent = doc.document_name;
    sd$("sdPreviewMeta").textContent = `${(doc.file_type || "").toUpperCase()} · ${formatSize(doc.file_size)} · ${formatDate(doc.uploaded_at)}`;
    const body = sd$("sdPreviewBody");
    body.innerHTML = '<div class="sd-preview-text">Loading preview...</div>';
    sd$("sdPreviewModal").classList.remove("hidden");

    try {
      const meta = await adminFetch(`/api/drive/documents/${encodeURIComponent(doc.document_id)}/preview`);
      if (meta.preview_type === "pdf") {
        const res = await fetch(`${API_BASE}/api/drive/documents/${encodeURIComponent(doc.document_id)}/preview?mode=raw`, {
          headers: { Authorization: `Bearer ${getAdminToken()}` }
        });
        if (!res.ok) throw new Error("Failed to load PDF preview");
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        state.previewBlobUrl = url;
        body.innerHTML = "";
        const iframe = document.createElement("iframe");
        iframe.className = "sd-preview-iframe";
        iframe.src = url;
        iframe.title = doc.document_name;
        body.appendChild(iframe);
      } else {
        body.innerHTML = "";
        const pre = document.createElement("div");
        pre.className = "sd-preview-text";
        pre.textContent = meta.content || "(No readable text extracted from this file.)";
        body.appendChild(pre);
      }
    } catch (err) {
      body.innerHTML = "";
      const errDiv = document.createElement("div");
      errDiv.className = "sd-preview-text";
      errDiv.textContent = err.message || "Could not preview this document.";
      body.appendChild(errDiv);
    }
  }

  function closePreviewModal() {
    if (state.previewBlobUrl) {
      URL.revokeObjectURL(state.previewBlobUrl);
      state.previewBlobUrl = null;
    }
    state.previewDoc = null;
    sd$("sdPreviewModal")?.classList.add("hidden");
    if (sd$("sdPreviewBody")) sd$("sdPreviewBody").innerHTML = "";
  }

  function triggerReplaceDoc(doc) {
    state.replaceTargetDoc = doc;
    const input = sd$("sdReplaceFileInput");
    if (!input) return;
    input.value = "";
    input.click();
  }

  async function handleReplaceFileSelected(file) {
    const doc = state.replaceTargetDoc;
    state.replaceTargetDoc = null;
    if (!doc || !file) return;
    toast(`Replacing ${doc.document_name}...`);
    const form = new FormData();
    form.append("file", file);
    try {
      const updated = await adminFetch(`/api/drive/documents/${encodeURIComponent(doc.document_id)}/replace`, {
        method: "POST",
        body: form
      });
      await loadSubjects(true);
      window.loadDocuments?.();
      if (updated.processing_status === "failed") {
        toast(`Replaced file saved, but indexing failed: ${updated.processing_error}`);
      } else {
        toast(`Replaced with ${updated.document_name} (${updated.chunks} chunks)`);
      }
    } catch (err) {
      toast(err.message || "Could not replace document");
    }
  }

  async function retryIndexDoc(doc) {
    toast(`Retrying indexing for ${doc.document_name}...`);
    try {
      const updated = await adminFetch(`/api/drive/documents/${encodeURIComponent(doc.document_id)}/reindex`, {
        method: "POST"
      });
      await loadSubjects(true);
      window.loadDocuments?.();
      if (updated.processing_status === "indexed") {
        toast(`Indexed ${updated.document_name} (${updated.chunks} chunks)`);
      } else {
        toast(`Indexing failed: ${updated.processing_error || "Check file contents"}`);
      }
    } catch (err) {
      toast(err.message || "Retry indexing failed");
    }
  }

  // ── Modals (Create/Rename Subject, Delete Subject, Delete Doc, Move Doc) ──

  function openSubjectModal(subject) {
    state.modalSubjectId = subject ? subject.subject_id : null;
    sd$("sdSubjectModalTitle").textContent = subject ? "Rename Subject" : "Create Subject";
    sd$("sdSubjectSubmitBtn").textContent = subject ? "Save Changes" : "Create Subject";
    sd$("sdSubjectNameInput").value = subject ? subject.subject_name : "";
    sd$("sdSubjectCodeInput").value = subject ? (subject.subject_code || "") : "";
    sd$("sdSubjectDescInput").value = subject ? (subject.description || "") : "";
    sd$("sdSubjectModalError").textContent = "";
    sd$("sdSubjectModal").classList.remove("hidden");
    setTimeout(() => sd$("sdSubjectNameInput")?.focus(), 40);
  }

  function closeSubjectModal() {
    sd$("sdSubjectModal")?.classList.add("hidden");
    state.modalSubjectId = null;
  }

  async function submitSubjectModal(e) {
    e.preventDefault();
    const errEl = sd$("sdSubjectModalError");
    errEl.textContent = "";
    const subject_name = sd$("sdSubjectNameInput").value.trim();
    const subject_code = sd$("sdSubjectCodeInput").value.trim();
    const description = sd$("sdSubjectDescInput").value.trim();

    if (!subject_name) {
      errEl.textContent = "Please enter a subject name.";
      return;
    }

    const btn = sd$("sdSubjectSubmitBtn");
    btn.disabled = true;
    try {
      if (state.modalSubjectId) {
        const updated = await adminFetch(`/api/drive/subjects/${encodeURIComponent(state.modalSubjectId)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ subject_name, subject_code, description })
        });
        if (state.activeSubject && state.activeSubject.subject_id === updated.subject_id) {
          state.activeSubject = updated;
        }
        toast(`Updated subject "${updated.subject_name}"`);
      } else {
        const created = await adminFetch("/api/drive/subjects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ subject_name, subject_code, description })
        });
        toast(`Created subject "${created.subject_name}"`);
      }
      closeSubjectModal();
      await loadSubjects(true);
    } catch (err) {
      errEl.textContent = err.message || "Could not save subject.";
    } finally {
      btn.disabled = false;
    }
  }

  function openDeleteSubjectModal(subject) {
    state.deleteTargetSubject = subject;
    const msg = sd$("sdDeleteSubjectMsg");
    const warn = sd$("sdDeleteSubjectWarn");
    msg.textContent = `Are you sure you want to delete the subject folder "${subject.subject_name}"?`;
    if (subject.document_count > 0) {
      warn.textContent = `This folder contains ${subject.document_count} document(s). Deleting it will permanently remove the folder, all ${subject.document_count} document(s), and their indexed RAG knowledge base entries.`;
      warn.classList.remove("hidden");
    } else {
      warn.textContent = "This folder is currently empty.";
      warn.classList.remove("hidden");
    }
    sd$("sdDeleteSubjectModal").classList.remove("hidden");
  }

  async function confirmDeleteSubject() {
    const subj = state.deleteTargetSubject;
    if (!subj) return;
    const btn = sd$("sdDeleteSubjectConfirmBtn");
    btn.disabled = true;
    try {
      await adminFetch(`/api/drive/subjects/${encodeURIComponent(subj.subject_id)}?force=true`, {
        method: "DELETE"
      });
      sd$("sdDeleteSubjectModal").classList.add("hidden");
      state.deleteTargetSubject = null;
      if (state.activeSubject?.subject_id === subj.subject_id) {
        state.mode = "subjects";
        state.activeSubject = null;
        sessionStorage.removeItem("aimlDriveSubjectId");
      }
      await loadSubjects(true);
      window.loadDocuments?.();
      toast(`Deleted subject "${subj.subject_name}"`);
    } catch (err) {
      toast(err.message || "Could not delete subject");
    } finally {
      btn.disabled = false;
    }
  }

  function openDeleteDocModal(doc) {
    state.deleteTargetDoc = doc;
    sd$("sdDeleteDocMsg").textContent = `Delete "${doc.document_name}" from "${state.activeSubject?.subject_name || "this subject"}"? This will also remove it from the AI Knowledge Base.`;
    sd$("sdDeleteDocModal").classList.remove("hidden");
  }

  async function confirmDeleteDoc() {
    const doc = state.deleteTargetDoc;
    if (!doc) return;
    const btn = sd$("sdDeleteDocConfirmBtn");
    btn.disabled = true;
    try {
      await adminFetch(`/api/drive/documents/${encodeURIComponent(doc.document_id)}`, {
        method: "DELETE"
      });
      sd$("sdDeleteDocModal").classList.add("hidden");
      state.deleteTargetDoc = null;
      await loadSubjects(true);
      window.loadDocuments?.();
      toast(`Deleted "${doc.document_name}"`);
    } catch (err) {
      toast(err.message || "Could not delete document");
    } finally {
      btn.disabled = false;
    }
  }

  function openMoveDocModal(doc) {
    const targets = state.subjects.filter(s => s.subject_id !== doc.subject_id);
    if (!targets.length) {
      toast("Create another subject folder first to move this document.");
      return;
    }
    state.moveTargetDoc = doc;
    sd$("sdMoveDocName").textContent = doc.document_name;
    sd$("sdMoveDocError").textContent = "";
    const select = sd$("sdMoveTargetSelect");
    select.innerHTML = "";
    targets.forEach(s => {
      const opt = document.createElement("option");
      opt.value = s.subject_id;
      opt.textContent = s.subject_code ? `${s.subject_name} (${s.subject_code})` : s.subject_name;
      select.appendChild(opt);
    });
    sd$("sdMoveDocModal").classList.remove("hidden");
  }

  async function submitMoveDoc(e) {
    e.preventDefault();
    const doc = state.moveTargetDoc;
    if (!doc) return;
    const target_subject_id = sd$("sdMoveTargetSelect").value;
    const errEl = sd$("sdMoveDocError");
    errEl.textContent = "";
    const btn = sd$("sdMoveConfirmBtn");
    btn.disabled = true;
    try {
      const moved = await adminFetch(`/api/drive/documents/${encodeURIComponent(doc.document_id)}/move`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target_subject_id })
      });
      sd$("sdMoveDocModal").classList.add("hidden");
      state.moveTargetDoc = null;
      await loadSubjects(true);
      window.loadDocuments?.();
      toast(`Moved "${moved.document_name}" to ${moved.subject_name}`);
    } catch (err) {
      errEl.textContent = err.message || "Could not move document";
    } finally {
      btn.disabled = false;
    }
  }

  // ── Event Wiring ──────────────────────────────────────────────

  function bindEvents() {
    sd$("sdCreateSubjectBtn")?.addEventListener("click", () => openSubjectModal(null));
    sd$("sdCrumbRootBtn")?.addEventListener("click", returnToSubjectsRoot);
    sd$("sdBackToDriveBtn")?.addEventListener("click", returnToSubjectsRoot);
    sd$("sdRenameActiveSubjectBtn")?.addEventListener("click", () => {
      if (state.activeSubject) openSubjectModal(state.activeSubject);
    });

    sd$("sdGridViewBtn")?.addEventListener("click", () => {
      state.viewMode = "grid";
      localStorage.setItem("sdViewMode", "grid");
      render();
    });
    sd$("sdListViewBtn")?.addEventListener("click", () => {
      state.viewMode = "list";
      localStorage.setItem("sdViewMode", "list");
      render();
    });

    sd$("sdSearchInput")?.addEventListener("input", e => {
      if (state.mode === "folder") {
        state.docSearch = e.target.value;
        renderDocumentsArea();
      } else {
        state.subjectSearch = e.target.value;
        renderSubjectsArea();
      }
    });

    sd$("sdSortSelect")?.addEventListener("change", e => {
      if (state.mode === "folder") {
        state.docSortBy = e.target.value;
        renderDocumentsArea();
      } else {
        state.subjectSortBy = e.target.value;
        renderSubjectsArea();
      }
    });

    sd$("sdSortDirBtn")?.addEventListener("click", () => {
      if (state.mode === "folder") {
        state.docSortDir = state.docSortDir === "asc" ? "desc" : "asc";
      } else {
        state.subjectSortDir = state.subjectSortDir === "asc" ? "desc" : "asc";
      }
      render();
    });

    // Folder upload button & Browse Files
    sd$("sdFolderUploadBtn")?.addEventListener("click", () => sd$("sdFolderFileInput")?.click());
    sd$("sdBrowseFilesBtn")?.addEventListener("click", e => {
      e.stopPropagation();
      sd$("sdFolderFileInput")?.click();
    });
    sd$("sdFolderFileInput")?.addEventListener("click", e => e.stopPropagation());
    sd$("sdFolderFileInput")?.addEventListener("change", async e => {
      const files = Array.from(e.target.files || []);
      e.target.value = "";
      if (files.length && state.activeSubject) {
        await uploadMultipleToSubject(state.activeSubject.subject_id, state.activeSubject.subject_name, files);
      }
    });

    // Folder Dropzone Drag & Drop
    const dropZone = sd$("sdFolderDropZone");
    if (dropZone) {
      let zoneCounter = 0;
      dropZone.addEventListener("click", e => {
        if (e.target === sd$("sdFolderFileInput")) return;
        sd$("sdFolderFileInput")?.click();
      });
      dropZone.addEventListener("dragenter", e => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        e.preventDefault();
        e.stopPropagation();
        zoneCounter++;
        dropZone.classList.add("sd-zone-dragover");
      });
      dropZone.addEventListener("dragover", e => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        dropZone.classList.add("sd-zone-dragover");
      });
      dropZone.addEventListener("dragleave", e => {
        e.preventDefault();
        e.stopPropagation();
        zoneCounter = Math.max(0, zoneCounter - 1);
        if (zoneCounter === 0) dropZone.classList.remove("sd-zone-dragover");
      });
      dropZone.addEventListener("drop", async e => {
        e.preventDefault();
        e.stopPropagation();
        zoneCounter = 0;
        dropZone.classList.remove("sd-zone-dragover");
        const files = Array.from(e.dataTransfer?.files || []);
        if (files.length && state.activeSubject) {
          await uploadMultipleToSubject(state.activeSubject.subject_id, state.activeSubject.subject_name, files);
        }
      });
    }

    // Prevent accidental browser file-open when dropping outside folder cards inside Subject-Wise Drive
    const driveSection = sd$("aview-subject-drive");
    if (driveSection) {
      driveSection.addEventListener("dragover", e => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "none";
        }
      });
      driveSection.addEventListener("drop", e => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
        }
      });
    }

    // Replace hidden file input
    sd$("sdReplaceFileInput")?.addEventListener("change", e => {
      const file = e.target.files?.[0];
      e.target.value = "";
      if (file) handleReplaceFileSelected(file);
    });

    // Modals
    sd$("sdSubjectForm")?.addEventListener("submit", submitSubjectModal);
    sd$("sdSubjectCancelBtn")?.addEventListener("click", closeSubjectModal);
    sd$("sdSubjectCloseBtn")?.addEventListener("click", closeSubjectModal);

    sd$("sdDeleteSubjectConfirmBtn")?.addEventListener("click", confirmDeleteSubject);
    sd$("sdDeleteSubjectCancelBtn")?.addEventListener("click", () => {
      sd$("sdDeleteSubjectModal")?.classList.add("hidden");
      state.deleteTargetSubject = null;
    });

    sd$("sdDeleteDocConfirmBtn")?.addEventListener("click", confirmDeleteDoc);
    sd$("sdDeleteDocCancelBtn")?.addEventListener("click", () => {
      sd$("sdDeleteDocModal")?.classList.add("hidden");
      state.deleteTargetDoc = null;
    });

    sd$("sdMoveDocForm")?.addEventListener("submit", submitMoveDoc);
    sd$("sdMoveCancelBtn")?.addEventListener("click", () => {
      sd$("sdMoveDocModal")?.classList.add("hidden");
      state.moveTargetDoc = null;
    });

    sd$("sdPreviewCloseBtn")?.addEventListener("click", closePreviewModal);
    sd$("sdPreviewDoneBtn")?.addEventListener("click", closePreviewModal);
    sd$("sdPreviewDownloadBtn")?.addEventListener("click", () => {
      if (state.previewDoc) downloadDriveDoc(state.previewDoc);
    });
  }

  bindEvents();

  window.SubjectDrive = {
    onOpen() {
      loadSubjects(true);
    },
    resetSession() {
      state.mode = "subjects";
      state.activeSubject = null;
      state.documents = [];
      state.uploadQueue = [];
      sessionStorage.removeItem("aimlDriveSubjectId");
    }
  };

  if (getAdminToken() && sessionStorage.getItem("aimlAdminView") === "subject-drive") {
    if (typeof showAdminView === "function") showAdminView("subject-drive");
  }
})();
