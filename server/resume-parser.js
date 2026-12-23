import zlib from 'node:zlib';

/**
 * Pure-Node Resume Text Extractor & Structured Profile Parser.
 * - Supports DOCX (ZIP + word/document.xml), PDF (FlateDecode + Tj/TJ streams), and TXT.
 * - Uses Gemini (native PDF multimodal or text), OpenAI (JSON mode), or a local
 *   heuristic fallback when no AI provider is configured.
 */

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

/**
 * Extracts word/document.xml from a DOCX (ZIP) buffer using built-in zlib.
 */
export function extractTextFromDocx(buffer) {
  // Scan ZIP local file headers (PK\x03\x04)
  let offset = 0;
  while (offset + 30 <= buffer.length) {
    if (
      buffer[offset] === 0x50 &&
      buffer[offset + 1] === 0x4b &&
      buffer[offset + 2] === 0x03 &&
      buffer[offset + 3] === 0x04
    ) {
      const compression = buffer.readUInt16LE(offset + 8);
      const compSize = buffer.readUInt32LE(offset + 18);
      const nameLen = buffer.readUInt16LE(offset + 26);
      const extraLen = buffer.readUInt16LE(offset + 28);
      const nameStart = offset + 30;
      const fileName = buffer.subarray(nameStart, nameStart + nameLen).toString('utf8');
      const dataStart = nameStart + nameLen + extraLen;

      if (fileName === 'word/document.xml') {
        let xmlBuf;
        if (compression === 0) {
          xmlBuf = buffer.subarray(dataStart, dataStart + compSize);
        } else if (compression === 8) {
          // If compSize is 0 (data descriptor used), find next PK signature
          let end = compSize > 0 ? dataStart + compSize : buffer.indexOf(Buffer.from([0x50, 0x4b]), dataStart);
          if (end === -1) end = buffer.length;
          xmlBuf = zlib.inflateRawSync(buffer.subarray(dataStart, end));
        } else {
          throw new Error(`Unsupported DOCX compression method: ${compression}`);
        }
        const xml = xmlBuf.toString('utf8');
        return decodeXmlEntities(
          xml
            .replace(/<\/w:p>/g, '\n')
            .replace(/<w:tab\/>/g, ' ')
            .replace(/<w:br[^>]*\/>/g, '\n')
            .replace(/<[^>]+>/g, '')
        )
          .replace(/[ \t]+\n/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
      }

      if (compSize > 0) {
        offset = dataStart + compSize;
      } else {
        offset = dataStart + 1;
      }
    } else {
      offset++;
    }
  }
  return '';
}

function unescapePdfString(str) {
  return str
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\');
}

function extractPdfOperators(content) {
  const chunks = [];
  // Match (text) Tj
  const tjRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
  let m;
  while ((m = tjRegex.exec(content)) !== null) {
    chunks.push(unescapePdfString(m[1]));
  }
  // Match [(text) -10 (more)] TJ
  const tjArrRegex = /\[([^\]]+)\]\s*TJ/g;
  while ((m = tjArrRegex.exec(content)) !== null) {
    const inner = m[1];
    const parts = [];
    const strRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let sm;
    while ((sm = strRegex.exec(inner)) !== null) {
      parts.push(unescapePdfString(sm[1]));
    }
    if (parts.length) chunks.push(parts.join(''));
  }
  return chunks.join('\n');
}

/**
 * Lightweight pure-Node PDF text extractor (handles uncompressed & FlateDecode streams).
 */
export function extractTextFromPdf(buffer) {
  const rawLatin = buffer.toString('latin1');
  const pieces = [];

  // Extract from uncompressed content
  const direct = extractPdfOperators(rawLatin);
  if (direct.trim()) pieces.push(direct);

  // Extract from FlateDecode streams
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = streamRegex.exec(rawLatin)) !== null) {
    const streamBuf = Buffer.from(match[1], 'latin1');
    try {
      const inflated = zlib.inflateSync(streamBuf).toString('latin1');
      const text = extractPdfOperators(inflated);
      if (text.trim()) pieces.push(text);
    } catch {
      // Not a zlib stream (e.g. image/font stream) — skip safely
    }
  }

  return pieces
    .join('\n')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u024F]/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function extractResumeText({ filename = '', mimeType = '', base64 = '' }) {
  const buffer = Buffer.from(base64, 'base64');
  const lowerName = filename.toLowerCase();
  const lowerMime = mimeType.toLowerCase();

  if (lowerName.endsWith('.docx') || lowerMime.includes('wordprocessingml')) {
    return extractTextFromDocx(buffer);
  }
  if (lowerName.endsWith('.pdf') || lowerMime.includes('pdf')) {
    return extractTextFromPdf(buffer);
  }
  return buffer.toString('utf8').trim();
}

