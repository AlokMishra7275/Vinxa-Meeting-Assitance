import { Router } from 'express';
import { Meeting } from '../models/Meeting.js';
import { requireDatabase } from '../middleware/auth.js';

const router = Router();

/**
 * Strips all private database identifiers and internal metadata before public share response.
 */
export function serializePublicMeeting(meeting) {
  return {
    title: meeting.title,
    startedAt: meeting.startedAt,
    durationSeconds: meeting.durationSeconds,
    speakerCount: meeting.speakerCount,
    audioSource: meeting.audioSource,
    notes: {
      summary: meeting.notes?.summary || '',
      keyPoints: meeting.notes?.keyPoints || [],
      decisions: meeting.notes?.decisions || [],
      actionItems: (meeting.notes?.actionItems || []).map((a) => ({
        task: a.task,
        assignee: a.assignee,
        deadline: a.deadline,
        status: a.status,
      })),
      deadlines: (meeting.notes?.deadlines || []).map((d) => ({
        item: d.item,
        date: d.date,
        owner: d.owner,
      })),
      participants: meeting.notes?.participants || [],
    },
    transcript: (meeting.transcript || []).map((seg) => ({
      speaker: seg.speaker,
      text: seg.text,
      timestampLabel: seg.timestampLabel,
    })),
  };
}

router.get('/:shareToken', requireDatabase, async (req, res) => {
  try {
    const token = String(req.params.shareToken || '').trim();
    if (!token || token.length < 16) {
      return res.status(404).json({ error: 'Shared meeting not found or link has been revoked.' });
    }

    const meeting = await Meeting.findOne({
      'share.token': token,
      'share.enabled': true,
    }).lean();

    if (!meeting) {
      return res.status(404).json({ error: 'Shared meeting not found or link has been revoked.' });
    }

    return res.json({ meeting: serializePublicMeeting(meeting) });
  } catch (err) {
    console.error('[Share] Lookup error:', err);
    return res.status(500).json({ error: 'Unable to load shared meeting.' });
  }
});

export default router;
