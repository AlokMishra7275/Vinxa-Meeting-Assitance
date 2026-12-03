import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { Meeting } from '../models/Meeting.js';
import { requireDatabase } from '../middleware/auth.js';

const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

export const DEFAULT_SHARE_POLICY = Object.freeze({
  includeSummary: true,
  includeKeyPoints: true,
  includeDecisions: true,
  includeActionItems: true,
  includeDeadlines: false,
  includeParticipants: false,
  includeHighlights: false,
  includeTranscript: false,
});

/**
 * Resolves owner-controlled visibility flags with backward-compatible safe defaults:
 * sensitive fields (transcript, highlights, deadlines, participants) require explicit opt-in (=== true).
 */
export function resolveSharePolicy(share = {}) {
  return {
    includeSummary: share?.includeSummary !== false,
    includeKeyPoints: share?.includeKeyPoints !== false,
    includeDecisions: share?.includeDecisions !== false,
    includeActionItems: share?.includeActionItems !== false,
    includeDeadlines: share?.includeDeadlines === true,
    includeParticipants: share?.includeParticipants === true,
    includeHighlights: share?.includeHighlights === true,
    includeTranscript: share?.includeTranscript === true,
  };
}

/**
 * Strips private DB identifiers, tokens, and omits every disabled section completely from the API payload.
 */
export function serializePublicMeeting(meeting) {
  const policy = resolveSharePolicy(meeting.share);
  const notes = {};

  if (policy.includeSummary) {
    notes.summary = meeting.notes?.summary || '';
  }
  if (policy.includeKeyPoints) {
    notes.keyPoints = Array.isArray(meeting.notes?.keyPoints) ? meeting.notes.keyPoints : [];
  }
  if (policy.includeDecisions) {
    notes.decisions = Array.isArray(meeting.notes?.decisions) ? meeting.notes.decisions : [];
  }
  if (policy.includeActionItems) {
    notes.actionItems = (meeting.notes?.actionItems || []).map((a) => ({
      task: a.task,
      description: a.description || '',
      assignee: a.assignee,
      deadline: a.deadline,
      priority: a.priority || 'medium',
      status: a.status,
    }));
  }
  if (policy.includeDeadlines) {
    notes.deadlines = (meeting.notes?.deadlines || []).map((d) => ({
      item: d.item,
      date: d.date,
      owner: d.owner,
    }));
  }
  if (policy.includeParticipants) {
    notes.participants = Array.isArray(meeting.notes?.participants)
      ? meeting.notes.participants
      : [];
  }
  if (policy.includeHighlights) {
    notes.highlights = (meeting.notes?.highlights || []).map((h) => ({
      speaker: h.speaker,
      text: h.text,
      note: h.note || '',
      timestampLabel: h.timestampLabel,
      category: h.category,
    }));
  }

  const publicPayload = {
    title: meeting.title,
    startedAt: meeting.startedAt,
    durationSeconds: meeting.durationSeconds,
    template: meeting.template || 'general',
    transcriptLanguage: meeting.transcriptLanguage || 'auto',
    outputLanguage: meeting.notes?.outputLanguage || meeting.outputLanguage || 'same',
    sharePolicy: {
      ...policy,
      expiresAt: meeting.share?.expiresAt || null,
    },
    notes,
  };

  if (policy.includeParticipants) {
    publicPayload.speakerCount = meeting.speakerCount || meeting.notes?.participants?.length || 0;
  }

  if (policy.includeTranscript) {
    publicPayload.transcript = (meeting.transcript || []).map((seg) => ({
      speaker: seg.speaker,
      text: seg.text,
      timestampLabel: seg.timestampLabel,
      language: seg.language || null,
    }));
  }

  return publicPayload;
}

export function createShareRouter({ maxRequests = 40, windowMs = 60 * 1000 } = {}) {
  const router = Router();

  const publicShareLimiter = rateLimit({
    windowMs,
    max: maxRequests,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests for shared notes. Please wait a moment.' },
  });

  router.get('/:shareToken', publicShareLimiter, requireDatabase, async (req, res) => {
    try {
      const token = String(req.params.shareToken || '').trim();
      if (!SHARE_TOKEN_RE.test(token)) {
        return res.status(404).json({ error: 'Shared meeting not found or link has been revoked.' });
      }

      const meeting = await Meeting.findOne({
        'share.token': token,
        'share.enabled': true,
      }).lean();

      if (!meeting) {
        return res.status(404).json({ error: 'Shared meeting not found or link has been revoked.' });
      }

      if (meeting.share?.expiresAt && new Date(meeting.share.expiresAt).getTime() <= Date.now()) {
        return res.status(410).json({ error: 'This shared meeting link has expired.' });
      }

      return res.json({ meeting: serializePublicMeeting(meeting) });
    } catch (err) {
      console.error('[Share] Lookup error:', err?.message || err);
      return res.status(500).json({ error: 'Unable to load shared meeting.' });
    }
  });

  return router;
}

export default createShareRouter();