/**
 * Local heuristic resume parser (works 100% offline with no API keys).
 */
export function parseResumeLocally(text) {
  const clean = String(text || '').replace(/\r\n/g, '\n').trim();
  const lines = clean
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const emailMatch = clean.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const phoneMatch = clean.match(/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}/);
  const linkedinMatch = clean.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[a-zA-Z0-9_-]+/i);
  const githubMatch = clean.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[a-zA-Z0-9_-]+/i);

  // Portfolio URL (any http(s) URL that isn't linkedin/github)
  const allUrls = clean.match(/https?:\/\/[^\s,)]+/gi) || [];
  const portfolioUrl =
    allUrls.find((u) => !/linkedin\.com|github\.com/i.test(u)) || '';

  // Name: usually the first non-contact line with 2-4 capitalized words
  let firstName = '';
  let lastName = '';
  for (const line of lines.slice(0, 5)) {
    if (/@|http|linkedin|github|\d{3}/i.test(line)) continue;
    const words = line.replace(/[^a-zA-Z\s'-]/g, '').trim().split(/\s+/);
    if (words.length >= 2 && words.length <= 4) {
      firstName = words[0];
      lastName = words.slice(1).join(' ');
      break;
    }
  }

  // Years of experience
  const yearsMatch = clean.match(/(\d{1,2})\+?\s+years?\s+(?:of\s+)?experience/i);
  const yearsOfExperience = yearsMatch ? yearsMatch[1] : '';

  // Common tech/business skills extraction
  const knownSkills = [
    'JavaScript', 'TypeScript', 'Python', 'Java', 'Go', 'Rust', 'C++', 'C#', 'SQL',
    'React', 'Next.js', 'Vue', 'Angular', 'Node.js', 'Express', 'Django', 'FastAPI',
    'PostgreSQL', 'MongoDB', 'Redis', 'AWS', 'GCP', 'Azure', 'Docker', 'Kubernetes',
    'GraphQL', 'REST', 'Git', 'Figma', 'Tailwind', 'HTML', 'CSS', 'Machine Learning',
    'Data Analysis', 'Excel', 'Product Management', 'Agile', 'Scrum',
  ];
  const skills = knownSkills.filter((skill) => {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^a-zA-Z0-9])${escaped}(?:$|[^a-zA-Z0-9])`, 'i').test(clean);
  });

  // Summary section
  let summary = '';
  const summaryIdx = lines.findIndex((l) => /^(summary|profile|about|objective)\b/i.test(l));
  if (summaryIdx !== -1 && lines[summaryIdx + 1]) {
    summary = lines.slice(summaryIdx + 1, summaryIdx + 4).join(' ').slice(0, 400);
  }

  // Experience lines (basic heuristic for "Title at Company | Dates" or "Title - Company")
  const experience = [];
  const expIdx = lines.findIndex((l) => /^(experience|work\s+experience|employment)\b/i.test(l));
  if (expIdx !== -1) {
    for (let i = expIdx + 1; i < Math.min(lines.length, expIdx + 25); i++) {
      const line = lines[i];
      if (/^(education|skills|projects|certifications)\b/i.test(line)) break;
      const roleMatch = line.match(/^([^|—–-]{3,50}?)\s+(?:at|@|\||—|–|-)\s+([^|]{2,50}?)(?:\s*\|\s*(.+))?$/i);
      if (roleMatch && /\b(20\d{2}|19\d{2}|present)\b/i.test(line + ' ' + (lines[i + 1] || ''))) {
        experience.push({
          title: roleMatch[1].trim(),
          company: roleMatch[2].trim(),
          dates: (roleMatch[3] || '').trim(),
          location: '',
          highlights: lines[i + 1] && !/^(education|skills)/i.test(lines[i + 1]) ? lines[i + 1].slice(0, 240) : '',
        });
        if (experience.length >= 4) break;
      }
    }
  }

  const normalizeUrl = (u) => (u ? (u.startsWith('http') ? u : `https://${u}`) : '');

  return {
    personal: {
      firstName,
      lastName,
      email: emailMatch ? emailMatch[0] : '',
      phone: phoneMatch ? phoneMatch[0].trim() : '',
      location: '',
      city: '',
      state: '',
      postalCode: '',
      country: '',
    },
    links: {
      linkedin: normalizeUrl(linkedinMatch ? linkedinMatch[0] : ''),
      github: normalizeUrl(githubMatch ? githubMatch[0] : ''),
      portfolio: portfolioUrl,
    },
    professional: {
      currentTitle: experience[0]?.title || '',
      currentCompany: experience[0]?.company || '',
      yearsOfExperience,
      summary,
      skills,
    },
    experience,
    education: [],
  };
}

const PARSE_SCHEMA_PROMPT = `Extract the candidate's resume into a single valid JSON object with this exact shape (omit or leave empty string "" for fields not present in the resume; never invent information):
{
  "personal": {
    "firstName": "",
    "lastName": "",
    "email": "",
    "phone": "",
    "city": "",
    "state": "",
    "postalCode": "",
    "country": "",
    "location": ""
  },
  "links": {
    "linkedin": "",
    "github": "",
    "portfolio": ""
  },
  "professional": {
    "currentTitle": "",
    "currentCompany": "",
    "yearsOfExperience": "",
    "summary": "",
    "skills": ["skill1", "skill2"]
  },
  "experience": [
    {
      "title": "",
      "company": "",
      "dates": "",
      "location": "",
      "highlights": ""
    }
  ],
  "education": [
    {
      "school": "",
      "degree": "",
      "field": "",
      "dates": ""
    }
  ]
}
Return ONLY valid JSON with no markdown fences or commentary.`;

function sanitizeParsed(raw) {
  const obj = raw && typeof raw === 'object' ? raw : {};
  return {
    personal: {
      firstName: String(obj.personal?.firstName || '').trim(),
      lastName: String(obj.personal?.lastName || '').trim(),
      email: String(obj.personal?.email || '').trim(),
      phone: String(obj.personal?.phone || '').trim(),
      city: String(obj.personal?.city || '').trim(),
      state: String(obj.personal?.state || '').trim(),
      postalCode: String(obj.personal?.postalCode || '').trim(),
      country: String(obj.personal?.country || '').trim(),
      location: String(obj.personal?.location || '').trim(),
    },
    links: {
      linkedin: String(obj.links?.linkedin || '').trim(),
      github: String(obj.links?.github || '').trim(),
      portfolio: String(obj.links?.portfolio || '').trim(),
    },
    professional: {
      currentTitle: String(obj.professional?.currentTitle || '').trim(),
      currentCompany: String(obj.professional?.currentCompany || '').trim(),
      yearsOfExperience: String(obj.professional?.yearsOfExperience || '').trim(),
      summary: String(obj.professional?.summary || '').trim(),
      skills: Array.isArray(obj.professional?.skills)
        ? obj.professional.skills.map((s) => String(s).trim()).filter(Boolean)
        : [],
    },
    experience: Array.isArray(obj.experience)
      ? obj.experience.slice(0, 8).map((e) => ({
          title: String(e?.title || '').trim(),
          company: String(e?.company || '').trim(),
          dates: String(e?.dates || '').trim(),
          location: String(e?.location || '').trim(),
          highlights: String(e?.highlights || '').trim(),
        }))
      : [],
    education: Array.isArray(obj.education)
      ? obj.education.slice(0, 4).map((e) => ({
          school: String(e?.school || '').trim(),
          degree: String(e?.degree || '').trim(),
          field: String(e?.field || '').trim(),
          dates: String(e?.dates || '').trim(),
        }))
      : [],
  };
}

function parseJsonResponse(text) {
  const cleaned = String(text || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  return JSON.parse(cleaned);
}

async function parseWithGemini({ resume, extractedText, apiKey, model }) {
  const chosenModel = model || 'gemini-3.5-flash-lite';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const isPdf =
    (resume.filename || '').toLowerCase().endsWith('.pdf') ||
    (resume.mimeType || '').toLowerCase().includes('pdf');

  // Gemini supports native PDF inlineData for highest accuracy!
  const parts = isPdf
    ? [
        { inlineData: { mimeType: 'application/pdf', data: resume.base64 } },
        { text: PARSE_SCHEMA_PROMPT },
      ]
    : [{ text: `${PARSE_SCHEMA_PROMPT}\n\nResume Text:\n${extractedText.slice(0, 18000)}` }];

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 220)}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini returned an empty response while parsing resume.');
  return sanitizeParsed(parseJsonResponse(text));
}

