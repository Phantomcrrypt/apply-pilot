/**
 * ApplyPilot Content Script — orchestrates autofill, optional AI answering,
 * multi-step auto-advance, and safety pauses for CAPTCHAs and unknown fields.
 */
(function initApplyPilotContent() {
  if (window.__applyPilotLoaded) return;
  window.__applyPilotLoaded = true;

  const state = {
    running: false,
    paused: false,
    pauseReason: null,
    totalFilled: 0,
    loggedThisPage: false,
    bundle: null,
  };

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function isFieldVisible(el) {
    if (!el || el.disabled || el.readOnly) return false;
    if (el.type === 'hidden' || el.type === 'submit' || el.type === 'button') return false;
    if (el.closest('#applypilot-hud')) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function sendBg(type, payload = {}) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type, payload }, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          resolve(res || { ok: false, error: 'No response' });
        }
      });
    });
  }

  function ensureHud() {
    let hud = document.getElementById('applypilot-hud');
    if (hud) return hud;

    const platform = window.ApplyPilotAdapters.detectPlatform();
    hud = document.createElement('div');
    hud.id = 'applypilot-hud';
    hud.innerHTML = `
      <div class="ap-hud-header">
        <div class="ap-hud-brand">
          <span class="ap-hud-badge">AP</span>
          <span>ApplyPilot &middot; ${platform}</span>
        </div>
        <button class="ap-hud-close" id="ap-hud-close" title="Hide panel">&times;</button>
      </div>
      <div class="ap-hud-body">
        <div class="ap-hud-status" id="ap-hud-status">Ready to fill this application.</div>
        <div class="ap-hud-actions">
          <button class="ap-btn ap-btn-primary" id="ap-btn-auto">Auto-Apply</button>
          <button class="ap-btn" id="ap-btn-fill">Fill Step Only</button>
          <button class="ap-btn ap-btn-full" id="ap-btn-resume" style="display:none;">Resume Auto-Advance</button>
          <button class="ap-btn ap-btn-full" id="ap-btn-log">Log to Dashboard</button>
        </div>
      </div>
    `;
    document.body.appendChild(hud);

    hud.querySelector('#ap-hud-close').addEventListener('click', () => {
      hud.style.display = 'none';
    });
    hud.querySelector('#ap-btn-fill').addEventListener('click', () => runFillStep({ autoAdvance: false }));
    hud.querySelector('#ap-btn-auto').addEventListener('click', () => runAutoLoop());
    hud.querySelector('#ap-btn-resume').addEventListener('click', () => {
      state.paused = false;
      state.pauseReason = null;
      runAutoLoop();
    });
    hud.querySelector('#ap-btn-log').addEventListener('click', () => logCurrentApplication('Applied'));

    return hud;
  }

  function setHudStatus(message, variant = '') {
    const hud = ensureHud();
    hud.style.display = 'block';
    const box = hud.querySelector('#ap-hud-status');
    box.className = `ap-hud-status${variant ? ' ' + variant : ''}`;
    box.textContent = message;

    const resumeBtn = hud.querySelector('#ap-btn-resume');
    resumeBtn.style.display = state.paused ? 'block' : 'none';
  }

  async function loadSyncBundle() {
    const res = await sendBg('APPLYPILOT_GET_SYNC');
    if (!res.ok || !res.bundle) {
      throw new Error(res.error || 'Could not sync profile from ApplyPilot server.');
    }
    state.bundle = res.bundle;
    return res.bundle;
  }

  async function fillVisibleFields() {
    const bundle = await loadSyncBundle();
    const { profile, resume, settings } = bundle;
    const jobContext = window.ApplyPilotAdapters.extractJobContext();
    const fields = Array.from(document.querySelectorAll('input, textarea, select')).filter(isFieldVisible);

    let filledCount = 0;
    const unknownRequired = [];

    for (const el of fields) {
      el.classList.remove('ap-field-attention');

      // Skip already-filled non-file fields
      if (el.type !== 'file' && el.type !== 'checkbox' && el.type !== 'radio' && String(el.value || '').trim()) {
        continue;
      }

      const label = window.ApplyPilotMatcher.getFieldLabel(el);
      const meta = {
        type: (el.type || el.tagName).toLowerCase(),
        label,
        placeholder: el.placeholder || '',
        ariaLabel: el.getAttribute('aria-label') || '',
        name: el.name || '',
        id: el.id || '',
      };

      const match = window.ApplyPilotMatcher.classifyField(meta, profile);

      if (match.kind === 'resume' && el.type === 'file') {
        if (resume && window.ApplyPilotMatcher.attachResumeToFileInput(el, resume)) {
          el.classList.add('ap-field-filled');
          filledCount++;
        }
        continue;
      }

      let valueToSet = match.value;

      // If no local match, try optional AI endpoint for meaningful labeled fields
      if (!valueToSet && label && settings?.ai?.configured && (el.tagName === 'TEXTAREA' || el.type === 'text' || el.tagName === 'SELECT')) {
        const options =
          el.tagName === 'SELECT'
            ? Array.from(el.options)
                .map((o) => o.text.trim())
                .filter(Boolean)
            : [];

        const aiRes = await sendBg('APPLYPILOT_AI_ANSWER', {
          question: label,
          fieldType: el.tagName.toLowerCase(),
          options,
          jobContext,
        });
        if (aiRes.ok && aiRes.result?.answer) {
          valueToSet = aiRes.result.answer;
        }
      }

      if (valueToSet) {
        let applied = false;
        if (el.tagName === 'SELECT') {
          applied = window.ApplyPilotMatcher.setSelectValue(el, valueToSet);
        } else if (el.type !== 'checkbox' && el.type !== 'radio' && el.type !== 'file') {
          window.ApplyPilotMatcher.setNativeValue(el, valueToSet);
          applied = true;
        }
        if (applied) {
          el.classList.add('ap-field-filled');
          filledCount++;
        }
      } else if (el.required || el.getAttribute('aria-required') === 'true') {
        el.classList.add('ap-field-attention');
        unknownRequired.push({ el, label: label || el.name || 'Required field' });
      }
    }

    state.totalFilled += filledCount;
    return { filledCount, unknownRequired, settings };
  }

  async function logCurrentApplication(status = 'Applied') {
    const job = window.ApplyPilotAdapters.extractJobContext();
    const res = await sendBg('APPLYPILOT_LOG_APPLICATION', {
      company: job.company,
      role: job.title,
      platform: job.platform,
      url: job.url,
      status,
      filledFields: state.totalFilled,
    });
    if (res.ok) {
      state.loggedThisPage = true;
      setHudStatus(`Logged "${job.title}" (${status}) to dashboard.`, 'success');
    } else {
      setHudStatus(`Could not log application: ${res.error}`, 'paused');
    }
  }

  async function runFillStep({ autoAdvance = false } = {}) {
    try {
      setHudStatus('Checking page and filling fields...');

      const captcha = window.ApplyPilotCaptcha.detectCaptcha();
      if (captcha.detected) {
        state.paused = true;
        state.pauseReason = `CAPTCHA (${captcha.provider})`;
        setHudStatus(`Paused: ${captcha.provider} detected. Complete it manually, then click Resume.`, 'paused');
        return { status: 'paused_captcha' };
      }

      const { filledCount, unknownRequired, settings } = await fillVisibleFields();
      const autoCfg = settings?.automation || {};

      if (unknownRequired.length > 0 && autoCfg.pauseOnUnknownField !== false) {
        state.paused = true;
        state.pauseReason = 'unknown_field';
        unknownRequired[0].el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHudStatus(
          `Filled ${filledCount} field(s). Paused: needs input for "${unknownRequired[0].label}". Fill it and click Resume.`,
          'paused'
        );
        return { status: 'paused_unknown' };
      }

      if (!autoAdvance) {
        setHudStatus(`Filled ${filledCount} field(s) on this step.`, 'success');
        return { status: 'filled' };
      }

      const { nextButton, submitButton } = window.ApplyPilotAdapters.findActionButtons();

      if (nextButton) {
        setHudStatus(`Filled ${filledCount} field(s). Advancing to next step...`);
        await sleep(Number(autoCfg.stepDelayMs || 1200));
        nextButton.click();
        return { status: 'advanced' };
      }

      if (submitButton) {
        if (autoCfg.pauseBeforeFinalSubmit !== false) {
          state.paused = true;
          state.pauseReason = 'final_review';
          submitButton.scrollIntoView({ behavior: 'smooth', block: 'center' });
          setHudStatus(
            `All fields filled (${state.totalFilled} total). Paused for your final review before submitting.`,
            'success'
          );
          if (autoCfg.autoLogApplications && !state.loggedThisPage) {
            await logCurrentApplication('In Progress');
          }
          return { status: 'paused_review' };
        }
        setHudStatus('Submitting application...');
        await sleep(Number(autoCfg.stepDelayMs || 1200));
        submitButton.click();
        if (autoCfg.autoLogApplications && !state.loggedThisPage) {
          await logCurrentApplication('Applied');
        }
        return { status: 'submitted' };
      }

      setHudStatus(`Filled ${filledCount} field(s). No Next/Submit button found on this step.`, 'success');
      return { status: 'done' };
    } catch (err) {
      setHudStatus(`Error: ${err.message}`, 'paused');
      return { status: 'error' };
    }
  }

  async function runAutoLoop() {
    if (state.running) return;
    state.running = true;
    state.paused = false;

    try {
      for (let step = 0; step < 10; step++) {
        const result = await runFillStep({ autoAdvance: true });
        if (result.status !== 'advanced') {
          break;
        }
        await sleep(1100);
      }
    } finally {
      state.running = false;
    }
  }

  // Listen for commands from popup
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'APPLYPILOT_POPUP_FILL') {
      runFillStep({ autoAdvance: false }).then(sendResponse);
      return true;
    }
    if (msg.type === 'APPLYPILOT_POPUP_AUTO') {
      runAutoLoop().then(() => sendResponse({ ok: true }));
      return true;
    }
    if (msg.type === 'APPLYPILOT_POPUP_STATUS') {
      sendResponse({
        platform: window.ApplyPilotAdapters.detectPlatform(),
        totalFilled: state.totalFilled,
        paused: state.paused,
        pauseReason: state.pauseReason,
      });
      return true;
    }
  });

  // Show HUD automatically on supported job pages
  ensureHud();
})();
