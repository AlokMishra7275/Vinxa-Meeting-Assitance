import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Router } from 'express';
import { Meeting } from '../models/Meeting.js';
import { User } from '../models/User.js';
import { requireAuth } from '../middleware/auth.js';
import {
  generateMeetingNotes,
  generateMeetingSummary,
  runMinimalGeminiDiagnostic,
  sanitizeProviderText,
  searchMeetingsWithAI,
  translateTranscriptSegments,
} from '../services/aiService.js';
import {
  finalizeRecordedMeeting,
  mergeTranscriptSegments,
  persistAudioChunk,
  persistAudioChunkBatch,
  recordInterruptionGap,
} from '../services/recordingPersistenceService.js';
import { dispatchActionItemWebhook } from '../services/webhookService.js';
import { resolveSharePolicy } from './shareRoutes.js';
import { normalizeOutputLanguage, normalizeTranscriptLanguage } from '../config/languages.js';
import { normalizeMeetingTemplate } from '../config/templates.js';

const router = Router();

router.use(requireAuth);

function computeAnalytics(allMeetings) {
  let totalDurationSeconds = 0;
  let completedCount = 0;
  let totalTranscriptSegments = 0;
  let totalActionItems = 0;
  let pendingActionItems = 0;
  let inProgressActionItems = 0;
  let completedActionItems = 0;
  let totalHighlights = 0;
  const byDay = new Map();
  const langCounts = new Map();

  for (const m of allMeetings) {
    totalDurationSeconds += m.durationSeconds || 0;
    if (m.status === 'completed') completedCount += 1;
    totalTranscriptSegments += Array.isArray(m.transcript) ? m.transcript.length : 0;
    totalHighlights += Array.isArray(m.notes?.highlights) ? m.notes.highlights.length : 0;

    for (const a of m.notes?.actionItems || []) {
      totalActionItems += 1;
      if (a.status === 'completed') completedActionItems += 1;
      else if (a.status === 'in_progress') inProgressActionItems += 1;
      else pendingActionItems += 1;
    }

    const dayKey = m.startedAt ? new Date(m.startedAt).toISOString().slice(0, 10) : null;
    if (dayKey) {
      const entry = byDay.get(dayKey) || { date: dayKey, count: 0, durationSeconds: 0 };
      entry.count += 1;
      entry.durationSeconds += m.durationSeconds || 0;
      byDay.set(dayKey, entry);
    }

    const lang = m.transcriptLanguage || 'auto';
    langCounts.set(lang, (langCounts.get(lang) || 0) + 1);
  }

  const meetingsOverTime = Array.from(byDay.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-14);

  return {
    totalMeetings: allMeetings.length,
    totalDurationSeconds,
    completedCount,
    totalTranscriptSegments,
    totalActionItems,
    pendingActionItems,
    inProgressActionItems,
    completedActionItems,
    totalHighlights,
    meetingsOverTime,
    languageCounts: Object.fromEntries(langCounts.entries()),
  };
}

function matchesMeetingFilters(m, { q, participant, from, to, template, status }) {
  if (template && (m.template || 'general') !== template) return false;
  if (status && m.status !== status) return false;

  const startedMs = m.startedAt ? new Date(m.startedAt).getTime() : 0;
  if (from) {
    const fromMs = new Date(from).getTime();
    if (!Number.isNaN(fromMs) && startedMs < fromMs) return false;
  }
  if (to) {
    const toMs = new Date(`${to}T23:59:59.999Z`).getTime();
    if (!Number.isNaN(toMs) && startedMs > toMs) return false;
  }

  if (participant) {
    const pTerm = participant.toLowerCase();
    const parts = (m.notes?.participants || []).join(' ').toLowerCase();
    const speakers = (m.transcript || []).map((s) => s.speaker || '').join(' ').toLowerCase();
    if (!parts.includes(pTerm) && !speakers.includes(pTerm)) return false;
  }

  if (q) {
    const term = q.toLowerCase();
    const haystack = [
      m.title || '',
      m.notes?.summary || '',
      ...(m.notes?.participants || []),
      ...(m.notes?.decisions || []),
      ...(m.transcript || []).map((s) => `${s.speaker || ''} ${s.text || ''}`),
    ]
      .join('\n')
      .toLowerCase();
    if (!haystack.includes(term)) return false;
  }

  return true;
}

