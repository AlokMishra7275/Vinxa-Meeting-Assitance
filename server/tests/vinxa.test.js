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
  translateTranscriptSegments,
  searchMeetingsWithAI,
  sanitizeProviderText,
  classifyProviderError,
  callGeminiWithFallback,
  callConfiguredModel,
  getConfiguredGeminiCandidates,
  runMinimalGeminiDiagnostic,
} from '../src/services/aiService.js';
import {
  TRANSCRIPT_LANGUAGES,
  resolveDeepgramLanguageConfig,
  resolveRecordingLanguageMode,
  resolveAiOutputInstruction,
  resolveEffectiveUserPreferences,
} from '../src/config/languages.js';
import { serializePublicMeeting } from '../src/routes/shareRoutes.js';
import { signAuthToken, verifyAuthToken } from '../src/middleware/auth.js';
import { createApp } from '../src/index.js';
import { encryptSecret, decryptSecret } from '../src/utils/cryptoSecrets.js';
import { buildWebhookRequest, dispatchActionItemWebhook, testWebhookConnection } from '../src/services/webhookService.js';
import { serializeWebhookConfig } from '../src/routes/webhookRoutes.js';
import { normalizeMeetingTemplate } from '../src/config/templates.js';
import { Meeting } from '../src/models/Meeting.js';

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

  assert.equal(TRANSCRIPT_LANGUAGES.length, 27);
  assert.equal(TRANSCRIPT_LANGUAGES[0].code, 'auto');
  for (const requiredCode of ['auto', 'en', 'hi', 'es', 'fr', 'de', 'pt', 'ar', 'zh', 'ja', 'ko', 'bn', 'ta', 'te', 'mr', 'ur', 'gu', 'pa']) {
    const cfg = resolveDeepgramLanguageConfig(requiredCode);
    assert.equal(cfg.code, requiredCode, `Expected ${requiredCode} in language catalog`);
    assert.equal(cfg.deepgramModel, 'nova-3');
  }
  assert.equal(resolveDeepgramLanguageConfig('hi').deepgramLanguage, 'hi');
  assert.equal(resolveDeepgramLanguageConfig('hi').deepgramModel, 'nova-3');
  assert.equal(resolveDeepgramLanguageConfig('hinglish').deepgramLanguage, 'multi');
  assert.equal(resolveDeepgramLanguageConfig('auto').deepgramLanguage, 'multi');
  assert.equal(resolveDeepgramLanguageConfig('es').deepgramLanguage, 'es');
  assert.equal(resolveDeepgramLanguageConfig('ta').deepgramLanguage, 'ta');
  assert.equal(resolveDeepgramLanguageConfig('unknown-xx').code, 'auto');
  assert.equal(resolveDeepgramLanguageConfig('unknown-xx').deepgramLanguage, 'multi');

  assert.equal(resolveEffectiveUserPreferences({ defaultTranscriptLanguage: 'en' }).defaultTranscriptLanguage, 'auto');
  assert.equal(
    resolveEffectiveUserPreferences({ defaultTranscriptLanguage: 'es', explicitTranscriptLanguage: true }).defaultTranscriptLanguage,
    'es'
  );

  assert.equal(resolveRecordingLanguageMode('en'), 'single');
  assert.equal(resolveRecordingLanguageMode('hi'), 'single');
  assert.equal(resolveRecordingLanguageMode('hinglish'), 'mixed');
  assert.equal(resolveRecordingLanguageMode('auto'), 'auto');
  assert.equal(resolveRecordingLanguageMode('unknown-xx'), 'auto');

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
  assert.match(prompt, /NEVER invent decisions, speakers, task owners, priorities, or deadlines/i);

  const normalized = normalizeExtractedNotes(
    {
      summary: 'Team discussed login page and auth API.',
      actionItems: [{ task: 'Complete login page', priority: 'HIGH', sourceTimestamp: '00:00:04' }],
      deadlines: [{ item: 'Login page' }],
    },
    segments
  );

  assert.equal(normalized.actionItems[0].assignee, 'Unassigned');
  assert.equal(normalized.actionItems[0].deadline, 'Unspecified');
  assert.equal(normalized.actionItems[0].priority, 'high');
  assert.equal(normalized.actionItems[0].sourceTimestamp, '00:00:04');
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
      title: 'Auth & Pricing Review',
      startedAt: new Date('2026-11-28T10:00:00Z'),
      durationSeconds: 600,
      notes: { summary: 'Planned login and pricing tier updates.', decisions: ['Keep pricing at $29/mo'], actionItems: [] },
      transcript: [
        { segmentId: 'seg-1', speaker: 'Speaker 1', text: 'Complete the login page by Friday.', timestampLabel: '00:00:04' },
        { segmentId: 'seg-2', speaker: 'Speaker 2', text: 'We finalized annual pricing discounts.', timestampLabel: '00:00:12' },
      ],
    },
  ];

  const res = await searchMeetingsWithAI('What did we decide about pricing?', meetings);
  assert.equal(res.matches.length, 1);
  assert.equal(res.matches[0].title, 'Auth & Pricing Review');
  assert.equal(res.citations.length, 1);
  assert.equal(res.citations[0].timestampLabel, '00:00:12');
});

