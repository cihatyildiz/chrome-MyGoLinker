const STORAGE_KEY = "links";
let lastSyncAt = 0;
let lastSyncError = "";
const MAX_DNR_RULE_ID = 2147483647; // Chrome expects a 32-bit signed integer.
let syncQueue = Promise.resolve();

function storageGet(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

async function getLinksFromStorage() {
  const data = await storageGet([STORAGE_KEY]);
  const raw = data && typeof data[STORAGE_KEY] === "object" && data[STORAGE_KEY] !== null
    ? data[STORAGE_KEY]
    : Object.create(null);

  /** @type {Record<string, string>} */
  const cleaned = Object.create(null);
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string" && v.trim()) cleaned[k] = v;
  }
  return cleaned;
}

function escapeForRegexLiteral(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hashKeyToId(key) {
  // Deterministic 32-bit hash (FNV-1a) → positive int within safe DNR id range.
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // DNR rule id must be a positive 32-bit signed integer.
  // Clamp into [1, MAX_DNR_RULE_ID] deterministically.
  const u32 = h >>> 0; // 0..2^32-1
  const id = (u32 % MAX_DNR_RULE_ID) || 1;
  return id;
}

function buildRules(links) {
  const used = new Set();
  /** @type {chrome.declarativeNetRequest.Rule[]} */
  const rules = [];

  for (const key of Object.keys(links)) {
    const destUrl = links[key];
    if (!destUrl) continue;

    // Match `http(s)://go/<key>` (optionally trailing slash).
    // Some Chrome setups use HTTPS-first, so `http://go/<key>` may become `https://go/<key>`.
    const keyRegex = escapeForRegexLiteral(key);
    const regexFilter = `^https?://go/${keyRegex}/?$`;

    let id = hashKeyToId(key);
    while (used.has(id)) id = ((id + 1) % MAX_DNR_RULE_ID) || 1;
    used.add(id);

    rules.push({
      id,
      priority: 1,
      action: { type: "redirect", redirect: { url: destUrl } },
      condition: {
        regexFilter,
        resourceTypes: ["main_frame"]
      }
    });
  }

  return rules;
}

async function getDynamicRules() {
  return await chrome.declarativeNetRequest.getDynamicRules();
}

function updateDynamicRules({ removeRuleIds, addRules }) {
  return new Promise((resolve, reject) => {
    chrome.declarativeNetRequest.updateDynamicRules(
      { removeRuleIds, addRules },
      () => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve();
      }
    );
  });
}

async function syncRedirectRules() {
  const links = await getLinksFromStorage();
  const nextRules = buildRules(links);
  const existing = await getDynamicRules();
  const removeRuleIds = existing.map((r) => r.id);

  await updateDynamicRules({ removeRuleIds, addRules: nextRules });
}

function enqueueSync() {
  const run = async () => {
    lastSyncError = "";
    await syncRedirectRules();
    lastSyncAt = Date.now();
  };

  // Run after the previous sync, even if the previous failed.
  const p = syncQueue.then(run, run);
  // Keep the queue alive even if this run fails.
  syncQueue = p.catch(() => {});
  return p;
}

function syncBestEffort() {
  enqueueSync().catch((err) => {
    lastSyncError = err && err.message ? err.message : String(err || "Unknown error");
  });
}

chrome.runtime.onInstalled.addListener(() => syncBestEffort());
chrome.runtime.onStartup?.addListener?.(() => syncBestEffort());

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (!changes[STORAGE_KEY]) return;
  syncBestEffort();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "sync") {
    enqueueSync()
      .then(() => sendResponse({ ok: true, lastSyncAt, lastSyncError }))
      .catch((err) => {
        lastSyncError = err && err.message ? err.message : String(err || "Unknown error");
        sendResponse({ ok: false, lastSyncAt, lastSyncError });
      });
    return true; // async
  }

  if (msg.type === "status") {
    chrome.declarativeNetRequest
      .getDynamicRules()
      .then((rules) =>
        sendResponse({
          ok: true,
          ruleCount: rules.length,
          lastSyncAt,
          lastSyncError
        })
      )
      .catch((err) =>
        sendResponse({
          ok: false,
          ruleCount: 0,
          lastSyncAt,
          lastSyncError: err && err.message ? err.message : String(err || "Unknown error")
        })
      );
    return true; // async
  }
});

// Initial sync.
syncBestEffort();

