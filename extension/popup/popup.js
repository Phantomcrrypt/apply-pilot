async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function checkServer() {
  const pill = document.getElementById('conn-pill');
  const res = await chrome.runtime.sendMessage({ type: 'APPLYPILOT_HEALTH' });
  if (res && res.ok) {
    pill.textContent = 'API Online';
    pill.className = 'pill online';
  } else {
    pill.textContent = 'API Offline';
    pill.className = 'pill offline';
  }
}

async function checkTab() {
  const tab = await getActiveTab();
  const el = document.getElementById('page-platform');
  if (!tab?.id) {
    el.textContent = 'No active tab';
    return;
  }
  chrome.tabs.sendMessage(tab.id, { type: 'APPLYPILOT_POPUP_STATUS' }, (res) => {
    if (chrome.runtime.lastError || !res) {
      el.textContent = 'Unsupported page (open a job form)';
    } else {
      el.textContent = `${res.platform}${res.paused ? ` (Paused: ${res.pauseReason})` : ''}`;
    }
  });
}

document.getElementById('btn-auto').addEventListener('click', async () => {
  const tab = await getActiveTab();
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { type: 'APPLYPILOT_POPUP_AUTO' });
    window.close();
  }
});

document.getElementById('btn-fill').addEventListener('click', async () => {
  const tab = await getActiveTab();
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { type: 'APPLYPILOT_POPUP_FILL' });
    window.close();
  }
});

document.getElementById('btn-dashboard').addEventListener('click', () => {
  chrome.tabs.create({ url: 'http://127.0.0.1:3847/' });
});

checkServer();
checkTab();