test('serializePublicMeeting strips private database identifiers, tokens, and honors visibility toggles', () => {
  const baseMeeting = {
    _id: 'secret-db-id',
    ownerId: 'secret-owner-id',
    title: 'Design Sync',
    startedAt: new Date('2026-11-28T10:00:00Z'),
    durationSeconds: 180,
    speakerCount: 2,
    audioSource: 'microphone',
    share: { enabled: true, token: 'secret-token-should-not-echo', includeTranscript: true, includeHighlights: true },
    notes: {
      summary: 'Reviewed Figma tokens.',
      keyPoints: [],
      decisions: [],
      actionItems: [],
      deadlines: [],
      participants: ['Speaker 1'],
      highlights: [{ speaker: 'Speaker 1', text: 'Confirmed token naming', timestampLabel: '00:00:01', category: 'decision' }],
    },
    transcript: [{ segmentId: '1', speaker: 'Speaker 1', text: 'Hello', timestampLabel: '00:00:01' }],
  };

  const serialized = serializePublicMeeting({
    ...baseMeeting,
    share: { ...baseMeeting.share, includeParticipants: true, includeDeadlines: true },
  });
  assert.equal(serialized._id, undefined);
  assert.equal(serialized.ownerId, undefined);
  assert.equal(serialized.share, undefined);
  assert.equal(serialized.title, 'Design Sync');
  assert.equal(serialized.transcript.length, 1);
  assert.equal(serialized.transcript[0].segmentId, undefined);
  assert.equal(serialized.notes.highlights.length, 1);
  assert.equal(serialized.notes.participants.length, 1);

  const lockedDown = serializePublicMeeting({
    ...baseMeeting,
    share: {
      enabled: true,
      token: 'secret',
      includeSummary: false,
      includeKeyPoints: false,
      includeDecisions: false,
      includeActionItems: false,
      includeDeadlines: false,
      includeParticipants: false,
      includeHighlights: false,
      includeTranscript: false,
    },
  });
  assert.equal('transcript' in lockedDown, false);
  assert.equal('speakerCount' in lockedDown, false);
  assert.equal('summary' in lockedDown.notes, false);
  assert.equal('keyPoints' in lockedDown.notes, false);
  assert.equal('decisions' in lockedDown.notes, false);
  assert.equal('actionItems' in lockedDown.notes, false);
  assert.equal('deadlines' in lockedDown.notes, false);
  assert.equal('participants' in lockedDown.notes, false);
  assert.equal('highlights' in lockedDown.notes, false);
});

