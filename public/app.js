let state = {
  settings: {
    staff: [],
    departments: [],
    maintenanceWorks: [],
    general: { propertyName: "The Paddy Field Inn", autoRefreshSeconds: 0 }
  },
  tasks: [],
  issues: []
};
const charts = {};
let refreshTimer = null;
let editingKey = null;

const $ = (id) => document.getElementById(id);

const STATUS_COLORS = {
  Pending: "#ef4444",
  "In Progress": "#f97316",
  Completed: "#10b981",
  Resolved: "#10b981"
};

function statusClass(status) {
  if (status === "Completed" || status === "Resolved") return "status-completed";
  if (status === "In Progress") return "status-progress";
  return "status-pending";
}

function syncSelectColor(selectEl) {
  if (!selectEl) return;
  selectEl.classList.remove("status-pending", "status-progress", "status-completed");
  selectEl.classList.add(statusClass(selectEl.value));
}

async function api(url, opts = {}) {
  const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...opts });
  if (res.status === 401) throw new Error("AUTH");
  return res.json();
}

function switchTab(tabName) {
  document.querySelectorAll(".nav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
  document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("hidden", p.id !== `tab-${tabName}`));
  const titles = {
    dashboard: "Operations Dashboard",
    work: "Daily Work & Issue Reports",
    settings: "Settings"
  };
  $("pageTitle").textContent = titles[tabName] || "Hotel Operations";
  renderAll();
}

$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("loginError").textContent = "";
  try {
    await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ username: $("loginUser").value.trim(), password: $("loginPass").value })
    });
    await bootApp();
  } catch {
    $("loginError").textContent = "Invalid username or password.";
  }
});

$("logoutBtn").addEventListener("click", async () => {
  await api("/api/logout", { method: "POST" });
  $("appShell").classList.add("hidden");
  $("loginView").classList.remove("hidden");
});

document.querySelectorAll(".nav button").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

async function bootApp() {
  state = await api("/api/state");
  $("loginView").classList.add("hidden");
  $("appShell").classList.remove("hidden");
  const nowLocal = new Date().toISOString().slice(0, 16);
  if (!$("taskDt").value) $("taskDt").value = nowLocal;
  if (!$("issueDt").value) $("issueDt").value = nowLocal;
  syncGeneralForm();
  setupAutoRefresh();
  renderAll();
}

function setupAutoRefresh() {
  if (refreshTimer) clearInterval(refreshTimer);
  const secs = Number(state.settings.general?.autoRefreshSeconds || 0);
  if (secs > 0) {
    refreshTimer = setInterval(async () => {
      try {
        state = await api("/api/state");
        renderAll();
      } catch {}
    }, secs * 1000);
  }
}

function syncGeneralForm() {
  const g = state.settings.general || {};
  $("cfgPropertyName").value = g.propertyName || "The Paddy Field Inn";
  $("cfgRefresh").value = g.autoRefreshSeconds ?? 0;
  $("sidebarBrandTitle").textContent = g.propertyName || "The Paddy Field Inn";
  document.title = g.propertyName || "Hotel Operations";
}

function populateSelects() {
  const depts = (state.settings?.departments || []).map((d) => d.name);
  const staff = (state.settings?.staff || []).map((s) => s.name);
  const maints = (state.settings?.maintenanceWorks || []).map((m) => m.name);

  fillSelect("taskDept", depts);
  fillSelect("issueDept", depts);
  fillSelect("newStaffDept", depts);
  fillSelect("taskStaff", staff);
  fillSelect("issueStaff", staff);
  fillSelect("issueMaint", maints);
  fillSelect("filterDept", depts, true);
  fillSelect("filterStaff", staff, true);
  syncSelectColor($("taskStatus"));
  syncSelectColor($("issueStatus"));
}

function fillSelect(id, items, includeAll = false) {
  const el = $(id);
  if (!el) return;
  const prev = el.value;
  el.innerHTML = (includeAll ? `<option value="">All</option>` : "") +
    items.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join("");
  if ([...el.options].some((o) => o.value === prev)) el.value = prev;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
}

function upsertChart(key, canvasId, config) {
  const el = $(canvasId);
  if (!el) return;
  if (charts[key]) charts[key].destroy();
  charts[key] = new Chart(el, config);
}

