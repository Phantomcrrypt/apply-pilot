# ApplyPilot — Job Application Autofill & Semi-Auto Apply

ApplyPilot is a **Web Dashboard + Chrome Extension (Manifest V3)** combo for autofilling job applications, auto-advancing through multi-step forms, and tracking applications across **Indeed, FlexJobs, Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, and iCIMS**.

## Features

- **Web Dashboard (`http://127.0.0.1:3847`)**
  - Manage your applicant profile, links, work history, work authorization, and reusable Q&A bank.
  - Upload your PDF/DOCX resume once for automatic attachment on application forms.
  - Track every job application with status updates (`Applied`, `In Progress`, `Paused`, `Interview`, `Offer`, `Rejected`).
  - Configure optional **Google Gemini** or **OpenAI** API keys for answering custom open-ended questions.
  - Built-in 3-step **Demo Application Portal** (`/demo.html`) to test autofill, auto-advance, and CAPTCHA pause locally.
- **Chrome Extension (`extension/`)**
  - Runs directly inside your logged-in browser session (no credential sharing or headless login issues).
  - Heuristic field matching + React/Vue/Angular-safe input events + automatic resume attachment.
  - **Multi-step Auto-Advance**: clicks *Continue / Next / Review* automatically between steps.
  - **Built-in Safety Pauses**: immediately pauses and alerts you whenever a CAPTCHA/Turnstile check, an unknown required field, or the final Submit step (configurable) is reached.

## Quick Start

1. **Start the local server & dashboard:**
   ```bash
   cd /home/antigravity/apply-pilot
   npm start
   ```
   Open `http://127.0.0.1:3847` in Chrome.

2. **Load the Chrome extension:**
   - Go to `chrome://extensions`
   - Enable **Developer mode**
   - Click **Load unpacked** and select the `extension/` folder.

3. **Set up your profile & test:**
   - Fill out your profile (or click **Load Sample Profile** -> **Save Profile**) and upload your resume.
   - Open `http://127.0.0.1:3847/demo.html` and click **Auto-Apply** in the floating ApplyPilot HUD.

## Run Tests

```bash
npm test
```