// List meetings + search filters + sorting + database-backed analytics
router.get('/', async (req, res) => {
  try {
    const {
      q = '',
      participant = '',
      from = '',
      to = '',
      template = '',
      status = '',
      sort = 'newest',
    } = req.query;

    const rawMeetings = await Meeting.find({ ownerId: req.user.id })
      .sort({ createdAt: -1 })
      .select('-translations')
      .lean();

    const stats = computeAnalytics(rawMeetings);

    const cleanFilters = {
      q: String(q).trim(),
      participant: String(participant).trim(),
      from: String(from).trim(),
      to: String(to).trim(),
      template: String(template).trim(),
      status: String(status).trim(),
    };

    const filtered = rawMeetings
      .filter((m) => matchesMeetingFilters(m, cleanFilters))
      .map(({ transcript, ...rest }) => ({
        ...rest,
        segmentCount: Array.isArray(transcript) ? transcript.length : 0,
        highlightCount: Array.isArray(rest.notes?.highlights) ? rest.notes.highlights.length : 0,
        actionItemCount: Array.isArray(rest.notes?.actionItems) ? rest.notes.actionItems.length : 0,
      }));

    if (sort === 'oldest') {
      filtered.sort((a, b) => new Date(a.startedAt || a.createdAt || 0) - new Date(b.startedAt || b.createdAt || 0));
    } else if (sort === 'longest') {
      filtered.sort((a, b) => (b.durationSeconds || 0) - (a.durationSeconds || 0));
    } else if (sort === 'most_segments') {
      filtered.sort((a, b) => (b.segmentCount || 0) - (a.segmentCount || 0));
    } else if (sort === 'title_asc') {
      filtered.sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
    }

    return res.json({
      meetings: filtered,
      stats,
    });
  } catch (err) {
    console.error('[Meetings] List error:', err);
    return res.status(500).json({ error: 'Failed to load meetings.' });
  }
});

// Aggregated cross-meeting Action Items Tracker
router.get('/action-items', async (req, res) => {
  try {
    const { status = '', priority = '', assignee = '', deadline = '', q = '' } = req.query;
    const meetings = await Meeting.find({ ownerId: req.user.id })
      .sort({ createdAt: -1 })
      .select('title startedAt notes.actionItems')
      .lean();

    const items = [];
    for (const m of meetings) {
      for (const a of m.notes?.actionItems || []) {
        items.push({
          ...a,
          _id: String(a._id),
          meetingId: String(m._id),
          meetingTitle: m.title,
          meetingDate: m.startedAt,
        });
      }
    }

    const qLower = String(q).trim().toLowerCase();
    const assigneeLower = String(assignee).trim().toLowerCase();
    const deadlineFilter = String(deadline).trim().toLowerCase();
    const filtered = items.filter((item) => {
      if (status && item.status !== status) return false;
      if (priority && (item.priority || 'medium') !== priority) return false;
      if (assigneeLower && !(item.assignee || '').toLowerCase().includes(assigneeLower)) return false;
      if (deadlineFilter === 'specified') {
        const dl = String(item.deadline || '').trim().toLowerCase();
        if (!dl || dl === 'unspecified') return false;
      } else if (deadlineFilter === 'unspecified') {
        const dl = String(item.deadline || '').trim().toLowerCase();
        if (dl && dl !== 'unspecified') return false;
      }
      if (
        qLower &&
        !`${item.task} ${item.description || ''} ${item.meetingTitle} ${item.assignee}`
          .toLowerCase()
          .includes(qLower)
      ) {
        return false;
      }
      return true;
    });

    return res.json({ actionItems: filtered });
  } catch (err) {
    console.error('[Meetings] Action items list error:', err);
    return res.status(500).json({ error: 'Failed to load action items.' });
  }
});

// Aggregated highlights across all accessible meetings
router.get('/highlights', async (req, res) => {
  try {
    const meetings = await Meeting.find({ ownerId: req.user.id })
      .sort({ createdAt: -1 })
      .select('title startedAt notes.highlights')
      .lean();

    const highlights = [];
    for (const m of meetings) {
      for (const h of m.notes?.highlights || []) {
        highlights.push({
          ...h,
          meetingId: String(m._id),
          meetingTitle: m.title,
          startedAt: m.startedAt,
        });
      }
    }

    return res.json({ highlights });
  } catch (err) {
    console.error('[Meetings] Highlights error:', err);
    return res.status(500).json({ error: 'Failed to load highlights.' });
  }
});

// AI-powered search across ALL accessible user's meetings via cursor + pagination
router.post('/search', async (req, res) => {
  try {
    const { query, page = 1, pageSize = 6 } = req.body || {};
    if (!query || !String(query).trim()) {
      return res.status(400).json({ error: 'Search query is required.' });
    }

    const meetings = [];
    const cursor = Meeting.find({ ownerId: req.user.id })
      .sort({ createdAt: -1 })
      .select('title startedAt createdAt durationSeconds transcriptLanguage template notes transcript')
      .lean()
      .cursor();

    for await (const doc of cursor) {
      meetings.push(doc);
    }

    const result = await searchMeetingsWithAI(query, meetings, {
      page,
      pageSize,
      totalMeetingsScanned: meetings.length,
    });
    return res.json(result);
  } catch (err) {
    console.error('[Meetings] Search error:', err);
    return res.status(500).json({ error: 'Search failed.' });
  }
});