test('webhook secret encryption, adapter formatting, and live HTTP webhook dispatch work securely', async () => {
  assert.equal(normalizeMeetingTemplate('daily_standup'), 'daily_standup');
  assert.equal(normalizeMeetingTemplate('invalid'), 'general');

  const legacyMeetingDoc = new Meeting({
    ownerId: '507f1f77bcf86cd799439011',
    title: 'Legacy Meeting Without Template',
  });
  assert.equal(legacyMeetingDoc.template, 'general');

  const secret = 'tok_super_secret_987654';
  const encrypted = encryptSecret(secret);
  assert.notEqual(encrypted, secret);
  assert.equal(encrypted.includes(secret), false);
  assert.equal(decryptSecret(encrypted), secret);

  const serializedHook = serializeWebhookConfig({
    _id: 'hook-1',
    name: 'Jira Cloud',
    type: 'jira',
    url: 'https://example.atlassian.net/rest/api/3/issue',
    authScheme: 'basic',
    encryptedSecret: encrypted,
    emailOrUser: 'lead@vinxa.ai',
    projectKey: 'ENG',
    issueType: 'Task',
  });
  assert.equal(serializedHook.hasSecret, true);
  assert.equal(serializedHook.encryptedSecret, undefined);

  const jiraReq = buildWebhookRequest({
    integration: {
      type: 'jira',
      url: 'https://example.atlassian.net/rest/api/3/issue',
      authScheme: 'basic',
      emailOrUser: 'lead@vinxa.ai',
      encryptedSecret: encrypted,
      projectKey: 'ENG',
      issueType: 'Task',
    },
    actionItem: { task: 'Ship OAuth callback', assignee: 'Alok', deadline: 'Friday', priority: 'high' },
    meeting: { _id: 'm1', title: 'Sprint Review' },
    idempotencyKey: 'idem-jira-1',
  });
  assert.match(jiraReq.headers.Authorization, /^Basic /);
  const jiraBody = JSON.parse(jiraReq.body);
  assert.equal(jiraBody.fields.project.key, 'ENG');
  assert.equal(jiraBody.fields.summary, 'Ship OAuth callback');

  const adoReq = buildWebhookRequest({
    integration: {
      type: 'azure_devops',
      url: 'https://dev.azure.com/org/proj/_apis/wit/workitems/$Task?api-version=7.0',
      authScheme: 'basic',
      encryptedSecret: encrypted,
    },
    actionItem: { task: 'Configure CI', priority: 'medium' },
    meeting: { _id: 'm1', title: 'DevOps Sync' },
    idempotencyKey: 'idem-ado-1',
  });
  assert.equal(adoReq.headers['Content-Type'], 'application/json-patch+json');
  assert.equal(JSON.parse(adoReq.body)[0].path, '/fields/System.Title');

  // Spin up real loopback webhook receiver server and test dispatch + test connection
  const receivedPayloads = [];
  const hookServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c.toString()));
    req.on('end', () => {
      receivedPayloads.push({ headers: req.headers, body: body ? JSON.parse(body) : null });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'EXT-42', key: 'VINXA-42' }));
    });
  });
  await new Promise((r) => hookServer.listen(0, '127.0.0.1', r));
  try {
    const { port } = hookServer.address();
    const hookConfig = {
      _id: 'hook-live',
      type: 'generic',
      url: `http://127.0.0.1:${port}/webhook`,
      authScheme: 'bearer',
      encryptedSecret: encrypted,
    };
    const testOutcome = await testWebhookConnection(hookConfig);
    assert.equal(testOutcome.ok, true);

    const dispatchOutcome = await dispatchActionItemWebhook({
      integration: hookConfig,
      actionItem: { _id: 'ai-1', task: 'Deploy v2', assignee: 'Riya', deadline: 'Monday', priority: 'high', status: 'pending' },
      meeting: { _id: 'mtg-1', title: 'Release Planning' },
      idempotencyKey: 'idem-live-1',
    });
    assert.equal(dispatchOutcome.ok, true);
    assert.equal(dispatchOutcome.externalId, 'VINXA-42');
    assert.equal(receivedPayloads.length, 2);
    assert.equal(receivedPayloads[1].headers.authorization, `Bearer ${secret}`);
    assert.equal(receivedPayloads[1].body.actionItem.title, 'Deploy v2');
  } finally {
    await new Promise((r) => hookServer.close(r));
  }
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

test('Phase 3: translateTranscriptSegments batches >120 segments cleanly, supports Hinglish & single-segment mode', async () => {
  const segments = Array.from({ length: 135 }, (_, idx) => ({
    segmentId: `seg-${idx + 1}`,
    speaker: idx % 2 === 0 ? 'Speaker 1' : 'Speaker 2',
    text: `Original line ${idx + 1}`,
    timestampLabel: `00:${String(Math.floor(idx / 60)).padStart(2, '0')}:${String(idx % 60).padStart(2, '0')}`,
    startSeconds: idx,
  }));

  const promptsSeen = [];
  const fakeCallModel = async (prompt) => {
    promptsSeen.push(prompt);
    const jsonText = prompt.slice(prompt.indexOf('Segments:\n') + 'Segments:\n'.length);
    const parsedBatch = JSON.parse(jsonText);
    return {
      text: JSON.stringify({
        translations: parsedBatch.map((row) => ({
          segmentId: row.segmentId,
          translatedText: `[HINGLISH] ${row.text}`,
        })),
      }),
      providerUsed: 'mock-gemini',
    };
  };

  const fullResult = await translateTranscriptSegments(segments, 'hinglish', {
    _callModel: fakeCallModel,
  });

  assert.equal(promptsSeen.length, 3); // 50 + 50 + 35 = 135 segments
  assert.match(promptsSeen[0], /Hinglish/i);
  assert.equal(fullResult.targetLanguage, 'hinglish');
  assert.equal(fullResult.segments.length, 135);
  assert.equal(fullResult.segments[134].translatedText, '[HINGLISH] Original line 135');
  assert.equal(fullResult.segments[134].originalText, 'Original line 135');
  assert.equal(fullResult.segments[134].timestampLabel, '00:02:14');

  const singleResult = await translateTranscriptSegments(segments, 'hi', {
    segmentId: 'seg-42',
    _callModel: fakeCallModel,
  });
  assert.equal(singleResult.segments.length, 1);
  assert.equal(singleResult.segments[0].segmentId, 'seg-42');
});