function renderDashboard() {
  const dateFilter = $("dashDate").value;
  const tasks = dateFilter ? state.tasks.filter((t) => (t.datetime || "").startsWith(dateFilter)) : state.tasks;
  const issues = dateFilter ? state.issues.filter((i) => (i.datetime || "").startsWith(dateFilter)) : state.issues;

  const taskCounts = { Completed: 0, "In Progress": 0, Pending: 0 };
  tasks.forEach((t) => {
    taskCounts[t.status] = (taskCounts[t.status] || 0) + 1;
  });

  // Combine tasks + maintenance issues (Resolved -> Completed) for the circular breakdown
  const combinedCounts = { Completed: taskCounts.Completed, "In Progress": taskCounts["In Progress"], Pending: taskCounts.Pending };
  issues.forEach((i) => {
    const bucket = i.status === "Resolved" ? "Completed" : i.status;
    combinedCounts[bucket] = (combinedCounts[bucket] || 0) + 1;
  });

  const palette = [STATUS_COLORS.Completed, STATUS_COLORS["In Progress"], STATUS_COLORS.Pending];

  upsertChart("opsDoughnut", "opsDoughnut", {
    type: "doughnut",
    data: {
      labels: ["Completed / Resolved", "In Progress", "Pending"],
      datasets: [{
        data: [combinedCounts.Completed, combinedCounts["In Progress"], combinedCounts.Pending],
        backgroundColor: palette
      }]
    }
  });

  upsertChart("opsBar", "opsBar", {
    type: "bar",
    data: {
      labels: ["Completed", "In Progress", "Pending"],
      datasets: [{
        label: "Tasks",
        data: [taskCounts.Completed, taskCounts["In Progress"], taskCounts.Pending],
        backgroundColor: palette
      }]
    }
  });

  const staffMap = {};
  (state.settings?.staff || []).forEach((s) => (staffMap[s.name] = 0));
  tasks.filter((t) => t.status === "Completed").forEach((t) => {
    staffMap[t.staff] = (staffMap[t.staff] || 0) + 1;
  });

  upsertChart("staffBar", "staffBar", {
    type: "bar",
    data: {
      labels: Object.keys(staffMap),
      datasets: [{ label: "Completed Tasks", data: Object.values(staffMap), backgroundColor: STATUS_COLORS.Completed }]
    }
  });

  const deptMaintMap = {};
  issues.forEach((i) => {
    deptMaintMap[i.department] = (deptMaintMap[i.department] || 0) + 1;
  });

  upsertChart("maintBar", "maintBar", {
    type: "bar",
    data: {
      labels: Object.keys(deptMaintMap),
      datasets: [{ label: "Issues / Maintenance", data: Object.values(deptMaintMap), backgroundColor: STATUS_COLORS["In Progress"] }]
    }
  });
}

