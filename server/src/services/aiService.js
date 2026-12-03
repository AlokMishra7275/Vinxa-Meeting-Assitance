import { GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';
import { env, getProviderReadiness } from '../config/env.js';
import { resolveAiOutputInstruction, resolveDeepgramLanguageConfig } from '../config/languages.js';
import { getMeetingTemplateConfig } from '../config/templates.js';

const MAX_TRANSCRIPT_CHARS = 120000;
const AI_REQUEST_TIMEOUT_MS = 25000;

export function deduplicateTranscriptSegments(transcriptSegments = []) {
  if (!Array.isArray(transcriptSegments)) return [];
  const seen = new Set();
  const deduped = [];
  for (let i = 0; i < transcriptSegments.length; i += 1) {
    const raw = transcriptSegments[i];
    const seg = raw && typeof raw.toObject === 'function' ? raw.toObject() : raw;
    const text = typeof seg?.text === 'string' ? seg.text.trim() : '';
    if (!text) continue;
    const speaker = seg?.speaker && String(seg.speaker).trim() ? String(seg.speaker).trim() : 'Speaker 1';
    const timestamp =
      seg?.timestampLabel && String(seg.timestampLabel).trim()
        ? String(seg.timestampLabel).trim()
        : '';
    const segmentId = seg?.segmentId ? String(seg.segmentId) : `seg-${i}-${speaker}-${timestamp || '00:00:00'}`;
    const key = seg?.segmentId ? String(seg.segmentId) : `${speaker}|${timestamp}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push({
      ...seg,
      segmentId,
      speaker,
      timestampLabel: timestamp || '00:00:00',
      text,
    });
  }
  return deduped;
}

export function buildFormattedTranscript(transcriptSegments = []) {
  const cleanSegments = deduplicateTranscriptSegments(transcriptSegments);
  if (cleanSegments.length === 0) return '';

  const lines = cleanSegments.map(
    (seg) => `[${seg.timestampLabel || '00:00:00'}] ${seg.speaker || 'Speaker 1'}: ${seg.text}`
  );
  const full = lines.join('\n');
  if (full.length <= MAX_TRANSCRIPT_CHARS) {
    return full;
  }

  const headBudget = Math.floor(MAX_TRANSCRIPT_CHARS * 0.7);
  const tailBudget = MAX_TRANSCRIPT_CHARS - headBudget;
  return `${full.slice(0, headBudget)}\n\n[... middle transcript omitted for length ...]\n\n${full.slice(-tailBudget)}`;
}

export function buildMeetingExtractionPrompt(
  title,
  formattedTranscript,
  { transcriptLanguage = 'en', outputLanguage = 'same', template = 'general' } = {}
) {
  const { instruction: outputLangInstruction } = resolveAiOutputInstruction(
    outputLanguage,
    transcriptLanguage
  );
  const templateCfg = getMeetingTemplateConfig(template);

  return `You are Vinxa's AI Meeting Intelligence engine. Analyze the following meeting transcript strictly and produce structured meeting notes.

CRITICAL GROUNDING & LANGUAGE RULES:
1. Only include facts, decisions, action items, deadlines, and participants explicitly supported by the transcript.
2. NEVER invent decisions, speakers, task owners, priorities, or deadlines that are absent from the transcript.
3. If an action item's owner is unclear or not mentioned, set "assignee" to "Unassigned" (or null).
4. If a deadline is not mentioned, set "deadline" to "Unspecified" (or null).
5. If no decisions were made, return an empty array for "decisions".
6. If no deadlines were stated, return an empty array for "deadlines".
7. Write ALL generated values ("summary", "keyPoints", "decisions", "actionItems[].task", "actionItems[].description", "deadlines[].item", "highlights[].text") in ${outputLangInstruction}. Keep JSON keys in English exactly as shown below.
8. If the transcript is in a different language from ${outputLangInstruction}, translate the extracted notes accurately into ${outputLangInstruction} while preserving the original meaning, person names, technical terms, and product names.
9. Return ONLY raw valid JSON with NO markdown code fences or commentary.

Meeting Title: ${title || 'Untitled Meeting'}
Meeting Template: ${templateCfg.label} (${templateCfg.promptHint})
Transcript Language Setting: ${transcriptLanguage}
Required Output Language: ${outputLangInstruction}

Transcript:
${formattedTranscript}

Return ONLY valid JSON matching this exact structure:
{
  "summary": "Concise 2-4 sentence summary strictly grounded in the transcript, written in ${outputLangInstruction}.",
  "keyPoints": ["Key discussion point 1", "Key discussion point 2"],
  "decisions": ["Explicit decision made"],
  "actionItems": [
    {
      "task": "Short actionable task title",
      "description": "Optional brief context from the transcript or empty string",
      "assignee": "Person name or Speaker label or Unassigned",
      "deadline": "Mentioned deadline or Unspecified",
      "priority": "medium",
      "status": "pending",
      "sourceTimestamp": "00:00:00 or null"
    }
  ],
  "deadlines": [
    {
      "item": "Deliverable or milestone",
      "date": "Date/timeframe mentioned or Unspecified",
      "owner": "Person/Speaker or Unassigned"
    }
  ],
  "participants": ["Speaker 1", "Speaker 2"],
  "highlights": [
    {
      "speaker": "Speaker 1",
      "text": "Notable decision, commitment, key discussion point, risk, blocker, or unresolved question from the transcript",
      "timestampLabel": "00:00:04",
      "category": "decision"
    }
  ]
}
For "actionItems[].priority", use only "low", "medium", or "high".
For "highlights", extract important decisions, commitments, major discussion moments, risks, blockers, key points, actions, and unresolved questions, matching each "timestampLabel" strictly to an exact [HH:MM:SS] timestamp present in the transcript above.
For "highlights[].category", use only one of: "decision", "action", "commitment", "key_point", "discussion", "risk", "blocker", "question".`;
}

const VALID_HIGHLIGHT_CATEGORIES = new Set([
  'decision',
  'action',
  'commitment',
  'key_point',
  'discussion',
  'risk',
  'blocker',
  'question',
]);

function matchHighlightToTranscriptSegment(highlight, transcriptSegments = []) {
  if (!Array.isArray(transcriptSegments) || transcriptSegments.length === 0) {
    return null;
  }

  const rawLabel = cleanOptionalLabel(highlight?.timestampLabel, '');
  const rawText = String(highlight?.text || '').trim().toLowerCase();
  const textTerms = rawText.split(/\s+/).filter((w) => w.length > 3);

  const sameTimestamp = rawLabel
    ? transcriptSegments.filter((seg) => String(seg.timestampLabel || '').trim() === rawLabel)
    : [];
  if (sameTimestamp.length === 1) {
    return sameTimestamp[0];
  }
  if (sameTimestamp.length > 1 && textTerms.length > 0) {
    let best = sameTimestamp[0];
    let bestHits = -1;
    for (const seg of sameTimestamp) {
      const segText = String(seg.text || '').toLowerCase();
      const hits = textTerms.filter((t) => segText.includes(t)).length;
      if (hits > bestHits) {
        bestHits = hits;
        best = seg;
      }
    }
    return best;
  }

  if (textTerms.length > 0) {
    let bestSeg = null;
    let bestScore = 0;
    for (const seg of transcriptSegments) {
      const segText = String(seg.text || '').toLowerCase();
      const hits = textTerms.filter((t) => segText.includes(t)).length;
      if (hits > bestScore) {
        bestScore = hits;
        bestSeg = seg;
      }
    }
    if (bestSeg && bestScore > 0) {
      return bestSeg;
    }
  }

  return null;
}

function cleanOptionalLabel(value, fallback) {
  if (value === null || value === undefined) return fallback;
  const trimmed = String(value).trim();
  if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'none') {
    return fallback;
  }
  return trimmed;
}

export function normalizeExtractedNotes(parsed, transcriptSegments = []) {
  const uniqueSpeakers = [
    ...new Set(transcriptSegments.map((s) => s.speaker).filter(Boolean)),
  ];

  const rawKeyPoints = Array.isArray(parsed?.keyPoints)
    ? parsed.keyPoints
    : Array.isArray(parsed?.keyDiscussionPoints)
      ? parsed.keyDiscussionPoints
      : [];

  return {
    summary: typeof parsed?.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim()
      : 'No summary available from the recorded transcript.',
    keyPoints: rawKeyPoints.map((x) => String(x || '').trim()).filter(Boolean),
    decisions: Array.isArray(parsed?.decisions)
      ? parsed.decisions.map((x) => String(x || '').trim()).filter(Boolean)
      : [],
    actionItems: Array.isArray(parsed?.actionItems)
      ? parsed.actionItems
          .filter((a) => a && typeof (a.task || a.item) === 'string' && (a.task || a.item).trim())
          .map((a) => ({
            task: String(a.task || a.item).trim(),
            description: cleanOptionalLabel(a.description, ''),
            assignee: cleanOptionalLabel(a.assignee, 'Unassigned'),
            deadline: cleanOptionalLabel(a.deadline, 'Unspecified'),
            priority: ['low', 'medium', 'high'].includes(String(a.priority || '').toLowerCase())
              ? String(a.priority).toLowerCase()
              : 'medium',
            status: ['pending', 'in_progress', 'completed'].includes(a.status) ? a.status : 'pending',
            sourceTimestamp: cleanOptionalLabel(a.sourceTimestamp || a.timestampLabel, null),
          }))
      : [],
    deadlines: Array.isArray(parsed?.deadlines)
      ? parsed.deadlines
          .filter((d) => d && typeof (d.item || d.task) === 'string' && (d.item || d.task).trim())
          .map((d) => ({
            item: String(d.item || d.task).trim(),
            date: cleanOptionalLabel(d.date, 'Unspecified'),
            owner: cleanOptionalLabel(d.owner, 'Unassigned'),
          }))
      : [],
    participants:
      Array.isArray(parsed?.participants) && parsed.participants.length > 0
        ? parsed.participants.map((p) => String(p || '').trim()).filter(Boolean)
        : uniqueSpeakers,
    highlights: Array.isArray(parsed?.highlights)
      ? parsed.highlights
          .filter((h) => h && typeof h.text === 'string' && h.text.trim())
          .map((h) => {
            const matchedSeg = matchHighlightToTranscriptSegment(h, transcriptSegments);
            const fallbackTimestamp =
              transcriptSegments.length > 0 ? '00:00:00' : cleanOptionalLabel(h.timestampLabel, '00:00:00');
            return {
              speaker: cleanOptionalLabel(h.speaker || matchedSeg?.speaker, 'Speaker 1'),
              text: h.text.trim(),
              segmentId: matchedSeg?.segmentId || null,
              startSeconds: Number(matchedSeg?.startSeconds) || 0,
              timestampLabel: matchedSeg?.timestampLabel || fallbackTimestamp,
              category: VALID_HIGHLIGHT_CATEGORIES.has(h.category) ? h.category : 'key_point',
              isManual: false,
            };
          })
      : [],
  };
}

export function parseJsonResponse(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  if (!cleaned) {
    throw new Error('AI provider returned an empty response.');
  }

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    } else {
      throw new Error(`Invalid JSON from AI provider: ${err.message}`);
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('AI provider response must be a JSON object.');
  }
  return parsed;
}

export function sanitizeProviderText(rawText) {
  let msg = String(rawText || 'Unknown AI error');
  if (env.geminiApiKey) msg = msg.split(env.geminiApiKey).join('[REDACTED_KEY]');
  if (env.openaiApiKey) msg = msg.split(env.openaiApiKey).join('[REDACTED_KEY]');
  msg = msg.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]');
  msg = msg.replace(/sk-[0-9A-Za-z_-]{15,}/g, '[REDACTED_KEY]');
  return msg;
}

function parseEmbeddedProviderError(rawMsg) {
  const start = rawMsg.indexOf('{');
  const end = rawMsg.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const obj = JSON.parse(rawMsg.slice(start, end + 1));
    return obj?.error && typeof obj.error === 'object' ? obj.error : obj;
  } catch {
    return null;
  }
}

export function classifyProviderError(provider, err, model = '') {
  const rawMsg = sanitizeProviderText(err?.message || err || 'Unknown AI error');
  const embedded = parseEmbeddedProviderError(rawMsg);
  const httpStatus = Number(err?.status || err?.statusCode || embedded?.code) || null;
  const apiStatus = String(err?.error?.status || embedded?.status || '').trim() || null;
  const errorCode = String(err?.code || err?.error?.code || embedded?.type || '').trim() || null;
  const detailMsg = sanitizeProviderText(embedded?.message || rawMsg);
  const lower = `${apiStatus || ''} ${errorCode || ''} ${detailMsg}`.toLowerCase();

  if (provider === 'gemini') {
    if (
      lower.includes('location is not supported') ||
      lower.includes('user location') ||
      (httpStatus === 400 && apiStatus === 'FAILED_PRECONDITION')
    ) {
      return {
        provider: 'gemini',
        model,
        httpStatus: httpStatus || 400,
        apiStatus: apiStatus || 'FAILED_PRECONDITION',
        category: 'location_restricted',
        retryOtherModels: false,
        sanitizedDetail: detailMsg,
        userMessage: `Gemini${model ? ` (${model})` : ''} failed (HTTP ${httpStatus || 400} ${apiStatus || 'FAILED_PRECONDITION'}): User location is not supported for Google AI Studio API access from this server region.`,
      };
    }

    if (
      httpStatus === 401 ||
      (httpStatus === 403 && (lower.includes('api key') || lower.includes('permission'))) ||
      lower.includes('api_key_invalid') ||
      lower.includes('invalid api key')
    ) {
      return {
        provider: 'gemini',
        model,
        httpStatus,
        apiStatus,
        category: 'invalid_key',
        retryOtherModels: false,
        sanitizedDetail: detailMsg,
        userMessage: `Gemini${model ? ` (${model})` : ''} failed (HTTP ${httpStatus || 403}): Invalid or unauthorized GEMINI_API_KEY.`,
      };
    }

    if (
      httpStatus === 429 ||
      apiStatus === 'RESOURCE_EXHAUSTED' ||
      lower.includes('quota') ||
      lower.includes('rate limit')
    ) {
      return {
        provider: 'gemini',
        model,
        httpStatus: httpStatus || 429,
        apiStatus: apiStatus || 'RESOURCE_EXHAUSTED',
        category: 'quota_exceeded',
        retryOtherModels: false,
        sanitizedDetail: detailMsg,
        userMessage: `Gemini${model ? ` (${model})` : ''} failed (HTTP ${httpStatus || 429}): API quota or rate limit exceeded.`,
      };
    }

    if (
      httpStatus === 404 ||
      lower.includes('not found') ||
      lower.includes('not supported for generatecontent') ||
      lower.includes('unsupported model')
    ) {
      return {
        provider: 'gemini',
        model,
        httpStatus: httpStatus || 404,
        apiStatus,
        category: 'model_error',
        retryOtherModels: true,
        sanitizedDetail: detailMsg,
        userMessage: `Gemini${model ? ` (${model})` : ''} failed (HTTP ${httpStatus || 404}): ${detailMsg}`,
      };
    }

    if (
      httpStatus === 503 ||
      httpStatus === 502 ||
      httpStatus === 504 ||
      apiStatus === 'UNAVAILABLE' ||
      lower.includes('unavailable') ||
      lower.includes('timed out')
    ) {
      return {
        provider: 'gemini',
        model,
        httpStatus,
        apiStatus,
        category: 'transient_unavailable',
        retryOtherModels: true,
        sanitizedDetail: detailMsg,
        userMessage: `Gemini${model ? ` (${model})` : ''} failed (${httpStatus || '503'}): Temporary availability or timeout issue.`,
      };
    }

    return {
      provider: 'gemini',
      model,
      httpStatus,
      apiStatus,
      category: 'other_error',
      retryOtherModels: true,
      sanitizedDetail: detailMsg,
      userMessage: `Gemini${model ? ` (${model})` : ''} failed${httpStatus ? ` (HTTP ${httpStatus})` : ''}: ${detailMsg}`,
    };
  }

  // OpenAI classification
  if (
    lower.includes('insufficient_quota') ||
    lower.includes('no credits remaining') ||
    lower.includes('credit_balance_exhausted') ||
    lower.includes('exceeded your current quota')
  ) {
    return {
      provider: 'openai',
      model,
      httpStatus: httpStatus || 429,
      apiStatus: errorCode || 'insufficient_quota',
      category: 'insufficient_credits',
      retryOtherModels: false,
      sanitizedDetail: detailMsg,
      userMessage: `OpenAI fallback${model ? ` (${model})` : ''} failed (HTTP ${httpStatus || 429}): Account has no credits remaining / billing quota exhausted.`,
    };
  }

  if (httpStatus === 429) {
    return {
      provider: 'openai',
      model,
      httpStatus: 429,
      apiStatus: errorCode || 'rate_limit',
      category: 'quota_exceeded',
      retryOtherModels: false,
      sanitizedDetail: detailMsg,
      userMessage: `OpenAI fallback${model ? ` (${model})` : ''} failed (HTTP 429): Rate limit reached.`,
    };
  }

  if (httpStatus === 401 || lower.includes('invalid_api_key')) {
    return {
      provider: 'openai',
      model,
      httpStatus: 401,
      apiStatus: errorCode,
      category: 'invalid_key',
      retryOtherModels: false,
      sanitizedDetail: detailMsg,
      userMessage: `OpenAI fallback${model ? ` (${model})` : ''} failed (HTTP 401): Invalid OPENAI_API_KEY.`,
    };
  }

  return {
    provider: 'openai',
    model,
    httpStatus,
    apiStatus: errorCode,
    category: 'other_error',
    retryOtherModels: false,
    sanitizedDetail: detailMsg,
    userMessage: `OpenAI fallback${model ? ` (${model})` : ''} failed${httpStatus ? ` (HTTP ${httpStatus})` : ''}: ${detailMsg}`,
  };
}

function summarizeProviderError(err, provider = 'gemini', model = '') {
  const info = classifyProviderError(provider, err, model);
  return info.userMessage.length > 260 ? `${info.userMessage.slice(0, 260)}...` : info.userMessage;
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms.`)), ms)
    ),
  ]);
}

