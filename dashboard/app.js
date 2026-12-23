const state = {
  profile: null,
  resume: null,
  settings: null,
  applications: [],
};

function $(id) {
  return document.getElementById(id);
}

function toast(message, isError = false) {
  const el = document.createElement('div');
  el.className = `toast${isError ? ' error' : ''}`;
  el.textContent = message;
  $('toasts').appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

// Navigation
document.querySelectorAll('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const view = btn.dataset.view;
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
  });
});

// Applications View
function renderApplications() {
  const query = ($('filter-search').value || '').toLowerCase();
  const statusFilter = $('filter-status').value;

  const apps = state.applications || [];
  $('stat-total').textContent = apps.length;
  $('stat-applied').textContent = apps.filter((a) => a.status === 'Applied').length;
  $('stat-interview').textContent = apps.filter((a) => a.status === 'Interview').length;
  $('stat-paused').textContent = apps.filter((a) => a.status === 'Paused' || a.status === 'In Progress').length;

  const filtered = apps.filter((a) => {
    const matchesSearch =
      !query ||
      (a.company || '').toLowerCase().includes(query) ||
      (a.role || '').toLowerCase().includes(query);
    const matchesStatus = !statusFilter || a.status === statusFilter;
    return matchesSearch && matchesStatus;
  });

  const tbody = $('applications-tbody');
  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-state">No matching applications yet. Run the extension on a job form or click "+ Log Application".</td></tr>';
    return;
  }

  tbody.innerHTML = filtered
    .map((app) => {
      const dateStr = app.createdAt ? new Date(app.createdAt).toLocaleDateString() : '—';
      const statuses = ['Applied', 'In Progress', 'Paused', 'Interview', 'Offer', 'Rejected'];
      const optionsHtml = statuses
        .map((s) => `<option value="${s}" ${app.status === s ? 'selected' : ''}>${s}</option>`)
        .join('');
      const linkHtml = app.url
        ? `<a href="${escapeHtml(app.url)}" target="_blank" rel="noopener" style="color: var(--accent); text-decoration: none; font-weight: 600;">${escapeHtml(app.role)}</a>`
        : `<strong>${escapeHtml(app.role)}</strong>`;

      return `
        <tr>
          <td>
            <div>${linkHtml}</div>
            <div style="font-size: 12px; color: var(--ink-muted);">${escapeHtml(app.company)}</div>
          </td>
          <td><span class="badge badge-platform">${escapeHtml(app.platform)}</span></td>
          <td>
            <select class="status-select" data-app-status="${escapeHtml(app.id)}">
              ${optionsHtml}
            </select>
          </td>
          <td class="mono">${app.filledFields || 0}</td>
          <td style="color: var(--ink-muted); font-size: 12.5px;">${dateStr}</td>
          <td style="text-align: right;">
            <button class="btn btn-danger btn-sm" data-app-delete="${escapeHtml(app.id)}">Delete</button>
          </td>
        </tr>
      `;
    })
    .join('');

  tbody.querySelectorAll('[data-app-status]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      try {
        await api(`/api/applications/${sel.dataset.appStatus}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: sel.value }),
        });
        await loadApplications();
        toast('Application status updated');
      } catch (err) {
        toast(err.message, true);
      }
    });
  });

  tbody.querySelectorAll('[data-app-delete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api(`/api/applications/${btn.dataset.appDelete}`, { method: 'DELETE' });
        await loadApplications();
        toast('Application removed');
      } catch (err) {
        toast(err.message, true);
      }
    });
  });
}

async function loadApplications() {
  const data = await api('/api/applications');
  state.applications = data.applications || [];
  renderApplications();
}

// Profile View
function renderProfile() {
  const p = state.profile;
  if (!p) return;

  $('p-firstName').value = p.personal.firstName || '';
  $('p-lastName').value = p.personal.lastName || '';
  $('p-email').value = p.personal.email || '';
  $('p-phone').value = p.personal.phone || '';
  $('p-city').value = p.personal.city || '';
  $('p-state').value = p.personal.state || '';
  $('p-postalCode').value = p.personal.postalCode || '';
  $('p-country').value = p.personal.country || '';
  $('p-location').value = p.personal.location || '';

  $('p-linkedin').value = p.links.linkedin || '';
  $('p-github').value = p.links.github || '';
  $('p-portfolio').value = p.links.portfolio || '';

  $('p-currentTitle').value = p.professional.currentTitle || '';
  $('p-currentCompany').value = p.professional.currentCompany || '';
  $('p-yearsOfExperience').value = p.professional.yearsOfExperience || '';
  $('p-desiredSalary').value = p.professional.desiredSalary || '';
  $('p-noticePeriod').value = p.professional.noticePeriod || '';
  $('p-skills').value = (p.professional.skills || []).join(', ');
  $('p-summary').value = p.professional.summary || '';

  $('p-authorizedToWork').value = p.authorization.authorizedToWork || 'Yes';
  $('p-requiresSponsorship').value = p.authorization.requiresSponsorship || 'No';
  $('p-willingToRelocate').value = p.authorization.willingToRelocate || 'Yes';
  $('p-remotePreference').value = p.authorization.remotePreference || 'Remote';

  renderExperienceList();
  renderQaList();
}

function renderExperienceList() {
  const list = $('experience-list');
  const items = state.profile.experience || [];
  if (items.length === 0) {
    list.innerHTML = '<div class="empty-state" style="padding: 16px;">No work history added yet.</div>';
    return;
  }
  list.innerHTML = items
    .map(
      (exp, idx) => `
      <div class="sub-item" data-exp-idx="${idx}">
        <div class="sub-item-head">
          <span class="sub-item-title">Role #${idx + 1}</span>
          <button class="btn btn-danger btn-sm" data-remove-exp="${idx}">Remove</button>
        </div>
        <div class="form-grid">
          <div class="field"><label>Job Title</label><input type="text" data-exp-field="title" value="${escapeAttr(exp.title || '')}" /></div>
          <div class="field"><label>Company</label><input type="text" data-exp-field="company" value="${escapeAttr(exp.company || '')}" /></div>
          <div class="field"><label>Dates</label><input type="text" data-exp-field="dates" placeholder="2022 - Present" value="${escapeAttr(exp.dates || '')}" /></div>
          <div class="field"><label>Location</label><input type="text" data-exp-field="location" value="${escapeAttr(exp.location || '')}" /></div>
          <div class="field full"><label>Highlights</label><textarea data-exp-field="highlights">${escapeHtml(exp.highlights || '')}</textarea></div>
        </div>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('[data-remove-exp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncSubListsFromDom();
      state.profile.experience.splice(Number(btn.dataset.removeExp), 1);
      renderExperienceList();
    });
  });
}

