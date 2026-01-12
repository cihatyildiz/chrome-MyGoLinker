const STORAGE_KEY = "links";

const addForm = document.getElementById("addForm");
const keyInput = document.getElementById("keyInput");
const urlInput = document.getElementById("urlInput");
const statusEl = document.getElementById("status");
const diagEl = document.getElementById("diag");
const emptyStateEl = document.getElementById("emptyState");
const linksTableEl = document.getElementById("linksTable");
const linksTbodyEl = document.getElementById("linksTbody");

function storageGet(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function storageSet(obj) {
  return new Promise((resolve) => chrome.storage.local.set(obj, resolve));
}

function setStatus(message, { isError = false } = {}) {
  statusEl.textContent = message || "";
  statusEl.classList.toggle("error", Boolean(isError));
}

function setDiag(message, { isError = false } = {}) {
  if (!diagEl) return;
  diagEl.textContent = message || "";
  diagEl.classList.toggle("error", Boolean(isError));
}

function runtimeSendMessage(message) {
  return new Promise((resolve) => chrome.runtime.sendMessage(message, resolve));
}

function formatWhen(ms) {
  if (!ms) return "never";
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return String(ms);
  }
}

async function refreshDiag() {
  if (!diagEl) return;
  const res = await runtimeSendMessage({ type: "status" });
  if (!res || res.ok !== true) {
    setDiag(
      "Rules: unavailable (open chrome://extensions → Local GoLinks → Inspect views → service worker for errors)",
      { isError: true }
    );
    return;
  }
  const when =
    res.ruleCount > 0 && !res.lastSyncAt ? "unknown (rules already installed)" : formatWhen(res.lastSyncAt);
  const err = res.lastSyncError ? ` — last error: ${res.lastSyncError}` : "";
  setDiag(`Rules: ${res.ruleCount} installed — last sync: ${when}${err}`, {
    isError: Boolean(res.lastSyncError)
  });
}

async function syncRulesNow() {
  const res = await runtimeSendMessage({ type: "sync" });
  if (!res || res.ok !== true) {
    const msg = res && res.lastSyncError ? res.lastSyncError : "Failed to sync redirect rules.";
    setDiag(`Rules: sync failed — ${msg}`, { isError: true });
    return;
  }
  await refreshDiag();
}

function normalizeKey(raw) {
  let key = String(raw || "").trim();
  if (key.toLowerCase().startsWith("go/")) key = key.slice(3);
  if (key.toLowerCase().startsWith("http://go/")) key = key.slice("http://go/".length);
  if (key.toLowerCase().startsWith("https://go/")) key = key.slice("https://go/".length);
  return key.trim();
}

function validateKey(key) {
  if (!key) return "Key is required.";
  if (key.includes("/") || key.includes("\\") || /\s/.test(key))
    return "Key must not contain spaces or slashes.";
  if (key.length > 128) return "Key is too long.";
  return null;
}

function validateUrl(urlStr) {
  if (!urlStr) return "URL is required.";
  let url;
  try {
    url = new URL(urlStr);
  } catch {
    return "URL must be a valid absolute URL (e.g. https://example.com).";
  }
  if (!["http:", "https:"].includes(url.protocol))
    return "URL must start with http:// or https://";
  return null;
}

async function getLinks() {
  const data = await storageGet([STORAGE_KEY]);
  const links = data && typeof data[STORAGE_KEY] === "object" && data[STORAGE_KEY] !== null
    ? data[STORAGE_KEY]
    : Object.create(null);

  const cleaned = Object.create(null);
  for (const [k, v] of Object.entries(links)) {
    if (typeof v === "string" && v.trim()) cleaned[k] = v;
  }
  return cleaned;
}

async function setLinks(links) {
  await storageSet({ [STORAGE_KEY]: links });
}

function clearList() {
  while (linksTbodyEl.firstChild) linksTbodyEl.removeChild(linksTbodyEl.firstChild);
}

function renderLinks(links) {
  const keys = Object.keys(links).sort((a, b) => a.localeCompare(b));

  clearList();
  if (keys.length === 0) {
    emptyStateEl.hidden = false;
    linksTableEl.hidden = true;
    return;
  }

  emptyStateEl.hidden = true;
  linksTableEl.hidden = false;

  for (const key of keys) {
    const url = links[key];

    const tr = document.createElement("tr");

    const tdKey = document.createElement("td");
    tdKey.className = "mono";
    tdKey.textContent = key;

    const tdUrl = document.createElement("td");
    const a = document.createElement("a");
    a.className = "url";
    a.href = url;
    a.target = "_blank";
    a.rel = "noreferrer";
    a.textContent = url;
    tdUrl.appendChild(a);

    const tdActions = document.createElement("td");
    tdActions.className = "actions";
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "danger";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", async () => {
      const current = await getLinks();
      delete current[key];
      await setLinks(current);
      await syncRulesNow();
      setStatus(`Deleted "${key}".`);
      renderLinks(current);
    });
    tdActions.appendChild(delBtn);

    tr.appendChild(tdKey);
    tr.appendChild(tdUrl);
    tr.appendChild(tdActions);
    linksTbodyEl.appendChild(tr);
  }
}

async function refresh() {
  const links = await getLinks();
  renderLinks(links);
  await refreshDiag();
}

addForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  setStatus("");

  const key = normalizeKey(keyInput.value);
  const urlStr = String(urlInput.value || "").trim();

  const keyErr = validateKey(key);
  if (keyErr) return setStatus(keyErr, { isError: true });
  const urlErr = validateUrl(urlStr);
  if (urlErr) return setStatus(urlErr, { isError: true });

  const url = new URL(urlStr).toString();

  const links = await getLinks();
  links[key] = url;
  await setLinks(links);
  await syncRulesNow();

  keyInput.value = "";
  urlInput.value = "";
  keyInput.focus();

  setStatus(`Saved "${key}" → ${url}`);
  renderLinks(links);
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (!changes[STORAGE_KEY]) return;
  refresh().catch(() => {});
});

refresh().catch(() => {
  setStatus("Failed to load existing links.", { isError: true });
});