function getFilteredAndSorted() {
  const dept = $("filterDept").value;
  const staff = $("filterStaff").value;
  const from = $("fromDate").value;
  const to = $("toDate").value;
  const sortBy = $("sortBy").value;

  const inRange = (dt) => {
    const day = (dt || "").slice(0, 10);
    if (from && day < from) return false;
    if (to && day > to) return false;
    return true;
  };

  let tasks = state.tasks.filter((t) => (!dept || t.department === dept) && (!staff || t.staff === staff) && inRange(t.datetime));
  let issues = state.issues.filter((i) => (!dept || i.department === dept) && (!staff || i.staff === staff) && inRange(i.datetime));

  const repeatCounts = {};
  state.issues.forEach((i) => {
    const key = `${i.maintenanceWork}|${(i.description || "").trim().toLowerCase()}`;
    repeatCounts[key] = (repeatCounts[key] || 0) + 1;
  });
  issues = issues.map((i) => ({ ...i, repeatCount: repeatCounts[`${i.maintenanceWork}|${(i.description || "").trim().toLowerCase()}`] || 1 }));

  const statusRankTask = (s) => (s === "Completed" ? 0 : s === "In Progress" ? 1 : 2);
  const statusRankIssue = (s) => (s === "Pending" ? 0 : s === "In Progress" ? 1 : 2);

  if (sortBy === "department") {
    tasks.sort((a, b) => a.department.localeCompare(b.department));
    issues.sort((a, b) => a.department.localeCompare(b.department));
  } else if (sortBy === "staff") {
    tasks.sort((a, b) => a.staff.localeCompare(b.staff));
    issues.sort((a, b) => a.staff.localeCompare(b.staff));
  } else if (sortBy === "task") {
    tasks.sort((a, b) => a.title.localeCompare(b.title));
    issues.sort((a, b) => a.maintenanceWork.localeCompare(b.maintenanceWork));
  } else if (sortBy === "pending-issues") {
    issues.sort((a, b) => statusRankIssue(a.status) - statusRankIssue(b.status));
  } else if (sortBy === "completed-resolved") {
    tasks.sort((a, b) => statusRankTask(a.status) - statusRankTask(b.status));
    issues.sort((a, b) => statusRankIssue(b.status) - statusRankIssue(a.status));
  } else if (sortBy === "repeat-issues") {
    issues.sort((a, b) => b.repeatCount - a.repeatCount);
  } else {
    tasks.sort((a, b) => (b.datetime || "").localeCompare(a.datetime || ""));
    issues.sort((a, b) => (b.datetime || "").localeCompare(a.datetime || ""));
  }

  return { tasks, issues };
}

function renderWork() {
  const { tasks, issues } = getFilteredAndSorted();

  const tCounts = { Completed: 0, "In Progress": 0, Pending: 0 };
  tasks.forEach((t) => (tCounts[t.status] = (tCounts[t.status] || 0) + 1));
  const iCounts = { Resolved: 0, "In Progress": 0, Pending: 0 };
  issues.forEach((i) => (iCounts[i.status] = (iCounts[i.status] || 0) + 1));

  upsertChart("workStatusChart", "workStatusChart", {
    type: "bar",
    data: {
      labels: ["Completed / Resolved", "In Progress", "Pending"],
      datasets: [
        { label: "Tasks", data: [tCounts.Completed, tCounts["In Progress"], tCounts.Pending], backgroundColor: [STATUS_COLORS.Completed, STATUS_COLORS["In Progress"], STATUS_COLORS.Pending] },
        { label: "Issues", data: [iCounts.Resolved, iCounts["In Progress"], iCounts.Pending], backgroundColor: ["#34d399", "#fb923c", "#f87171"] }
      ]
    }
  });

  document.querySelector("#tasksTable tbody").innerHTML = tasks.map((t) => `
    <tr>
      <td>${esc((t.datetime || "").replace("T", " "))}</td>
      <td>${esc(t.department)}</td>
      <td>${esc(t.staff)}</td>
      <td>${esc(t.title)}</td>
      <td>
        <select class="${statusClass(t.status)}" onchange="updateTaskStatus('${t.id}', this.value)">
          ${["Pending", "In Progress", "Completed"].map((s) => `<option ${t.status === s ? "selected" : ""}>${s}</option>`).join("")}
        </select>
      </td>
      <td><button type="button" class="danger" onclick="deleteTask('${t.id}')">Delete</button></td>
    </tr>
  `).join("");

  document.querySelector("#issuesTable tbody").innerHTML = issues.map((i) => `
    <tr>
      <td>${esc((i.datetime || "").replace("T", " "))}</td>
      <td>${esc(i.department)}</td>
      <td>${esc(i.staff)}</td>
      <td>${esc(i.maintenanceWork)}</td>
      <td>${esc(i.description)}</td>
      <td>${i.repeatCount}</td>
      <td>
        <select class="${statusClass(i.status)}" onchange="updateIssueStatus('${i.id}', this.value)">
          ${["Pending", "In Progress", "Resolved"].map((s) => `<option ${i.status === s ? "selected" : ""}>${s}</option>`).join("")}
        </select>
      </td>
      <td><button type="button" class="danger" onclick="deleteIssue('${i.id}')">Delete</button></td>
    </tr>
  `).join("");
}

