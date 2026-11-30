import { GoogleGenAI } from '@google/genai';
import OpenAI from 'openai';
import { env, getProviderReadiness } from '../config/env.js';

export function buildFormattedTranscript(transcriptSegments = []) {
  return transcriptSegments
    .map((seg) => `[${seg.timestampLabel || '00:00:00'}] ${seg.speaker || 'Speaker 1'}: ${seg.text}`)
    .join('\n');
}

export function buildMeetingExtractionPrompt(title, formattedTranscript) {
  return `You are Vinxa's AI Meeting Intelligence engine. Analyze the following meeting transcript strictly and produce structured meeting notes.

CRITICAL GROUNDING RULES:
1. Only include facts, decisions, action items, deadlines, and participants explicitly supported by the transcript.
2. NEVER invent decisions, speakers, task owners, or deadlines that are absent from the transcript.
3. If an action item's owner is unclear or not mentioned, set "assignee" to "Unassigned".
4. If a deadline is not mentioned, set "deadline" to "Unspecified".
5. If no decisions were made, return an empty array for "decisions".
6. If no deadlines were stated, return an empty array for "deadlines".

Meeting Title: ${title || 'Untitled Meeting'}

Transcript:
${formattedTranscript}

Return ONLY valid JSON matching this exact structure:
{
  "summary": "Concise 2-4 sentence summary strictly grounded in the transcript.",
  "keyPoints": ["Key discussion point 1", "Key discussion point 2"],
  "decisions": ["Explicit decision made"],
  "actionItems": [
    {
      "task": "Actionable task description",
      "assignee": "Person name or Speaker label or Unassigned",
      "deadline": "Mentioned deadline or Unspecified",
      "status": "pending"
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
      "text": "Exact notable quote or insight from the transcript",
      "timestampLabel": "00:00:04",
      "category": "decision"
    }
  ]
}
For "highlights.category", use only one of: "decision", "action", "key_point", "question".`;
}

export function normalizeExtractedNotes(parsed, transcriptSegments = []) {
  const uniqueSpeakers = [
    ...new Set(transcriptSegments.map((s) => s.speaker).filter(Boolean)),
  ];

  const validCategories = new Set(['decision', 'action', 'key_point', 'question']);

  return {
    summary: typeof parsed?.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim()
      : 'No summary available from the recorded transcript.',
    keyPoints: Array.isArray(parsed?.keyPoints)
      ? parsed.keyPoints.map((x) => String(x).trim()).filter(Boolean)
      : [],
    decisions: Array.isArray(parsed?.decisions)
      ? parsed.decisions.map((x) => String(x).trim()).filter(Boolean)
      : [],
    actionItems: Array.isArray(parsed?.actionItems)
      ? parsed.actionItems
          .filter((a) => a && typeof a.task === 'string' && a.task.trim())
          .map((a) => ({
            task: a.task.trim(),
            assignee: a.assignee && String(a.assignee).trim() ? String(a.assignee).trim() : 'Unassigned',
            deadline: a.deadline && String(a.deadline).trim() ? String(a.deadline).trim() : 'Unspecified',
            status: ['pending', 'in_progress', 'completed'].includes(a.status) ? a.status : 'pending',
          }))
      : [],
    deadlines: Array.isArray(parsed?.deadlines)
      ? parsed.deadlines
          .filter((d) => d && typeof d.item === 'string' && d.item.trim())
          .map((d) => ({
            item: d.item.trim(),
            date: d.date && String(d.date).trim() ? String(d.date).trim() : 'Unspecified',
            owner: d.owner && String(d.owner).trim() ? String(d.owner).trim() : 'Unassigned',
          }))
      : [],
    participants:
      Array.isArray(parsed?.participants) && parsed.participants.length > 0
        ? parsed.participants.map((p) => String(p).trim()).filter(Boolean)
        : uniqueSpeakers,
    highlights: Array.isArray(parsed?.highlights)
      ? parsed.highlights
          .filter((h) => h && typeof h.text === 'string' && h.text.trim())
          .map((h) => ({
            speaker: h.speaker && String(h.speaker).trim() ? String(h.speaker).trim() : 'Speaker 1',
            text: h.text.trim(),
            timestampLabel: h.timestampLabel && String(h.timestampLabel).trim() ? String(h.timestampLabel).trim() : '00:00:00',
            category: validCategories.has(h.category) ? h.category : 'key_point',
          }))
      : [],
  };
}

