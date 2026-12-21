import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');

const DEFAULT_PROFILE = {
  personal: {
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    location: '',
    city: '',
    state: '',
    postalCode: '',
    country: '',
  },
  links: {
    linkedin: '',
    github: '',
    portfolio: '',
    other: '',
  },
  professional: {
    currentTitle: '',
    currentCompany: '',
    yearsOfExperience: '',
    desiredSalary: '',
    noticePeriod: '2 weeks',
    summary: '',
    skills: [],
  },
  authorization: {
    authorizedToWork: 'Yes',
    requiresSponsorship: 'No',
    willingToRelocate: 'Yes',
    remotePreference: 'Remote',
  },
  eeo: {
    gender: 'Decline to self-identify',
    ethnicity: 'Decline to self-identify',
    veteranStatus: 'Decline to self-identify',
    disabilityStatus: 'Decline to self-identify',
  },
  experience: [],
  education: [],
  qaBank: [
    {
      id: 'qa-why-looking',
      question: 'Why are you looking for a new role?',
      keywords: ['why are you looking', 'reason for leaving', 'looking for a new'],
      answer: '',
    },
    {
      id: 'qa-about-yourself',
      question: 'Tell us about yourself / Cover note',
      keywords: ['tell us about yourself', 'cover letter', 'additional information', 'why should we hire'],
      answer: '',
    },
    {
      id: 'qa-start-date',
      question: 'When can you start?',
      keywords: ['start date', 'when can you start', 'earliest start', 'availability'],
      answer: 'Within 2 weeks of offer acceptance',
    },
  ],
  updatedAt: null,
};

const DEFAULT_SETTINGS = {
  automation: {
    autoAdvance: true,
    stepDelayMs: 1200,
    pauseBeforeFinalSubmit: true,
    pauseOnUnknownField: true,
    pauseOnCaptcha: true,
    autoLogApplications: true,
  },
  ai: {
    provider: 'none', // 'none' | 'gemini' | 'openai'
    apiKey: '',
    model: 'gemini-3.5-flash-lite',
    tone: 'concise, professional, and specific to my experience',
    maxWords: 120,
  },
  updatedAt: null,
};

const DEFAULT_DB = {
  profile: DEFAULT_PROFILE,
  resume: null, // { filename, mimeType, size, base64, uploadedAt }
  settings: DEFAULT_SETTINGS,
  applications: [],
};

export class Store {
  constructor(dataDir = DATA_DIR) {
    this.dataDir = dataDir;
    this.dbPath = path.join(this.dataDir, 'db.json');
    this.writeQueue = Promise.resolve();
  }

  async ensureInitialized() {
    await fs.mkdir(this.dataDir, { recursive: true });
    try {
      await fs.access(this.dbPath);
    } catch {
      await fs.writeFile(this.dbPath, JSON.stringify(DEFAULT_DB, null, 2), 'utf8');
    }
  }

  async read() {
    await this.ensureInitialized();
    const raw = await fs.readFile(this.dbPath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      profile: {
        ...DEFAULT_PROFILE,
        ...parsed.profile,
        personal: { ...DEFAULT_PROFILE.personal, ...(parsed.profile?.personal || {}) },
        links: { ...DEFAULT_PROFILE.links, ...(parsed.profile?.links || {}) },
        professional: { ...DEFAULT_PROFILE.professional, ...(parsed.profile?.professional || {}) },
        authorization: { ...DEFAULT_PROFILE.authorization, ...(parsed.profile?.authorization || {}) },
        eeo: { ...DEFAULT_PROFILE.eeo, ...(parsed.profile?.eeo || {}) },
      },
      resume: parsed.resume ?? null,
      settings: {
        ...DEFAULT_SETTINGS,
        ...parsed.settings,
        automation: { ...DEFAULT_SETTINGS.automation, ...(parsed.settings?.automation || {}) },
        ai: { ...DEFAULT_SETTINGS.ai, ...(parsed.settings?.ai || {}) },
      },
      applications: Array.isArray(parsed.applications) ? parsed.applications : [],
    };
  }

