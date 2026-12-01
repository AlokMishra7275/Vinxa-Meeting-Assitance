import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  formatTimestamp,
  extractSpeakerLabel,
  extractProviderLanguage,
  parseDeepgramResult,
  DeepgramStreamSession,
} from '../src/services/sttService.js';
import { mergeTranscriptSegments } from '../src/sockets/recordingSocket.js';
import {
  deduplicateTranscriptSegments,
  buildFormattedTranscript,
  buildMeetingExtractionPrompt,
  normalizeExtractedNotes,
  parseJsonResponse,
  generateMeetingNotes,
  searchMeetingsWithAI,
} from '../src/services/aiService.js';
import {
  TRANSCRIPT_LANGUAGES,
  resolveDeepgramLanguageConfig,
  resolveRecordingLanguageMode,
  resolveAiOutputInstruction,
} from '../src/config/languages.js';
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

  const interim = parseDeepgramResult(
    {
      type: 'Results',
      is_final: false,
      start: 2.5,
      duration: 1.2,
      channel: {
        alternatives: [
          {
            transcript: 'Hello everyone',
            confidence: 0.9421,
            words: [{ speaker: 0 }, { speaker: 0 }],
          },
        ],
      },
    },
    { meetingId: 'mtg1', timeOffsetSeconds: 1 }
  );
  assert.equal(interim.isFinal, false);
  assert.equal(interim.speaker, 'Speaker 1');
  assert.equal(interim.timestampLabel, '00:00:03');
  assert.equal(interim.text, 'Hello everyone');

  const empty = parseDeepgramResult(
    {
      type: 'Results',
      is_final: true,
      channel: { alternatives: [{ transcript: '   ' }] },
    },
    { meetingId: 'mtg1' }
  );
  assert.equal(empty, null);

  const merged = mergeTranscriptSegments(
    [{ segmentId: 's2', speaker: 'Speaker 2', text: 'Second', startSeconds: 5, endSeconds: 7 }],
    [
      { segmentId: 's1', speaker: 'Speaker 1', text: 'First', startSeconds: 1, endSeconds: 3 },
      { segmentId: 's2', speaker: 'Speaker 2', text: 'Second', startSeconds: 5, endSeconds: 7 },
    ]
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].segmentId, 's1');

  const webmStt = new DeepgramStreamSession({ meetingId: 'm1', mimeType: 'audio/webm;codecs=opus' });
  assert.equal(webmStt._hasExpectedHeader(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])), true);
  assert.equal(webmStt._hasExpectedHeader(Buffer.from([0x43, 0xc3, 0x81, 0x00])), false);

  assert.equal(TRANSCRIPT_LANGUAGES.length, 13);
  assert.equal(resolveDeepgramLanguageConfig('hi').deepgramLanguage, 'hi');
  assert.equal(resolveDeepgramLanguageConfig('hi').deepgramModel, 'nova-3');
  assert.equal(resolveDeepgramLanguageConfig('hinglish').deepgramLanguage, 'multi');
  assert.equal(resolveDeepgramLanguageConfig('auto').deepgramLanguage, 'multi');
  assert.equal(resolveDeepgramLanguageConfig('ta').deepgramLanguage, 'ta');
  assert.equal(resolveDeepgramLanguageConfig('unknown-xx').deepgramLanguage, 'en');

  assert.equal(resolveRecordingLanguageMode('en'), 'single');
  assert.equal(resolveRecordingLanguageMode('hi'), 'single');
  assert.equal(resolveRecordingLanguageMode('hinglish'), 'mixed');
  assert.equal(resolveRecordingLanguageMode('auto'), 'auto');

  assert.equal(
    extractProviderLanguage(
      { channel: { detected_language: 'hi' } },
      { words: [{ language: 'en' }] }
    ),
    'hi'
  );
  assert.equal(
    extractProviderLanguage(
      { channel: {} },
      { words: [{ language: 'hi' }, { language: 'hi' }, { language: 'en' }], languages: ['en'] }
    ),
    'hi'
  );
  assert.equal(extractProviderLanguage({ channel: {} }, { languages: ['bn'] }), 'bn');
  assert.equal(extractProviderLanguage({ channel: {} }, { words: [] }), null);

  const singleModeSeg = parseDeepgramResult(
    {
      type: 'Results',
      is_final: true,
      start: 1,
      duration: 1.5,
      channel: {
        alternatives: [{ transcript: 'नमस्ते टीम', confidence: 0.96, words: [{ speaker: 0 }] }],
      },
    },
    { meetingId: 'mtg1', configuredLanguage: 'hi' }
  );
  assert.equal(singleModeSeg.language, 'hi');
  assert.equal(singleModeSeg.providerDetectedLanguage, null);

  const multiWithoutMetaSeg = parseDeepgramResult(
    {
      type: 'Results',
      is_final: true,
      start: 2,
      duration: 1.5,
      channel: {
        alternatives: [{ transcript: 'नमस्ते टीम', confidence: 0.91, words: [{ speaker: 0 }] }],
      },
    },
    { meetingId: 'mtg1', configuredLanguage: 'hinglish' }
  );
  assert.equal(multiWithoutMetaSeg.language, null);

  const multiWithMetaSeg = parseDeepgramResult(
    {
      type: 'Results',
      is_final: true,
      start: 3,
      duration: 1.2,
      channel: {
        alternatives: [
          {
            transcript: 'Backend complete है',
            confidence: 0.93,
            languages: ['hi'],
            words: [{ speaker: 0, language: 'hi' }],
          },
        ],
      },
    },
    { meetingId: 'mtg1', configuredLanguage: 'hinglish' }
  );
  assert.equal(multiWithMetaSeg.language, 'hi');
  assert.equal(multiWithMetaSeg.providerDetectedLanguage, 'hi');

  const mergedWithLang = mergeTranscriptSegments(
    [{ segmentId: 's1', speaker: 'Speaker 1', text: 'नमस्ते', language: 'hi', startSeconds: 1, endSeconds: 2 }],
    [{ segmentId: 's2', speaker: 'Speaker 1', text: 'Hello', language: 'en', startSeconds: 3, endSeconds: 4 }]
  );
  assert.equal(mergedWithLang[0].language, 'hi');
  assert.equal(mergedWithLang[1].language, 'en');

  assert.equal(resolveAiOutputInstruction('same', 'hi').targetCode, 'hi');
  assert.equal(resolveAiOutputInstruction('en', 'hi').targetCode, 'en');
  assert.match(resolveAiOutputInstruction('hi', 'en').instruction, /Hindi/i);

  const hiPrompt = buildMeetingExtractionPrompt(
    'हिंदी सिंक',
    '[00:00:01] Speaker 1: हम शुक्रवार तक प्रोजेक्ट पूरा करेंगे।',
    { transcriptLanguage: 'hi', outputLanguage: 'en' }
  );
  assert.match(hiPrompt, /Required Output Language: English/);
  assert.match(hiPrompt, /हम शुक्रवार तक प्रोजेक्ट पूरा करेंगे/);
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

  const deduped = deduplicateTranscriptSegments([
    { segmentId: 'dup1', speaker: 'Speaker 1', text: 'First point', timestampLabel: '00:00:01' },
    { segmentId: 'dup1', speaker: 'Speaker 1', text: 'First point', timestampLabel: '00:00:01' },
    { text: 'Missing metadata segment' },
    { text: '   ' },
  ]);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[1].speaker, 'Speaker 1');
  assert.equal(deduped[1].timestampLabel, '00:00:00');

  const altNormalized = normalizeExtractedNotes(
    {
      summary: 'Reviewed backend.',
      keyDiscussionPoints: ['Backend review tomorrow'],
      decisions: [],
      actionItems: [{ task: 'Handle frontend', assignee: null, deadline: null }],
      deadlines: [{ task: 'Project completion', date: 'Friday', owner: null }],
    },
    segments
  );
  assert.deepEqual(altNormalized.keyPoints, ['Backend review tomorrow']);
  assert.equal(altNormalized.actionItems[0].assignee, 'Unassigned');
  assert.equal(altNormalized.actionItems[0].deadline, 'Unspecified');
  assert.equal(altNormalized.deadlines[0].item, 'Project completion');
  assert.equal(altNormalized.deadlines[0].owner, 'Unassigned');

  const parsedWrapped = parseJsonResponse('```json\n{"summary":"ok"}\n```');
  assert.equal(parsedWrapped.summary, 'ok');
  assert.throws(() => parseJsonResponse(''), /empty/i);
  assert.throws(() => parseJsonResponse('not json'), /Invalid JSON/i);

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

    const invalidGetRes = await fetch(`http://127.0.0.1:${port}/api/meetings/not-a-valid-id`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.ok(invalidGetRes.status === 400 || invalidGetRes.status === 401 || invalidGetRes.status === 503);

    for (const allowedOrigin of [
      'https://client-three-flame-75.vercel.app',
      'http://localhost:5173',
    ]) {
      for (const path of ['/api/auth/login', '/api/auth/register']) {
        const preflightRes = await fetch(`http://127.0.0.1:${port}${path}`, {
          method: 'OPTIONS',
          headers: {
            Origin: allowedOrigin,
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'Content-Type, Authorization',
          },
        });
        assert.equal(preflightRes.status, 204);
        assert.equal(preflightRes.headers.get('access-control-allow-origin'), allowedOrigin);
        assert.equal(preflightRes.headers.get('access-control-allow-credentials'), 'true');
        const allowMethods = preflightRes.headers.get('access-control-allow-methods') || '';
        for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
          assert.match(allowMethods, new RegExp(method));
        }
        const allowHeaders = preflightRes.headers.get('access-control-allow-headers') || '';
        assert.match(allowHeaders, /Content-Type/i);
        assert.match(allowHeaders, /Authorization/i);
      }
    }

    const blockedPreflight = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://untrusted-site.example.com',
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.equal(blockedPreflight.headers.get('access-control-allow-origin'), null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
