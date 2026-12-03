import { Router } from 'express';
import mongoose from 'mongoose';
import { requireAuth } from '../middleware/auth.js';
import { Meeting } from '../models/Meeting.js';
import { chatWithMeetingsAI, sanitizeProviderText } from '../services/aiService.js';

export function createChatRouter({ chatFn = chatWithMeetingsAI, authMiddleware = requireAuth } = {}) {
  const router = Router();
  router.use(authMiddleware);

  const MAX_MESSAGE_LENGTH = 2000;

  router.post('/', async (req, res) => {
  try {
    const { message, history = [], meetingId = null } = req.body || {};

    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'A question or message is required.' });
    }
    const cleanMessage = message.trim();
    if (cleanMessage.length > MAX_MESSAGE_LENGTH) {
      return res
        .status(400)
        .json({ error: `Message must not exceed ${MAX_MESSAGE_LENGTH} characters.` });
    }
    if (history !== undefined && !Array.isArray(history)) {
      return res.status(400).json({ error: 'Conversation history must be an array.' });
    }
    if (meetingId !== null && meetingId !== undefined && meetingId !== '') {
      if (!mongoose.isValidObjectId(meetingId)) {
        return res.status(400).json({ error: 'Invalid meeting ID.' });
      }
    }

    const filter = { ownerId: req.user.id };
    if (meetingId) {
      filter._id = meetingId;
    }

    const meetings = [];
    const cursor = Meeting.find(filter)
      .sort({ startedAt: -1, createdAt: -1 })
      .select('title startedAt createdAt durationSeconds transcriptLanguage template notes transcript')
      .lean()
      .cursor();

    for await (const doc of cursor) {
      meetings.push(doc);
    }

    if (meetingId && meetings.length === 0) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }

    const result = await chatFn(cleanMessage, meetings, { history });
    return res.json(result);
  } catch (err) {
    const rawMsg = err?.message || 'Unable to process meeting chat request.';
    if (rawMsg === 'NO_AI_PROVIDER_CONFIGURED') {
      return res.status(503).json({
        error: 'Gemini / AI provider is not configured on the server.',
        code: 'AI_UNCONFIGURED',
      });
    }

    const diag =
      err?.providerDiagnostics?.gemini ||
      err?.providerDiagnostics?.openai ||
      err?._vinxaClassification ||
      null;
    if (
      diag?.category === 'rate_limited' ||
      diag?.category === 'quota_exceeded' ||
      diag?.httpStatus === 429 ||
      err?.status === 429
    ) {
      return res.status(429).json({
        error: sanitizeProviderText(
          diag?.userMessage || 'AI service rate limit reached. Please wait a moment and try again.'
        ),
        code: 'AI_RATE_LIMITED',
      });
    }

    const safeError = sanitizeProviderText(rawMsg);
    console.error('[Chat] Request failed:', safeError);
    return res.status(err?.status || 502).json({
      error: safeError,
      code: diag?.category || 'AI_CHAT_FAILED',
    });
  }
  });

  return router;
}

export default createChatRouter();