function deptOptionsHtml(selectedDept) {
  const depts = (state.settings?.departments || []).map((d) => d.name);
  if (selectedDept && !depts.includes(selectedDept)) depts.unshift(selectedDept);
  return depts
    .map((d) => `<option value="${esc(d)}" ${d === selectedDept ? "selected" : ""}>${esc(d)}</option>`)
    .join("");
}

function renderSettings() {
  const staffData = state.settings?.staff || [];
  const deptData = state.settings?.departments || [];
  const maintData = state.settings?.maintenanceWorks || [];

  $("staffList").innerHTML = staffData.length
    ? staffData.map((s) => {
        if (editingKey === `staff:${s.id}`) {
          return `
            <li class="crud-edit-row">
              <div class="crud-edit-fields">
                <input id="edit-staff-name-${s.id}" value="${esc(s.name)}" placeholder="Staff name" />
                <select id="edit-staff-dept-${s.id}">${deptOptionsHtml(s.department || "")}</select>
              </div>
              <span class="row">
                <button type="button" class="btn-primary" onclick="saveStaffEdit('${s.id}')">Save</button>
                <button type="button" class="secondary" onclick="cancelEdit()">Cancel</button>
              </span>
            </li>
          `;
        }
        return `
          <li>
            <div class="crud-meta">
              <strong>${esc(s.name)}</strong>
              <span class="crud-sub">${esc(s.department || "Unassigned")}</span>
            </div>
            <span class="row">
              <button type="button" class="secondary" onclick="startEdit('staff:${s.id}')">Edit</button>
              <button type="button" class="danger" onclick="deleteSetting('staff', '${s.id}')">Delete</button>
            </span>
          </li>
        `;
      }).join("")
    : `<li class="muted">No staff added yet.</li>`;

  renderEditableSimpleList("deptList", deptData, "departments", "Department name");
  renderEditableSimpleList("maintList", maintData, "maintenanceWorks", "Maintenance work");
}

function renderEditableSimpleList(elId, items, collection, placeholder) {
  $(elId).innerHTML = items.length
    ? items.map((item) => {
        const key = `${collection}:${item.id}`;
        if (editingKey === key) {
          return `
            <li class="crud-edit-row">
              <div class="crud-edit-fields">
                <input id="edit-${collection}-${item.id}" value="${esc(item.name)}" placeholder="${esc(placeholder)}" />
              </div>
              <span class="row">
                <button type="button" class="btn-primary" onclick="saveSimpleEdit('${collection}', '${item.id}')">Save</button>
                <button type="button" class="secondary" onclick="cancelEdit()">Cancel</button>
              </span>
            </li>
          `;
        }
        return `
          <li>
            <span>${esc(item.name)}</span>
            <span class="row">
              <button type="button" class="secondary" onclick="startEdit('${key}')">Edit</button>
              <button type="button" class="danger" onclick="deleteSetting('${collection}', '${item.id}')">Delete</button>
            </span>
          </li>
        `;
      }).join("")
    : `<li class="muted">None added yet.</li>`;
}

window.startEdit = (key) => { editingKey = key; renderSettings(); };
window.cancelEdit = () => { editingKey = null; renderSettings(); };

window.saveStaffEdit = async (id) => {
  const name = $(`edit-staff-name-${id}`).value.trim();
  const department = $(`edit-staff-dept-${id}`).value;
  if (!name) return;
  await api(`/api/settings/staff/${id}`, { method: "PUT", body: JSON.stringify({ name, department }) });
  editingKey = null;
  state = await api("/api/state");
  renderAll();
};

window.saveSimpleEdit = async (collection, id) => {
  const name = $(`edit-${collection}-${id}`).value.trim();
  if (!name) return;
  await api(`/api/settings/${collection}/${id}`, { method: "PUT", body: JSON.stringify({ name }) });
  editingKey = null;
  state = await api("/api/state");
  renderAll();
};

$("taskStatus").addEventListener("change", (e) => syncSelectColor(e.target));
$("issueStatus").addEventListener("change", (e) => syncSelectColor(e.target));

$("taskForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const created = await api("/api/tasks", {
    method: "POST",
    body: JSON.stringify({
      datetime: $("taskDt").value,
      department: $("taskDept").value,
      staff: $("taskStaff").value,
      title: $("taskTitle").value.trim(),
      status: $("taskStatus").value
    })
  });
  state.tasks.unshift(created);
  $("taskTitle").value = "";
  renderAll();
});

