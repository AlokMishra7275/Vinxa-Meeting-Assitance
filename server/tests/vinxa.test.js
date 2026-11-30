import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { formatTimestamp, extractSpeakerLabel } from '../src/services/sttService.js';
import {
  buildFormattedTranscript,
  buildMeetingExtractionPrompt,
  normalizeExtractedNotes,
  generateMeetingNotes,
  searchMeetingsWithAI,
} from '../src/services/aiService.js';
import { serializePublicMeeting } from '../src/routes/shareRoutes.js';
import { signAuthToken, verifyAuthToken } from '../src/middleware/auth.js';
import { createApp } from '../src/index.js';

test('sttService formats timestamps and extracts dominant diarized speaker', () => {
  assert.equal(formatTimestamp(0), '00:00:00');
  assert.equal(formatTimestamp(4.8), '00:00:04');
  assert.equal(formatTimestamp(3665), '01:01:05');

  assert.equal(extractSpeakerLabel([]), 'Speaker 1');
  assert.equal(
    extractSpeakerLabel([{ speaker: 1 }, { speaker: 1 }, { speaker: 0 }]),
    'Speaker 2'
  );
});

test('aiService strictly normalizes unassigned/unspecified fields without fabrication', async () => {
  const segments = [
    {
      segmentId: 'm1-4000-Speaker1',
      speaker: 'Speaker 1',
      text: 'We need to complete the login page by Friday.',
      timestampLabel: '00:00:04',
    },
    {
      segmentId: 'm1-8000-Speaker2',
      speaker: 'Speaker 2',
      text: 'I can handle the authentication API.',
      timestampLabel: '00:00:08',
    },
  ];

  const formatted = buildFormattedTranscript(segments);
  assert.match(formatted, /\[00:00:04\] Speaker 1: We need to complete the login page/);

  const prompt = buildMeetingExtractionPrompt('Auth Sync', formatted);
  assert.match(prompt, /NEVER invent decisions, speakers, task owners, or deadlines/i);

  const normalized = normalizeExtractedNotes(
    {
      summary: 'Team discussed login page and auth API.',
      actionItems: [{ task: 'Complete login page' }],
      deadlines: [{ item: 'Login page' }],
    },
    segments
  );

  assert.equal(normalized.actionItems[0].assignee, 'Unassigned');
  assert.equal(normalized.actionItems[0].deadline, 'Unspecified');
  assert.equal(normalized.actionItems[0].status, 'pending');
  assert.equal(normalized.deadlines[0].date, 'Unspecified');
  assert.deepEqual(normalized.participants, ['Speaker 1', 'Speaker 2']);

  const emptyNotes = await generateMeetingNotes([], 'Empty Call');
  assert.deepEqual(emptyNotes.decisions, []);
  assert.deepEqual(emptyNotes.actionItems, []);
});

test('searchMeetingsWithAI matches keyword queries across transcripts', async () => {
  const meetings = [
    {
      _id: '507f1f77bcf86cd799439011',
      title: 'Auth Sprint Planning',
      startedAt: new Date('2026-11-28T10:00:00Z'),
      durationSeconds: 600,
      notes: { summary: 'Planned login and JWT authentication API.', decisions: [], actionItems: [] },
      transcript: [
        { speaker: 'Speaker 1', text: 'Complete the login page by Friday.', timestampLabel: '00:00:04' },
      ],
    },
  ];

  const res = await searchMeetingsWithAI('login page', meetings);
  assert.equal(res.matches.length, 1);
  assert.equal(res.matches[0].title, 'Auth Sprint Planning');
  assert.equal(res.matches[0].matchingSegments.length, 1);
});

test('serializePublicMeeting strips private database identifiers and share tokens', () => {
  const serialized = serializePublicMeeting({
    _id: 'secret-db-id',
    ownerId: 'secret-owner-id',
    title: 'Design Sync',
    startedAt: new Date('2026-11-28T10:00:00Z'),
    durationSeconds: 180,
    speakerCount: 2,
    audioSource: 'microphone',
    share: { enabled: true, token: 'secret-token-should-not-echo' },
    notes: { summary: 'Reviewed Figma tokens.', keyPoints: [], decisions: [], actionItems: [], deadlines: [], participants: ['Speaker 1'] },
    transcript: [{ segmentId: '1', speaker: 'Speaker 1', text: 'Hello', timestampLabel: '00:00:01' }],
  });

  assert.equal(serialized._id, undefined);
  assert.equal(serialized.ownerId, undefined);
  assert.equal(serialized.share, undefined);
  assert.equal(serialized.title, 'Design Sync');
  assert.equal(serialized.transcript[0].segmentId, undefined);
});

test('JWT signing/verification and Express health & auth guard', async () => {
  const token = signAuthToken({ _id: 'user-123', email: 'test@vinxa.ai', name: 'Test User' });
  const payload = verifyAuthToken(token);
  assert.equal(payload.sub, 'user-123');
  assert.equal(payload.email, 'test@vinxa.ai');

  const app = createApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const { port } = server.address();
    const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.service, 'vinxa-api');

    const unauthRes = await fetch(`http://127.0.0.1:${port}/api/meetings`);
    assert.equal(unauthRes.status, 401);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