// Authenticated safe AI provider diagnostic (selected model, HTTP status, classification, egress IP/country, Render status)
router.get('/ai-diagnostic', async (_req, res) => {
  try {
    const diagnostic = await runMinimalGeminiDiagnostic({ includeNetworkInfo: true });
    return res.json({ diagnostic });
  } catch (err) {
    const safeError = sanitizeProviderText(err?.message || 'AI diagnostic failed.');
    return res.status(500).json({ error: safeError });
  }
});

// Get latest active or interrupted recording session for automatic recovery
router.get('/active', async (req, res) => {
  try {
    const meeting = await Meeting.findOne({
      ownerId: req.user.id,
      status: { $in: ['recording', 'paused'] },
    })
      .sort({ updatedAt: -1 })
      .lean();
    return res.json({ meeting: meeting || null });
  } catch (err) {
    console.error('[Meetings] Active recovery lookup error:', err);
    return res.status(500).json({ error: 'Failed to check active recording sessions.' });
  }
});

// Get single meeting with full transcript & notes
router.get('/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id }).lean();
    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }
    return res.json({ meeting });
  } catch (err) {
    console.error('[Meetings] Get error:', err);
    return res.status(500).json({ error: 'Failed to load meeting.' });
  }
});

// Update meeting title, template, or editable notes fields
router.patch('/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const { title, template, notes } = req.body || {};
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }

    if (typeof title === 'string' && title.trim()) {
      meeting.title = title.trim().slice(0, 200);
    }
    if (typeof template === 'string') {
      meeting.template = normalizeMeetingTemplate(template);
    }

    if (notes && typeof notes === 'object') {
      if (typeof notes.summary === 'string') meeting.notes.summary = notes.summary;
      if (Array.isArray(notes.keyPoints)) {
        meeting.notes.keyPoints = notes.keyPoints.map((x) => String(x).trim()).filter(Boolean);
      }
      if (Array.isArray(notes.decisions)) {
        meeting.notes.decisions = notes.decisions.map((x) => String(x).trim()).filter(Boolean);
      }
      if (Array.isArray(notes.actionItems)) {
        const existingById = new Map(
          (meeting.notes.actionItems || []).map((a) => [String(a._id), a])
        );
        meeting.notes.actionItems = notes.actionItems
          .filter((a) => a && typeof a.task === 'string' && a.task.trim())
          .map((a) => {
            const existing = a._id ? existingById.get(String(a._id)) : null;
            return {
              _id: existing?._id || undefined,
              task: a.task.trim(),
              description: typeof a.description === 'string' ? a.description.trim() : existing?.description || '',
              assignee: a.assignee?.trim() || 'Unassigned',
              deadline: a.deadline?.trim() || 'Unspecified',
              priority: ['low', 'medium', 'high'].includes(a.priority)
                ? a.priority
                : existing?.priority || 'medium',
              status: ['pending', 'in_progress', 'completed'].includes(a.status) ? a.status : 'pending',
              sourceTimestamp:
                a.sourceTimestamp !== undefined ? a.sourceTimestamp : existing?.sourceTimestamp || null,
              // Never allow clients to forge webhook delivery audit records via PATCH
              webhookDeliveries: existing?.webhookDeliveries || [],
            };
          });
      }
      if (Array.isArray(notes.deadlines)) {
        meeting.notes.deadlines = notes.deadlines
          .filter((d) => d && typeof d.item === 'string' && d.item.trim())
          .map((d) => ({
            item: d.item.trim(),
            date: d.date?.trim() || 'Unspecified',
            owner: d.owner?.trim() || 'Unassigned',
          }));
      }
      if (Array.isArray(notes.participants)) {
        meeting.notes.participants = notes.participants.map((p) => String(p).trim()).filter(Boolean);
      }
    }

    await meeting.save();
    return res.json({ meeting });
  } catch (err) {
    console.error('[Meetings] Update error:', err);
    return res.status(500).json({ error: 'Failed to update meeting.' });
  }
});

