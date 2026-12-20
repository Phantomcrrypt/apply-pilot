/**
 * Detects visible CAPTCHA / anti-bot challenges so ApplyPilot can
 * immediately pause and hand control to the human user.
 * Never attempts to click, solve, or bypass any challenge.
 */
(function initCaptchaDetector(root) {
  function isVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function detectCaptcha(doc = document) {
    const checks = [
      { provider: 'reCAPTCHA', selector: '.g-recaptcha, iframe[src*="recaptcha"], iframe[title*="reCAPTCHA"]' },
      { provider: 'hCaptcha', selector: '.h-captcha, iframe[src*="hcaptcha"]' },
      { provider: 'Cloudflare Turnstile', selector: '.cf-turnstile, iframe[src*="challenges.cloudflare.com"]' },
      { provider: 'FunCaptcha / Arkose', selector: 'iframe[src*="arkoselabs"], iframe[src*="funcaptcha"]' },
    ];

    for (const check of checks) {
      const nodes = doc.querySelectorAll(check.selector);
      for (const node of nodes) {
        if (isVisible(node)) {
          return { detected: true, provider: check.provider, element: node };
        }
      }
    }

    return { detected: false, provider: null, element: null };
  }

  root.ApplyPilotCaptcha = { detectCaptcha };
})(typeof window !== 'undefined' ? window : globalThis);