export function getConfiguredGeminiCandidates() {
  const fallbackList = Array.isArray(env.geminiFallbackModels) ? env.geminiFallbackModels : [];
  return [...new Set([env.geminiModel, ...fallbackList].map((m) => String(m || '').trim()).filter(Boolean))];
}

export async function callGeminiWithFallback(prompt, { _generateContent = null } = {}) {
  if (!env.geminiApiKey && typeof _generateContent !== 'function') {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const ai = typeof _generateContent === 'function' ? null : new GoogleGenAI({ apiKey: env.geminiApiKey });
  const candidates = getConfiguredGeminiCandidates();

  let lastError = null;
  for (const model of candidates) {
    try {
      const response = await withTimeout(
        typeof _generateContent === 'function'
          ? _generateContent({ model, prompt })
          : ai.models.generateContent({
              model,
              contents: prompt,
              config: {
                temperature: 0.1,
                responseMimeType: 'application/json',
              },
            }),
        AI_REQUEST_TIMEOUT_MS,
        `Gemini (${model})`
      );

      if (!response?.text || !String(response.text).trim()) {
        throw new Error(`Gemini (${model}) returned an empty response.`);
      }

      console.log(`[AI] Meeting notes generated via gemini:${model}`);
      return { text: response.text, providerUsed: `gemini:${model}` };
    } catch (err) {
      const classified = classifyProviderError('gemini', err, model);
      console.warn(
        `[AI] Gemini model ${model} failed (${classified.httpStatus || 'err'} / ${classified.category}): ${classified.sanitizedDetail.slice(0, 200)}`
      );
      err._vinxaClassification = classified;
      lastError = err;

      // Do not hammer 7 more models when failure is region/key/account-quota wide
      if (!classified.retryOtherModels) {
        break;
      }
    }
  }
  throw lastError;
}

export async function callOpenAI(prompt, { _createCompletion = null } = {}) {
  // maxRetries: 0 avoids repeated SDK retries on terminal HTTP 429 billing/credit exhaustion errors
  const openai =
    typeof _createCompletion === 'function'
      ? null
      : new OpenAI({ apiKey: env.openaiApiKey, maxRetries: 0 });
  try {
    const completion = await withTimeout(
      typeof _createCompletion === 'function'
        ? _createCompletion({ model: env.openaiModel, prompt })
        : openai.chat.completions.create({
            model: env.openaiModel,
            temperature: 0.1,
            response_format: { type: 'json_object' },
            messages: [
              {
                role: 'system',
                content: 'You extract strictly grounded meeting intelligence in valid JSON.',
              },
              { role: 'user', content: prompt },
            ],
          }),
      AI_REQUEST_TIMEOUT_MS,
      `OpenAI (${env.openaiModel})`
    );
    return {
      text: completion.choices?.[0]?.message?.content || '{}',
      providerUsed: `openai:${env.openaiModel}`,
    };
  } catch (err) {
    const classified = classifyProviderError('openai', err, env.openaiModel);
    console.warn(
      `[AI] OpenAI (${env.openaiModel}) failed (${classified.httpStatus || 'err'} / ${classified.category}): ${classified.sanitizedDetail.slice(0, 200)}`
    );
    err._vinxaClassification = classified;
    throw err;
  }
}

export async function callConfiguredModel(
  prompt,
  { _geminiCaller = null, _openaiCaller = null } = {}
) {
  const { aiProvider } = getProviderReadiness();
  if (!aiProvider && typeof _geminiCaller !== 'function' && typeof _openaiCaller !== 'function') {
    throw new Error('NO_AI_PROVIDER_CONFIGURED');
  }

  const runGemini = _geminiCaller || ((p) => callGeminiWithFallback(p));
  const runOpenAI = _openaiCaller || ((p) => callOpenAI(p));
  const effectivePrimary = aiProvider || 'gemini';

  if (effectivePrimary === 'gemini') {
    try {
      return await runGemini(prompt);
    } catch (geminiErr) {
      const geminiInfo =
        geminiErr?._vinxaClassification || classifyProviderError('gemini', geminiErr, env.geminiModel);

      if (env.aiProvider === 'auto' && (env.openaiApiKey || typeof _openaiCaller === 'function')) {
        try {
          return await runOpenAI(prompt);
        } catch (openaiErr) {
          const openaiInfo =
            openaiErr?._vinxaClassification ||
            classifyProviderError('openai', openaiErr, env.openaiModel);
          const err = new Error(`${geminiInfo.userMessage} | ${openaiInfo.userMessage}`);
          err.providerDiagnostics = { gemini: geminiInfo, openai: openaiInfo };
          throw err;
        }
      }

      const wrapped = new Error(geminiInfo.userMessage);
      wrapped.providerDiagnostics = { gemini: geminiInfo };
      throw wrapped;
    }
  }

  try {
    return await runOpenAI(prompt);
  } catch (openaiErr) {
    const openaiInfo =
      openaiErr?._vinxaClassification || classifyProviderError('openai', openaiErr, env.openaiModel);
    if (env.aiProvider === 'auto' && (env.geminiApiKey || typeof _geminiCaller === 'function')) {
      try {
        return await runGemini(prompt);
      } catch (geminiErr) {
        const geminiInfo =
          geminiErr?._vinxaClassification ||
          classifyProviderError('gemini', geminiErr, env.geminiModel);
        const err = new Error(`${openaiInfo.userMessage} | ${geminiInfo.userMessage}`);
        err.providerDiagnostics = { openai: openaiInfo, gemini: geminiInfo };
        throw err;
      }
    }
    const wrapped = new Error(openaiInfo.userMessage);
    wrapped.providerDiagnostics = { openai: openaiInfo };
    throw wrapped;
  }
}

export async function generateMeetingNotes(
  transcriptSegments = [],
  meetingTitle = 'Untitled Meeting',
  { transcriptLanguage = 'en', outputLanguage = 'same', template = 'general' } = {}
) {
  const cleanSegments = deduplicateTranscriptSegments(transcriptSegments);
  const uniqueSpeakers = [...new Set(cleanSegments.map((s) => s.speaker).filter(Boolean))];
  const { targetCode } = resolveAiOutputInstruction(outputLanguage, transcriptLanguage);

  if (cleanSegments.length === 0) {
    return {
      summary: 'No speech transcript was captured for this meeting.',
      keyPoints: [],
      decisions: [],
      actionItems: [],
      deadlines: [],
      participants: [],
      highlights: [],
      generatedAt: new Date(),
      providerUsed: 'none',
      outputLanguage: targetCode,
    };
  }

  const formattedTranscript = buildFormattedTranscript(cleanSegments);
  const prompt = buildMeetingExtractionPrompt(meetingTitle, formattedTranscript, {
    transcriptLanguage,
    outputLanguage,
    template,
  });

  try {
    const { text, providerUsed } = await callConfiguredModel(prompt);
    const parsed = parseJsonResponse(text);
    const normalized = normalizeExtractedNotes(parsed, cleanSegments);
    return {
      ...normalized,
      generatedAt: new Date(),
      providerUsed,
      outputLanguage: targetCode,
    };
  } catch (err) {
    if (err.message === 'NO_AI_PROVIDER_CONFIGURED') {
      return {
        summary:
          'Transcript captured successfully. Configure GEMINI_API_KEY or OPENAI_API_KEY on the server to generate AI summaries, decisions, and action items.',
        keyPoints: [],
        decisions: [],
        actionItems: [],
        deadlines: [],
        participants: uniqueSpeakers,
        highlights: [],
        generatedAt: new Date(),
        providerUsed: 'unconfigured',
        outputLanguage: targetCode,
      };
    }
    throw err;
  }
}

/**
 * Generates an independent concise AI Summary from a transcript snapshot without
 * altering structured meeting notes (decisions, action items, key points, highlights).
 */
export async function generateMeetingSummary(
  transcriptSegments = [],
  meetingTitle = 'Untitled Meeting',
  { transcriptLanguage = 'en', outputLanguage = 'same' } = {}
) {
  const cleanSegments = deduplicateTranscriptSegments(transcriptSegments);
  const { targetCode, instruction } = resolveAiOutputInstruction(outputLanguage, transcriptLanguage);

  if (cleanSegments.length === 0) {
    return {
      summary: 'No speech transcript has been captured yet to summarize.',
      generatedAt: new Date(),
      providerUsed: 'none',
      outputLanguage: targetCode,
    };
  }

  const formattedTranscript = buildFormattedTranscript(cleanSegments);
  const prompt = `You are Vinxa AI, an enterprise meeting summarization assistant.
Write a clear, concise, factual executive summary (2-5 sentences) of the meeting transcript below.

STRICT RULES:
1. Rely ONLY on what is explicitly stated in the transcript. NEVER invent names, metrics, decisions, or deadlines.
2. Write the summary in ${instruction}.
3. Return ONLY valid JSON matching: { "summary": "Your factual summary here." }

Meeting Title: ${meetingTitle || 'Untitled Meeting'}
Transcript:
${formattedTranscript}`;

  try {
    const { text, providerUsed } = await callConfiguredModel(prompt);
    const parsed = parseJsonResponse(text);
    const summaryText =
      typeof parsed?.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : String(text || '').trim() || 'No summary could be generated.';
    return {
      summary: summaryText,
      generatedAt: new Date(),
      providerUsed: providerUsed || 'gemini',
      outputLanguage: targetCode,
    };
  } catch (err) {
    if (err.message === 'NO_AI_PROVIDER_CONFIGURED') {
      const error = new Error('AI provider API key is not configured on the server.');
      error.status = 503;
      throw error;
    }
    throw err;
  }
}

const SEARCH_STOP_WORDS = new Set([
  'what',
  'when',
  'where',
  'which',
  'who',
  'whom',
  'whose',
  'why',
  'how',
  'did',
  'does',
  'do',
  'was',
  'were',
  'are',
  'is',
  'the',
  'and',
  'for',
  'with',
  'from',
  'about',
  'our',
  'we',
  'you',
  'they',
  'that',
  'this',
  'still',
  'have',
  'has',
  'had',
  'any',
  'all',
]);

function extractSearchTerms(query) {
  const cleaned = String(query || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1 && !SEARCH_STOP_WORDS.has(t));
  if (cleaned.length > 0) return [...new Set(cleaned)];
  return String(query || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

/**
 * Translates transcript segments separately without ever altering the original transcript.
 */
export function chunkArray(items = [], size = 50) {
  const safeSize = Math.max(1, Number(size) || 50);
  const chunks = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

export async function translateTranscriptSegments(
  transcriptSegments = [],
  targetLanguage = 'en',
  { segmentId = null, _callModel = null } = {}
) {
  const cleanSegments = deduplicateTranscriptSegments(transcriptSegments);
  const targetMeta = resolveDeepgramLanguageConfig(targetLanguage);
  const targetCode = targetMeta?.code || targetLanguage;
  const targetLabel = targetMeta?.label || 'English';
  const targetInstruction = targetMeta?.aiLanguageInstruction || `${targetLabel} (${targetCode})`;

  const targetSegments = segmentId
    ? cleanSegments.filter((s, idx) => String(s.segmentId || `seg-${idx}`) === String(segmentId))
    : cleanSegments;

  if (targetSegments.length === 0) {
    return {
      targetLanguage: targetCode,
      targetLabel,
      translatedAt: new Date(),
      providerUsed: 'none',
      segments: [],
    };
  }

  const runModel = typeof _callModel === 'function' ? _callModel : callConfiguredModel;
  const batches = chunkArray(targetSegments, 50);
  const byId = new Map();
  let lastProviderUsed = 'none';

  for (const batch of batches) {
    const payload = batch.map((s) => ({
      segmentId: s.segmentId,
      text: s.text,
    }));

    const prompt = `Translate each transcript segment accurately into ${targetInstruction}.
Target Language: ${targetLabel} (${targetCode}).
Preserve technical terms, product names, numbers, and personal names cleanly. Keep every segmentId unchanged.
Return ONLY valid JSON:
{
  "translations": [
    { "segmentId": "id", "translatedText": "translated line in ${targetLabel}" }
  ]
}

Segments:
${JSON.stringify(payload)}`;

    const { text, providerUsed } = await runModel(prompt);
    lastProviderUsed = providerUsed || lastProviderUsed;
    const parsed = parseJsonResponse(text);
    for (const row of Array.isArray(parsed?.translations) ? parsed.translations : []) {
      const id = String(row?.segmentId || '');
      const translated = String(row?.translatedText || '').trim();
      if (id && translated) {
        byId.set(id, translated);
      }
    }
  }

  return {
    targetLanguage: targetCode,
    targetLabel,
    translatedAt: new Date(),
    providerUsed: lastProviderUsed,
    segments: targetSegments.map((s, idx) => {
      const segId = String(s.segmentId || `seg-${idx}`);
      return {
        segmentId: segId,
        speaker: s.speaker,
        timestampLabel: s.timestampLabel,
        originalText: s.text,
        translatedText: byId.get(segId) || s.text,
      };
    }),
  };
}

const NUMBER_WORDS = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function extractRecencyCount(query) {
  const lower = String(query || '').toLowerCase();
  const explicitMatch = lower.match(
    /\b(?:last|latest|recent|past|previous)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/
  );
  if (explicitMatch) {
    const token = explicitMatch[1];
    const n = NUMBER_WORDS[token] || Number(token);
    if (Number.isFinite(n) && n > 0) return Math.min(10, n);
  }
  if (/\b(?:last|latest|most recent|previous)\s+meeting\b/.test(lower)) {
    return 1;
  }
  if (/\b(?:recent|latest|previous)\s+meetings\b/.test(lower)) {
    return 3;
  }
  return 0;
}

export async function searchMeetingsWithAI(
  query,
  meetings = [],
  { page = 1, pageSize = 6, totalMeetingsScanned = null } = {}
) {
  const cleanQuery = String(query || '').trim();
  const safePage = Math.max(1, Number(page) || 1);
  const safePageSize = Math.min(20, Math.max(1, Number(pageSize) || 6));
  const scannedCount =
    totalMeetingsScanned !== null && totalMeetingsScanned !== undefined
      ? Number(totalMeetingsScanned)
      : meetings.length;

  if (!cleanQuery) {
    return {
      answer: '',
      matches: [],
      citations: [],
      pagination: {
        page: safePage,
        pageSize: safePageSize,
        totalMatches: 0,
        totalPages: 0,
        totalMeetingsScanned: scannedCount,
        hasMore: false,
      },
    };
  }

  const terms = extractSearchTerms(cleanQuery);
  const recencyCount = extractRecencyCount(cleanQuery);
  const sortedByDate = [...meetings].sort(
    (a, b) => new Date(b.startedAt || b.createdAt || 0) - new Date(a.startedAt || a.createdAt || 0)
  );

  const recencyIds = new Set(
    recencyCount > 0 ? sortedByDate.slice(0, recencyCount).map((m) => String(m._id)) : []
  );

  const scoredAll = sortedByDate
    .map((m) => {
      const haystack = [
        m.title || '',
        m.notes?.summary || '',
        ...(m.notes?.decisions || []),
        ...(m.notes?.keyPoints || []),
        ...(m.notes?.participants || []),
        ...(m.notes?.highlights || []).map((h) => `${h.text} ${h.note || ''} ${h.category || ''}`),
        ...(m.notes?.deadlines || []).map((d) => `${d.item} ${d.date} ${d.owner}`),
        ...(m.notes?.actionItems || []).map(
          (a) => `${a.task} ${a.description || ''} ${a.assignee} ${a.deadline} ${a.status}`
        ),
        ...(m.transcript || []).map((t) => `${t.speaker}: ${t.text}`),
      ]
        .join('\n')
        .toLowerCase();

      let score = 0;
      for (const term of terms) {
        if (haystack.includes(term)) score += 1;
      }

      const matchingSegments = (m.transcript || [])
        .filter((seg) => terms.some((term) => String(seg.text || '').toLowerCase().includes(term)))
        .slice(0, 5);

      const matchingHighlights = (m.notes?.highlights || [])
        .filter((h) =>
          terms.some((term) => `${h.text} ${h.note || ''}`.toLowerCase().includes(term))
        )
        .slice(0, 3);

      if (matchingSegments.length > 0) score += 2;
      if (matchingHighlights.length > 0) score += 1;
      if (recencyIds.has(String(m._id))) score += 10;

      return { meeting: m, score, matchingSegments, matchingHighlights };
    })
    .filter((item) => (recencyCount > 0 ? recencyIds.has(String(item.meeting._id)) : item.score > 0))
    .sort((a, b) => {
      if (recencyCount > 0) {
        return (
          new Date(b.meeting.startedAt || b.meeting.createdAt || 0) -
          new Date(a.meeting.startedAt || a.meeting.createdAt || 0)
        );
      }
      if (b.score !== a.score) return b.score - a.score;
      return (
        new Date(b.meeting.startedAt || b.meeting.createdAt || 0) -
        new Date(a.meeting.startedAt || a.meeting.createdAt || 0)
      );
    });

  const totalMatches = scoredAll.length;
  const totalPages = Math.ceil(totalMatches / safePageSize);
  const startIdx = (safePage - 1) * safePageSize;
  const pagedScored = scoredAll.slice(startIdx, startIdx + safePageSize);

  const matches = pagedScored.map(({ meeting, matchingSegments }) => ({
    meetingId: String(meeting._id),
    title: meeting.title,
    startedAt: meeting.startedAt,
    durationSeconds: meeting.durationSeconds,
    summary: meeting.notes?.summary || '',
    matchingSegments,
  }));

  const citations = pagedScored.flatMap(({ meeting, matchingSegments, matchingHighlights }) => {
    if (matchingSegments.length > 0) {
      return matchingSegments.map((seg) => ({
        meetingId: String(meeting._id),
        title: meeting.title,
        startedAt: meeting.startedAt,
        segmentId: seg.segmentId || null,
        timestampLabel: seg.timestampLabel || '00:00:00',
        speaker: seg.speaker || 'Speaker 1',
        excerpt: seg.text,
        sourceType: 'transcript',
      }));
    }
    return matchingHighlights.map((h) => ({
      meetingId: String(meeting._id),
      title: meeting.title,
      startedAt: meeting.startedAt,
      segmentId: h.segmentId || null,
      timestampLabel: h.timestampLabel || '00:00:00',
      speaker: h.speaker || 'Speaker 1',
      excerpt: h.note ? `${h.text} (${h.note})` : h.text,
      sourceType: 'highlight',
    }));
  });

  const pagination = {
    page: safePage,
    pageSize: safePageSize,
    totalMatches,
    totalPages,
    totalMeetingsScanned: scannedCount,
    hasMore: safePage < totalPages,
  };

  const { aiProvider } = getProviderReadiness();
  if (!aiProvider || scoredAll.length === 0) {
    return {
      answer:
        scoredAll.length > 0
          ? `Found ${totalMatches} meeting(s) matching "${cleanQuery}".`
          : `No supporting evidence found in your recorded meetings for "${cleanQuery}".`,
      matches,
      citations,
      pagination,
      providerUsed: 'keyword',
    };
  }

  const aiPool = scoredAll.slice(0, 8);
  const contextBlock = aiPool
    .map(({ meeting, matchingSegments }) => {
      const segmentPool =
        matchingSegments.length > 0 ? matchingSegments : (meeting.transcript || []).slice(0, 50);
      const allLines = (meeting.transcript || [])
        .slice(0, 60)
        .map((s) => `[${s.timestampLabel}] ${s.speaker}: ${s.text}`);
      for (const hit of segmentPool) {
        const line = `[${hit.timestampLabel}] ${hit.speaker}: ${hit.text}`;
        if (!allLines.includes(line)) allLines.push(line);
      }
      return `=== Meeting: "${meeting.title}" (${new Date(meeting.startedAt).toISOString().slice(0, 10)}) ===
Summary: ${meeting.notes?.summary || 'N/A'}
Participants: ${(meeting.notes?.participants || []).join(', ') || 'Unspecified'}
Decisions: ${(meeting.notes?.decisions || []).join('; ') || 'None'}
Highlights: ${(meeting.notes?.highlights || []).map((h) => `[${h.timestampLabel} ${h.category}] ${h.text}${h.note ? ` (Note: ${h.note})` : ''}`).join('; ') || 'None'}
Deadlines: ${(meeting.notes?.deadlines || []).map((d) => `${d.item} (${d.date}, Owner: ${d.owner})`).join('; ') || 'None'}
Action Items: ${(meeting.notes?.actionItems || []).map((a) => `${a.task} (Owner: ${a.assignee}, Due: ${a.deadline}, Priority: ${a.priority || 'medium'}, Status: ${a.status})`).join('; ') || 'None'}
Transcript Excerpt:
${allLines.join('\n')}`;
    })
    .join('\n\n');

  const prompt = `Answer the user's question using ONLY the provided meeting records. Cite specific meeting titles, dates, speakers, and timestamps ([HH:MM:SS]). If supporting evidence is NOT present in these meetings, explicitly say "No supporting evidence was found in your meetings." and never fabricate historical decisions.

Question: ${cleanQuery}

Meeting Records (scanned ${scannedCount} total meetings, top ${aiPool.length} relevant below):
${contextBlock}

Return valid JSON:
{
  "answer": "Clear, concise, grounded answer citing meeting titles, dates, and timestamps."
}`;

  try {
    const { text, providerUsed } = await callConfiguredModel(prompt);
    const parsed = parseJsonResponse(text);
    return {
      answer: parsed?.answer || `Found ${totalMatches} relevant meeting(s).`,
      matches,
      citations,
      pagination,
      providerUsed,
    };
  } catch {
    return {
      answer: `Found ${totalMatches} meeting(s) matching "${cleanQuery}".`,
      matches,
      citations,
      pagination,
      providerUsed: 'keyword-fallback',
    };
  }
}

const MAX_CHAT_HISTORY_TURNS = 10;
const MAX_CHAT_CONTEXT_CHARS = 28000;
const RECENT_MODE_MEETING_LIMIT = 4;

const GENERIC_OVERVIEW_TERMS = new Set([
  'task',
  'tasks',
  'action',
  'item',
  'items',
  'pending',
  'completed',
  'responsible',
  'owner',
  'complete',
  'completing',
  'deadline',
  'deadlines',
  'due',
  'decision',
  'decisions',
  'decided',
  'blocker',
  'blockers',
  'risk',
  'risks',
  'issue',
  'issues',
  'highlight',
  'highlights',
  'mentioned',
  'discussed',
  'meeting',
  'meetings',
  'call',
  'calls',
  'sync',
  'said',
  'say',
  'summary',
  'summarize',
  'happened',
]);

function detectChatIntents(text = '') {
  const q = String(text || '');
  return {
    wantsTasks: /\b(task|tasks|action item|action items|todo|to-do|pending|assign|assigned|responsible|owner|completed)\b/i.test(q),
    wantsDeadlines: /\b(deadline|deadlines|due|schedule|timeline|commitment|commitments|when)\b/i.test(q),
    wantsDecisions: /\b(decision|decisions|decided|agreed|approve|approved|conclude|concluded)\b/i.test(q),
    wantsBlockers: /\b(blocker|blockers|risk|risks|issue|issues|problem|problems|challenge|challenges|highlight|highlights)\b/i.test(q),
    wantsMultiSummary: /\b(all|across|compare|comparison|between|summarize|summary|overview|every|last|recent|previous)\b/i.test(q),
    wantsMultiScope:
      /\b(all|across|compare|comparison|between|every|each|both|overall|last\s+\d+|last\s+(?:two|three|four|five|six|seven|eight|nine|ten)|recent\s+meetings|previous\s+meetings)\b/i.test(
        q
      ),
    hasSingularMeetingRef: /\b(that meeting|this meeting|the meeting|same meeting|that call|this call|that sync|previous meeting|earlier meeting|which meeting|a meeting)\b/i.test(
      q
    ),
    hasFollowUpRef:
      /\b(that meeting|this meeting|the meeting|same meeting|that call|that sync|previous meeting|earlier meeting|the previous task|that task|same task|previous task|previous action item|who was responsible|who owns that|what about (?:its|the) deadline|and the deadline|its deadline|their deadline|when is it due|what else|anything else|it|its|that|this|those|them|they|he|she)\b/i.test(
        q
      ),
  };
}

function resolveAnchorMeetingsFromHistory(sanitizedHistory, meetings) {
  const byId = new Map(meetings.map((m) => [String(m._id), m]));
  const anchorIds = new Set();

  // Check most recent turns first for explicit referencedMeetings metadata or title mentions
  for (let i = sanitizedHistory.length - 1; i >= 0; i -= 1) {
    const turn = sanitizedHistory[i];
    if (Array.isArray(turn.referencedMeetings) && turn.referencedMeetings.length > 0) {
      for (const ref of turn.referencedMeetings) {
        const refId = String(ref?.meetingId || ref || '');
        if (byId.has(refId)) anchorIds.add(refId);
      }
      if (anchorIds.size > 0) break;
    }

    const lowerContent = turn.content.toLowerCase();
    for (const m of meetings) {
      const titleLower = String(m.title || '').trim().toLowerCase();
      if (titleLower.length >= 4 && lowerContent.includes(titleLower)) {
        anchorIds.add(String(m._id));
      }
    }
    if (anchorIds.size > 0) break;
  }

  return anchorIds;
}

function buildCompactMeetingContext(meeting, matchingSegments = [], { compactOnly = false } = {}) {
  const dateStr = meeting.startedAt
    ? new Date(meeting.startedAt).toISOString().slice(0, 16).replace('T', ' ')
    : 'Unknown date';
  const notes = meeting.notes || {};
  const actionLines = (notes.actionItems || []).map(
    (a) =>
      `- ${a.task} | Owner: ${a.assignee || 'Unassigned'} | Due: ${a.deadline || 'Unspecified'} | Priority: ${a.priority || 'medium'} | Status: ${a.status || 'pending'}`
  );
  const deadlineLines = (notes.deadlines || []).map(
    (d) => `- ${d.item} | Owner: ${d.owner || 'Unassigned'} | Due: ${d.date || 'Unspecified'}`
  );
  const highlightLines = (notes.highlights || []).map(
    (h) => `- [${h.timestampLabel || '00:00:00'} | ${h.category || 'note'}] ${h.speaker || 'Speaker 1'}: ${h.text}${h.note ? ` (Note: ${h.note})` : ''}`
  );

  if (compactOnly) {
    return `=== Meeting: "${meeting.title || 'Untitled Meeting'}" (${dateStr} UTC) ===
Summary: ${notes.summary || 'None'}
Decisions Count: ${(notes.decisions || []).length} | Action Items Count: ${actionLines.length} | Deadlines Count: ${deadlineLines.length}`;
  }

  const transcriptList = Array.isArray(meeting.transcript) ? meeting.transcript : [];
  const chosenSegments =
    matchingSegments.length > 0
      ? matchingSegments.slice(0, 18)
      : transcriptList.slice(0, 14);
  const transcriptLines = chosenSegments.map(
    (s) => `[${s.timestampLabel || '00:00:00'}] ${s.speaker || 'Speaker 1'}: ${s.text}`
  );

  return [
    `=== Meeting: "${meeting.title || 'Untitled Meeting'}" (${dateStr} UTC, Duration: ${Math.round((meeting.durationSeconds || 0) / 60)}m) ===`,
    `Participants: ${(notes.participants || []).join(', ') || 'Unspecified'}`,
    `Summary: ${notes.summary || 'None'}`,
    `Key Points:\n${(notes.keyPoints || []).map((k) => `- ${k}`).join('\n') || '- None'}`,
    `Confirmed Decisions:\n${(notes.decisions || []).map((d) => `- ${d}`).join('\n') || '- None recorded'}`,
    `Action Items:\n${actionLines.join('\n') || '- None recorded'}`,
    `Deadlines & Commitments:\n${deadlineLines.join('\n') || '- None specified'}`,
    highlightLines.length > 0 ? `Highlights, Risks & Blockers:\n${highlightLines.join('\n')}` : null,
    transcriptLines.length > 0 ? `Relevant Transcript Excerpts:\n${transcriptLines.join('\n')}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

function serializeMeetingSummaryRef(meeting) {
  return {
    meetingId: String(meeting._id),
    title: meeting.title,
    startedAt: meeting.startedAt,
    durationSeconds: meeting.durationSeconds,
  };
}

function formatIsoDateShort(dateVal) {
  if (!dateVal) return 'Unknown date';
  const d = new Date(dateVal);
  return Number.isNaN(d.getTime()) ? 'Unknown date' : d.toISOString().slice(0, 10);
}

/**
 * Conversational AI meeting assistant backed by Gemini (`callConfiguredModel`).
 * Supports explicit context selection (All / Recent / Specific meeting), follow-up
 * resolution across assistant & user history, ambiguity clarification prompts, and
 * strict zero-hallucination grounding with source meeting citations.
 */
export async function chatWithMeetingsAI(
  message,
  meetings = [],
  { history = [], contextMode = 'all', explicitMeetingId = null, _callModel = null } = {}
) {
  const cleanMessage = String(message || '').trim();
  if (!cleanMessage) {
    const err = new Error('A question or message is required.');
    err.status = 400;
    throw err;
  }

  const normalizedMode = explicitMeetingId
    ? 'specific'
    : contextMode === 'recent'
      ? 'recent'
      : 'all';

  if (!Array.isArray(meetings) || meetings.length === 0) {
    return {
      reply:
        'You do not have any recorded meetings yet. Record a meeting first and then ask me about decisions, action items, deadlines, or discussions.',
      referencedMeetings: [],
      citations: [],
      needsClarification: false,
      clarificationCandidates: [],
      contextMode: normalizedMode,
      totalMeetingsScanned: 0,
      contextMeetingsCount: 0,
      providerUsed: 'none',
    };
  }

  const sanitizedHistory = (Array.isArray(history) ? history : [])
    .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string' && h.content.trim())
    .slice(-MAX_CHAT_HISTORY_TURNS)
    .map((h) => ({
      role: h.role,
      content: h.content.trim().slice(0, 1500),
      referencedMeetings: Array.isArray(h.referencedMeetings)
        ? h.referencedMeetings
            .slice(0, 8)
            .map((rm) => ({
              meetingId: String(rm?.meetingId || '').trim(),
              title: String(rm?.title || '').trim(),
            }))
            .filter((rm) => rm.meetingId || rm.title)
        : [],
    }));

  const sortedByDateAll = [...meetings].sort(
    (a, b) => new Date(b.startedAt || b.createdAt || 0) - new Date(a.startedAt || a.createdAt || 0)
  );

  // Restrict candidate pool strictly according to explicit meeting selection or contextMode
  let candidateMeetings = sortedByDateAll;
  if (explicitMeetingId) {
    candidateMeetings = sortedByDateAll.filter(
      (m) => String(m._id) === String(explicitMeetingId)
    );
  } else if (normalizedMode === 'recent') {
    const requestedRecent = extractRecencyCount(cleanMessage);
    const limit = requestedRecent > 0 ? Math.min(8, Math.max(RECENT_MODE_MEETING_LIMIT, requestedRecent)) : RECENT_MODE_MEETING_LIMIT;
    candidateMeetings = sortedByDateAll.slice(0, limit);
  }

  if (candidateMeetings.length === 0) {
    return {
      reply: 'I could not find the selected meeting in your records.',
      referencedMeetings: [],
      citations: [],
      needsClarification: false,
      clarificationCandidates: [],
      contextMode: normalizedMode,
      totalMeetingsScanned: meetings.length,
      contextMeetingsCount: 0,
      providerUsed: 'none',
    };
  }

  const intents = detectChatIntents(cleanMessage);
  const directTerms = extractSearchTerms(cleanMessage);
  const specificTopicTerms = directTerms.filter((term) => !GENERIC_OVERVIEW_TERMS.has(term));
  const lastTwoTurnsText = sanitizedHistory
    .slice(-4)
    .map((h) => h.content)
    .join(' ');
  const isFollowUpQuery =
    sanitizedHistory.length > 0 &&
    (intents.hasFollowUpRef || directTerms.length <= 2 || specificTopicTerms.length === 0);

  const combinedForRetrieval = isFollowUpQuery
    ? `${lastTwoTurnsText} ${cleanMessage}`.trim()
    : cleanMessage;

  const terms = extractSearchTerms(combinedForRetrieval);
  const directRecencyCount = extractRecencyCount(cleanMessage);
  const recencyCount =
    directRecencyCount > 0 || !isFollowUpQuery || intents.hasSingularMeetingRef
      ? directRecencyCount
      : extractRecencyCount(combinedForRetrieval);

  const directTitleMatchIds = new Set(
    candidateMeetings
      .filter((m) => {
        const t = String(m.title || '').trim().toLowerCase();
        return t.length >= 4 && cleanMessage.toLowerCase().includes(t);
      })
      .map((m) => String(m._id))
  );

  const priorAnchorIds =
    !explicitMeetingId && isFollowUpQuery && directTitleMatchIds.size === 0 && !intents.wantsMultiScope && recencyCount === 0
      ? resolveAnchorMeetingsFromHistory(sanitizedHistory, candidateMeetings)
      : new Set();

  const hasBroadIntent =
    intents.wantsTasks ||
    intents.wantsDeadlines ||
    intents.wantsDecisions ||
    intents.wantsBlockers ||
    intents.wantsMultiSummary;

  const recencyIds = new Set(
    recencyCount > 0 ? candidateMeetings.slice(0, recencyCount).map((m) => String(m._id)) : []
  );

  const scored = candidateMeetings.map((m) => {
    const idStr = String(m._id);
    const notes = m.notes || {};
    const titleLower = String(m.title || '').toLowerCase();
    const notesText = [
      notes.summary || '',
      ...(notes.decisions || []),
      ...(notes.keyPoints || []),
      ...(notes.participants || []),
      ...(notes.highlights || []).map((h) => `${h.text} ${h.note || ''} ${h.category || ''}`),
      ...(notes.deadlines || []).map((d) => `${d.item} ${d.date} ${d.owner}`),
      ...(notes.actionItems || []).map(
        (a) => `${a.task} ${a.description || ''} ${a.assignee} ${a.deadline} ${a.status}`
      ),
    ]
      .join('\n')
      .toLowerCase();

    let score = 0;
    for (const term of directTerms) {
      if (titleLower.includes(term)) score += 5;
      if (notesText.includes(term)) score += 3;
    }
    if (isFollowUpQuery && (score === 0 || directTerms.length <= 3)) {
      for (const term of terms) {
        if (titleLower.includes(term)) score += 3;
        if (notesText.includes(term)) score += 2;
      }
    }

    const matchingSegments = (m.transcript || [])
      .filter((seg) => terms.some((term) => String(seg.text || '').toLowerCase().includes(term)))
      .slice(0, 14);
    if (matchingSegments.length > 0) {
      score += Math.min(8, matchingSegments.length * 2);
    }

    if (intents.wantsTasks && (notes.actionItems || []).length > 0) score += 4;
    if (
      intents.wantsDeadlines &&
      ((notes.deadlines || []).length > 0 ||
        (notes.actionItems || []).some((a) => a.deadline && !/^unspecified$/i.test(a.deadline)))
    ) {
      score += 4;
    }
    if (intents.wantsDecisions && (notes.decisions || []).length > 0) score += 4;
    if (
      intents.wantsBlockers &&
      (notes.highlights || []).some((h) => ['risk', 'blocker', 'question'].includes(h.category))
    ) {
      score += 4;
    }
    if (recencyIds.has(idStr)) score += 25;
    if (directTitleMatchIds.has(idStr)) score += 30;
    if (priorAnchorIds.has(idStr)) score += 20;

    return { meeting: m, score, matchingSegments };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (
      new Date(b.meeting.startedAt || b.meeting.createdAt || 0) -
      new Date(a.meeting.startedAt || a.meeting.createdAt || 0)
    );
  });

  // Ambiguity check: ask the user instead of merging unrelated meetings when
  // multiple meetings tie or score closely on an ambiguous / singular query
  if (
    !explicitMeetingId &&
    !intents.wantsMultiScope &&
    directTitleMatchIds.size !== 1 &&
    recencyCount === 0 &&
    scored.length >= 2
  ) {
    const ambiguousPriorFollowUp =
      intents.hasSingularMeetingRef && priorAnchorIds.size >= 2;

    const top = scored[0];
    const second = scored[1];
    const closeScores =
      top.score >= 3 &&
      second.score >= 3 &&
      top.score - second.score <= 2 &&
      second.score >= top.score * 0.75;

    const isFocusedAmbiguousQuery =
      specificTopicTerms.length >= 1 || intents.hasSingularMeetingRef;

    // Exclude already-unambiguous single-anchor follow-up unless query itself asks about a shared topic across meetings
    const notSingleAnchoredFollowUp =
      priorAnchorIds.size !== 1 || intents.hasSingularMeetingRef && priorAnchorIds.size >= 2;

    if (ambiguousPriorFollowUp || (closeScores && isFocusedAmbiguousQuery && notSingleAnchoredFollowUp)) {
      const candidates = (
        ambiguousPriorFollowUp
          ? scored.filter((item) => priorAnchorIds.has(String(item.meeting._id)))
          : scored.filter(
              (item) =>
                item.score >= 3 &&
                top.score - item.score <= 2 &&
                item.score >= top.score * 0.75
            )
      )
        .slice(0, 4)
        .map((item) => item.meeting);

      if (candidates.length >= 2) {
        const candidateRefs = candidates.map(serializeMeetingSummaryRef);
        const bulletList = candidates
          .map((m) => `- **${m.title}** (${formatIsoDateShort(m.startedAt)})`)
          .join('\n');

        return {
          reply: `Multiple meetings match your question closely. Which meeting did you mean?\n${bulletList}\n\nPlease reply with the meeting name or select a specific meeting above so I don't mix unrelated details.`,
          referencedMeetings: candidateRefs,
          clarificationCandidates: candidateRefs,
          needsClarification: true,
          citations: [],
          contextMode: normalizedMode,
          totalMeetingsScanned: meetings.length,
          contextMeetingsCount: candidates.length,
          providerUsed: 'clarification',
        };
      }
    }
  }

  const maxToSelect = explicitMeetingId ? 1 : Math.min(8, Math.max(recencyCount || 0, 6));
  let selected = [];
  if (explicitMeetingId) {
    selected = scored.slice(0, 1);
  } else if (recencyCount > 0) {
    selected = scored
      .filter((item) => recencyIds.has(String(item.meeting._id)) || item.score > 4)
      .slice(0, maxToSelect);
  } else if (priorAnchorIds.size > 0 && !intents.wantsMultiScope) {
    selected = scored
      .filter((item) => priorAnchorIds.has(String(item.meeting._id)) || item.score >= 8)
      .slice(0, maxToSelect);
  } else {
    selected = scored.filter((item) => item.score > 0).slice(0, maxToSelect);
  }

  let noDirectMatches = false;
  if (selected.length === 0) {
    noDirectMatches = !hasBroadIntent && sanitizedHistory.length === 0 && !explicitMeetingId;
    selected = scored.slice(0, hasBroadIntent || sanitizedHistory.length > 0 ? 4 : 3);
  }

  let contextChars = 0;
  const contextBlocks = [];
  const includedPool = [];
  for (let i = 0; i < selected.length; i += 1) {
    const item = selected[i];
    const block = buildCompactMeetingContext(item.meeting, item.matchingSegments, {
      compactOnly: noDirectMatches,
    });
    if (contextChars + block.length > MAX_CHAT_CONTEXT_CHARS && contextBlocks.length > 0) {
      break;
    }
    contextChars += block.length;
    contextBlocks.push(`[Record #${i + 1}]\n${block}`);
    includedPool.push(item);
  }

  const historySection =
    sanitizedHistory.length > 0
      ? sanitizedHistory
          .map((turn) => {
            const refSuffix =
              turn.referencedMeetings?.length > 0
                ? ` [Referenced: ${turn.referencedMeetings.map((r) => r.title || r.meetingId).join(', ')}]`
                : '';
            return `${turn.role === 'user' ? 'User' : 'Assistant'}: ${turn.content}${refSuffix}`;
          })
          .join('\n')
      : 'None (start of conversation)';

  const scopeNote = explicitMeetingId
    ? `Context Scope: Restricted strictly to the single selected meeting "${includedPool[0]?.meeting?.title || 'Selected Meeting'}".`
    : normalizedMode === 'recent'
      ? `Context Scope: Recent meetings (${includedPool.length} most recent).`
      : `Context Scope: All user meetings (Total user meetings: ${meetings.length}, Retrieved below: ${includedPool.length}).`;

  const prompt = `You are Vinxa AI, an intelligent conversational meeting assistant.
Answer the user's latest question accurately using ONLY the retrieved meeting records below and the prior conversation turns.

STRICT GROUNDING & RESPONSE RULES:
1. Give direct, concise, professional answers.
2. Use bullet points ("- ...") when listing multiple points, decisions, tasks, deadlines, or comparisons.
3. Always mention the source meeting title(s) and date(s) in your answer, and cite speakers/timestamps ([HH:MM:SS]) when referencing discussions.
4. Resolve follow-up references ("that meeting", "the previous task", "who was responsible?", "what about its deadline?") using Conversation History and its referenced meetings.
5. Clearly distinguish confirmed decisions from suggestions, discussions, or open questions.
6. For multi-meeting or comparison questions, compare all relevant meetings explicitly.
7. NEVER invent facts, decisions, task owners, or deadlines. Use "Unassigned" or "Not specified" if absent.
8. If the requested information is NOT present in the provided meeting records, state clearly: "I could not find that information in your available meeting records."

Conversation History:
${historySection}

Latest User Question:
${cleanMessage}

${scopeNote}
Available Meeting Records:
${contextBlocks.join('\n\n')}

Return ONLY valid JSON matching this schema:
{
  "answer": "Your concise, grounded, markdown-friendly answer.",
  "referencedIndices": [1]
}
Where "referencedIndices" is an array of 1-based Record numbers ([Record #1], etc.) you actually cited or relied upon (or [] if none matched).`;

  const runModel = typeof _callModel === 'function' ? _callModel : callConfiguredModel;
  const { text, providerUsed } = await runModel(prompt);

  let parsed = null;
  try {
    parsed = parseJsonResponse(text);
  } catch {
    parsed = null;
  }

  const reply =
    (parsed && typeof parsed.answer === 'string' && parsed.answer.trim()) ||
    String(text || '').trim() ||
    'I could not generate an answer from the available meeting records.';

  const notFoundReply = /could not find that information/i.test(reply);
  let referencedPool = includedPool;
  if (Array.isArray(parsed?.referencedIndices)) {
    const validIdx = parsed.referencedIndices
      .map((n) => Number(n) - 1)
      .filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < includedPool.length);
    if (validIdx.length > 0) {
      referencedPool = [...new Set(validIdx)].map((idx) => includedPool[idx]);
    } else if (parsed.referencedIndices.length === 0) {
      referencedPool = explicitMeetingId && !notFoundReply ? includedPool : [];
    }
  } else if (noDirectMatches) {
    referencedPool = [];
  } else if (explicitMeetingId && !notFoundReply) {
    referencedPool = includedPool;
  }

  const referencedMeetings = referencedPool.map(({ meeting }) => serializeMeetingSummaryRef(meeting));

  const citations = referencedPool.flatMap(({ meeting, matchingSegments }) =>
    (matchingSegments || []).slice(0, 3).map((seg) => ({
      meetingId: String(meeting._id),
      title: meeting.title,
      startedAt: meeting.startedAt,
      segmentId: seg.segmentId || null,
      timestampLabel: seg.timestampLabel || '00:00:00',
      speaker: seg.speaker || 'Speaker 1',
      excerpt: seg.text,
      sourceType: 'transcript',
    }))
  );

  return {
    reply,
    referencedMeetings,
    clarificationCandidates: [],
    needsClarification: false,
    citations,
    contextMode: normalizedMode,
    totalMeetingsScanned: meetings.length,
    contextMeetingsCount: includedPool.length,
    providerUsed: providerUsed || 'gemini',
  };
}