// Create a single manual action item
router.post('/:id/action-items', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) return res.status(404).json({ error: 'Meeting not found.' });

    const body = req.body || {};
    const task = String(body.task || '').trim();
    if (!task) return res.status(400).json({ error: 'Task title is required.' });

    meeting.notes.actionItems.push({
      task,
      description: String(body.description || '').trim(),
      assignee: String(body.assignee || 'Unassigned').trim() || 'Unassigned',
      deadline: String(body.deadline || 'Unspecified').trim() || 'Unspecified',
      priority: ['low', 'medium', 'high'].includes(body.priority) ? body.priority : 'medium',
      status: ['pending', 'in_progress', 'completed'].includes(body.status) ? body.status : 'pending',
      sourceTimestamp: body.sourceTimestamp ? String(body.sourceTimestamp).trim() : null,
    });
    await meeting.save();

    return res.status(201).json({
      meeting,
      actionItem: meeting.notes.actionItems[meeting.notes.actionItems.length - 1],
    });
  } catch (err) {
    console.error('[Meetings] Add action item error:', err);
    return res.status(500).json({ error: 'Failed to create action item.' });
  }
});

// Update a single action item cleanly
router.patch('/:id/action-items/:itemId', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.itemId)) {
    return res.status(400).json({ error: 'Invalid meeting or action item ID.' });
  }
  try {
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) return res.status(404).json({ error: 'Meeting not found.' });

    const item = meeting.notes?.actionItems?.id(req.params.itemId);
    if (!item) return res.status(404).json({ error: 'Action item not found.' });

    const body = req.body || {};
    if (typeof body.task === 'string' && body.task.trim()) item.task = body.task.trim();
    if (typeof body.description === 'string') item.description = body.description.trim();
    if (typeof body.assignee === 'string') item.assignee = body.assignee.trim() || 'Unassigned';
    if (typeof body.deadline === 'string') item.deadline = body.deadline.trim() || 'Unspecified';
    if (['low', 'medium', 'high'].includes(body.priority)) item.priority = body.priority;
    if (['pending', 'in_progress', 'completed'].includes(body.status)) item.status = body.status;
    if (body.sourceTimestamp !== undefined) {
      item.sourceTimestamp = body.sourceTimestamp ? String(body.sourceTimestamp).trim() : null;
    }

    await meeting.save();
    return res.json({ meeting, actionItem: item });
  } catch (err) {
    console.error('[Meetings] Patch action item error:', err);
    return res.status(500).json({ error: 'Failed to update action item.' });
  }
});

// Delete a single action item
router.delete('/:id/action-items/:itemId', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.itemId)) {
    return res.status(400).json({ error: 'Invalid meeting or action item ID.' });
  }
  try {
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) return res.status(404).json({ error: 'Meeting not found.' });

    const item = meeting.notes?.actionItems?.id(req.params.itemId);
    if (!item) return res.status(404).json({ error: 'Action item not found.' });
    item.deleteOne();
    await meeting.save();
    return res.json({ meeting });
  } catch (err) {
    console.error('[Meetings] Delete action item error:', err);
    return res.status(500).json({ error: 'Failed to delete action item.' });
  }
});

// Explicitly user-approved action-item webhook dispatch (with deduplication & retry support)
router.post('/:id/action-items/:itemId/webhook', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.itemId)) {
    return res.status(400).json({ error: 'Invalid meeting or action item ID.' });
  }
  try {
    const { integrationId, approved = false } = req.body || {};
    if (!approved) {
      return res.status(400).json({
        error: 'Explicit user approval is required before sending action items to an external webhook.',
      });
    }
    if (!mongoose.isValidObjectId(integrationId)) {
      return res.status(400).json({ error: 'Valid webhook integrationId is required.' });
    }

    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) return res.status(404).json({ error: 'Meeting not found.' });

    const actionItem = meeting.notes?.actionItems?.id(req.params.itemId);
    if (!actionItem) return res.status(404).json({ error: 'Action item not found.' });

    const user = await User.findById(req.user.id).select('+integrations.webhooks.encryptedSecret');
    const integration = user?.integrations?.webhooks?.id(integrationId);
    if (!integration || integration.enabled === false) {
      return res.status(404).json({ error: 'Enabled webhook integration not found.' });
    }

    const existingDeliveries = actionItem.webhookDeliveries || [];
    const alreadySucceeded = existingDeliveries.find(
      (d) => d.integrationId === String(integration._id) && d.status === 'success'
    );
    if (alreadySucceeded) {
      return res.status(409).json({
        error: `This action item was already sent to "${integration.name}"${
          alreadySucceeded.externalId ? ` (${alreadySucceeded.externalId})` : ''
        }. Duplicate dispatch prevented.`,
      });
    }

    const previousAttempts = existingDeliveries.filter(
      (d) => d.integrationId === String(integration._id)
    ).length;

    const idempotencyKey = crypto
      .createHash('sha256')
      .update(`${meeting._id}:${actionItem._id}:${integration._id}`)
      .digest('hex')
      .slice(0, 24);

    const outcome = await dispatchActionItemWebhook({
      integration,
      actionItem,
      meeting,
      idempotencyKey,
    });

    const record = {
      integrationId: String(integration._id),
      integrationName: integration.name,
      integrationType: integration.type,
      status: outcome.ok ? 'success' : 'failed',
      idempotencyKey: outcome.idempotencyKey,
      externalId: outcome.externalId,
      externalUrl: outcome.externalUrl,
      attempts: previousAttempts + 1,
      errorMessage: outcome.errorMessage || '',
      dispatchedAt: new Date(),
    };
    actionItem.webhookDeliveries.push(record);
    await meeting.save();

    return res.status(outcome.ok ? 200 : 502).json({
      ok: outcome.ok,
      delivery: record,
      actionItem,
      meeting,
      error: outcome.ok ? undefined : outcome.errorMessage,
    });
  } catch (err) {
    console.error('[Webhook] Dispatch error:', err);
    return res.status(500).json({ error: err.message || 'Webhook dispatch failed.' });
  }
});