function renderQaList() {
  const list = $('qa-list');
  const items = state.profile.qaBank || [];
  if (items.length === 0) {
    list.innerHTML = '<div class="empty-state" style="padding: 16px;">No saved Q&amp;A templates yet.</div>';
    return;
  }
  list.innerHTML = items
    .map(
      (qa, idx) => `
      <div class="sub-item" data-qa-idx="${idx}">
        <div class="sub-item-head">
          <span class="sub-item-title">Q&amp;A Template #${idx + 1}</span>
          <button class="btn btn-danger btn-sm" data-remove-qa="${idx}">Remove</button>
        </div>
        <div class="form-grid">
          <div class="field"><label>Question</label><input type="text" data-qa-field="question" value="${escapeAttr(qa.question || '')}" /></div>
          <div class="field"><label>Match Keywords (comma-separated)</label><input type="text" data-qa-field="keywords" value="${escapeAttr((qa.keywords || []).join(', '))}" /></div>
          <div class="field full"><label>Default Answer</label><textarea data-qa-field="answer">${escapeHtml(qa.answer || '')}</textarea></div>
        </div>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('[data-remove-qa]').forEach((btn) => {
    btn.addEventListener('click', () => {
      syncSubListsFromDom();
      state.profile.qaBank.splice(Number(btn.dataset.removeQa), 1);
      renderQaList();
    });
  });
}

function syncSubListsFromDom() {
  const expEls = document.querySelectorAll('[data-exp-idx]');
  state.profile.experience = Array.from(expEls).map((el) => ({
    title: el.querySelector('[data-exp-field="title"]').value.trim(),
    company: el.querySelector('[data-exp-field="company"]').value.trim(),
    dates: el.querySelector('[data-exp-field="dates"]').value.trim(),
    location: el.querySelector('[data-exp-field="location"]').value.trim(),
    highlights: el.querySelector('[data-exp-field="highlights"]').value.trim(),
  }));

  const qaEls = document.querySelectorAll('[data-qa-idx]');
  state.profile.qaBank = Array.from(qaEls).map((el, i) => ({
    id: state.profile.qaBank[i]?.id || `qa-${Date.now()}-${i}`,
    question: el.querySelector('[data-qa-field="question"]').value.trim(),
    keywords: el
      .querySelector('[data-qa-field="keywords"]')
      .value.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    answer: el.querySelector('[data-qa-field="answer"]').value.trim(),
  }));
}

async function saveProfile() {
  syncSubListsFromDom();
  const payload = {
    personal: {
      firstName: $('p-firstName').value.trim(),
      lastName: $('p-lastName').value.trim(),
      email: $('p-email').value.trim(),
      phone: $('p-phone').value.trim(),
      city: $('p-city').value.trim(),
      state: $('p-state').value.trim(),
      postalCode: $('p-postalCode').value.trim(),
      country: $('p-country').value.trim(),
      location: $('p-location').value.trim(),
    },
    links: {
      linkedin: $('p-linkedin').value.trim(),
      github: $('p-github').value.trim(),
      portfolio: $('p-portfolio').value.trim(),
    },
    professional: {
      currentTitle: $('p-currentTitle').value.trim(),
      currentCompany: $('p-currentCompany').value.trim(),
      yearsOfExperience: $('p-yearsOfExperience').value.trim(),
      desiredSalary: $('p-desiredSalary').value.trim(),
      noticePeriod: $('p-noticePeriod').value.trim(),
      skills: $('p-skills')
        .value.split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      summary: $('p-summary').value.trim(),
    },
    authorization: {
      authorizedToWork: $('p-authorizedToWork').value,
      requiresSponsorship: $('p-requiresSponsorship').value,
      willingToRelocate: $('p-willingToRelocate').value,
      remotePreference: $('p-remotePreference').value,
    },
    experience: state.profile.experience,
    qaBank: state.profile.qaBank,
  };

  state.profile = await api('/api/profile', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  toast('Profile saved and ready for extension sync');
}

function switchView(view) {
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
}

// Resume View
function renderResume() {
  const container = $('resume-status');
  if (!state.resume) {
    container.innerHTML = '';
    $('resume-parse-result').innerHTML = '';
    return;
  }
  const kb = Math.max(1, Math.round((state.resume.size || 0) / 1024));
  container.innerHTML = `
    <div class="resume-pill">
      <div>
        <strong>${escapeHtml(state.resume.filename)}</strong>
        <div class="card-subtitle">${kb} KB &middot; Uploaded ${new Date(state.resume.uploadedAt).toLocaleString()}</div>
      </div>
      <div class="actions-row">
        <button class="btn btn-primary btn-sm" id="btn-parse-resume">Parse &amp; Auto-Fill Profile</button>
        <button class="btn btn-danger btn-sm" id="btn-delete-resume">Remove</button>
      </div>
    </div>
  `;
  $('btn-parse-resume').addEventListener('click', (e) => parseStoredResume(e.currentTarget));
  $('btn-delete-resume').addEventListener('click', async () => {
    try {
      await api('/api/resume', { method: 'DELETE' });
      state.resume = null;
      renderResume();
      toast('Resume removed');
    } catch (err) {
      toast(err.message, true);
    }
  });
}

async function parseStoredResume(buttonEl) {
  if (!state.resume) {
    toast('Upload a resume on the Resume File tab first', true);
    switchView('resume');
    return;
  }
  const prevText = buttonEl ? buttonEl.textContent : '';
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = 'Parsing resume...';
  }
  try {
    const data = await api('/api/resume/parse', {
      method: 'POST',
      body: JSON.stringify({ applyToProfile: true }),
    });
    if (data.profile) {
      state.profile = data.profile;
      renderProfile();
    }
    const p = data.parsed || {};
    const fullName = `${p.personal?.firstName || ''} ${p.personal?.lastName || ''}`.trim() || 'Not detected';
    const sourceLabel =
      data.source === 'gemini' ? 'Gemini AI' : data.source === 'openai' ? 'OpenAI' : 'Local Parser';
    const skillsCount = (p.professional?.skills || []).length;
    const expCount = (p.experience || []).length;
    const warningsHtml =
      Array.isArray(data.warnings) && data.warnings.length > 0
        ? `<div style="margin-top: 8px; color: var(--warning); font-size: 12px;">${data.warnings.map(escapeHtml).join(' ')}</div>`
        : '';

    $('resume-parse-result').innerHTML = `
      <div class="sub-item" style="margin-top: 14px;">
        <div class="sub-item-head">
          <span class="sub-item-title">Profile Auto-Filled via ${sourceLabel}</span>
          <button class="btn btn-secondary btn-sm" id="btn-go-profile">Review Profile &rarr;</button>
        </div>
        <div style="font-size: 12.5px; color: var(--ink-muted); line-height: 1.7;">
          <strong>Name:</strong> ${escapeHtml(fullName)} &middot;
          <strong>Email:</strong> ${escapeHtml(p.personal?.email || '—')} &middot;
          <strong>Title:</strong> ${escapeHtml(p.professional?.currentTitle || '—')}<br />
          <strong>Extracted:</strong> ${skillsCount} skill(s), ${expCount} work role(s)
        </div>
        ${warningsHtml}
      </div>
    `;
    $('btn-go-profile').addEventListener('click', () => switchView('profile'));
    toast(`Profile auto-filled from resume (${sourceLabel})`);
  } catch (err) {
    toast(err.message, true);
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = prevText;
    }
  }
}

async function handleResumeFile(file) {
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) {
    toast('Resume file must be under 10 MB', true);
    return;
  }
  const reader = new FileReader();
  reader.onload = async () => {
    const base64 = String(reader.result).split(',')[1];
    try {
      const data = await api('/api/resume', {
        method: 'POST',
        body: JSON.stringify({
          filename: file.name,
          mimeType: file.type || 'application/pdf',
          size: file.size,
          base64,
        }),
      });
      state.resume = data.resume;
      renderResume();
      toast(`Uploaded ${file.name} — click "Parse & Auto-Fill Profile"`);
    } catch (err) {
      toast(err.message, true);
    }
  };
  reader.readAsDataURL(file);
}

// Settings View
function renderSettings() {
  const s = state.settings;
  if (!s) return;
  $('s-autoAdvance').checked = Boolean(s.automation.autoAdvance);
  $('s-pauseBeforeFinalSubmit').checked = Boolean(s.automation.pauseBeforeFinalSubmit);
  $('s-pauseOnUnknownField').checked = Boolean(s.automation.pauseOnUnknownField);
  $('s-pauseOnCaptcha').checked = Boolean(s.automation.pauseOnCaptcha);
  $('s-autoLogApplications').checked = Boolean(s.automation.autoLogApplications);
  $('s-stepDelayMs').value = s.automation.stepDelayMs ?? 1200;

  $('s-ai-provider').value = s.ai.provider || 'none';
  $('s-ai-model').value = s.ai.model || 'gemini-3.5-flash-lite';
  $('s-ai-apiKey').value = s.ai.apiKey || '';
  $('s-ai-tone').value = s.ai.tone || '';
  $('s-ai-maxWords').value = s.ai.maxWords ?? 120;
}

async function saveSettings() {
  const payload = {
    automation: {
      autoAdvance: $('s-autoAdvance').checked,
      pauseBeforeFinalSubmit: $('s-pauseBeforeFinalSubmit').checked,
      pauseOnUnknownField: $('s-pauseOnUnknownField').checked,
      pauseOnCaptcha: $('s-pauseOnCaptcha').checked,
      autoLogApplications: $('s-autoLogApplications').checked,
      stepDelayMs: Number($('s-stepDelayMs').value || 1200),
    },
    ai: {
      provider: $('s-ai-provider').value,
      model: $('s-ai-model').value.trim(),
      apiKey: $('s-ai-apiKey').value.trim(),
      tone: $('s-ai-tone').value.trim(),
      maxWords: Number($('s-ai-maxWords').value || 120),
    },
  };
  state.settings = await api('/api/settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  toast('Automation & AI settings saved');
}

// Helpers
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/"/g, '&quot;');
}

// Event Wiring
$('filter-search').addEventListener('input', renderApplications);
$('filter-status').addEventListener('change', renderApplications);
$('btn-refresh-apps').addEventListener('click', () => loadApplications().then(() => toast('Refreshed')));

$('btn-new-app').addEventListener('click', () => $('app-modal').classList.add('open'));
$('btn-close-modal').addEventListener('click', () => $('app-modal').classList.remove('open'));
$('btn-cancel-modal').addEventListener('click', () => $('app-modal').classList.remove('open'));
$('btn-save-modal').addEventListener('click', async () => {
  try {
    await api('/api/applications', {
      method: 'POST',
      body: JSON.stringify({
        company: $('m-company').value,
        role: $('m-role').value,
        platform: $('m-platform').value,
        status: $('m-status').value,
        url: $('m-url').value,
        notes: $('m-notes').value,
      }),
    });
    $('app-modal').classList.remove('open');
    $('m-company').value = '';
    $('m-role').value = '';
    $('m-url').value = '';
    $('m-notes').value = '';
    await loadApplications();
    toast('Application logged');
  } catch (err) {
    toast(err.message, true);
  }
});

$('btn-add-exp').addEventListener('click', () => {
  syncSubListsFromDom();
  state.profile.experience.push({ title: '', company: '', dates: '', location: '', highlights: '' });
  renderExperienceList();
});

$('btn-add-qa').addEventListener('click', () => {
  syncSubListsFromDom();
  state.profile.qaBank.push({ id: `qa-${Date.now()}`, question: '', keywords: [], answer: '' });
  renderQaList();
});

$('btn-parse-from-resume').addEventListener('click', (e) => parseStoredResume(e.currentTarget));
$('btn-save-profile').addEventListener('click', () => saveProfile().catch((e) => toast(e.message, true)));
$('btn-save-settings').addEventListener('click', () => saveSettings().catch((e) => toast(e.message, true)));

$('btn-fill-sample').addEventListener('click', () => {
  state.profile = {
    ...state.profile,
    personal: {
      firstName: 'Jordan',
      lastName: 'Taylor',
      email: 'jordan.taylor@example.com',
      phone: '+1 (555) 234-5678',
      city: 'Austin',
      state: 'TX',
      postalCode: '78701',
      country: 'United States',
      location: 'Austin, TX (Remote)',
    },
    links: {
      linkedin: 'https://linkedin.com/in/jordantaylor-dev',
      github: 'https://github.com/jordantaylor',
      portfolio: 'https://jordantaylor.dev',
    },
    professional: {
      currentTitle: 'Senior Full-Stack Engineer',
      currentCompany: 'Northstar Labs',
      yearsOfExperience: '6',
      desiredSalary: '$135,000',
      noticePeriod: '2 weeks',
      skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'Python', 'AWS'],
      summary:
        'Full-stack engineer with 6 years of experience shipping scalable web apps, design systems, and developer tools for remote-first teams.',
    },
    authorization: {
      authorizedToWork: 'Yes',
      requiresSponsorship: 'No',
      willingToRelocate: 'Yes',
      remotePreference: 'Remote',
    },
    experience: [
      {
        title: 'Senior Full-Stack Engineer',
        company: 'Northstar Labs',
        dates: '2023 - Present',
        location: 'Remote',
        highlights: 'Led migration to TypeScript and cut API p95 latency by 42%.',
      },
    ],
    qaBank: [
      {
        id: 'qa-why-looking',
        question: 'Why are you looking for a new role?',
        keywords: ['why are you looking', 'reason for leaving', 'looking for a new'],
        answer: 'I am looking for a remote engineering role where I can own high-impact user-facing products and collaborate closely with product and design.',
      },
      {
        id: 'qa-about-yourself',
        question: 'Tell us about yourself',
        keywords: ['tell us about yourself', 'cover letter', 'why are you interested'],
        answer: 'I am a full-stack engineer with 6 years of experience building fast, reliable web applications in TypeScript, React, and Node.js.',
      },
    ],
  };
  renderProfile();
  toast('Sample profile loaded — click Save Profile to persist');
});

// Resume dropzone
const dz = $('resume-dropzone');
dz.addEventListener('click', () => $('resume-input').click());
dz.addEventListener('dragover', (e) => {
  e.preventDefault();
  dz.classList.add('dragover');
});
dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
dz.addEventListener('drop', (e) => {
  e.preventDefault();
  dz.classList.remove('dragover');
  handleResumeFile(e.dataTransfer.files[0]);
});
$('resume-input').addEventListener('change', (e) => handleResumeFile(e.target.files[0]));

// AI Provider default model helper
$('s-ai-provider').addEventListener('change', (e) => {
  const modelInput = $('s-ai-model');
  if (e.target.value === 'gemini' && (!modelInput.value || modelInput.value.startsWith('gpt-'))) {
    modelInput.value = 'gemini-3.5-flash-lite';
  } else if (e.target.value === 'openai' && (!modelInput.value || modelInput.value.startsWith('gemini'))) {
    modelInput.value = 'gpt-4o-mini';
  }
});

// Test AI playground
$('btn-test-ai').addEventListener('click', async () => {
  const out = $('test-ai-output');
  out.style.display = 'block';
  out.textContent = 'Generating answer...';
  try {
    const res = await api('/api/ai/answer', {
      method: 'POST',
      body: JSON.stringify({
        question: $('test-question').value,
        fieldType: 'textarea',
        jobContext: {
          company: $('test-company').value,
          title: $('test-role').value,
        },
      }),
    });
    if (res.answer) {
      out.textContent = `[Source: ${res.source} | Confidence: ${Math.round(res.confidence * 100)}%]\n\n${res.answer}`;
    } else {
      out.textContent = `No answer generated (${res.reason || 'configure AI provider or add a Q&A template'}).`;
    }
  } catch (err) {
    out.textContent = `Error: ${err.message}`;
  }
});

// Bootstrap
async function init() {
  try {
    const [profile, resumeRes, settings, appsRes] = await Promise.all([
      api('/api/profile'),
      api('/api/resume'),
      api('/api/settings'),
      api('/api/applications'),
    ]);
    state.profile = profile;
    state.resume = resumeRes.resume;
    state.settings = settings;
    state.applications = appsRes.applications || [];

    renderProfile();
    renderResume();
    renderSettings();
    renderApplications();
  } catch (err) {
    $('server-dot').classList.add('offline');
    $('server-status-label').textContent = 'Local API Offline';
    toast('Failed to connect to ApplyPilot server', true);
  }
}

init();
