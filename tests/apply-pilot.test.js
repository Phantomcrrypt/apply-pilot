import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { Store } from '../server/store.js';
import { createServer } from '../server/index.js';
import { matchLocalAnswer } from '../server/ai.js';
import {
  extractTextFromDocx,
  extractTextFromPdf,
  parseResumeLocally,
} from '../server/resume-parser.js';
import '../extension/content/field-matcher.js';

const matcher = globalThis.ApplyPilotMatcher;

test('Field matcher maps common job application fields accurately', () => {
  const profile = {
    personal: {
      firstName: 'Jordan',
      lastName: 'Taylor',
      email: 'jordan@example.com',
      phone: '+1 555-0100',
      city: 'Austin',
      country: 'United States',
    },
    links: {
      linkedin: 'https://linkedin.com/in/jordan',
      github: 'https://github.com/jordan',
    },
    professional: {
      yearsOfExperience: '6',
      desiredSalary: '$130,000',
      noticePeriod: '2 weeks',
    },
    authorization: {
      authorizedToWork: 'Yes',
      requiresSponsorship: 'No',
    },
    qaBank: [
      {
        question: 'Why are you looking for a new role?',
        keywords: ['why are you looking', 'reason for leaving'],
        answer: 'Seeking a remote product-focused engineering team.',
      },
    ],
  };

  assert.equal(matcher.classifyField({ label: 'First Name', type: 'text' }, profile).value, 'Jordan');
  assert.equal(matcher.classifyField({ label: 'Email Address', type: 'email' }, profile).value, 'jordan@example.com');
  assert.equal(matcher.classifyField({ label: 'LinkedIn URL', type: 'url' }, profile).value, 'https://linkedin.com/in/jordan');
  assert.equal(matcher.classifyField({ label: 'Will you require visa sponsorship?', type: 'select-one' }, profile).value, 'No');
  assert.equal(matcher.classifyField({ label: 'Upload Resume', type: 'file' }, profile).kind, 'resume');
  assert.equal(
    matcher.classifyField({ label: 'Why are you looking for a new role?', type: 'textarea' }, profile).value,
    'Seeking a remote product-focused engineering team.'
  );
  assert.equal(
    matcher.classifyField({ label: 'Describe your favorite distributed systems bug', type: 'textarea' }, profile).kind,
    'unknown'
  );
});

test('Local AI answer matcher resolves structured & Q&A bank answers without external API', () => {
  const profile = {
    authorization: { authorizedToWork: 'Yes', requiresSponsorship: 'No' },
    professional: { desiredSalary: '$125,000' },
    qaBank: [
      {
        question: 'Tell us about yourself',
        keywords: ['tell us about yourself'],
        answer: 'Full-stack engineer focused on developer tooling.',
      },
    ],
  };

  const r1 = matchLocalAnswer('Are you legally authorized to work?', profile, ['Yes', 'No']);
  assert.equal(r1.answer, 'Yes');
  assert.equal(r1.source, 'profile');

  const r2 = matchLocalAnswer('Tell us about yourself', profile);
  assert.equal(r2.answer, 'Full-stack engineer focused on developer tooling.');
  assert.equal(r2.source, 'qa_bank');
});

