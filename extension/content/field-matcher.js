/**
 * Heuristic field matcher & React/Vue-safe DOM filler.
 * Works both in browser content scripts and Node.js unit tests.
 */
(function initFieldMatcher(root) {
  function normalize(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function classifyField(meta, profile) {
    const text = normalize(
      [meta.label, meta.placeholder, meta.ariaLabel, meta.name, meta.id].filter(Boolean).join(' ')
    );
    const p = profile?.personal || {};
    const links = profile?.links || {};
    const prof = profile?.professional || {};
    const auth = profile?.authorization || {};
    const fullName = `${p.firstName || ''} ${p.lastName || ''}`.trim();

    if (meta.type === 'file') {
      if (/\b(resume|cv|curriculum)\b/.test(text) || !/\b(cover|photo|avatar)\b/.test(text)) {
        return { kind: 'resume', value: null, confidence: 0.95 };
      }
      return { kind: 'unknown', value: null, confidence: 0 };
    }

    const rules = [
      { re: /\b(first\s*name|given\s*name|fname)\b/, value: p.firstName },
      { re: /\b(last\s*name|family\s*name|surname|lname)\b/, value: p.lastName },
      { re: /\b(full\s*name|your\s*name|legal\s*name)\b/, value: fullName },
      { re: /\b(e\s*mail|email\s*address)\b/, value: p.email },
      { re: /\b(phone|mobile|telephone|cell)\b/, value: p.phone },
      { re: /\b(linkedin)\b/, value: links.linkedin },
      { re: /\b(github|git\s*hub)\b/, value: links.github },
      { re: /\b(portfolio|personal\s*website|website|blog)\b/, value: links.portfolio },
      { re: /\b(city|town)\b/, value: p.city },
      { re: /\b(state|province|region)\b/, value: p.state },
      { re: /\b(zip|postal\s*code|postcode)\b/, value: p.postalCode },
      { re: /\b(country)\b/, value: p.country },
      { re: /\b(location|address)\b/, value: p.location || [p.city, p.state, p.country].filter(Boolean).join(', ') },
      { re: /\b(current\s*company|most\s*recent\s*company|employer)\b/, value: prof.currentCompany },
      { re: /\b(current\s*title|job\s*title|headline)\b/, value: prof.currentTitle },
      { re: /\b(years\s*of\s*experience|how\s*many\s*years|total\s*experience)\b/, value: prof.yearsOfExperience },
      { re: /\b(salary|compensation|desired\s*pay|expected\s*pay|hourly\s*rate)\b/, value: prof.desiredSalary },
      { re: /\b(notice\s*period|start\s*date|when\s*can\s*you\s*start|availability)\b/, value: prof.noticePeriod },
      { re: /\b(sponsor|sponsorship|visa)\b/, value: auth.requiresSponsorship },
      { re: /\b(authorized|eligible|legally|work\s*permit|right\s*to\s*work)\b/, value: auth.authorizedToWork },
      { re: /\b(relocate|relocation)\b/, value: auth.willingToRelocate },
      { re: /\b(remote|hybrid|on\s*site|work\s*arrangement)\b/, value: auth.remotePreference },
    ];

    for (const rule of rules) {
      if (rule.re.test(text) && rule.value) {
        return { kind: 'profile', value: String(rule.value), confidence: 0.92 };
      }
    }

    // Check Q&A Bank
    for (const entry of profile?.qaBank || []) {
      if (!entry.answer || !entry.answer.trim()) continue;
      const entryQ = normalize(entry.question);
      const keywords = (entry.keywords || []).map(normalize).filter(Boolean);
      if (
        (entryQ && (text.includes(entryQ) || entryQ.includes(text))) ||
        keywords.some((kw) => kw.length >= 4 && text.includes(kw))
      ) {
        return { kind: 'qa_bank', value: entry.answer.trim(), confidence: 0.9 };
      }
    }

    // Fallback for explicit email/tel types
    if (meta.type === 'email' && p.email) {
      return { kind: 'profile', value: p.email, confidence: 0.95 };
    }
    if (meta.type === 'tel' && p.phone) {
      return { kind: 'profile', value: p.phone, confidence: 0.95 };
    }

    return { kind: 'unknown', value: null, confidence: 0 };
  }

  function getFieldLabel(el, doc = document) {
    if (el.id) {
      const explicit = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (explicit && explicit.textContent.trim()) return explicit.textContent.trim();
    }
    const parentLabel = el.closest('label');
    if (parentLabel && parentLabel.textContent.trim()) return parentLabel.textContent.trim();

    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const lbl = doc.getElementById(labelledBy);
      if (lbl && lbl.textContent.trim()) return lbl.textContent.trim();
    }

    const wrapper = el.closest('.field, .form-group, [class*="field"], [class*="question"]');
    if (wrapper) {
      const lbl = wrapper.querySelector('label, legend, [class*="label"]');
      if (lbl && lbl.textContent.trim()) return lbl.textContent.trim();
    }
    return '';
  }

  function setNativeValue(el, value) {
    const tag = el.tagName.toLowerCase();
    const proto =
      tag === 'textarea'
        ? window.HTMLTextAreaElement.prototype
        : tag === 'select'
          ? window.HTMLSelectElement.prototype
          : window.HTMLInputElement.prototype;

    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && descriptor.set) {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }

    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  function setSelectValue(selectEl, targetValue) {
    const targetNorm = normalize(targetValue);
    const options = Array.from(selectEl.options);
    const match =
      options.find((o) => normalize(o.text) === targetNorm || normalize(o.value) === targetNorm) ||
      options.find(
        (o) =>
          o.value &&
          (normalize(o.text).includes(targetNorm) || targetNorm.includes(normalize(o.text)))
      );

    if (!match) return false;
    setNativeValue(selectEl, match.value);
    return true;
  }

  function attachResumeToFileInput(fileInput, resume) {
    if (!resume || !resume.base64 || !resume.filename) return false;
    try {
      const binary = atob(resume.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const file = new File([bytes], resume.filename, {
        type: resume.mimeType || 'application/pdf',
      });
      const dt = new DataTransfer();
      dt.items.add(file);
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    } catch {
      return false;
    }
  }

  const exported = {
    normalize,
    classifyField,
    getFieldLabel,
    setNativeValue,
    setSelectValue,
    attachResumeToFileInput,
  };

  root.ApplyPilotMatcher = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