$("issueForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const created = await api("/api/issues", {
    method: "POST",
    body: JSON.stringify({
      datetime: $("issueDt").value,
      department: $("issueDept").value,
      staff: $("issueStaff").value,
      maintenanceWork: $("issueMaint").value,
      description: $("issueDesc").value.trim(),
      status: $("issueStatus").value
    })
  });
  state.issues.unshift(created);
  $("issueDesc").value = "";
  renderAll();
});

window.updateTaskStatus = async (id, status) => {
  await api(`/api/tasks/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
  const t = state.tasks.find((x) => x.id === id);
  if (t) t.status = status;
  renderDashboard();
  renderWork();
};

window.deleteTask = async (id) => {
  await api(`/api/tasks/${id}`, { method: "DELETE" });
  state.tasks = state.tasks.filter((x) => x.id !== id);
  renderAll();
};

window.updateIssueStatus = async (id, status) => {
  await api(`/api/issues/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
  const i = state.issues.find((x) => x.id === id);
  if (i) i.status = status;
  renderDashboard();
  renderWork();
};

window.deleteIssue = async (id) => {
  await api(`/api/issues/${id}`, { method: "DELETE" });
  state.issues = state.issues.filter((x) => x.id !== id);
  renderAll();
};

$("addStaffBtn").addEventListener("click", async () => {
  const name = $("newStaffName").value.trim();
  if (!name) return;
  const item = await api("/api/settings/staff", { method: "POST", body: JSON.stringify({ name, department: $("newStaffDept").value }) });
  state.settings.staff.push(item);
  $("newStaffName").value = "";
  renderAll();
});

$("addDeptBtn").addEventListener("click", async () => {
  const name = $("newDeptName").value.trim();
  if (!name) return;
  const item = await api("/api/settings/departments", { method: "POST", body: JSON.stringify({ name }) });
  state.settings.departments.push(item);
  $("newDeptName").value = "";
  renderAll();
});

$("addMaintBtn").addEventListener("click", async () => {
  const name = $("newMaintName").value.trim();
  if (!name) return;
  const item = await api("/api/settings/maintenanceWorks", { method: "POST", body: JSON.stringify({ name }) });
  state.settings.maintenanceWorks.push(item);
  $("newMaintName").value = "";
  renderAll();
});

window.deleteSetting = async (collection, id) => {
  await api(`/api/settings/${collection}/${id}`, { method: "DELETE" });
  state.settings[collection] = state.settings[collection].filter((x) => x.id !== id);
  if (editingKey === `${collection}:${id}`) editingKey = null;
  renderAll();
};

$("generalSettingsForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const saved = await api("/api/settings/general", {
    method: "PUT",
    body: JSON.stringify({
      propertyName: $("cfgPropertyName").value.trim(),
      autoRefreshSeconds: Number($("cfgRefresh").value || 0)
    })
  });
  state.settings.general = saved;
  syncGeneralForm();
  setupAutoRefresh();
  $("settingsSavedMsg").textContent = "Saved!";
  setTimeout(() => { $("settingsSavedMsg").textContent = ""; }, 2000);
});

$("exportExcelBtn").addEventListener("click", () => {
  const { tasks, issues } = getFilteredAndSorted();
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(tasks), "Tasks");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(issues), "Issues_Maintenance");
  XLSX.writeFile(wb, `hotel-operations-${new Date().toISOString().slice(0, 10)}.xlsx`);
});

["dashDate", "sortBy", "filterDept", "filterStaff", "fromDate", "toDate"].forEach((id) => {
  $(id).addEventListener("change", () => {
    renderDashboard();
    renderWork();
  });
});

function renderAll() {
  try { populateSelects(); } catch (err) { console.error("populateSelects:", err); }
  try { renderDashboard(); } catch (err) { console.error("renderDashboard:", err); }
  try { renderWork(); } catch (err) { console.error("renderWork:", err); }
  try { renderSettings(); } catch (err) { console.error("renderSettings:", err); }
}

api("/api/me").then((me) => { if (me.authenticated) bootApp(); }).catch(() => {});