test('HTTP API supports profile, resume, settings, applications, and sync lifecycle', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-test-'));
  const store = new Store(tmpDir);
  const server = createServer({ store });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Health
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);

    // Save profile
    const savedProfile = await (
      await fetch(`${base}/api/profile`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personal: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' },
        }),
      })
    ).json();
    assert.equal(savedProfile.personal.firstName, 'Ada');

    // Upload resume
    const resUpload = await fetch(`${base}/api/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'ada-resume.pdf',
        mimeType: 'application/pdf',
        size: 12,
        base64: Buffer.from('PDF-CONTENT!').toString('base64'),
      }),
    });
    assert.equal(resUpload.status, 201);

    // Sync bundle includes profile + resume
    const sync = await (await fetch(`${base}/api/sync`)).json();
    assert.equal(sync.profile.personal.email, 'ada@example.com');
    assert.equal(sync.resume.filename, 'ada-resume.pdf');

    // Create, update, list, delete application
    const app = await (
      await fetch(`${base}/api/applications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          company: 'Acme Cloud',
          role: 'Frontend Engineer',
          platform: 'Indeed',
          status: 'Applied',
          filledFields: 9,
        }),
      })
    ).json();
    assert.ok(app.id);

    const patched = await (
      await fetch(`${base}/api/applications/${app.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'Interview' }),
      })
    ).json();
    assert.equal(patched.status, 'Interview');

    const list = await (await fetch(`${base}/api/applications`)).json();
    assert.equal(list.applications.length, 1);

    // Dashboard & demo HTML served
    const dashRes = await fetch(`${base}/`);
    assert.equal(dashRes.status, 200);
    const demoRes = await fetch(`${base}/demo.html`);
    assert.equal(demoRes.status, 200);
  } finally {
    server.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('Resume parser extracts DOCX, PDF, and local profile fields + API endpoint auto-fills profile', async () => {
  // 1. Minimal real DOCX (ZIP local file header with deflated word/document.xml)
  const xml =
    '<w:document><w:body>' +
    '<w:p><w:t>Chidi Okafor</w:t></w:p>' +
    '<w:p><w:t>chidi.okafor@example.com | +234 801 234 5678 | github.com/chidiokafor | linkedin.com/in/chidi-okafor</w:t></w:p>' +
    '<w:p><w:t>5+ years of experience building React, Node.js, TypeScript, and PostgreSQL web apps.</w:t></w:p>' +
    '<w:p><w:t>Experience</w:t></w:p>' +
    '<w:p><w:t>Senior Software Engineer at Paystack | 2023 - Present</w:t></w:p>' +
    '<w:p><w:t>Built high-throughput checkout APIs.</w:t></w:p>' +
    '</w:body></w:document>';
  const nameBuf = Buffer.from('word/document.xml', 'utf8');
  const compBuf = zlib.deflateRawSync(Buffer.from(xml, 'utf8'));
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(8, 8); // deflate
  header.writeUInt32LE(compBuf.length, 18);
  header.writeUInt16LE(nameBuf.length, 26);
  const docxBuf = Buffer.concat([header, nameBuf, compBuf]);

  const docxText = extractTextFromDocx(docxBuf);
  assert.match(docxText, /Chidi Okafor/);
  assert.match(docxText, /chidi\.okafor@example\.com/);

  const parsed = parseResumeLocally(docxText);
  assert.equal(parsed.personal.firstName, 'Chidi');
  assert.equal(parsed.personal.lastName, 'Okafor');
  assert.equal(parsed.personal.email, 'chidi.okafor@example.com');
  assert.equal(parsed.links.github, 'https://github.com/chidiokafor');
  assert.equal(parsed.links.linkedin, 'https://linkedin.com/in/chidi-okafor');
  assert.equal(parsed.professional.yearsOfExperience, '5');
  assert.ok(parsed.professional.skills.includes('React'));
  assert.ok(parsed.professional.skills.includes('Node.js'));
  assert.equal(parsed.experience[0]?.company, 'Paystack');

  // 2. Minimal FlateDecode PDF stream
  const pdfContent = 'BT (Jane Doe) Tj (jane@example.com) Tj ET';
  const compressedPdf = zlib.deflateSync(Buffer.from(pdfContent, 'latin1'));
  const pdfBuf = Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n', 'latin1'),
    compressedPdf,
    Buffer.from('\nendstream\nendobj\n%%EOF', 'latin1'),
  ]);
  const pdfText = extractTextFromPdf(pdfBuf);
  assert.match(pdfText, /Jane Doe/);
  assert.match(pdfText, /jane@example\.com/);

  // 3. POST /api/resume/parse merges into profile while preserving authorization
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'applypilot-parse-'));
  const store = new Store(tmpDir);
  const server = createServer({ store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    await fetch(`${base}/api/resume`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: 'chidi-resume.docx',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size: docxBuf.length,
        base64: docxBuf.toString('base64'),
      }),
    });

    const parseRes = await fetch(`${base}/api/resume/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ applyToProfile: true }),
    });
    assert.equal(parseRes.status, 200);
    const data = await parseRes.json();
    assert.equal(data.source, 'local');
    assert.equal(data.profile.personal.firstName, 'Chidi');
    assert.equal(data.profile.personal.email, 'chidi.okafor@example.com');
    assert.equal(data.profile.authorization.authorizedToWork, 'Yes');
  } finally {
    server.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

