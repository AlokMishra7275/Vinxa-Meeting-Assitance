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
      "text": "Notable quote or insight from the transcript",
      "timestampLabel": "00:00:04",
      "category": "decision"
    }
  ]
}
For "actionItems[].priority", use only "low", "medium", or "high".
For "highlights.category", use only one of: "decision", "action", "key_point", "question".`;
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

  const validCategories = new Set(['decision', 'action', 'key_point', 'question']);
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
          .map((h) => ({
            speaker: cleanOptionalLabel(h.speaker, 'Speaker 1'),
            text: h.text.trim(),
            timestampLabel: cleanOptionalLabel(h.timestampLabel, '00:00:00'),
            category: validCategories.has(h.category) ? h.category : 'key_point',
          }))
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

function summarizeProviderError(err) {
  const msg = String(err?.message || err || 'Unknown AI error');
  return msg.length > 240 ? `${msg.slice(0, 240)}...` : msg;
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms.`)), ms)
    ),
  ]);
}

async function callGeminiWithFallback(prompt) {
  if (!env.geminiApiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const ai = new GoogleGenAI({ apiKey: env.geminiApiKey });
  const candidates = [
    ...new Set([
      env.geminiModel,
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-flash-lite-latest',
      'gemini-3-flash-preview',
      'gemini-3.8-flash',
      'gemini-3.7-flash',
      'gemini-3.5-flash',
    ].filter(Boolean)),
  ];

  let lastError = null;
  for (const model of candidates) {
    try {
      const response = await withTimeout(
        ai.models.generateContent({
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
      console.warn(
        `[AI] Gemini model ${model} failed (${err?.status || 'err'}): ${summarizeProviderError(err)}`
      );
      lastError = err;
    }
  }
  throw lastError;
}

async function callOpenAI(prompt) {
  const openai = new OpenAI({ apiKey: env.openaiApiKey });
  const completion = await withTimeout(
    openai.chat.completions.create({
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
}

async function callConfiguredModel(prompt) {
  const { aiProvider } = getProviderReadiness();
  if (!aiProvider) {
    throw new Error('NO_AI_PROVIDER_CONFIGURED');
  }

  if (aiProvider === 'gemini') {
    try {
      return await callGeminiWithFallback(prompt);
    } catch (geminiErr) {
      if (env.aiProvider === 'auto' && env.openaiApiKey) {
        try {
          return await callOpenAI(prompt);
        } catch (openaiErr) {
          throw new Error(
            `Gemini failed (${summarizeProviderError(geminiErr)}); OpenAI fallback failed (${summarizeProviderError(openaiErr)})`
          );
        }
      }
      throw geminiErr;
    }
  }

  try {
    return await callOpenAI(prompt);
  } catch (openaiErr) {
    if (env.aiProvider === 'auto' && env.geminiApiKey) {
      try {
        return await callGeminiWithFallback(prompt);
      } catch (geminiErr) {
        throw new Error(
          `OpenAI failed (${summarizeProviderError(openaiErr)}); Gemini fallback failed (${summarizeProviderError(geminiErr)})`
        );
      }
    }
    throw openaiErr;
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
export async function translateTranscriptSegments(transcriptSegments = [], targetLanguage = 'en') {
  const cleanSegments = deduplicateTranscriptSegments(transcriptSegments);
  const targetMeta = resolveDeepgramLanguageConfig(targetLanguage);
  const targetLabel = targetMeta?.label || 'English';

  if (cleanSegments.length === 0) {
    return {
      targetLanguage: targetMeta?.code || targetLanguage,
      targetLabel,
      translatedAt: new Date(),
      providerUsed: 'none',
      segments: [],
    };
  }

  const bounded = cleanSegments.slice(0, 120);
  const payload = bounded.map((s) => ({
    segmentId: s.segmentId,
    text: s.text,
  }));

  const prompt = `Translate each transcript segment accurately into ${targetLabel} (${targetMeta?.code || targetLanguage}).
Preserve technical terms, product names, and personal names cleanly. Keep every segmentId unchanged.
Return ONLY valid JSON:
{
  "translations": [
    { "segmentId": "id", "translatedText": "translated line in ${targetLabel}" }
  ]
}

Segments:
${JSON.stringify(payload)}`;

  const { text, providerUsed } = await callConfiguredModel(prompt);
  const parsed = parseJsonResponse(text);
  const byId = new Map(
    (Array.isArray(parsed?.translations) ? parsed.translations : []).map((row) => [
      String(row?.segmentId || ''),
      String(row?.translatedText || '').trim(),
    ])
  );

  return {
    targetLanguage: targetMeta?.code || targetLanguage,
    targetLabel,
    translatedAt: new Date(),
    providerUsed,
    segments: bounded.map((s, idx) => {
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

export async function searchMeetingsWithAI(query, meetings = []) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return { answer: '', matches: [], citations: [] };
  }

  const terms = extractSearchTerms(cleanQuery);

  const scored = meetings
    .map((m) => {
      const haystack = [
        m.title || '',
        m.notes?.summary || '',
        ...(m.notes?.decisions || []),
        ...(m.notes?.keyPoints || []),
        ...(m.notes?.participants || []),
        ...(m.notes?.highlights || []).map((h) => `${h.text} ${h.note || ''}`),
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
        .filter((seg) => terms.some((term) => seg.text.toLowerCase().includes(term)))
        .slice(0, 5);

      if (matchingSegments.length > 0) score += 1;

      return { meeting: m, score, matchingSegments };
    })
    .filter((item) => item.score > 0 || meetings.length <= 5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  const matches = scored.map(({ meeting, matchingSegments }) => ({
    meetingId: String(meeting._id),
    title: meeting.title,
    startedAt: meeting.startedAt,
    durationSeconds: meeting.durationSeconds,
    summary: meeting.notes?.summary || '',
    matchingSegments,
  }));

  const citations = scored.flatMap(({ meeting, matchingSegments }) =>
    matchingSegments.map((seg) => ({
      meetingId: String(meeting._id),
      title: meeting.title,
      startedAt: meeting.startedAt,
      segmentId: seg.segmentId || null,
      timestampLabel: seg.timestampLabel || '00:00:00',
      speaker: seg.speaker || 'Speaker 1',
      excerpt: seg.text,
    }))
  );

  const { aiProvider } = getProviderReadiness();
  if (!aiProvider || scored.length === 0) {
    return {
      answer:
        scored.length > 0
          ? `Found ${matches.length} meeting(s) matching "${cleanQuery}".`
          : `No supporting evidence found in your recorded meetings for "${cleanQuery}".`,
      matches,
      citations,
      providerUsed: 'keyword',
    };
  }

  const contextBlock = scored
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
Deadlines: ${(meeting.notes?.deadlines || []).map((d) => `${d.item} (${d.date}, Owner: ${d.owner})`).join('; ') || 'None'}
Action Items: ${(meeting.notes?.actionItems || []).map((a) => `${a.task} (Owner: ${a.assignee}, Due: ${a.deadline}, Priority: ${a.priority || 'medium'}, Status: ${a.status})`).join('; ') || 'None'}
Transcript Excerpt:
${allLines.join('\n')}`;
    })
    .join('\n\n');

  const prompt = `Answer the user's question using ONLY the provided meeting records. Cite specific meeting titles, dates, speakers, and timestamps ([HH:MM:SS]). If supporting evidence is NOT present in these meetings, explicitly say "No supporting evidence was found in your meetings." and never fabricate historical decisions.

Question: ${cleanQuery}

Meeting Records:
${contextBlock}

Return valid JSON:
{
  "answer": "Clear, concise, grounded answer citing meeting titles, dates, and timestamps."
}`;

  try {
    const { text, providerUsed } = await callConfiguredModel(prompt);
    const parsed = parseJsonResponse(text);
    return {
      answer: parsed?.answer || `Found ${matches.length} relevant meeting(s).`,
      matches,
      citations,
      providerUsed,
    };
  } catch {
    return {
      answer: `Found ${matches.length} meeting(s) matching "${cleanQuery}".`,
      matches,
      citations,
      providerUsed: 'keyword-fallback',
    };
  }
}