  async write(updater) {
    const run = async () => {
      const current = await this.read();
      const next = await updater(current);
      const tmpPath = `${this.dbPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      await fs.writeFile(tmpPath, JSON.stringify(next, null, 2), 'utf8');
      await fs.rename(tmpPath, this.dbPath);
      return next;
    };
    this.writeQueue = this.writeQueue.then(run, run);
    return this.writeQueue;
  }

  async getProfile() {
    const db = await this.read();
    return db.profile;
  }

  async saveProfile(profilePatch) {
    const db = await this.write((current) => ({
      ...current,
      profile: {
        ...current.profile,
        ...profilePatch,
        personal: { ...current.profile.personal, ...(profilePatch.personal || {}) },
        links: { ...current.profile.links, ...(profilePatch.links || {}) },
        professional: { ...current.profile.professional, ...(profilePatch.professional || {}) },
        authorization: { ...current.profile.authorization, ...(profilePatch.authorization || {}) },
        eeo: { ...current.profile.eeo, ...(profilePatch.eeo || {}) },
        experience: Array.isArray(profilePatch.experience) ? profilePatch.experience : current.profile.experience,
        education: Array.isArray(profilePatch.education) ? profilePatch.education : current.profile.education,
        qaBank: Array.isArray(profilePatch.qaBank) ? profilePatch.qaBank : current.profile.qaBank,
        updatedAt: new Date().toISOString(),
      },
    }));
    return db.profile;
  }

  async getResume() {
    const db = await this.read();
    return db.resume;
  }

  async saveResume(resumeData) {
    const db = await this.write((current) => ({
      ...current,
      resume: {
        filename: resumeData.filename,
        mimeType: resumeData.mimeType || 'application/pdf',
        size: resumeData.size || 0,
        base64: resumeData.base64,
        uploadedAt: new Date().toISOString(),
      },
    }));
    return db.resume;
  }

  async deleteResume() {
    await this.write((current) => ({ ...current, resume: null }));
  }

  async getSettings() {
    const db = await this.read();
    return db.settings;
  }

  async saveSettings(settingsPatch) {
    const db = await this.write((current) => ({
      ...current,
      settings: {
        ...current.settings,
        automation: { ...current.settings.automation, ...(settingsPatch.automation || {}) },
        ai: { ...current.settings.ai, ...(settingsPatch.ai || {}) },
        updatedAt: new Date().toISOString(),
      },
    }));
    return db.settings;
  }

  async listApplications() {
    const db = await this.read();
    return db.applications.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  async createApplication(appData) {
    const item = {
      id: crypto.randomUUID(),
      company: (appData.company || 'Unknown Company').trim(),
      role: (appData.role || 'Unknown Role').trim(),
      platform: (appData.platform || 'Other').trim(),
      url: (appData.url || '').trim(),
      status: appData.status || 'Applied',
      filledFields: Number(appData.filledFields || 0),
      notes: (appData.notes || '').trim(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await this.write((current) => ({
      ...current,
      applications: [item, ...current.applications],
    }));
    return item;
  }

  async updateApplication(id, patch) {
    let updated = null;
    await this.write((current) => ({
      ...current,
      applications: current.applications.map((item) => {
        if (item.id !== id) return item;
        updated = {
          ...item,
          ...patch,
          id: item.id,
          createdAt: item.createdAt,
          updatedAt: new Date().toISOString(),
        };
        return updated;
      }),
    }));
    return updated;
  }

  async deleteApplication(id) {
    let existed = false;
    await this.write((current) => ({
      ...current,
      applications: current.applications.filter((item) => {
        if (item.id === id) {
          existed = true;
          return false;
        }
        return true;
      }),
    }));
    return existed;
  }
}