async function parseWithOpenAI({ extractedText, apiKey, model }) {
  const chosenModel = model || 'gpt-4o-mini';
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: chosenModel,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'You are a precise resume parser. Output only valid JSON.' },
        { role: 'user', content: `${PARSE_SCHEMA_PROMPT}\n\nResume Text:\n${extractedText.slice(0, 18000)}` },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI API error (${res.status}): ${errText.slice(0, 220)}`);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error('OpenAI returned an empty response while parsing resume.');
  return sanitizeParsed(parseJsonResponse(text));
}

/**
 * Merges parsed resume data into an existing profile without wiping user-configured
 * work authorization, salary expectations, or Q&A bank.
 */
export function mergeParsedIntoProfile(existingProfile, parsed) {
  const pick = (nextVal, prevVal) => (nextVal && String(nextVal).trim() ? nextVal : prevVal || '');
  return {
    personal: {
      ...existingProfile.personal,
      firstName: pick(parsed.personal?.firstName, existingProfile.personal?.firstName),
      lastName: pick(parsed.personal?.lastName, existingProfile.personal?.lastName),
      email: pick(parsed.personal?.email, existingProfile.personal?.email),
      phone: pick(parsed.personal?.phone, existingProfile.personal?.phone),
      city: pick(parsed.personal?.city, existingProfile.personal?.city),
      state: pick(parsed.personal?.state, existingProfile.personal?.state),
      postalCode: pick(parsed.personal?.postalCode, existingProfile.personal?.postalCode),
      country: pick(parsed.personal?.country, existingProfile.personal?.country),
      location: pick(parsed.personal?.location, existingProfile.personal?.location),
    },
    links: {
      ...existingProfile.links,
      linkedin: pick(parsed.links?.linkedin, existingProfile.links?.linkedin),
      github: pick(parsed.links?.github, existingProfile.links?.github),
      portfolio: pick(parsed.links?.portfolio, existingProfile.links?.portfolio),
    },
    professional: {
      ...existingProfile.professional,
      currentTitle: pick(parsed.professional?.currentTitle, existingProfile.professional?.currentTitle),
      currentCompany: pick(parsed.professional?.currentCompany, existingProfile.professional?.currentCompany),
      yearsOfExperience: pick(parsed.professional?.yearsOfExperience, existingProfile.professional?.yearsOfExperience),
      summary: pick(parsed.professional?.summary, existingProfile.professional?.summary),
      skills:
        Array.isArray(parsed.professional?.skills) && parsed.professional.skills.length > 0
          ? parsed.professional.skills
          : existingProfile.professional?.skills || [],
    },
    experience:
      Array.isArray(parsed.experience) && parsed.experience.length > 0
        ? parsed.experience
        : existingProfile.experience || [],
    education:
      Array.isArray(parsed.education) && parsed.education.length > 0
        ? parsed.education
        : existingProfile.education || [],
  };
}

export async function parseResume({ resume, settings }) {
  if (!resume || !resume.base64) {
    throw Object.assign(new Error('No resume uploaded yet. Upload a PDF, DOCX, or TXT resume first.'), {
      status: 400,
    });
  }

  const ai = settings?.ai || {};
  const warnings = [];
  let extractedText = '';

  try {
    extractedText = extractResumeText(resume);
  } catch (err) {
    warnings.push(`Local text extraction warning: ${err.message}`);
  }

  if (ai.provider === 'gemini' && ai.apiKey) {
    const parsed = await parseWithGemini({
      resume,
      extractedText,
      apiKey: ai.apiKey,
      model: ai.model,
    });
    return { parsed, source: 'gemini', warnings };
  }

  if (ai.provider === 'openai' && ai.apiKey) {
    if (!extractedText) {
      throw Object.assign(
        new Error('Could not extract text from this PDF for OpenAI. Try DOCX/TXT or switch AI provider to Gemini (which reads PDFs natively).'),
        { status: 422 }
      );
    }
    const parsed = await parseWithOpenAI({
      extractedText,
      apiKey: ai.apiKey,
      model: ai.model,
    });
    return { parsed, source: 'openai', warnings };
  }

  // Local heuristic fallback
  if (!extractedText) {
    warnings.push(
      'This PDF uses compressed/scanned encoding that could not be read locally. Configure Gemini in Automation & AI for native PDF parsing.'
    );
  }
  const parsed = sanitizeParsed(parseResumeLocally(extractedText));
  return { parsed, source: 'local', warnings };
}