// Manually add a highlight to a meeting
router.post('/:id/highlights', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) return res.status(404).json({ error: 'Meeting not found.' });

    const body = req.body || {};
    const text = String(body.text || body.note || '').trim();
    if (!text) return res.status(400).json({ error: 'Highlight text or note is required.' });

    meeting.notes.highlights.push({
      speaker: String(body.speaker || 'Speaker 1').trim() || 'Speaker 1',
      text,
      note: String(body.note || '').trim(),
      segmentId: body.segmentId ? String(body.segmentId) : null,
      startSeconds: Math.max(0, Number(body.startSeconds) || 0),
      timestampLabel: String(body.timestampLabel || '00:00:00').trim(),
      category: ['decision', 'action', 'commitment', 'key_point', 'discussion', 'risk', 'blocker', 'question'].includes(body.category)
        ? body.category
        : 'key_point',
      isManual: true,
      createdAt: new Date(),
    });
    await meeting.save();
    return res.status(201).json({
      meeting,
      highlight: meeting.notes.highlights[meeting.notes.highlights.length - 1],
    });
  } catch (err) {
    console.error('[Meetings] Highlight create error:', err);
    return res.status(500).json({ error: 'Failed to save highlight.' });
  }
});

router.delete('/:id/highlights/:highlightId', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.highlightId)) {
    return res.status(400).json({ error: 'Invalid meeting or highlight ID.' });
  }
  try {
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) return res.status(404).json({ error: 'Meeting not found.' });
    const h = meeting.notes?.highlights?.id(req.params.highlightId);
    if (!h) return res.status(404).json({ error: 'Highlight not found.' });
    h.deleteOne();
    await meeting.save();
    return res.json({ meeting });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to remove highlight.' });
  }
});

// Optional non-destructive transcript translation (stored separately, original transcript untouched)
router.post('/:id/translate', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) return res.status(404).json({ error: 'Meeting not found.' });

    const targetLanguage = normalizeTranscriptLanguage(req.body?.targetLanguage || 'en');
    const segmentId = req.body?.segmentId ? String(req.body.segmentId) : null;
    const translation = await translateTranscriptSegments(meeting.transcript || [], targetLanguage, {
      segmentId,
    });

    if (segmentId && translation.segments.length === 0) {
      return res.status(404).json({ error: 'Transcript segment not found.' });
    }

    let finalTranslation = translation;
    if (segmentId) {
      const existingEntry = (meeting.translations || []).find(
        (t) => t.targetLanguage === translation.targetLanguage
      );
      const baseSegments = existingEntry
        ? (existingEntry.segments || []).map((s) => (typeof s.toObject === 'function' ? s.toObject() : s))
        : [];
      const updatedSeg = translation.segments[0];
      const mergedMap = new Map(baseSegments.map((s) => [String(s.segmentId), s]));
      mergedMap.set(String(updatedSeg.segmentId), updatedSeg);

      // Preserve transcript order when building cached translation segments
      const ordered = [];
      for (const tSeg of meeting.transcript || []) {
        const hit = mergedMap.get(String(tSeg.segmentId));
        if (hit) ordered.push(hit);
      }
      for (const [k, v] of mergedMap.entries()) {
        if (!ordered.some((o) => String(o.segmentId) === k)) ordered.push(v);
      }

      finalTranslation = {
        targetLanguage: translation.targetLanguage,
        targetLabel: translation.targetLabel,
        translatedAt: new Date(),
        providerUsed: translation.providerUsed,
        segments: ordered,
      };
    }

    const others = (meeting.translations || []).filter(
      (t) => t.targetLanguage !== finalTranslation.targetLanguage
    );
    meeting.translations = [...others, finalTranslation];
    await meeting.save();

    return res.json({ translation: finalTranslation, meeting });
  } catch (err) {
    const safeError = sanitizeProviderText(err?.message || 'Translation failed.');
    console.error('[Meetings] Translation error:', safeError);
    return res.status(500).json({
      error: `Translation failed: ${safeError}`,
      providerDiagnostics: err?.providerDiagnostics || null,
    });
  }
});