test('Phase 3: normalizeExtractedNotes supports expanded categories and grounds AI highlights to transcript segments', () => {
  const segments = [
    { segmentId: 's1', speaker: 'Speaker 1', text: 'We commit to shipping v2 by Wednesday.', timestampLabel: '00:00:10', startSeconds: 10 },
    { segmentId: 's2', speaker: 'Speaker 2', text: 'Major blocker is waiting on DNS propagation.', timestampLabel: '00:01:05', startSeconds: 65 },
  ];

  const notes = normalizeExtractedNotes(
    {
      summary: 'Team commitment and blocker sync.',
      highlights: [
        { speaker: 'Speaker 1', text: 'Committed to shipping v2 by Wednesday', timestampLabel: '00:00:10', category: 'commitment' },
        { speaker: 'Speaker 2', text: 'Waiting on DNS propagation is a blocker', timestampLabel: '00:99:99', category: 'blocker' },
      ],
    },
    segments
  );

  assert.equal(notes.highlights.length, 2);
  assert.equal(notes.highlights[0].category, 'commitment');
  assert.equal(notes.highlights[0].segmentId, 's1');
  assert.equal(notes.highlights[0].startSeconds, 10);
  assert.equal(notes.highlights[0].isManual, false);

  assert.equal(notes.highlights[1].category, 'blocker');
  assert.equal(notes.highlights[1].segmentId, 's2');
  assert.equal(notes.highlights[1].timestampLabel, '00:01:05'); // corrected from fabricated timestamp
  assert.equal(notes.highlights[1].isManual, false);
});

test('Phase 3: searchMeetingsWithAI paginates all matches, handles recency & zero-evidence queries cleanly', async () => {
  const sampleMeetings = Array.from({ length: 8 }, (_, idx) => ({
    _id: `507f1f77bcf86cd79943910${idx}`,
    title: `Sprint Planning #${idx + 1}`,
    startedAt: new Date(Date.UTC(2026, 10, idx + 1, 10, 0, 0)),
    durationSeconds: 300,
    notes: {
      summary: `Discussed Kubernetes rollout phase ${idx + 1}.`,
      decisions: [`Approve rollout phase ${idx + 1}`],
      highlights: [],
      actionItems: [],
      deadlines: [],
    },
    transcript: [
      {
        segmentId: `seg-${idx + 1}`,
        speaker: 'Speaker 1',
        text: `Kubernetes cluster rollout phase ${idx + 1} is green.`,
        timestampLabel: '00:00:05',
      },
    ],
  }));

  const page1 = await searchMeetingsWithAI('Kubernetes rollout', sampleMeetings, {
    page: 1,
    pageSize: 5,
    totalMeetingsScanned: 8,
  });
  assert.equal(page1.pagination.totalMeetingsScanned, 8);
  assert.equal(page1.pagination.totalMatches, 8);
  assert.equal(page1.pagination.hasMore, true);
  assert.equal(page1.matches.length, 5);

  const page2 = await searchMeetingsWithAI('Kubernetes rollout', sampleMeetings, {
    page: 2,
    pageSize: 5,
    totalMeetingsScanned: 8,
  });
  assert.equal(page2.matches.length, 3);
  assert.equal(page2.pagination.hasMore, false);

  const recentRes = await searchMeetingsWithAI('Summarize our last three project meetings', sampleMeetings);
  assert.equal(recentRes.matches.length, 3);
  assert.equal(recentRes.matches[0].title, 'Sprint Planning #8');

  const noEvidence = await searchMeetingsWithAI('Did we finalize Mars colonization?', sampleMeetings);
  assert.equal(noEvidence.matches.length, 0);
  assert.match(noEvidence.answer, /No supporting evidence/i);
});

