import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Router } from 'express';
import { Meeting } from '../models/Meeting.js';
import { requireAuth } from '../middleware/auth.js';
import { generateMeetingNotes, searchMeetingsWithAI } from '../services/aiService.js';
import { normalizeOutputLanguage } from '../config/languages.js';

const router = Router();

router.use(requireAuth);

// List meetings + summary stats for dashboard
router.get('/', async (req, res) => {
  try {
    const meetings = await Meeting.find({ ownerId: req.user.id })
      .sort({ createdAt: -1 })
      .select('-transcript')
      .lean();

    const totalMeetings = meetings.length;
    const totalDurationSeconds = meetings.reduce((sum, m) => sum + (m.durationSeconds || 0), 0);

    return res.json({
      meetings,
      stats: {
        totalMeetings,
        totalDurationSeconds,
        completedCount: meetings.filter((m) => m.status === 'completed').length,
      },
    });
  } catch (err) {
    console.error('[Meetings] List error:', err);
    return res.status(500).json({ error: 'Failed to load meetings.' });
  }
});

// Get aggregated highlights across all meetings
router.get('/highlights', async (req, res) => {
  try {
    const meetings = await Meeting.find({ ownerId: req.user.id, status: 'completed' })
      .sort({ createdAt: -1 })
      .select('title startedAt notes.highlights notes.decisions')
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

// AI-powered search across user's meetings
router.post('/search', async (req, res) => {
  try {
    const { query } = req.body || {};
    if (!query || !String(query).trim()) {
      return res.status(400).json({ error: 'Search query is required.' });
    }

    const meetings = await Meeting.find({ ownerId: req.user.id })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean();

    const result = await searchMeetingsWithAI(query, meetings);
    return res.json(result);
  } catch (err) {
    console.error('[Meetings] Search error:', err);
    return res.status(500).json({ error: 'Search failed.' });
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

// Update meeting title or editable notes fields
router.patch('/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const { title, notes } = req.body || {};
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }

    if (typeof title === 'string' && title.trim()) {
      meeting.title = title.trim().slice(0, 200);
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
        meeting.notes.actionItems = notes.actionItems
          .filter((a) => a && typeof a.task === 'string' && a.task.trim())
          .map((a) => ({
            task: a.task.trim(),
            assignee: a.assignee?.trim() || 'Unassigned',
            deadline: a.deadline?.trim() || 'Unspecified',
            status: ['pending', 'in_progress', 'completed'].includes(a.status) ? a.status : 'pending',
          }));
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

// Regenerate AI notes from saved transcript (optionally in a different output language)
router.post('/:id/regenerate', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
  try {
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }

    const requestedOutputLanguage = req.body?.outputLanguage
      ? normalizeOutputLanguage(req.body.outputLanguage)
      : meeting.outputLanguage || 'same';

    const generated = await generateMeetingNotes(meeting.transcript || [], meeting.title, {
      transcriptLanguage: meeting.transcriptLanguage || 'en',
      outputLanguage: requestedOutputLanguage,
    });

    meeting.outputLanguage = requestedOutputLanguage;
    meeting.notes = generated;
    meeting.status = 'completed';
    meeting.errorMessage = generated.providerUsed === 'unconfigured'
      ? 'AI provider API key is not configured on the server.'
      : '';
    await meeting.save();

    return res.json({ meeting });
  } catch (err) {
    console.error('[Meetings] Regenerate error:', err?.message || err);
    return res.status(500).json({ error: `AI regeneration failed: ${err.message}` });
  }
});

// Create or enable a cryptographically secure share link
router.post('/:id/share', async (req, res) => {
  try {
    const meeting = await Meeting.findOne({ _id: req.params.id, ownerId: req.user.id });
    if (!meeting) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }

    if (!meeting.share?.token || !meeting.share?.enabled) {
      meeting.share = {
        enabled: true,
        token: crypto.randomBytes(24).toString('base64url'),
        createdAt: new Date(),
        revokedAt: null,
      };
      await meeting.save();
    }

    return res.json({
      share: {
        enabled: meeting.share.enabled,
        token: meeting.share.token,
        createdAt: meeting.share.createdAt,
      },
    });
  } catch (err) {
    console.error('[Meetings] Share create error:', err);
    return res.status(500).json({ error: 'Failed to generate share link.' });
  }
});

// Revoke a share link
router.delete('/:id/share', async (req, res) => {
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
    };
    await meeting.save();

    return res.json({ share: { enabled: false, revokedAt: meeting.share.revokedAt } });
  } catch (err) {
    console.error('[Meetings] Share revoke error:', err);
    return res.status(500).json({ error: 'Failed to revoke share link.' });
  }
});

// Delete a meeting
router.delete('/:id', async (req, res) => {
  try {
    const result = await Meeting.deleteOne({ _id: req.params.id, ownerId: req.user.id });
    if (result.deletedCount === 0) {
      return res.status(404).json({ error: 'Meeting not found.' });
    }
    return res.json({ deleted: true });
  } catch (err) {
    return res.status(400).json({ error: 'Invalid meeting ID.' });
  }
});

export default router;