// Upload queued or incremental audio chunks with sequence deduplication
router.post('/:id/audio-chunks', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const body = req.body || {};
    const rawList = Array.isArray(body.chunks)
      ? body.chunks
      : body.seq !== undefined && body.audioBase64
        ? [body]
        : [];

    if (rawList.length === 0) {
      return res.status(400).json({ error: 'At least one audio chunk is required.' });
    }
    if (rawList.length > 25) {
      return res.status(400).json({ error: 'Too many chunks in a single batch (max 25).' });
    }

    const owned = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id })
      .select('audioPersistence')
      .lean();
    if (!owned) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }

    const batchChunks = rawList.map((item) => ({
      seq: item?.seq,
      buffer: Buffer.from(String(item?.audioBase64 || ''), 'base64'),
      mimeType: item?.mimeType || 'audio/webm',
      clientSentAt: item?.clientSentAt ?? null,
    }));

    const { persistedSeqs, deduplicatedSeqs, lastUploadAt } = await persistAudioChunkBatch({
      meetingId: req.params.id,
      ownerId: req.user.id,
      chunks: batchChunks,
    });

    const updated = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id })
      .select('audioPersistence')
      .lean();

    return res.json({
      ok: true,
      persistedSeqs,
      deduplicatedSeqs,
      lastChunkSeq: updated?.audioPersistence?.lastChunkSeq || 0,
      uploadedChunksCount: updated?.audioPersistence?.uploadedChunksCount || 0,
      lastUploadAt: lastUploadAt || owned.audioPersistence?.lastUploadAt || null,
    });
  } catch (err) {
    console.error('[Meetings] Audio chunk upload error:', err.message);
    return res.status(err.status || 400).json({ error: err.message || 'Audio chunk upload failed.' });
  }
});

// Persist interruption/reload gap boundary accurately on the Meeting record
router.post('/:id/gaps', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const body = req.body || {};
    const gap = await recordInterruptionGap({
      meetingId: req.params.id,
      ownerId: req.user.id,
      reason: body.reason || 'browser_reload',
      startedAt: body.startedAt,
      endedAt: body.endedAt || null,
      durationMs: body.durationMs ?? null,
      seqBefore: body.seqBefore ?? 0,
      seqAfter: body.seqAfter ?? null,
    });
    return res.json({ ok: true, gap });
  } catch (err) {
    console.error('[Meetings] Gap persistence error:', err.message);
    return res.status(err.status || 400).json({ error: err.message || 'Failed to record interruption gap.' });
  }
});

// Explicitly stop & finalize recording (saves transcript, chunks, duration — NO AI generation)
router.post('/:id/finalize', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const body = req.body || {};
    const meeting = await finalizeRecordedMeeting({
      meetingId: req.params.id,
      ownerId: req.user.id,
      title: body.title || null,
      outputLanguage: body.outputLanguage || null,
      template: body.template || null,
      durationSeconds: body.durationSeconds || 0,
      recoveredTranscript: Array.isArray(body.recoveredTranscript) ? body.recoveredTranscript : [],
      latencyMetrics: body.latencyMetrics || null,
      pendingGaps: Array.isArray(body.pendingGaps) ? body.pendingGaps : [],
    });
    return res.json({ meeting });
  } catch (err) {
    console.error('[Meetings] Finalize error:', err.message);
    return res.status(err.status || 500).json({ error: err.message || 'Failed to finalize meeting.' });
  }
});

