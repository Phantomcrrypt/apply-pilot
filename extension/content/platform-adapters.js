/**
 * Platform adapters for Indeed, FlexJobs, Greenhouse, Lever, Ashby, Workday,
 * SmartRecruiters, Workable, iCIMS, and generic ATS portals.
 */
(function initPlatformAdapters(root) {
  function isVisible(el) {
    if (!el || el.disabled) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function detectPlatform(urlStr = window.location.href) {
    const url = urlStr.toLowerCase();
    if (url.includes('indeed.com')) return 'Indeed';
    if (url.includes('flexjobs.com')) return 'FlexJobs';
    if (url.includes('greenhouse.io')) return 'Greenhouse';
    if (url.includes('lever.co')) return 'Lever';
    if (url.includes('ashbyhq.com')) return 'Ashby';
    if (url.includes('myworkdayjobs.com')) return 'Workday';
    if (url.includes('smartrecruiters.com')) return 'SmartRecruiters';
    if (url.includes('workable.com')) return 'Workable';
    if (url.includes('icims.com')) return 'iCIMS';
    if (url.includes('localhost:3847/demo') || url.includes('127.0.0.1:3847/demo')) return 'Demo Portal';
    return 'Other';
  }

  function extractJobContext(doc = document) {
    const platform = detectPlatform(doc.location?.href || '');
    const titleSelectors = [
      '[data-testid="jobsearch-JobInfoHeader-title"]',
      '.ia-JobHeader-title',
      '.job-title',
      '.posting-headline h2',
      'h1',
    ];
    const companySelectors = [
      '[data-testid="inlineHeader-companyName"]',
      '.ia-JobHeader-companyName',
      '.company-name',
      '.posting-categories .location',
    ];

    let title = '';
    for (const sel of titleSelectors) {
      const el = doc.querySelector(sel);
      if (el && el.textContent.trim()) {
        title = el.textContent.trim().slice(0, 120);
        break;
      }
    }

    let company = '';
    for (const sel of companySelectors) {
      const el = doc.querySelector(sel);
      if (el && el.textContent.trim()) {
        company = el.textContent.trim().slice(0, 100);
        break;
      }
    }

    if (!title && doc.title) {
      title = doc.title.split(/[|\-—]/)[0].trim();
    }
    if (!company && doc.title) {
      const match = doc.title.match(/\bat\s+([^|\-—]+)/i);
      if (match) company = match[1].trim();
    }

    const descEl =
      doc.querySelector('#jobDescriptionText, .job-description, .posting-page, main') || doc.body;
    const description = descEl ? descEl.innerText.slice(0, 1500) : '';

    return {
      platform,
      title: title || 'Job Application',
      company: company || platform,
      url: doc.location?.href || '',
      description,
    };
  }

  function findActionButtons(doc = document) {
    const candidates = Array.from(
      doc.querySelectorAll('button, input[type="submit"], a[role="button"], [data-testid*="continue"], [data-testid*="submit"]')
    ).filter((el) => !el.closest('#applypilot-hud') && isVisible(el));

    const nextPatterns = [
      /^continue$/i,
      /^next$/i,
      /^save\s*(&|and)\s*continue$/i,
      /^continue\s+to\s+/i,
      /^review(\s+your)?\s+application$/i,
      /^proceed$/i,
    ];

    const submitPatterns = [
      /^submit(\s+your)?\s+application$/i,
      /^submit$/i,
      /^apply\s+now$/i,
      /^send\s+application$/i,
      /^complete\s+application$/i,
    ];

    let nextButton = null;
    let submitButton = null;

    for (const el of candidates) {
      const label = (el.innerText || el.value || el.getAttribute('aria-label') || '').trim();
      if (!label || label.length > 45) continue;

      if (!nextButton && nextPatterns.some((re) => re.test(label))) {
        nextButton = el;
      }
      if (!submitButton && submitPatterns.some((re) => re.test(label))) {
        submitButton = el;
      }
    }

    return { nextButton, submitButton };
  }

  root.ApplyPilotAdapters = {
    detectPlatform,
    extractJobContext,
    findActionButtons,
  };
})(typeof window !== 'undefined' ? window : globalThis);
