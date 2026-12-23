import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.js';
import { generateAnswer } from './ai.js';
import { parseResume, mergeParsedIntoProfile } from './resume-parser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DASHBOARD_DIR = path.resolve(__dirname, '../dashboard');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function setCorsHeaders(req, res) {
  const origin = req.headers.origin || '*';
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 15 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw Object.assign(new Error('Request body too large'), { status: 413 });
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('Invalid JSON payload'), { status: 400 });
  }
}

async function serveStatic(reqPath, res) {
  let cleanPath = reqPath.split('?')[0];
  if (cleanPath === '/' || cleanPath === '') {
    cleanPath = '/index.html';
  }

  const safePath = path.normalize(cleanPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(DASHBOARD_DIR, safePath);

  if (!fullPath.startsWith(DASHBOARD_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  try {
    const content = await fs.readFile(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }
}

export function createServer({ store = new Store() } = {}) {
  return http.createServer(async (req, res) => {
    setCorsHeaders(req, res);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    try {
      // Health check
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, service: 'apply-pilot', timestamp: new Date().toISOString() });
      }

      // Sync bundle for Chrome extension (profile + settings + resume metadata)
      if (req.method === 'GET' && pathname === '/api/sync') {
        const db = await store.read();
        return sendJson(res, 200, {
          profile: db.profile,
          settings: {
            automation: db.settings.automation,
            ai: {
              provider: db.settings.ai.provider,
              model: db.settings.ai.model,
              configured: Boolean(db.settings.ai.provider !== 'none' && db.settings.ai.apiKey),
            },
          },
          resume: db.resume,
        });
      }

      // Profile
      if (req.method === 'GET' && pathname === '/api/profile') {
        return sendJson(res, 200, await store.getProfile());
      }
      if (req.method === 'PUT' && pathname === '/api/profile') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, await store.saveProfile(body));
      }

      // Resume
      if (req.method === 'GET' && pathname === '/api/resume') {
        const resume = await store.getResume();
        if (!resume) return sendJson(res, 200, { resume: null });
        const includeData = url.searchParams.get('includeData') === 'true';
        return sendJson(res, 200, {
          resume: includeData
            ? resume
            : {
                filename: resume.filename,
                mimeType: resume.mimeType,
                size: resume.size,
                uploadedAt: resume.uploadedAt,
              },
        });
      }
      if (req.method === 'POST' && pathname === '/api/resume') {
        const body = await readJsonBody(req);
        if (!body.filename || !body.base64) {
          return sendJson(res, 400, { error: 'filename and base64 are required' });
        }
        const saved = await store.saveResume(body);
        return sendJson(res, 201, {
          resume: {
            filename: saved.filename,
            mimeType: saved.mimeType,
            size: saved.size,
            uploadedAt: saved.uploadedAt,
          },
        });
      }
      if (req.method === 'DELETE' && pathname === '/api/resume') {
        await store.deleteResume();
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'POST' && pathname === '/api/resume/parse') {
        const body = await readJsonBody(req);
        const resume = body.resume?.base64 ? body.resume : await store.getResume();
        const settings = await store.getSettings();
        const result = await parseResume({ resume, settings });

        let profile = null;
        if (body.applyToProfile !== false) {
          const existing = await store.getProfile();
          const merged = mergeParsedIntoProfile(existing, result.parsed);
          profile = await store.saveProfile(merged);
        }

        return sendJson(res, 200, {
          parsed: result.parsed,
          profile,
          source: result.source,
          warnings: result.warnings,
        });
      }

      // Settings
      if (req.method === 'GET' && pathname === '/api/settings') {
        return sendJson(res, 200, await store.getSettings());
      }
      if (req.method === 'PUT' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, await store.saveSettings(body));
      }

      // Applications Tracker
      if (req.method === 'GET' && pathname === '/api/applications') {
        return sendJson(res, 200, { applications: await store.listApplications() });
      }
      if (req.method === 'POST' && pathname === '/api/applications') {
        const body = await readJsonBody(req);
        const created = await store.createApplication(body);
        return sendJson(res, 201, created);
      }

      const appMatch = pathname.match(/^\/api\/applications\/([^/]+)$/);
      if (appMatch) {
        const appId = decodeURIComponent(appMatch[1]);
        if (req.method === 'PATCH') {
          const body = await readJsonBody(req);
          const updated = await store.updateApplication(appId, body);
          if (!updated) return sendJson(res, 404, { error: 'Application not found' });
          return sendJson(res, 200, updated);
        }
        if (req.method === 'DELETE') {
          const existed = await store.deleteApplication(appId);
          if (!existed) return sendJson(res, 404, { error: 'Application not found' });
          return sendJson(res, 200, { ok: true });
        }
      }

      // AI Answer Endpoint
      if (req.method === 'POST' && pathname === '/api/ai/answer') {
        const body = await readJsonBody(req);
        if (!body.question) {
          return sendJson(res, 400, { error: 'question is required' });
        }
        const [profile, settings] = await Promise.all([store.getProfile(), store.getSettings()]);
        const result = await generateAnswer({
          question: body.question,
          fieldType: body.fieldType,
          options: body.options,
          jobContext: body.jobContext,
          profile,
          settings,
        });
        return sendJson(res, 200, result);
      }

      // Static dashboard files
      if (req.method === 'GET') {
        return await serveStatic(pathname, res);
      }

      return sendJson(res, 404, { error: 'Route not found' });
    } catch (err) {
      const status = err.status || 500;
      return sendJson(res, status, { error: err.message || 'Internal Server Error' });
    }
  });
}

// Start server if invoked directly
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3847);
  const host = process.env.HOST || '127.0.0.1';
  const server = createServer();
  server.listen(port, host, () => {
    console.log(`ApplyPilot server & dashboard running at http://${host}:${port}`);
  });
}