export async function getOutboundNetworkInfo({ _fetch = null } = {}) {
  const fetchFn = typeof _fetch === 'function' ? _fetch : fetch;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetchFn('https://ipinfo.io/json', { signal: controller.signal });
    clearTimeout(timer);
    if (!res?.ok) {
      return { available: false, ip: null, country: null, region: null };
    }
    const info = await res.json();
    return {
      available: Boolean(info?.ip || info?.country),
      ip: info?.ip || null,
      country: info?.country || null,
      region: info?.region || null,
    };
  } catch {
    return { available: false, ip: null, country: null, region: null };
  }
}

/**
 * Sends a minimal text-only Gemini request and returns sanitized diagnostics
 * (without ever exposing API keys, tokens, or credentials).
 */
export async function runMinimalGeminiDiagnostic({
  _generateContent = null,
  _fetch = null,
  includeNetworkInfo = true,
} = {}) {
  const endpointMode =
    process.env.GOOGLE_GENAI_USE_VERTEXAI === 'true'
      ? 'Vertex AI'
      : 'Google AI Studio (generativelanguage.googleapis.com)';
  const keyConfigured = Boolean(env.geminiApiKey);
  const deployment = {
    isRenderBackend: Boolean(env.isRenderBackend),
    renderRegion: env.renderRegion || null,
    deployedGitCommit: env.deployedGitCommit || null,
    nodeEnv: env.nodeEnv,
  };
  const fallbackModels = getConfiguredGeminiCandidates();
  const outboundNetwork = includeNetworkInfo
    ? await getOutboundNetworkInfo({ _fetch })
    : { available: false, ip: null, country: null, region: null };

  if (!keyConfigured && typeof _generateContent !== 'function') {
    return {
      ok: false,
      configured: false,
      model: env.geminiModel,
      selectedModel: env.geminiModel,
      fallbackModels,
      endpointMode,
      httpStatus: null,
      classification: 'missing_key',
      category: 'missing_key',
      outboundNetwork,
      deployment,
      userMessage: 'GEMINI_API_KEY is not configured on the server.',
    };
  }

  try {
    const ai =
      typeof _generateContent === 'function' ? null : new GoogleGenAI({ apiKey: env.geminiApiKey });
    const response = await withTimeout(
      typeof _generateContent === 'function'
        ? _generateContent({ model: env.geminiModel, prompt: 'Ping' })
        : ai.models.generateContent({
            model: env.geminiModel,
            contents: 'Respond strictly with JSON: {"ok":true}',
            config: { temperature: 0, responseMimeType: 'application/json' },
          }),
      AI_REQUEST_TIMEOUT_MS,
      `Gemini diagnostic (${env.geminiModel})`
    );
    return {
      ok: true,
      configured: true,
      model: env.geminiModel,
      selectedModel: env.geminiModel,
      fallbackModels,
      endpointMode,
      httpStatus: 200,
      classification: 'success',
      category: 'success',
      outboundNetwork,
      deployment,
      responseLength: String(response?.text || '').length,
    };
  } catch (err) {
    const info = classifyProviderError('gemini', err, env.geminiModel);
    return {
      ok: false,
      configured: keyConfigured,
      model: env.geminiModel,
      selectedModel: env.geminiModel,
      fallbackModels,
      endpointMode,
      httpStatus: info.httpStatus,
      apiStatus: info.apiStatus,
      classification: info.category,
      category: info.category,
      outboundNetwork,
      deployment,
      userMessage: info.userMessage,
      sanitizedDetail: info.sanitizedDetail,
    };
  }
}
