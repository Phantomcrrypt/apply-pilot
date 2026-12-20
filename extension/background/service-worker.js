const DEFAULT_API_BASE = 'http://127.0.0.1:3847';

async function getApiBase() {
  const { apiBase } = await chrome.storage.local.get({ apiBase: DEFAULT_API_BASE });
  return apiBase || DEFAULT_API_BASE;
}

async function fetchJson(path, options = {}) {
  const base = await getApiBase();
  const res = await fetch(`${base}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Server error (${res.status})`);
  }
  return data;
}

async function syncFromServer() {
  try {
    const bundle = await fetchJson('/api/sync');
    await chrome.storage.local.set({
      cachedBundle: bundle,
      lastSyncedAt: new Date().toISOString(),
    });
    return { ok: true, online: true, bundle };
  } catch (err) {
    const { cachedBundle } = await chrome.storage.local.get({ cachedBundle: null });
    if (cachedBundle) {
      return { ok: true, online: false, bundle: cachedBundle, warning: err.message };
    }
    return { ok: false, online: false, error: err.message };
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    try {
      switch (message.type) {
        case 'APPLYPILOT_GET_SYNC': {
          const result = await syncFromServer();
          sendResponse(result);
          break;
        }
        case 'APPLYPILOT_AI_ANSWER': {
          const result = await fetchJson('/api/ai/answer', {
            method: 'POST',
            body: JSON.stringify(message.payload),
          });
          sendResponse({ ok: true, result });
          break;
        }
        case 'APPLYPILOT_LOG_APPLICATION': {
          const created = await fetchJson('/api/applications', {
            method: 'POST',
            body: JSON.stringify(message.payload),
          });
          sendResponse({ ok: true, application: created });
          break;
        }
        case 'APPLYPILOT_HEALTH': {
          const health = await fetchJson('/api/health');
          sendResponse({ ok: true, health });
          break;
        }
        default:
          sendResponse({ ok: false, error: 'Unknown message type' });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err.message });
    }
  })();
  return true; // keep channel open for async response
});