function parseJsonResponse(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

async function callGeminiWithFallback(prompt) {
  const ai = new GoogleGenAI({ apiKey: env.geminiApiKey });
  const candidates = [
    ...new Set([
      env.geminiModel,
      'gemini-2.0-flash',
      'gemini-2.0-flash-lite',
      'gemini-1.5-flash',
      'gemini-1.5-flash-8b',
      'gemini-flash-latest',
    ].filter(Boolean)),
  ];

  let lastError = null;
  for (const model of candidates) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          temperature: 0.1,
          responseMimeType: 'application/json',
        },
      });
      return { text: response.text, providerUsed: `gemini:${model}` };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

async function callOpenAI(prompt) {
  const openai = new OpenAI({ apiKey: env.openaiApiKey });
  const completion = await openai.chat.completions.create({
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
  });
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
        return await callOpenAI(prompt);
      }
      throw geminiErr;
    }
  }

  try {
    return await callOpenAI(prompt);
  } catch (openaiErr) {
    if (env.aiProvider === 'auto' && env.geminiApiKey) {
      return await callGeminiWithFallback(prompt);
    }
    throw openaiErr;
  }
}

export async function generateMeetingNotes(transcriptSegments = [], meetingTitle = 'Untitled Meeting') {
  const uniqueSpeakers = [...new Set(transcriptSegments.map((s) => s.speaker).filter(Boolean))];

  if (!transcriptSegments || transcriptSegments.length === 0) {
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
    };
  }

  const formattedTranscript = buildFormattedTranscript(transcriptSegments);
  const prompt = buildMeetingExtractionPrompt(meetingTitle, formattedTranscript);

  try {
    const { text, providerUsed } = await callConfiguredModel(prompt);
    const parsed = parseJsonResponse(text);
    const normalized = normalizeExtractedNotes(parsed, transcriptSegments);
    return {
      ...normalized,
      generatedAt: new Date(),
      providerUsed,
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
      };
    }
    throw err;
  }
}

export async function searchMeetingsWithAI(query, meetings = []) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery) {
    return { answer: '', matches: [] };
  }

  const terms = cleanQuery
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 1);

  const scored = meetings
    .map((m) => {
      const haystack = [
        m.title || '',
        m.notes?.summary || '',
        ...(m.notes?.decisions || []),
        ...(m.notes?.keyPoints || []),
        ...(m.notes?.actionItems || []).map((a) => `${a.task} ${a.assignee} ${a.deadline}`),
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
        .slice(0, 3);

      return { meeting: m, score, matchingSegments };
    })
    .filter((item) => item.score > 0 || meetings.length <= 5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  const matches = scored.map(({ meeting, matchingSegments }) => ({
    meetingId: String(meeting._id),
    title: meeting.title,
    startedAt: meeting.startedAt,
    durationSeconds: meeting.durationSeconds,
    summary: meeting.notes?.summary || '',
    matchingSegments,
  }));

  const { aiProvider } = getProviderReadiness();
  if (!aiProvider || scored.length === 0) {
    return {
      answer:
        scored.length > 0
          ? `Found ${matches.length} meeting(s) matching "${cleanQuery}".`
          : `No meetings matched "${cleanQuery}".`,
      matches,
      providerUsed: 'keyword',
    };
  }

  const contextBlock = scored
    .map(({ meeting }) => {
      const transcriptPreview = (meeting.transcript || [])
        .slice(0, 40)
        .map((s) => `[${s.timestampLabel}] ${s.speaker}: ${s.text}`)
        .join('\n');
      return `=== Meeting: "${meeting.title}" (${new Date(meeting.startedAt).toISOString().slice(0, 10)}) ===
Summary: ${meeting.notes?.summary || 'N/A'}
Decisions: ${(meeting.notes?.decisions || []).join('; ') || 'None'}
Action Items: ${(meeting.notes?.actionItems || []).map((a) => `${a.task} (Owner: ${a.assignee}, Due: ${a.deadline})`).join('; ') || 'None'}
Transcript Excerpt:
${transcriptPreview}`;
    })
    .join('\n\n');

  const prompt = `Answer the user's question using ONLY the provided meeting records. Cite the specific meeting title(s) and speaker(s). If the answer is not present in the meetings, state that clearly.

Question: ${cleanQuery}

Meeting Records:
${contextBlock}

Return valid JSON:
{
  "answer": "Clear, concise, grounded answer citing meeting titles."
}`;

  try {
    const { text, providerUsed } = await callConfiguredModel(prompt);
    const parsed = parseJsonResponse(text);
    return {
      answer: parsed?.answer || `Found ${matches.length} relevant meeting(s).`,
      matches,
      providerUsed,
    };
  } catch {
    return {
      answer: `Found ${matches.length} meeting(s) matching "${cleanQuery}".`,
      matches,
      providerUsed: 'keyword-fallback',
    };
  }
}