test('AI provider diagnostics sanitize keys, classify location/credit errors, and avoid futile retries', async () => {
  const secretLeak = sanitizeProviderText(
    'Failed with key AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz12345 and sk-proj-AbCdEfGhIjKlMnOpQrStUv'
  );
  assert.equal(secretLeak.includes('AIzaSy'), false);
  assert.equal(secretLeak.includes('sk-proj-'), false);
  assert.match(secretLeak, /\[REDACTED_KEY\]/);

  const locErr = Object.assign(
    new Error(
      '{"error":{"code":400,"message":"User location is not supported for the API use.","status":"FAILED_PRECONDITION"}}'
    ),
    { status: 400 }
  );
  const locClass = classifyProviderError('gemini', locErr, 'gemini-3.5-flash-lite');
  assert.equal(locClass.category, 'location_restricted');
  assert.equal(locClass.httpStatus, 400);
  assert.equal(locClass.apiStatus, 'FAILED_PRECONDITION');
  assert.equal(locClass.retryOtherModels, false);

  const keyClass = classifyProviderError('gemini', Object.assign(new Error('API_KEY_INVALID'), { status: 400 }), 'gemini-3.5-flash-lite');
  assert.equal(keyClass.category, 'invalid_key');
  assert.equal(keyClass.retryOtherModels, false);

  const quotaClass = classifyProviderError('gemini', Object.assign(new Error('RESOURCE_EXHAUSTED quota exceeded'), { status: 429 }), 'gemini-3.5-flash-lite');
  assert.equal(quotaClass.category, 'quota_exceeded');
  assert.equal(quotaClass.retryOtherModels, false);

  const modelClass = classifyProviderError('gemini', Object.assign(new Error('Model not found'), { status: 404 }), 'gemini-3.5-flash-lite');
  assert.equal(modelClass.category, 'model_error');
  assert.equal(modelClass.retryOtherModels, true);

  const openaiCreditErr = Object.assign(
    new Error('429 You have no credits remaining. Add credits at billing.'),
    { status: 429, code: 'credit_balance_exhausted' }
  );
  const creditClass = classifyProviderError('openai', openaiCreditErr, 'gpt-4o-mini');
  assert.equal(creditClass.category, 'insufficient_credits');
  assert.equal(creditClass.httpStatus, 429);

  // Location restriction must short-circuit Gemini candidate loop (1 attempt instead of 7+)
  let geminiCalls = 0;
  await assert.rejects(
    () =>
      callGeminiWithFallback('Hello', {
        _generateContent: async () => {
          geminiCalls += 1;
          throw locErr;
        },
      }),
    /User location is not supported/
  );
  assert.equal(geminiCalls, 1);

  // Transient 503 MUST fall through to the next Gemini candidate and succeed
  let transientCalls = 0;
  const recovered = await callGeminiWithFallback('Hello', {
    _generateContent: async ({ model }) => {
      transientCalls += 1;
      if (transientCalls === 1) {
        throw Object.assign(new Error('503 UNAVAILABLE'), { status: 503 });
      }
      return { text: JSON.stringify({ model }) };
    },
  });
  assert.equal(transientCalls, 2);
  assert.match(recovered.providerUsed, /^gemini:/);

  // Combined failure message surfaces exact causes for BOTH Gemini & OpenAI fallback
  await assert.rejects(
    () =>
      callConfiguredModel('Hello', {
        _geminiCaller: async () => {
          const e = Object.assign(new Error(locErr.message), { status: 400 });
          e._vinxaClassification = locClass;
          throw e;
        },
        _openaiCaller: async () => {
          const e = Object.assign(new Error(openaiCreditErr.message), { status: 429 });
          e._vinxaClassification = creditClass;
          throw e;
        },
      }),
    (err) => {
      assert.match(err.message, /FAILED_PRECONDITION/);
      assert.match(err.message, /User location is not supported/);
      assert.match(err.message, /no credits remaining/i);
      return true;
    }
  );

  // Deprecated gemini-2.0-flash must never appear in default fallback candidates
  const candidates = getConfiguredGeminiCandidates();
  assert.ok(candidates.length >= 1);
  assert.equal(candidates.includes('gemini-2.0-flash'), false);

  // Diagnostic wrapper captures sanitized FAILED_PRECONDITION status + outbound/Render info
  const diag = await runMinimalGeminiDiagnostic({
    _generateContent: async () => {
      throw locErr;
    },
    _fetch: async () => ({
      ok: true,
      json: async () => ({ ip: '203.0.113.10', country: 'US', region: 'Oregon' }),
    }),
  });
  assert.equal(diag.ok, false);
  assert.equal(diag.httpStatus, 400);
  assert.equal(diag.classification, 'location_restricted');
  assert.equal(diag.category, 'location_restricted');
  assert.ok(diag.selectedModel);
  assert.equal(diag.outboundNetwork.ip, '203.0.113.10');
  assert.equal(diag.outboundNetwork.country, 'US');
  assert.equal(typeof diag.deployment.isRenderBackend, 'boolean');
});
