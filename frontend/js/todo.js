/* ══════════════════════════════════════════════════════════════
   Student To-Do List — Per-User Academic Task Manager
   ══════════════════════════════════════════════════════════════ */
window.StudentTodo = {
  tasks: [],
  editingTaskId: null,
  _bound: false,
  _loading: false,

  init() {
    if (!this._bound) {
      this._bound = true;
      document.getElementById("todoForm")?.addEventListener("submit", e => {
        e.preventDefault();
        this.submitForm();
      });
      document.getElementById("todoCancelEditBtn")?.addEventListener("click", () => this.resetForm());
      document.getElementById("todoFilterSubject")?.addEventListener("change", () => this.render());
      document.getElementById("todoFilterStatus")?.addEventListener("change", () => this.render());
      document.getElementById("todoSortBy")?.addEventListener("change", () => this.render());
    }
    this.loadSubjects();
    this.loadTasks();
  },

  async loadSubjects() {
    try {
      const res = await fetch(`${API_BASE}/api/drive/public/subjects`);
      if (!res.ok) return;
      const data = await res.json();
      const subjects = (data.subjects || []).map(s => s.subject_name);
      const select = document.getElementById("todoSubject");
      const filter = document.getElementById("todoFilterSubject");
      if (select) {
        const cur = select.value;
        select.innerHTML = '<option value="General">General</option>';
        subjects.forEach(name => {
          const opt = document.createElement("option");
          opt.value = name;
          opt.textContent = name;
          select.appendChild(opt);
        });
        if (cur) select.value = cur;
      }
      if (filter) {
        const curF = filter.value;
        filter.innerHTML = '<option value="all">All Subjects</option><option value="General">General</option>';
        subjects.forEach(name => {
          const opt = document.createElement("option");
          opt.value = name;
          opt.textContent = name;
          filter.appendChild(opt);
        });
        if (curF) filter.value = curF;
      }
    } catch (_) {}
  },

  async loadTasks() {
    if (this._loading || window.ProductivityAPI.getUserId() === "guest") return;
    this._loading = true;
    try {
      const data = await window.ProductivityAPI.request("/api/tasks");
      this.tasks = data.tasks || [];
      this.render();
    } catch (_) {
    } finally {
      this._loading = false;
    }
  },

  async submitForm() {
    const title = document.getElementById("todoTitle")?.value.trim();
    if (!title) {
      if (typeof toast === "function") toast("Please enter a task title.");
      return;
    }
    const payload = {
      title,
      description: document.getElementById("todoDesc")?.value.trim() || "",
      subject: document.getElementById("todoSubject")?.value || "General",
      category: document.getElementById("todoCategory")?.value || "General Study",
      priority: document.getElementById("todoPriority")?.value || "Medium",
      due_date: document.getElementById("todoDueDate")?.value || ""
    };

    try {
      if (this.editingTaskId) {
        const updated = await window.ProductivityAPI.request(`/api/tasks/${encodeURIComponent(this.editingTaskId)}`, {
          method: "PUT",
          body: JSON.stringify(payload)
        });
        this.tasks = this.tasks.map(t => (t.task_id === updated.task_id ? updated : t));
        if (typeof toast === "function") toast("Task updated.");
      } else {
        const created = await window.ProductivityAPI.request("/api/tasks", {
          method: "POST",
          body: JSON.stringify(payload)
        });
        this.tasks.unshift(created);
        if (typeof toast === "function") toast("Task added.");
      }
      this.resetForm();
      this.render();
    } catch (err) {
      if (typeof toast === "function") toast(err.message || "Could not save task.");
    }
  },

  startEdit(task) {
    this.editingTaskId = task.task_id;
    document.getElementById("todoTitle").value = task.title;
    document.getElementById("todoDesc").value = task.description || "";
    document.getElementById("todoSubject").value = task.subject || "General";
    document.getElementById("todoCategory").value = task.category || "General Study";
    document.getElementById("todoPriority").value = task.priority || "Medium";
    document.getElementById("todoDueDate").value = task.due_date || "";
    document.getElementById("todoSubmitBtn").textContent = "Update Task";
    document.getElementById("todoCancelEditBtn")?.classList.remove("hidden");
  },

  resetForm() {
    this.editingTaskId = null;
    document.getElementById("todoForm")?.reset();
    document.getElementById("todoSubmitBtn").textContent = "Add Task";
    document.getElementById("todoCancelEditBtn")?.classList.add("hidden");
  },

  async toggleComplete(task) {
    try {
      const updated = await window.ProductivityAPI.request(`/api/tasks/${encodeURIComponent(task.task_id)}`, {
        method: "PUT",
        body: JSON.stringify({ completed: !task.completed })
      });
      this.tasks = this.tasks.map(t => (t.task_id === updated.task_id ? updated : t));
      this.render();
    } catch (err) {
      if (typeof toast === "function") toast(err.message || "Could not update task.");
    }
  },

  async removeTask(taskId) {
    try {
      await window.ProductivityAPI.request(`/api/tasks/${encodeURIComponent(taskId)}`, { method: "DELETE" });
      this.tasks = this.tasks.filter(t => t.task_id !== taskId);
      if (this.editingTaskId === taskId) this.resetForm();
      this.render();
      if (typeof toast === "function") toast("Task deleted.");
    } catch (err) {
      if (typeof toast === "function") toast(err.message || "Could not delete task.");
    }
  },

  _isOverdue(task) {
    if (task.completed || !task.due_date) return false;
    const today = new Date().toISOString().slice(0, 10);
    return task.due_date < today;
  },

  render() {
    const listEl = document.getElementById("todoListContainer");
    const pctText = document.getElementById("todoCompletionText");
    const pctFill = document.getElementById("todoCompletionFill");
    if (!listEl) return;

    const total = this.tasks.length;
    const done = this.tasks.filter(t => t.completed).length;
    const pct = total ? Math.round((done / total) * 100) : 0;
    if (pctText) pctText.textContent = `${done} of ${total} completed (${pct}%)`;
    if (pctFill) pctFill.style.width = `${pct}%`;

    const subjFilter = document.getElementById("todoFilterSubject")?.value || "all";
    const statusFilter = document.getElementById("todoFilterStatus")?.value || "all";
    const sortBy = document.getElementById("todoSortBy")?.value || "due_date";

    const prioRank = { High: 1, Medium: 2, Low: 3 };

    const filtered = this.tasks.filter(t => {
      if (subjFilter !== "all" && t.subject !== subjFilter) return false;
      if (statusFilter === "pending" && t.completed) return false;
      if (statusFilter === "completed" && !t.completed) return false;
      return true;
    });

    filtered.sort((a, b) => {
      if (sortBy === "priority") {
        return (prioRank[a.priority] || 9) - (prioRank[b.priority] || 9);
      }
      const da = a.due_date || "9999-12-31";
      const db = b.due_date || "9999-12-31";
      return da.localeCompare(db);
    });

    listEl.innerHTML = "";
    if (!filtered.length) {
      listEl.innerHTML = '<div class="sd-empty-state"><p>No tasks match the current filter.</p></div>';
      return;
    }

    filtered.forEach(task => {
      const overdue = this._isOverdue(task);
      const item = document.createElement("div");
      item.className = `todo-item ${task.completed ? "is-done" : ""} ${overdue ? "is-overdue" : ""}`;

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = Boolean(task.completed);
      cb.setAttribute("aria-label", `Mark ${task.title} completed`);
      cb.addEventListener("change", () => this.toggleComplete(task));

      const body = document.createElement("div");
      body.style.flex = "1";
      const title = document.createElement("strong");
      title.className = "todo-title";
      title.textContent = task.title;
      body.appendChild(title);

      if (task.description) {
        const desc = document.createElement("p");
        desc.style.margin = "4px 0 0";
        desc.style.fontSize = "0.84rem";
        desc.textContent = task.description;
        body.appendChild(desc);
      }

      const badges = document.createElement("div");
      badges.className = "todo-badges";
      const mkBadge = (txt, cls = "") => {
        const b = document.createElement("span");
        b.className = `todo-badge ${cls}`.trim();
        b.textContent = txt;
        return b;
      };
      badges.appendChild(mkBadge(task.subject || "General"));
      badges.appendChild(mkBadge(task.category || "General Study"));
      badges.appendChild(mkBadge(task.priority || "Medium", `prio-${task.priority || "Medium"}`));
      if (task.due_date) badges.appendChild(mkBadge(`Due: ${task.due_date}`));
      if (overdue) badges.appendChild(mkBadge("Overdue", "overdue"));
      body.appendChild(badges);

      const actions = document.createElement("div");
      actions.style.display = "flex";
      actions.style.gap = "6px";
      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "prod-btn-secondary";
      editBtn.textContent = "Edit";
      editBtn.addEventListener("click", () => this.startEdit(task));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "prod-btn-danger";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", () => this.removeTask(task.task_id));

      actions.append(editBtn, delBtn);
      item.append(cb, body, actions);
      listEl.appendChild(item);
    });
  }
};
