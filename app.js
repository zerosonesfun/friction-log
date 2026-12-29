// Copyright (C) 2026 Billy Wilcosky
"use strict";

(() => {
  const STORAGE_KEY = "friction-log-data";
  const MIGRATION_KEY = "friction-log-local-migration";
  const API_URL = "api.php";
  const DATA_VERSION = 1;
  const CATEGORIES = [
    "Manager follow-up", "Requisition rework", "Interview coordination",
    "Candidate communication", "Duplicate data entry", "System issues",
    "Approval delays", "Process rework", "Other"
  ];
  const REASONS = [
    "Not specified", "No response", "Manager unavailable", "Missing information",
    "Approval delay", "System or process issue", "Candidate unavailable", "Other"
  ];
  const DEFAULTS = [
    ["Send manager reminder", "Manager follow-up", 3],
    ["Send second manager reminder", "Manager follow-up", 3],
    ["Call manager for follow-up", "Manager follow-up", 10],
    ["Correct incomplete requisition", "Requisition rework", 10],
    ["Reschedule interview", "Interview coordination", 10],
    ["Duplicate data entry", "Duplicate data entry", 5],
    ["Troubleshoot ATS issue", "System issues", 15],
    ["Candidate status update", "Candidate communication", 4],
    ["Redo work after process change", "Process rework", 15],
    ["Chase approval", "Approval delays", 5]
  ];
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const makeId = () => globalThis.crypto?.randomUUID?.() || `fl-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
  const numberOf = (value) => Number.isInteger(Number(value)) && Number(value) > 0 && Number(value) <= 600;
  const defaults = () => DEFAULTS.map(([name, category, minutes]) => ({
    id: makeId(), name, category, minutes, isDefault: true
  }));
  const blankData = () => ({
    version: DATA_VERSION,
    activities: defaults(),
    entries: [],
    settings: { dashboardRange: "this-month", customFrom: "", customTo: "" }
  });

  function validateData(value) {
    if (!value || typeof value !== "object" || value.version !== DATA_VERSION ||
        !Array.isArray(value.activities) || !Array.isArray(value.entries) ||
        value.activities.length > 500 || value.entries.length > 20000 ||
        !value.settings || typeof value.settings !== "object" || Array.isArray(value.settings)) {
      throw new Error("This file is not a supported Friction Log backup.");
    }
    const activityIds = new Set();
    const names = new Set();
    const activities = value.activities.map((activity) => {
      if (!activity || typeof activity !== "object" ||
          typeof activity.id !== "string" || !activity.id.trim() ||
          typeof activity.name !== "string" || !activity.name.trim() ||
          typeof activity.category !== "string" || !activity.category.trim() ||
          !numberOf(activity.minutes) || typeof activity.isDefault !== "boolean") {
        throw new Error("The backup contains an invalid activity.");
      }
      if (activity.id.length > 128 || activity.name.length > 320 || activity.category.length > 240) {
        throw new Error("An activity in the backup is too long.");
      }
      const nameKey = activity.name.trim().toLocaleLowerCase();
      if (activityIds.has(activity.id) || names.has(nameKey)) {
        throw new Error("The backup contains duplicate activity IDs or names.");
      }
      activityIds.add(activity.id);
      names.add(nameKey);
      return { id: activity.id, name: activity.name.trim(), category: activity.category.trim(),
        minutes: Number(activity.minutes), isDefault: activity.isDefault };
    });
    const entryIds = new Set();
    const entries = value.entries.map((entry) => {
      if (!entry || typeof entry !== "object" ||
          typeof entry.id !== "string" || !entry.id.trim() || entryIds.has(entry.id) ||
          typeof entry.activityId !== "string" || typeof entry.name !== "string" || !entry.name.trim() ||
          typeof entry.category !== "string" || !entry.category.trim() ||
          !numberOf(entry.minutes) || !Number.isInteger(entry.count) || entry.count < 1 || entry.count > 10000 ||
          typeof entry.reason !== "string" || typeof entry.note !== "string" ||
          !Number.isFinite(entry.timestamp) || entry.timestamp < 0 ||
          !Number.isFinite(new Date(entry.timestamp).getTime()) ||
          entry.note.length > 2000 || entry.reason.length > 100 ||
          entry.id.length > 128 || entry.name.length > 320 || entry.category.length > 240) {
        throw new Error("The backup contains an invalid activity entry.");
      }
      entryIds.add(entry.id);
      return {
        id: entry.id, activityId: entry.activityId, name: entry.name, category: entry.category,
        minutes: Number(entry.minutes), count: entry.count, reason: entry.reason,
        note: entry.note, timestamp: Number(entry.timestamp)
      };
    });
    const allowedRanges = ["this-month", "last-month", "90-days", "this-year", "all-time", "custom"];
    const settings = {
      dashboardRange: allowedRanges.includes(value.settings.dashboardRange) ? value.settings.dashboardRange : "this-month",
      customFrom: typeof value.settings.customFrom === "string" ? value.settings.customFrom : "",
      customTo: typeof value.settings.customTo === "string" ? value.settings.customTo : ""
    };
    if ((settings.customFrom && !isDateString(settings.customFrom)) ||
        (settings.customTo && !isDateString(settings.customTo))) {
      throw new Error("The backup contains an invalid date setting.");
    }
    if (settings.customFrom && settings.customTo && settings.customFrom > settings.customTo) {
      throw new Error("The backup's custom date range starts after it ends.");
    }
    return { version: DATA_VERSION, activities, entries, settings };
  }

  function isDateString(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00`);
    return !Number.isNaN(date.getTime()) && localDateInput(date) === value;
  }
  function freshStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw === null) {
        return { data: blankData(), blocked: false, issue: "" };
      }
      try {
        return { data: validateData(JSON.parse(raw)), blocked: false, issue: "" };
      } catch {
        return { data: blankData(), blocked: true, issue: "Stored data could not be read. It has not been overwritten. Restore a valid backup or explicitly start fresh to continue." };
      }
    } catch {
      return { data: blankData(), blocked: false, issue: "Browser storage is unavailable. Changes may not persist; check your browser's privacy or storage settings." };
    }
  }

  const loaded = freshStorage();
  let state = loaded.data;
  let storageBlocked = loaded.blocked;
  let storageIssue = loaded.issue;
  let storageMode = "local";
  let apiAvailable = false;
  let accountReady = false;
  let csrfToken = "";
  let signedInUser = "";
  let dataRevision = 0;
  let writeQueue = Promise.resolve();
  let lastDeleted = null;
  let sortDescending = true;
  let toastTimer;
  let previousFocus = null;
  let selectedQuickActivity = null;
  let activePage = "dashboard";

  function showError(message) {
    const errorBox = $("#app-error");
    errorBox.textContent = message;
    errorBox.hidden = false;
  }
  function clearError() {
    $("#app-error").hidden = true;
    $("#app-error").textContent = "";
  }
  function renderStorageWarning() {
    const box = $("#storage-warning");
    if (storageMode === "locked") {
      box.textContent = storageIssue || "Your account database is temporarily unavailable. Account records have not been replaced with browser data.";
      box.hidden = false;
      return;
    }
    if (storageBlocked) {
      box.innerHTML = `${escapeHtml(storageIssue)} <button type="button" id="start-fresh">Start fresh (replace stored data)</button>`;
      box.hidden = false;
      return;
    }
    box.textContent = storageIssue;
    box.hidden = !storageIssue;
  }
  async function persist(candidate) {
    if (!accountReady) {
      showError("Checking this browser's account session. Try saving again in a moment.");
      return false;
    }
    if (storageMode === "locked") {
      showError("Account storage is unavailable. Your activity was not saved.");
      return false;
    }
    if (storageBlocked) {
      showError("Changes are paused until you restore a valid backup or explicitly start fresh. The stored data remains untouched.");
      return false;
    }
    try {
      const normalized = validateData(candidate);
      if (storageMode === "sqlite") {
        const result = await apiRequest("save", {
          method: "POST",
          body: { data: normalized, revision: dataRevision }
        });
        dataRevision = result.revision;
      } else {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
      }
      state = normalized;
      storageIssue = "";
      renderStorageWarning();
      clearError();
      renderAll();
      return true;
    } catch (error) {
      storageIssue = storageMode === "sqlite"
        ? "Could not save to your account database. Check your connection and try again."
        : "Could not save to this browser. Check available storage and try again.";
      renderStorageWarning();
      showError(error instanceof Error && error.message !== "Failed to fetch" ? error.message : storageIssue);
      return false;
    }
  }
  function update(mutator, message) {
    const operation = writeQueue.then(async () => {
      const next = clone(state);
      try {
        mutator(next);
        const saved = await persist(next);
        if (saved && message) showToast(message);
        return saved;
      } catch (error) {
        showError(error instanceof Error ? error.message : "The change could not be saved.");
        return false;
      }
    });
    writeQueue = operation.catch(() => false);
    return operation;
  }
  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 2800);
  }
  function localDateInput(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  function startOfDay(date) { return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(); }
  function endOfDay(date) { return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime() - 1; }
  function periodBounds(range = state.settings.dashboardRange) {
    const now = new Date();
    if (range === "this-month") return [new Date(now.getFullYear(), now.getMonth(), 1).getTime(), now.getTime()];
    if (range === "last-month") return [new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime(), new Date(now.getFullYear(), now.getMonth(), 1).getTime() - 1];
    if (range === "90-days") return [startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 89)), now.getTime()];
    if (range === "this-year") return [new Date(now.getFullYear(), 0, 1).getTime(), now.getTime()];
    if (range === "custom") {
      const from = state.settings.customFrom ? new Date(`${state.settings.customFrom}T00:00:00`) : null;
      const to = state.settings.customTo ? new Date(`${state.settings.customTo}T00:00:00`) : null;
      return [from ? startOfDay(from) : -Infinity, to ? endOfDay(to) : Infinity];
    }
    return [-Infinity, Infinity];
  }
  function filterByBounds(entries, from, to) {
    return entries.filter((entry) => entry.timestamp >= from && entry.timestamp <= to);
  }
  function estimatedMinutes(entries) {
    return entries.reduce((sum, entry) => sum + entry.minutes * entry.count, 0);
  }
  function formatEffort(minutes) {
    if (minutes < 60) return `${minutes} <span>min</span>`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return `${hours}<span>h</span>${rest ? ` ${rest}<span>m</span>` : ""}`;
  }
  function formatTimestamp(timestamp, withTime = true) {
    const date = new Date(timestamp);
    if (!Number.isFinite(date.getTime())) return "Unknown date";
    return new Intl.DateTimeFormat(undefined, withTime
      ? { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }
      : { month: "short", day: "numeric", year: "numeric" }).format(date);
  }
  function renderDashboard() {
    const [from, to] = periodBounds();
    const selected = filterByBounds(state.entries, from, to);
    $("#metric-effort").innerHTML = formatEffort(estimatedMinutes(selected));
    $("#metric-entries").textContent = String(selected.length);
    $("#metric-all-time").innerHTML = formatEffort(estimatedMinutes(state.entries));
    const frequency = new Map();
    selected.forEach((entry) => frequency.set(entry.name, (frequency.get(entry.name) || 0) + entry.count));
    const mostCommon = [...frequency.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    $("#metric-common").textContent = mostCommon?.[0] || "—";
    $("#metric-common-note").textContent = mostCommon ? `${mostCommon[1]} occurrence${mostCommon[1] === 1 ? "" : "s"} in selected period` : "No activity logged in this period";

    const groups = new Map();
    selected.forEach((entry) => {
      const group = groups.get(entry.name) || { name: entry.name, count: 0, effort: 0 };
      group.count += entry.count;
      group.effort += entry.minutes * entry.count;
      groups.set(entry.name, group);
    });
    const sortedGroups = [...groups.values()].sort((a, b) => b.effort - a.effort || a.name.localeCompare(b.name));
    const max = sortedGroups[0]?.effort || 0;
    $("#breakdown").innerHTML = sortedGroups.length ? sortedGroups.map((group) => `
      <div class="breakdown-row">
        <span class="breakdown-name" title="${escapeHtml(group.name)}">${escapeHtml(group.name)}</span>
        <span class="bar-track" aria-label="${group.effort} of ${max} estimated minutes"><span class="bar-fill" style="width:${max ? Math.max(2, group.effort / max * 100) : 0}%"></span></span>
        <span class="breakdown-value"><strong>${group.effort}</strong> min · ${group.count}×</span>
      </div>`).join("") : '<p class="empty-inline">No entries for this period. Use Quick Log to record the small tasks that add up.</p>';
    const recent = [...selected].sort((a, b) => b.timestamp - a.timestamp).slice(0, 5);
    $("#recent-list").innerHTML = recent.length ? recent.map((entry) => `
      <div class="recent-item">
        <span class="recent-item-name">${escapeHtml(entry.name)}</span>
        <span class="recent-item-total">${entry.minutes * entry.count} min</span>
        <span class="recent-item-time">${formatTimestamp(entry.timestamp)}</span>
        <span class="recent-item-meta">${entry.count} occurrence${entry.count === 1 ? "" : "s"} · ${escapeHtml(entry.reason)}</span>
      </div>`).join("") : '<p class="empty-inline">Nothing logged for this period yet.</p>';
    $("#date-range").value = state.settings.dashboardRange;
    $("#custom-range").hidden = state.settings.dashboardRange !== "custom";
    $("#range-from").value = state.settings.customFrom;
    $("#range-to").value = state.settings.customTo;
  }
  function renderHistoryOptions() {
    const activitySelect = $("#history-activity");
    const categorySelect = $("#history-category");
    const oldActivity = activitySelect.value;
    const oldCategory = categorySelect.value;
    const activityNames = [...new Set(state.entries.map((entry) => entry.name))].sort((a, b) => a.localeCompare(b));
    const categories = [...new Set(state.entries.map((entry) => entry.category))].sort((a, b) => a.localeCompare(b));
    activitySelect.innerHTML = '<option value="">All activities</option>' + activityNames.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");
    categorySelect.innerHTML = '<option value="">All categories</option>' + categories.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");
    activitySelect.value = activityNames.includes(oldActivity) ? oldActivity : "";
    categorySelect.value = categories.includes(oldCategory) ? oldCategory : "";
  }
  function getVisibleHistory() {
    const query = $("#history-search").value.trim().toLocaleLowerCase();
    const fromInput = $("#history-from").value;
    const toInput = $("#history-to").value;
    const from = fromInput ? startOfDay(new Date(`${fromInput}T00:00:00`)) : -Infinity;
    const to = toInput ? endOfDay(new Date(`${toInput}T00:00:00`)) : Infinity;
    const activity = $("#history-activity").value;
    const category = $("#history-category").value;
    return state.entries.filter((entry) => {
      if (entry.timestamp < from || entry.timestamp > to) return false;
      if (activity && entry.name !== activity) return false;
      if (category && entry.category !== category) return false;
      if (query && ![entry.name, entry.category, entry.reason, entry.note].some((value) => value.toLocaleLowerCase().includes(query))) return false;
      return true;
    }).sort((a, b) => sortDescending ? b.timestamp - a.timestamp : a.timestamp - b.timestamp);
  }
  function renderHistory() {
    renderHistoryOptions();
    const entries = getVisibleHistory();
    $("#history-body").innerHTML = entries.map((entry) => `
      <tr>
        <td>${escapeHtml(formatTimestamp(entry.timestamp))}</td>
        <td class="row-activity">${escapeHtml(entry.name)}</td>
        <td>${escapeHtml(entry.category)}</td>
        <td>${escapeHtml(entry.reason || "Not specified")}</td>
        <td class="numeric">${entry.count}</td>
        <td class="numeric">${entry.minutes}</td>
        <td class="numeric"><strong>${entry.minutes * entry.count}</strong></td>
        <td class="row-note">${escapeHtml(entry.note || "—")}</td>
        <td><button class="delete-entry" type="button" data-delete-entry="${escapeHtml(entry.id)}" aria-label="Delete ${escapeHtml(entry.name)} entry">Delete</button></td>
      </tr>`).join("");
    $("#history-empty").hidden = entries.length !== 0;
    $(".table-wrap").hidden = entries.length === 0;
    $("#history-count").textContent = entries.length ? `${entries.length} entr${entries.length === 1 ? "y" : "ies"} shown · totals use estimated effort` : "";
    $("#undo-row").hidden = !lastDeleted;
  }
  function renderLibrary() {
    const list = $("#library-list");
    list.innerHTML = `<div class="library-heading"><span>Activity</span><span>Category</span><span>Standard time</span><span></span><span></span></div>` +
      state.activities.map((activity) => `
        <div class="library-row" data-activity-row="${escapeHtml(activity.id)}">
          <span class="library-name">${escapeHtml(activity.name)}${activity.isDefault ? "" : ' <span class="muted-tag">custom</span>'}</span>
          <span class="library-category">${escapeHtml(activity.category)}</span>
          <label class="library-minutes"><input type="number" min="1" max="600" step="1" value="${activity.minutes}" aria-label="Standard minutes for ${escapeHtml(activity.name)}" data-minutes-for="${escapeHtml(activity.id)}"><span>min</span></label>
          <span><button type="button" class="button button-secondary" data-save-activity="${escapeHtml(activity.id)}">Save</button></span>
          <span class="library-actions">${activity.isDefault ? "" : `<button type="button" class="button button-danger" data-delete-activity="${escapeHtml(activity.id)}">Delete</button>`}</span>
        </div>`).join("");
    $("#new-activity-category").innerHTML = CATEGORIES.map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join("");
  }
  function renderAll() {
    renderStorageWarning();
    renderDashboard();
    renderHistory();
    renderLibrary();
    showPage(activePage);
  }
  function showPage(page) {
    activePage = page;
    $("#page-dashboard").hidden = page !== "dashboard";
    $("#page-activities").hidden = page !== "activities";
    $("#page-library").hidden = page !== "activities";
    $("#page-export").hidden = page !== "export";
    $$(".nav-link").forEach((button) => button.classList.toggle("active", button.dataset.page === page));
  }

  async function apiRequest(action, options = {}) {
    const method = options.method || "GET";
    const headers = { Accept: "application/json" };
    if (method === "POST") {
      headers["Content-Type"] = "application/json";
      headers["X-CSRF-Token"] = csrfToken;
    }
    let response;
    try {
      response = await fetch(`${API_URL}?action=${encodeURIComponent(action)}`, {
        method,
        credentials: "same-origin",
        headers,
        body: method === "POST" ? JSON.stringify(options.body || {}) : undefined
      });
    } catch {
      throw new Error("Could not reach the PHP account service.");
    }
    let payload;
    try { payload = await response.json(); }
    catch { throw new Error("The account service did not return JSON. Serve this app through PHP hosting to use accounts."); }
    if (!response.ok) {
      const error = new Error(payload.error || "The account request failed.");
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    return payload;
  }
  function hasLocalRecords(data) {
    return data.entries.length > 0 || data.activities.some((activity) => !activity.isDefault);
  }
  function migrationMarker(user) {
    try { return localStorage.getItem(`${MIGRATION_KEY}-${user.toLocaleLowerCase()}`); }
    catch { return null; }
  }
  function setMigrationMarker(user, value) {
    try { localStorage.setItem(`${MIGRATION_KEY}-${user.toLocaleLowerCase()}`, value); }
    catch { /* Account storage remains authoritative when browser storage is unavailable. */ }
  }
  function clearBrowserData() {
    try { localStorage.removeItem(STORAGE_KEY); }
    catch { /* Keep signed-in data in SQLite even if local cleanup is unavailable. */ }
  }
  function mergeData(accountData, localData) {
    const merged = clone(accountData);
    const activityNames = new Set(merged.activities.map((activity) => activity.name.toLocaleLowerCase()));
    localData.activities.forEach((activity) => {
      if (!activityNames.has(activity.name.toLocaleLowerCase())) {
        merged.activities.push(activity);
        activityNames.add(activity.name.toLocaleLowerCase());
      }
    });
    const entryIds = new Set(merged.entries.map((entry) => entry.id));
    localData.entries.forEach((entry) => {
      if (!entryIds.has(entry.id)) merged.entries.push(entry);
    });
    return validateData(merged);
  }
  async function finishAuthentication(payload) {
    let accountData;
    try {
      accountData = payload.hasData ? validateData(payload.data) : blankData();
    } catch (error) {
      storageMode = "locked";
      signedInUser = payload.username || "Account unavailable";
      state = blankData();
      storageBlocked = true;
      storageIssue = "Account data could not be read. It has not been replaced; contact the site administrator or restore a known-good backup.";
      renderAuthControls();
      renderAll();
      throw error;
    }
    csrfToken = payload.csrf;
    signedInUser = payload.username;
    dataRevision = Number.isInteger(payload.revision) ? payload.revision : 0;
    storageMode = "sqlite";
    storageBlocked = false;
    storageIssue = "";
    const localData = state;
    const marker = migrationMarker(signedInUser);
    if (hasLocalRecords(localData) && marker !== "done" && marker !== "declined") {
      const accepted = window.confirm(
        `This browser has ${localData.entries.length} local entr${localData.entries.length === 1 ? "y" : "ies"}. Copy them into ${signedInUser}'s account? Existing account entries are kept; duplicate entry IDs are skipped. Cancel keeps those records only in this browser.`
      );
      if (accepted) {
        try {
          const merged = mergeData(accountData, localData);
          const result = await apiRequest("save", {
            method: "POST",
            body: { data: merged, revision: dataRevision }
          });
          dataRevision = result.revision;
          accountData = merged;
          clearBrowserData();
          setMigrationMarker(signedInUser, "done");
          showToast("Browser records copied to your account.");
        } catch {
          storageIssue = "Signed in, but browser records were not copied. They remain on this device; try again after checking the connection.";
          showError(storageIssue);
        }
      } else {
        setMigrationMarker(signedInUser, "declined");
      }
    } else if (marker === "done") {
      clearBrowserData();
    }
    state = accountData;
    renderAuthControls();
    renderAll();
    if ($("#auth-dialog").open) $("#auth-dialog").close();
  }
  function renderAuthControls() {
    const locked = storageMode === "locked";
    const signedIn = storageMode === "sqlite" || locked;
    $("#account-open").hidden = signedIn;
    $("#account-name").hidden = !signedIn;
    $("#account-name").textContent = locked ? "Account unavailable" : signedIn ? signedInUser : "";
    $("#account-logout").hidden = !signedIn || locked;
    $("#footer-storage-mode").textContent = locked ? "Account storage unavailable" : signedIn ? "Account data · SQLite" : "Local data only";
    $("#privacy-eyebrow").textContent = signedIn ? "ACCOUNT STORAGE" : "LOCAL BY DESIGN";
    $("#privacy-copy").innerHTML = locked
      ? "<strong>Account storage is temporarily unavailable.</strong> Local browser data is not being shown or used as a fallback. Reload when the server is available."
      : signedIn
      ? "<strong>Signed-in records are stored in this site's SQLite database.</strong> They are sent only to this server over HTTPS. The hosting provider can access server data. Keep regular JSON backups."
      : "<strong>Your data stays in this browser. It is not uploaded to a server.</strong> Clearing browser data or changing devices may remove access to your records unless you export a backup.";
  }
  async function initializeAccountMode() {
    let session = null;
    try {
      session = await apiRequest("session");
      apiAvailable = true;
      csrfToken = session.csrf || "";
      dataRevision = Number.isInteger(session.revision) ? session.revision : 0;
      storageIssue = "";
      if (session.authenticated) {
        await finishAuthentication(session);
        accountReady = true;
        return;
      }
      accountReady = true;
    } catch (error) {
      accountReady = true;
      if (session?.authenticated || error.payload?.authenticated) {
        storageMode = "locked";
        state = blankData();
        storageBlocked = true;
        storageIssue = "Your account server is temporarily unavailable. Account data remains in SQLite; browser storage is not being used as a fallback.";
      } else {
        storageIssue = "The PHP account service is unavailable here. You can still use local browser storage; sign-in requires PHP hosting with SQLite enabled.";
      }
    }
    renderAuthControls();
    renderAll();
  }
  function openAuthDialog() {
    $("#auth-status").textContent = !accountReady
      ? "Checking account service…"
      : apiAvailable ? "" : "Accounts are unavailable on this static host. Upload the app to PHP hosting with SQLite enabled.";
    $("#auth-status").classList.toggle("auth-error", accountReady && !apiAvailable);
    $("#auth-dialog").showModal();
    $("#auth-username").focus();
  }
  function setAuthFormMode(mode) {
    const signup = mode === "signup";
    $("#auth-form").dataset.mode = signup ? "signup" : "login";
    $("#auth-title").textContent = signup ? "Create an account" : "Sign in";
    $("#auth-submit").textContent = signup ? "Create account" : "Sign in";
    $("#auth-switch").textContent = signup ? "Already have an account? Sign in" : "Need an account? Sign up";
    $("#auth-password").autocomplete = signup ? "new-password" : "current-password";
    $("#auth-password").minLength = signup ? 12 : 1;
    $("#auth-help").textContent = signup
      ? "Use a unique password with at least 12 characters. No email is collected, and there is no password reset. A brief browser proof-of-work helps slow automated sign-ups."
      : "Accounts use a username and password. There is no email address or password recovery, so keep a backup.";
    $("#auth-website").value = "";
    $("#auth-status").textContent = "";
    $("#auth-status").classList.remove("auth-error");
  }
  async function solveSignupWork(nonce, bits, status) {
    if (!globalThis.crypto?.subtle) throw new Error("This browser does not support the sign-up proof-of-work. Update your browser and try again.");
    const encoder = new TextEncoder();
    const prefix = encoder.encode(`${nonce}:`);
    const maxCounter = 50_000_000;
    for (let counter = 0; counter < maxCounter; counter += 1) {
      const suffix = encoder.encode(String(counter));
      const input = new Uint8Array(prefix.length + suffix.length);
      input.set(prefix);
      input.set(suffix, prefix.length);
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
      const valid = bits === 18
        ? digest[0] === 0 && digest[1] === 0 && (digest[2] & 0xc0) === 0
        : digest[0] === 0 && digest[1] === 0;
      if (valid) return String(counter);
      if (counter > 0 && counter % 1024 === 0) {
        status.textContent = `Completing a small anti-bot check… ${Math.floor(counter / 1024)}k attempts`;
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    throw new Error("The sign-up check took too long. Please try again.");
  }
  async function submitAuth(event) {
    event.preventDefault();
    if (!accountReady) {
      $("#auth-status").textContent = "Checking account service… try again in a moment.";
      $("#auth-status").classList.add("auth-error");
      return;
    }
    if (!apiAvailable) {
      $("#auth-status").textContent = "The PHP account service is not available. Deploy to PHP hosting with SQLite enabled.";
      $("#auth-status").classList.add("auth-error");
      return;
    }
    const signup = $("#auth-form").dataset.mode === "signup";
    const status = $("#auth-status");
    const submit = $("#auth-submit");
    const username = $("#auth-username").value.trim();
    const password = $("#auth-password").value;
    let authPayload = null;
    submit.disabled = true;
    $("#auth-switch").disabled = true;
    status.classList.remove("auth-error");
    status.textContent = signup ? "Preparing sign-up…" : "Signing in…";
    try {
      const body = { username, password };
      if (signup) {
        body.website = $("#auth-website").value;
        const challenge = await apiRequest("challenge");
        const challengeStarted = Date.now();
        status.textContent = "Completing a small anti-bot check…";
        body.work = await solveSignupWork(challenge.nonce, challenge.bits, status);
        const remainingChallengeAge = 1200 - (Date.now() - challengeStarted);
        if (remainingChallengeAge > 0) await new Promise((resolve) => setTimeout(resolve, remainingChallengeAge));
      }
      authPayload = await apiRequest(signup ? "register" : "login", { method: "POST", body });
      await finishAuthentication(authPayload);
      showToast(`Signed in as ${authPayload.username}.`);
    } catch (error) {
      if (authPayload?.authenticated && storageMode !== "locked") {
        storageMode = "locked";
        signedInUser = authPayload.username || "Account unavailable";
        state = blankData();
        storageBlocked = true;
        storageIssue = "Account data could not be read. It has not been replaced; contact the site administrator or restore a known-good backup.";
        renderAuthControls();
        renderAll();
      }
      status.textContent = error.message || "Could not sign in.";
      status.classList.add("auth-error");
      if (signup && error.status === 400 && error.message.includes("anti-bot")) {
        status.textContent += " Submit again to get a fresh challenge.";
      }
    } finally {
      submit.disabled = false;
      $("#auth-switch").disabled = false;
    }
  }
  async function signOut() {
    try {
      const session = await apiRequest("logout", { method: "POST" });
      csrfToken = session.csrf || "";
      storageMode = "local";
      signedInUser = "";
      dataRevision = 0;
      const local = freshStorage();
      state = local.data;
      storageBlocked = local.blocked;
      storageIssue = local.issue;
      renderAuthControls();
      renderAll();
      showToast("Signed out. This browser's local data is active.");
    } catch (error) {
      showError(error.message || "Could not sign out. Your account session is still active.");
    }
  }

  const quickDialog = $("#quick-dialog");
  function openQuickLog() {
    if (quickDialog.open) return;
    if (!accountReady) {
      showError("Checking this browser's account session. Try Quick Log again in a moment.");
      return;
    }
    previousFocus = document.activeElement;
    selectedQuickActivity = null;
    $("#quick-picker").hidden = false;
    $("#quick-entry").hidden = true;
    $("#quick-search").value = "";
    renderQuickActivities();
    quickDialog.showModal();
    requestAnimationFrame(() => $("#quick-search").focus());
  }
  function closeQuickLog() {
    if (quickDialog.open) quickDialog.close();
  }
  function renderQuickActivities() {
    const query = $("#quick-search").value.trim().toLocaleLowerCase();
    const matches = state.activities.filter((activity) =>
      `${activity.name} ${activity.category}`.toLocaleLowerCase().includes(query));
    $("#quick-activity-list").innerHTML = matches.length ? matches.map((activity) => `
      <button type="button" class="quick-option" role="option" aria-selected="false" data-select-activity="${escapeHtml(activity.id)}">
        <span class="quick-option-name">${escapeHtml(activity.name)}</span>
        <span class="quick-option-minutes"><strong>${activity.minutes}</strong> min</span>
        <span class="quick-option-category">${escapeHtml(activity.category)}</span>
      </button>`).join("") : '<p class="empty-inline">No activity matches. Try a shorter search or add one in Activities.</p>';
  }
  function showQuickEntry(activity) {
    selectedQuickActivity = activity;
    $("#quick-picker").hidden = true;
    const entry = $("#quick-entry");
    entry.hidden = false;
    entry.innerHTML = `
      <div class="selected-activity"><strong>${escapeHtml(activity.name)}</strong><span>${escapeHtml(activity.category)} · Standard estimate ${activity.minutes} min per occurrence</span></div>
      <form class="entry-form" id="quick-entry-form">
        <label class="count-field">Number of occurrences
          <input id="entry-count" type="number" min="1" max="10000" step="1" value="1" required>
        </label>
        <div class="effort-preview"><span>Estimated effort</span><strong id="effort-preview">${activity.minutes} min</strong></div>
        <label>Reason (optional)
          <select id="entry-reason">${REASONS.map((reason) => `<option value="${escapeHtml(reason)}">${escapeHtml(reason)}</option>`).join("")}</select>
        </label>
        <label>Notes <span class="form-help">Optional. Do not include candidate names or contact details.</span>
          <textarea id="entry-note" maxlength="2000" placeholder="Add context if useful…"></textarea>
        </label>
        <div class="dialog-actions">
          <button type="button" class="button button-secondary" id="quick-back">← Back</button>
          <div class="right-actions">
            <button type="button" class="button button-secondary" id="quick-cancel">Cancel</button>
            <button type="submit" class="button button-primary">Log activity</button>
          </div>
        </div>
      </form>`;
    $("#entry-count").focus();
  }
  function formatPreview(minutes, count) {
    const total = minutes * count;
    $("#effort-preview").textContent = `${total.toLocaleString()} min${total >= 60 ? ` · ${(total / 60).toFixed(1)} h` : ""}`;
  }
  async function saveQuickEntry(event) {
    event.preventDefault();
    if (!selectedQuickActivity) return;
    const count = Number($("#entry-count").value);
    const reason = $("#entry-reason").value;
    const note = $("#entry-note").value.trim();
    if (!Number.isInteger(count) || count < 1 || count > 10000) {
      showError("Enter a whole number of occurrences between 1 and 10,000.");
      $("#entry-count").focus();
      return;
    }
    if (!REASONS.includes(reason) || note.length > 2000) {
      showError("Check the reason and note fields, then try again.");
      return;
    }
    const activity = selectedQuickActivity;
    const entry = {
      id: makeId(), activityId: activity.id, name: activity.name, category: activity.category,
      minutes: activity.minutes, count, reason, note, timestamp: Date.now()
    };
    const submit = event.submitter || $("#quick-entry-form button[type='submit']");
    if (submit) submit.disabled = true;
    if (await update((next) => next.entries.push(entry))) {
      closeQuickLog();
      showToast(`Activity logged · ${entry.minutes * entry.count} estimated minutes`);
    } else if (submit?.isConnected) submit.disabled = false;
  }

  function downloadFile(filename, contents, type) {
    const url = URL.createObjectURL(new Blob([contents], { type }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function dateStamp() { return localDateInput(new Date()); }
  function csvCell(value) {
    let text = String(value ?? "");
    if (/^[\u0000-\u0020]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  }
  function exportCsv() {
    const rows = [
      ["Date", "Activity", "Category", "Standard minutes", "Occurrence count", "Estimated total minutes", "Reason", "Notes"],
      ...state.entries.slice().sort((a, b) => a.timestamp - b.timestamp).map((entry) => [
        new Date(entry.timestamp).toISOString(), entry.name, entry.category, entry.minutes,
        entry.count, entry.minutes * entry.count, entry.reason, entry.note
      ])
    ];
    const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
    downloadFile(`friction-log-export-${dateStamp()}.csv`, `\uFEFF${csv}`, "text/csv;charset=utf-8");
    showToast("CSV export downloaded.");
  }
  function exportJson() {
    downloadFile(`friction-log-backup-${dateStamp()}.json`, `${JSON.stringify(state, null, 2)}\n`, "application/json");
    showToast("JSON backup downloaded.");
  }
  function updateImportStatus(message, isError = false) {
    const status = $("#import-status");
    status.textContent = message;
    status.style.color = isError ? "var(--red)" : "";
  }
  async function importJsonFile(file) {
    if (!file) return;
    updateImportStatus("");
    try {
      if (file.size > 5_000_000) throw new Error("Backup files must be 5 MB or smaller.");
      const text = await file.text();
      let candidate;
      try { candidate = validateData(JSON.parse(text)); }
      catch (error) { throw new Error(error instanceof Error ? error.message : "The file is not valid JSON."); }
      const storageDescription = storageMode !== "local"
        ? "current account data on this server"
        : "current local data in this browser";
      if (!window.confirm(`Importing this backup replaces the ${storageDescription}. Download a backup first if you may need it. Replace the current data?`)) return;
      if (storageBlocked && storageMode === "local") {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(candidate));
          state = candidate;
          storageBlocked = false;
          storageIssue = "";
          clearError();
          renderAll();
          showToast("Backup restored.");
        } catch {
          updateImportStatus("Could not save the backup to this browser. Your existing stored data was not replaced.", true);
          return;
        }
      } else if (storageMode === "locked") {
        try {
          const result = await apiRequest("save", {
            method: "POST",
            body: { data: candidate, revision: dataRevision }
          });
          dataRevision = result.revision;
          state = candidate;
          storageMode = "sqlite";
          storageBlocked = false;
          storageIssue = "";
          clearError();
          renderAuthControls();
          renderAll();
          updateImportStatus("Backup restored to your account.");
          showToast("Backup restored.");
        } catch (error) {
          updateImportStatus(error.message || "Could not restore the backup to account storage.", true);
          return;
        }
      } else if (await update((next) => {
        next.version = candidate.version;
        next.activities = candidate.activities;
        next.entries = candidate.entries;
        next.settings = candidate.settings;
      })) {
        updateImportStatus("Backup restored.");
        showToast("Backup restored.");
      } else {
        updateImportStatus("Could not restore the backup. Current data has not been replaced.", true);
      }
    } catch (error) {
      updateImportStatus(error instanceof Error ? error.message : "Could not read this backup.", true);
    } finally {
      $("#import-file").value = "";
    }
  }

  document.addEventListener("click", async (event) => {
    const pageButton = event.target.closest("[data-page]");
    if (pageButton) {
      const page = pageButton.dataset.page;
      showPage(page === "activities" ? "activities" : page === "export" ? "export" : "dashboard");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (event.target.closest("[data-open-quick]") || event.target.closest("#quick-open")) {
      openQuickLog();
      return;
    }
    const startFresh = event.target.closest("#start-fresh");
    if (startFresh) {
      if (window.confirm("This replaces the unreadable local data with a new empty Friction Log. If you have a backup, restore it instead. Continue?")) {
        const fresh = blankData();
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(fresh));
          state = fresh;
          storageBlocked = false;
          storageIssue = "";
          clearError();
          renderAll();
          showToast("Started with a fresh activity log.");
        } catch {
          showError("Could not start fresh because browser storage is unavailable. Stored data remains untouched.");
        }
      }
      return;
    }
    const selected = event.target.closest("[data-select-activity]");
    if (selected) {
      const activity = state.activities.find((item) => item.id === selected.dataset.selectActivity);
      if (activity) showQuickEntry(activity);
      return;
    }
    if (event.target.closest("#quick-close") || event.target.closest("#quick-cancel")) {
      closeQuickLog();
      return;
    }
    if (event.target.closest("#quick-back")) {
      selectedQuickActivity = null;
      $("#quick-entry").hidden = true;
      $("#quick-picker").hidden = false;
      renderQuickActivities();
      $("#quick-search").focus();
      return;
    }
    const saveActivity = event.target.closest("[data-save-activity]");
    if (saveActivity) {
      const id = saveActivity.dataset.saveActivity;
      const input = $(`[data-minutes-for="${CSS.escape(id)}"]`);
      const minutes = Number(input.value);
      if (!numberOf(minutes)) {
        showError("Standard minutes must be a whole number between 1 and 600.");
        input.focus();
        return;
      }
      await update((next) => {
        const activity = next.activities.find((item) => item.id === id);
        if (!activity) throw new Error("That activity is no longer available.");
        activity.minutes = minutes;
      }, "Standard estimate updated for future entries.");
      return;
    }
    const deleteActivity = event.target.closest("[data-delete-activity]");
    if (deleteActivity) {
      const id = deleteActivity.dataset.deleteActivity;
      const activity = state.activities.find((item) => item.id === id);
      if (!activity || activity.isDefault) return;
      if (!window.confirm(`Delete “${activity.name}” from the activity library? Existing entries are retained.`)) return;
      await update((next) => { next.activities = next.activities.filter((item) => item.id !== id); }, "Custom activity deleted.");
      return;
    }
    const deleteEntry = event.target.closest("[data-delete-entry]");
    if (deleteEntry) {
      const entry = state.entries.find((item) => item.id === deleteEntry.dataset.deleteEntry);
      if (!entry || !window.confirm(`Delete this “${entry.name}” entry?`)) return;
      if (await update((next) => {
        next.entries = next.entries.filter((item) => item.id !== entry.id);
      })) {
        lastDeleted = entry;
        renderHistory();
        showToast("Entry deleted.");
      }
      return;
    }
  });

  $("#quick-search").addEventListener("input", renderQuickActivities);
  $("#quick-dialog").addEventListener("click", (event) => {
    if (event.target === quickDialog) closeQuickLog();
  });
  $("#quick-dialog").addEventListener("close", () => {
    selectedQuickActivity = null;
    if (previousFocus?.isConnected) previousFocus.focus();
  });
  $("#quick-entry").addEventListener("input", (event) => {
    if (event.target.id === "entry-count" && selectedQuickActivity) {
      const count = Number(event.target.value);
      if (Number.isInteger(count) && count > 0 && count <= 10000) formatPreview(selectedQuickActivity.minutes, count);
      else $("#effort-preview").textContent = "Enter a valid count";
    }
  });
  $("#quick-entry").addEventListener("submit", async (event) => {
    if (event.target.id === "quick-entry-form") saveQuickEntry(event);
  });
  document.addEventListener("keydown", (event) => {
    if (event.altKey && event.shiftKey && event.code === "Space" && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      openQuickLog();
    }
  });

  $("#date-range").addEventListener("change", async (event) => {
    await update((next) => { next.settings.dashboardRange = event.target.value; });
  });
  $("#range-from").addEventListener("change", async (event) => {
    if (event.target.value && $("#range-to").value && event.target.value > $("#range-to").value) {
      showError("The start date must be on or before the end date.");
      event.target.value = state.settings.customFrom;
      return;
    }
    await update((next) => { next.settings.customFrom = event.target.value; });
  });
  $("#range-to").addEventListener("change", async (event) => {
    if (event.target.value && $("#range-from").value && event.target.value < $("#range-from").value) {
      showError("The end date must be on or after the start date.");
      event.target.value = state.settings.customTo;
      return;
    }
    await update((next) => { next.settings.customTo = event.target.value; });
  });
  ["history-search", "history-from", "history-to", "history-activity", "history-category"].forEach((id) => {
    $(`#${id}`).addEventListener(id === "history-search" ? "input" : "change", renderHistory);
  });
  $("#sort-date").addEventListener("click", () => {
    sortDescending = !sortDescending;
    $("#sort-date span").textContent = sortDescending ? "↓" : "↑";
    renderHistory();
  });
  $("#undo-delete").addEventListener("click", async () => {
    if (!lastDeleted) return;
    const deleted = lastDeleted;
    if (await update((next) => next.entries.push(deleted))) {
      lastDeleted = null;
      renderHistory();
      showToast("Entry restored.");
    }
  });
  $("#add-activity-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = $("#new-activity-name").value.trim();
    const category = $("#new-activity-category").value;
    const minutes = Number($("#new-activity-minutes").value);
    if (!name || name.length > 80 || !numberOf(minutes) || !CATEGORIES.includes(category)) {
      showError("Enter a name, choose a category and set standard minutes from 1 to 600.");
      return;
    }
    if (state.activities.some((activity) => activity.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      showError("An activity with that name already exists.");
      $("#new-activity-name").focus();
      return;
    }
    if (await update((next) => next.activities.push({ id: makeId(), name, category, minutes, isDefault: false }), "Custom activity added.")) {
      event.target.reset();
      $("#new-activity-minutes").value = "5";
    }
  });
  $("#restore-defaults").addEventListener("click", async () => {
    if (!window.confirm("Restore the standard activity library? This removes custom activities from the library but keeps all historical entries. Download a backup first if you may want to keep custom activity definitions.")) return;
    await update((next) => { next.activities = defaults(); }, "Default activities restored.");
  });
  $("#auth-close").addEventListener("click", () => $("#auth-dialog").close());
  $("#auth-switch").addEventListener("click", () => {
    setAuthFormMode($("#auth-form").dataset.mode === "signup" ? "login" : "signup");
  });
  $("#auth-form").addEventListener("submit", submitAuth);
  $("#account-open").addEventListener("click", () => {
    setAuthFormMode("login");
    openAuthDialog();
  });
  $("#account-logout").addEventListener("click", signOut);
  $("#export-csv").addEventListener("click", exportCsv);
  $("#export-json").addEventListener("click", exportJson);
  $("#import-file").addEventListener("change", (event) => importJsonFile(event.target.files?.[0]));

  renderAuthControls();
  setAuthFormMode("login");
  initializeAccountMode();
})();