async function handleGenerateNotesRequest(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }

    const snapshot = Array.isArray(req.body?.transcriptSnapshot) ? req.body.transcriptSnapshot : [];
    const effectiveTranscript =
      snapshot.length > 0
        ? mergeTranscriptSegments(meeting.transcript || [], snapshot)
        : meeting.transcript || [];

    if (snapshot.length > 0) {
      meeting.transcript = effectiveTranscript;
    }

    const requestedOutputLanguage = req.body?.outputLanguage
      ? normalizeOutputLanguage(req.body.outputLanguage)
      : meeting.outputLanguage || 'same';
    const requestedTemplate = req.body?.template
      ? normalizeMeetingTemplate(req.body.template)
      : meeting.template || 'general';

    const manualHighlights = (meeting.notes?.highlights || [])
      .filter((h) => h.isManual)
      .map((h) => (typeof h.toObject === 'function' ? h.toObject() : h));

    const generated = await generateMeetingNotes(effectiveTranscript, meeting.title, {
      transcriptLanguage: meeting.transcriptLanguage || 'auto',
      outputLanguage: requestedOutputLanguage,
      template: requestedTemplate,
    });

    meeting.outputLanguage = requestedOutputLanguage;
    meeting.template = requestedTemplate;
    meeting.notes = {
      ...generated,
      highlights: [...manualHighlights, ...(generated.highlights || [])],
    };
    const isLiveSnapshot = meeting.status === 'recording' || meeting.status === 'paused';
    if (!isLiveSnapshot) {
      meeting.status = 'completed';
    }
    meeting.errorMessage =
      generated.providerUsed === 'unconfigured'
        ? 'AI provider API key is not configured on the server.'
        : '';
    await meeting.save();

    return res.json({ meeting, isLiveSnapshot });
  } catch (err) {
    const safeError = sanitizeProviderText(err?.message || 'AI notes generation failed.');
    console.error('[Meetings] Notes generation error:', safeError);

    if (req.params.id && req.user?.id) {
      await Meeting.updateOne(
        { _id: req.params.id, ownerId: req.user.id },
        { $set: { errorMessage: `AI note generation failed: ${safeError}` } }
      ).catch(() => {});
    }

    return res.status(500).json({
      error: `AI note generation failed: ${safeError}`,
      providerDiagnostics: err?.providerDiagnostics || null,
      preservedOriginalNotes: true,
    });
  }
}

// Generate or regenerate structured AI Meeting Notes (works live mid-recording or after completion)
router.post('/:id/notes/generate', handleGenerateNotesRequest);
router.post('/:id/regenerate', handleGenerateNotesRequest);

// Independently generate ONLY the concise AI Summary without altering structured notes or stopping recording
router.post('/:id/summary/generate', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }

    const snapshot = Array.isArray(req.body?.transcriptSnapshot) ? req.body.transcriptSnapshot : [];
    const effectiveTranscript =
      snapshot.length > 0
        ? mergeTranscriptSegments(meeting.transcript || [], snapshot)
        : meeting.transcript || [];

    if (snapshot.length > 0) {
      meeting.transcript = effectiveTranscript;
    }

    const requestedOutputLanguage = req.body?.outputLanguage
      ? normalizeOutputLanguage(req.body.outputLanguage)
      : meeting.outputLanguage || 'same';

    const result = await generateMeetingSummary(effectiveTranscript, meeting.title, {
      transcriptLanguage: meeting.transcriptLanguage || 'auto',
      outputLanguage: requestedOutputLanguage,
    });

    if (!meeting.notes) {
      meeting.notes = {};
    }
    meeting.notes.summary = result.summary;
    meeting.notes.generatedAt = result.generatedAt;
    meeting.notes.providerUsed = result.providerUsed;
    meeting.notes.outputLanguage = result.outputLanguage;
    meeting.outputLanguage = requestedOutputLanguage;

    const isLiveSnapshot = meeting.status === 'recording' || meeting.status === 'paused';
    await meeting.save();

    return res.json({
      meeting,
      summary: result.summary,
      providerUsed: result.providerUsed,
      generatedAt: result.generatedAt,
      isLiveSnapshot,
    });
  } catch (err) {
    const safeError = sanitizeProviderText(err?.message || 'AI summary generation failed.');
    console.error('[Meetings] Summary generation error:', safeError);
    return res.status(err.status || 500).json({
      error: `AI summary generation failed: ${safeError}`,
      providerDiagnostics: err?.providerDiagnostics || null,
    });
  }
});

const SHARE_PRIVACY_KEYS = [
  'includeSummary',
  'includeKeyPoints',
  'includeDecisions',
  'includeActionItems',
  'includeDeadlines',
  'includeParticipants',
  'includeHighlights',
  'includeTranscript',
];

function serializeOwnerShare(share = {}) {
  return {
    enabled: Boolean(share.enabled),
    token: share.token || null,
    createdAt: share.createdAt || null,
    revokedAt: share.revokedAt || null,
    expiresAt: share.expiresAt || null,
    ...resolveSharePolicy(share),
  };
}

function parseShareRequest(body = {}, existingShare = {}) {
  const nextPolicy = resolveSharePolicy(existingShare);
  for (const key of SHARE_PRIVACY_KEYS) {
    if (body[key] !== undefined) {
      if (typeof body[key] !== 'boolean') {
        throw new Error(`Invalid value for ${key}: expected boolean.`);
      }
      nextPolicy[key] = body[key];
    }
  }

  let nextExpiresAt = existingShare?.expiresAt || null;
  if (body.expiresAt !== undefined) {
    if (body.expiresAt === null || body.expiresAt === '') {
      nextExpiresAt = null;
    } else {
      const parsed = new Date(body.expiresAt);
      if (Number.isNaN(parsed.getTime())) {
        throw new Error('Invalid expiresAt date/time format.');
      }
      if (parsed.getTime() <= Date.now()) {
        throw new Error('Expiration time must be in the future.');
      }
      nextExpiresAt = parsed;
    }
  } else if (body.expiresInHours !== undefined) {
    if (body.expiresInHours === null || body.expiresInHours === '' || body.expiresInHours === 0) {
      nextExpiresAt = null;
    } else {
      const hours = Number(body.expiresInHours);
      if (!Number.isFinite(hours) || hours <= 0 || hours > 8760) {
        throw new Error('expiresInHours must be between 1 and 8760.');
      }
      nextExpiresAt = new Date(Date.now() + hours * 3600 * 1000);
    }
  }

  return { nextPolicy, nextExpiresAt };
}

