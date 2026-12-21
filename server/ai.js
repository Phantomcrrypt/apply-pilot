/**
 * AI & Local Q&A Answer Engine.
 * First attempts exact/keyword matches against the user's saved Q&A bank and profile.
 * If no local match is found and an AI provider (Gemini or OpenAI) is configured,
 * generates a concise, grounded answer based on the user's profile and job context.
 */

function normalize(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchLocalAnswer(question, profile, options = []) {
  const q = normalize(question);
  if (!q) return null;

  // 1. Check user's custom Q&A bank
  for (const entry of profile.qaBank || []) {
    if (!entry.answer || !entry.answer.trim()) continue;
    const entryQ = normalize(entry.question);
    const keywords = (entry.keywords || []).map(normalize).filter(Boolean);

    if (
      (entryQ && (q.includes(entryQ) || entryQ.includes(q))) ||
      keywords.some((kw) => kw.length >= 4 && q.includes(kw))
    ) {
      return {
        answer: entry.answer.trim(),
        source: 'qa_bank',
        confidence: 0.92,
      };
    }
  }

  // 2. Check structured authorization / logistics fields
  const auth = profile.authorization || {};
  const prof = profile.professional || {};

  if (/\b(sponsor|sponsorship|visa)\b/.test(q) && auth.requiresSponsorship) {
    return {
      answer: matchOption(auth.requiresSponsorship, options),
      source: 'profile',
      confidence: 0.95,
    };
  }
  if (/\b(authorized|eligible|legally|work permit|right to work)\b/.test(q) && auth.authorizedToWork) {
    return {
      answer: matchOption(auth.authorizedToWork, options),
      source: 'profile',
      confidence: 0.95,
    };
  }
  if (/\b(relocate|relocation)\b/.test(q) && auth.willingToRelocate) {
    return {
      answer: matchOption(auth.willingToRelocate, options),
      source: 'profile',
      confidence: 0.9,
    };
  }
  if (/\b(salary|compensation|pay expectation|desired pay|rate)\b/.test(q) && prof.desiredSalary) {
    return {
      answer: prof.desiredSalary,
      source: 'profile',
      confidence: 0.88,
    };
  }
  if (/\b(notice period|when can you start|earliest start|start date)\b/.test(q) && prof.noticePeriod) {
    return {
      answer: prof.noticePeriod,
      source: 'profile',
      confidence: 0.88,
    };
  }
  if (/\b(years of experience|how many years)\b/.test(q) && prof.yearsOfExperience) {
    return {
      answer: String(prof.yearsOfExperience),
      source: 'profile',
      confidence: 0.85,
    };
  }

  return null;
}

function matchOption(preferred, options) {
  if (!Array.isArray(options) || options.length === 0) return preferred;
  const prefNorm = normalize(preferred);
  const exact = options.find((opt) => normalize(opt) === prefNorm);
  if (exact) return exact;
  const partial = options.find(
    (opt) => normalize(opt).includes(prefNorm) || prefNorm.includes(normalize(opt))
  );
  return partial || preferred;
}

function buildPrompt({ question, fieldType, options, jobContext, profile, aiSettings }) {
  const tone = aiSettings?.tone || 'concise, professional, and truthful';
  const maxWords = Number(aiSettings?.maxWords || 120);

  const profileSummary = {
    name: `${profile.personal?.firstName || ''} ${profile.personal?.lastName || ''}`.trim(),
    location: profile.personal?.location || `${profile.personal?.city || ''}, ${profile.personal?.country || ''}`.trim(),
    currentTitle: profile.professional?.currentTitle,
    currentCompany: profile.professional?.currentCompany,
    yearsOfExperience: profile.professional?.yearsOfExperience,
    desiredSalary: profile.professional?.desiredSalary,
    noticePeriod: profile.professional?.noticePeriod,
    summary: profile.professional?.summary,
    skills: profile.professional?.skills,
    authorization: profile.authorization,
    experience: (profile.experience || []).slice(0, 4),
    education: (profile.education || []).slice(0, 2),
  };

  const parts = [
    `You are helping a job applicant fill out a job application form truthfully using ONLY the applicant profile below.`,
    `Tone: ${tone}.`,
    `Keep open-ended answers under ${maxWords} words. Never invent employers, degrees, or certifications not in the profile.`,
    `Return ONLY the final answer text with no quotes, markdown, or explanation.`,
    ``,
    `Applicant Profile:`,
    JSON.stringify(profileSummary, null, 2),
  ];

  if (jobContext?.title || jobContext?.company || jobContext?.description) {
    parts.push(
      ``,
      `Job Context:`,
      `Role: ${jobContext.title || 'Unknown'}`,
      `Company: ${jobContext.company || 'Unknown'}`,
      jobContext.description ? `Description excerpt: ${String(jobContext.description).slice(0, 1200)}` : ''
    );
  }

  parts.push(``, `Question (${fieldType || 'text'}): ${question}`);

  if (Array.isArray(options) && options.length > 0) {
    parts.push(`Available options (choose the single best exact option text): ${JSON.stringify(options)}`);
  }

  return parts.filter((line) => line !== undefined).join('\n');
}

async function callGemini({ prompt, apiKey, model }) {
  const chosenModel = model || 'gemini-3.5-flash-lite';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(chosenModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 300,
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  if (!text) throw new Error('Gemini API returned an empty response.');
  return text;
}

async function callOpenAI({ prompt, apiKey, model }) {
  const chosenModel = model || 'gpt-4o-mini';
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: chosenModel,
      temperature: 0.3,
      max_tokens: 300,
      messages: [
        { role: 'system', content: 'You are a truthful job application assistant. Output only the requested answer.' },
        { role: 'user', content: prompt },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI API error (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('OpenAI API returned an empty response.');
  return text;
}

export async function generateAnswer({ question, fieldType, options, jobContext, profile, settings }) {
  // Always check local profile & Q&A bank first (fast, free, deterministic)
  const local = matchLocalAnswer(question, profile, options);
  if (local) {
    return local;
  }

  const ai = settings?.ai || {};
  if (!ai.provider || ai.provider === 'none' || !ai.apiKey) {
    return {
      answer: null,
      source: 'none',
      confidence: 0,
      reason: 'No local Q&A match and no AI provider configured.',
    };
  }

  const prompt = buildPrompt({ question, fieldType, options, jobContext, profile, aiSettings: ai });

  let rawAnswer;
  if (ai.provider === 'gemini') {
    rawAnswer = await callGemini({ prompt, apiKey: ai.apiKey, model: ai.model });
  } else if (ai.provider === 'openai') {
    rawAnswer = await callOpenAI({ prompt, apiKey: ai.apiKey, model: ai.model });
  } else {
    throw new Error(`Unsupported AI provider: ${ai.provider}`);
  }

  const finalAnswer = Array.isArray(options) && options.length > 0 ? matchOption(rawAnswer, options) : rawAnswer;

  return {
    answer: finalAnswer,
    source: ai.provider,
    confidence: 0.82,
  };
}