// Create or enable a cryptographically secure share link with privacy controls
router.post('/:id/share', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }

    const body = req.body || {};
    let parsed;
    try {
      parsed = parseShareRequest(body, meeting.share);
    } catch (valErr) {
      return res.status(400).json({ error: valErr.message });
    }

    const shouldMintToken = Boolean(body.regenerate) || !meeting.share?.token;

    meeting.share = {
      enabled: typeof body.enabled === 'boolean' ? body.enabled : true,
      token: shouldMintToken ? crypto.randomBytes(24).toString('base64url') : meeting.share.token,
      createdAt: shouldMintToken ? new Date() : meeting.share?.createdAt || new Date(),
      revokedAt: null,
      expiresAt: parsed.nextExpiresAt,
      ...parsed.nextPolicy,
    };
    await meeting.save();

    return res.json({ share: serializeOwnerShare(meeting.share) });
  } catch (err) {
    console.error('[Meetings] Share create error:', err?.message || err);
    return res.status(500).json({ error: 'Failed to generate share link.' });
  }
});

// Update privacy settings, enable/disable state, or expiration without rotating token
router.patch('/:id/share', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }

    const body = req.body || {};
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
      return res.status(400).json({ error: 'Invalid enabled value: expected boolean.' });
    }

    let parsed;
    try {
      parsed = parseShareRequest(body, meeting.share);
    } catch (valErr) {
      return res.status(400).json({ error: valErr.message });
    }

    const nextEnabled =
      typeof body.enabled === 'boolean' ? body.enabled : Boolean(meeting.share?.enabled);
    const ensureToken =
      meeting.share?.token || (nextEnabled ? crypto.randomBytes(24).toString('base64url') : undefined);

    meeting.share = {
      enabled: nextEnabled,
      token: ensureToken,
      createdAt: meeting.share?.createdAt || (ensureToken ? new Date() : null),
      revokedAt: nextEnabled ? null : meeting.share?.revokedAt || null,
      expiresAt: parsed.nextExpiresAt,
      ...parsed.nextPolicy,
    };
    await meeting.save();

    return res.json({ share: serializeOwnerShare(meeting.share) });
  } catch (err) {
    console.error('[Meetings] Share update error:', err?.message || err);
    return res.status(500).json({ error: 'Failed to update share settings.' });
  }
});

// Immediately rotate share token, invalidating the previous token
router.post('/:id/share/regenerate', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }

    let parsed;
    try {
      parsed = parseShareRequest(req.body || {}, meeting.share);
    } catch (valErr) {
      return res.status(400).json({ error: valErr.message });
    }

    meeting.share = {
      enabled: true,
      token: crypto.randomBytes(24).toString('base64url'),
      createdAt: new Date(),
      revokedAt: null,
      expiresAt: parsed.nextExpiresAt,
      ...parsed.nextPolicy,
    };
    await meeting.save();

    return res.json({ share: serializeOwnerShare(meeting.share) });
  } catch (err) {
    console.error('[Meetings] Share regenerate error:', err?.message || err);
    return res.status(500).json({ error: 'Failed to regenerate share token.' });
  }
});

// Revoke a share link permanently
router.delete('/:id/share', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }

    meeting.share = {
      enabled: false,
      token: undefined,
      createdAt: meeting.share?.createdAt || null,
      revokedAt: new Date(),
      expiresAt: null,
      includeSummary: true,
      includeKeyPoints: true,
      includeDecisions: true,
      includeActionItems: true,
      includeDeadlines: false,
      includeParticipants: false,
      includeHighlights: false,
      includeTranscript: false,
    };
    await meeting.save();

    return res.json({ share: serializeOwnerShare(meeting.share) });
  } catch (err) {
    console.error('[Meetings] Share revoke error:', err?.message || err);
    return res.status(500).json({ error: 'Failed to revoke share link.' });
  }
});

// Delete a meeting
router.delete('/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const result = await Meeting.deleteOne({ _id: req.params.id, ownerId: req.user.id });
    if (result.deletedCount === 0) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }
    return res.json({ deleted: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to delete meeting.' });
  }
});

export default router;
