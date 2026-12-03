import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import mongoose from 'mongoose';
import { chatWithMeetingsAI } from '../src/services/aiService.js';
import { createChatRouter } from '../src/routes/chatRoutes.js';
import { signAuthToken } from '../src/middleware/auth.js';
import { createApp } from '../src/index.js';
import { Meeting } from '../src/models/Meeting.js';

const SAMPLE_MEETINGS = [
  {
    _id: new mongoose.Types.ObjectId('650000000000000000000001'),
    title: 'Q3 Roadmap Sync',
    startedAt: new Date('2026-10-01T10:00:00.000Z'),
    durationSeconds: 1800,
    notes: {
      participants: ['Alice', 'Bob'],
      summary: 'Finalized v2 launch scope and assigned mobile offline sync ownership.',
      keyPoints: ['Reviewed mobile sync latency', 'Prioritized accessibility audit'],
      decisions: ['Approved v2 launch date for November 15'],
      actionItems: [
        {
          task: 'Complete mobile offline cache sync',
          assignee: 'Alice',
          deadline: '2026-10-12',
          priority: 'high',
          status: 'pending',
        },
      ],
      deadlines: [{ item: 'v2 beta freeze', owner: 'Bob', date: '2026-11-01' }],
      highlights: [
        {
          timestampLabel: '00:04:12',
          speaker: 'Bob',
          category: 'risk',
          text: 'Auth token refresh on cold wake needs stress testing',
        },
      ],
    },
    transcript: [
      {
        segmentId: 'seg-1',
        timestampLabel: '00:02:10',
        speaker: 'Alice',
        text: 'I will complete the mobile offline cache sync by October 12.',
      },
      {
        segmentId: 'seg-2',
        timestampLabel: '00:04:12',
        speaker: 'Bob',
        text: 'We approved the v2 launch date for November 15 after beta freeze on November 1.',
      },
    ],
  },
  {
    _id: new mongoose.Types.ObjectId('650000000000000000000002'),
    title: 'Security Architecture Review',
    startedAt: new Date('2026-10-08T14:00:00.000Z'),
    durationSeconds: 2400,
    notes: {
      participants: ['Alice', 'Carol'],
      summary: 'Enforced SSRF webhook allowlists and rotated production JWT secrets.',
      keyPoints: ['Audited private IP blocking', 'Verified share link revocation'],
      decisions: ['Mandated DNS rebinding SSRF checks before webhook delivery'],
      actionItems: [
        {
          task: 'Add automated key rotation alerts',
          assignee: 'Carol',
          deadline: '2026-10-20',
          priority: 'high',
          status: 'completed',
        },
      ],
      deadlines: [{ item: 'Security sign-off', owner: 'Carol', date: '2026-10-22' }],
      highlights: [],
    },
    transcript: [
      {
        segmentId: 'seg-10',
        timestampLabel: '00:05:30',
        speaker: 'Carol',
        text: 'We decided to mandate DNS rebinding SSRF checks for all webhooks.',
      },
    ],
  },
  {
    _id: new mongoose.Types.ObjectId('650000000000000000000003'),
    title: 'Sprint 14 Retrospective',
    startedAt: new Date('2026-09-15T09:00:00.000Z'),
    durationSeconds: 1200,
    notes: {
      participants: ['Bob'],
      summary: 'Retrospective covering CI speedups.',
      keyPoints: ['Reduced test suite runtime by 40 percent'],
      decisions: ['Adopt parallel CI shards'],
      actionItems: [],
      deadlines: [],
      highlights: [],
    },
    transcript: [
      {
        segmentId: 'seg-20',
        timestampLabel: '00:01:15',
        speaker: 'Bob',
        text: 'Parallel CI shards cut build wait times.',
      },
    ],
  },
];

function mockMeetingFind(rowsByCall = []) {
  const originalFind = Meeting.find;
  const capturedFilters = [];
  Meeting.find = (filter) => {
    capturedFilters.push(filter);
    const docs = typeof rowsByCall === 'function' ? rowsByCall(filter) : rowsByCall;
    return {
      sort() {
        return this;
      },
      select() {
        return this;
      },
      lean() {
        return this;
      },
      cursor() {
        return (async function* () {
          for (const d of docs) {
            yield d;
          }
        })();
      },
    };
  };
  return {
    capturedFilters,
    restore() {
      Meeting.find = originalFind;
    },
  };
}

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('Case 1: chatWithMeetingsAI handles single-meeting factual queries and grounded citations', async () => {
  let capturedPrompt = '';
  const result = await chatWithMeetingsAI(
    'What did Bob say about offline cache or launch date in Q3 Roadmap Sync?',
    SAMPLE_MEETINGS,
    {
      _callModel: async (prompt) => {
        capturedPrompt = prompt;
        return {
          text: JSON.stringify({
            answer: '- In **Q3 Roadmap Sync**, the team approved the v2 launch date for November 15.',
            referencedIndices: [1],
          }),
          providerUsed: 'gemini:gemini-2.5-flash',
        };
      },
    }
  );

  assert.match(capturedPrompt, /Q3 Roadmap Sync/);
  assert.match(capturedPrompt, /November 15/);
  assert.match(capturedPrompt, /NEVER invent facts/);
  assert.equal(result.referencedMeetings.length, 1);
  assert.equal(result.referencedMeetings[0].title, 'Q3 Roadmap Sync');
  assert.ok(result.citations.length >= 1);
  assert.equal(result.providerUsed, 'gemini:gemini-2.5-flash');
});

test('Case 2: chatWithMeetingsAI supports multi-meeting comparison across last two meetings', async () => {
  let capturedPrompt = '';
  const result = await chatWithMeetingsAI(
    'Compare the decisions from our last two meetings',
    SAMPLE_MEETINGS,
    {
      _callModel: async (prompt) => {
        capturedPrompt = prompt;
        return {
          text: JSON.stringify({
            answer:
              '- **Security Architecture Review**: Mandated DNS rebinding SSRF checks.\n- **Q3 Roadmap Sync**: Approved v2 launch date for November 15.',
            referencedIndices: [1, 2],
          }),
          providerUsed: 'gemini:gemini-2.5-flash',
        };
      },
    }
  );

  assert.match(capturedPrompt, /Security Architecture Review/);
  assert.match(capturedPrompt, /Q3 Roadmap Sync/);
  assert.equal(result.referencedMeetings.length, 2);
  const titles = result.referencedMeetings.map((m) => m.title);
  assert.ok(titles.includes('Security Architecture Review'));
  assert.ok(titles.includes('Q3 Roadmap Sync'));
});

test('Case 3: chatWithMeetingsAI retrieves action items and deadlines accurately', async () => {
  let capturedPrompt = '';
  const result = await chatWithMeetingsAI(
    'Who is responsible for completing the pending tasks and what deadlines were discussed?',
    SAMPLE_MEETINGS,
    {
      _callModel: async (prompt) => {
        capturedPrompt = prompt;
        return {
          text: JSON.stringify({
            answer:
              '- **Alice** owns `Complete mobile offline cache sync` (Status: pending, Due: 2026-10-12).\n- Deadlines: **v2 beta freeze** (Bob, 2026-11-01) and **Security sign-off** (Carol, 2026-10-22).',
            referencedIndices: [1, 2],
          }),
          providerUsed: 'gemini:gemini-2.5-flash',
        };
      },
    }
  );

  assert.match(capturedPrompt, /Complete mobile offline cache sync \| Owner: Alice \| Due: 2026-10-12/);
  assert.match(capturedPrompt, /v2 beta freeze \| Owner: Bob \| Due: 2026-11-01/);
  assert.match(capturedPrompt, /Security sign-off \| Owner: Carol \| Due: 2026-10-22/);
  assert.match(result.reply, /Alice/);
  assert.equal(result.totalMeetingsScanned, 3);
});

test('Case 4: chatWithMeetingsAI carries follow-up history into prompt and retrieval', async () => {
  let capturedPrompt = '';
  await chatWithMeetingsAI('And what deadline was set for that?', SAMPLE_MEETINGS, {
    history: [
      { role: 'user', content: 'What happened with mobile offline cache?' },
      {
        role: 'assistant',
        content: 'Alice agreed to complete mobile offline cache sync in Q3 Roadmap Sync.',
      },
    ],
    _callModel: async (prompt) => {
      capturedPrompt = prompt;
      return {
        text: JSON.stringify({
          answer: '- Alice set the deadline for **2026-10-12**.',
          referencedIndices: [1],
        }),
        providerUsed: 'gemini:gemini-2.5-flash',
      };
    },
  });

  assert.match(capturedPrompt, /User: What happened with mobile offline cache\?/);
  assert.match(capturedPrompt, /Assistant: Alice agreed to complete mobile offline cache sync/);
  assert.match(capturedPrompt, /\[Record #1\]\n=== Meeting: "Q3 Roadmap Sync"/);
});

test('Case 5: chatWithMeetingsAI handles empty meetings and zero-match queries safely', async () => {
  let aiCalled = false;
  const emptyResult = await chatWithMeetingsAI('What did we decide?', [], {
    _callModel: async () => {
      aiCalled = true;
      return { text: '{}', providerUsed: 'none' };
    },
  });
  assert.equal(aiCalled, false);
  assert.equal(emptyResult.totalMeetingsScanned, 0);
  assert.equal(emptyResult.referencedMeetings.length, 0);
  assert.match(emptyResult.reply, /do not have any recorded meetings/i);

  let noMatchPrompt = '';
  const noMatchResult = await chatWithMeetingsAI(
    'What did we discuss about Mars colonization?',
    SAMPLE_MEETINGS,
    {
      _callModel: async (prompt) => {
        noMatchPrompt = prompt;
        return {
          text: JSON.stringify({
            answer: 'I could not find that information in your available meeting records.',
            referencedIndices: [],
          }),
          providerUsed: 'gemini:gemini-2.5-flash',
        };
      },
    }
  );
  assert.doesNotMatch(noMatchPrompt, /Relevant Transcript Excerpts/);
  assert.equal(noMatchResult.referencedMeetings.length, 0);
  assert.match(noMatchResult.reply, /could not find/i);
});

test('Case 6 & 7: POST /api/chat validates auth, payload, user ownership filter, rate limits, and key masking', async () => {
  const realApp = createApp();
  const userAToken = signAuthToken({
    _id: '6500000000000000000000aa',
    email: 'owner@vinxa.dev',
    name: 'Owner A',
    role: 'user',
  });

  await withServer(realApp, async (baseUrl) => {
    const unauth = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Hello' }),
    });
    assert.equal(unauth.status, 401);

    const invalidToken = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer invalid.jwt.token',
      },
      body: JSON.stringify({ message: 'Hello' }),
    });
    assert.equal(invalidToken.status, 401);
  });

  // Validation, user ownership filtering, rate-limit, missing provider, and leaked API key redaction checks
  const stubApp = express();
  stubApp.use(express.json());
  let nextBehavior = 'rate_limit';
  const testAuthMiddleware = (req, res, next) => {
    const testUserId = req.headers['x-test-user-id'];
    if (!testUserId) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    req.user = { id: String(testUserId), email: 'test@vinxa.dev', name: 'Test User' };
    return next();
  };

  stubApp.use(
    '/api/chat',
    createChatRouter({
      authMiddleware: testAuthMiddleware,
      chatFn: async () => {
        if (nextBehavior === 'rate_limit') {
          const err = new Error('Quota exceeded');
          err.status = 429;
          err.providerDiagnostics = {
            gemini: {
              category: 'quota_exceeded',
              userMessage: 'Rate limit hit on AIzaSySecretTestKey123456789012345',
            },
          };
          throw err;
        }
        if (nextBehavior === 'no_config') {
          throw new Error('NO_AI_PROVIDER_CONFIGURED');
        }
        if (nextBehavior === 'leaked_key') {
          const err = new Error('Upstream failed using key=AIzaSySecretKeyLeak1234567890');
          err.status = 502;
          throw err;
        }
        return {
          reply: 'Verified answer from Q3 Roadmap Sync.',
          referencedMeetings: [],
          citations: [],
          totalMeetingsScanned: 1,
          contextMeetingsCount: 1,
          providerUsed: 'gemini:gemini-2.5-flash',
        };
      },
    })
  );

  const findStub = mockMeetingFind((filter) => {
    return filter.ownerId === '6500000000000000000000aa' ? [SAMPLE_MEETINGS[0]] : [];
  });
  try {
    await withServer(stubApp, async (baseUrl) => {
      const headersA = {
        'Content-Type': 'application/json',
        'x-test-user-id': '6500000000000000000000aa',
      };
      const headersB = {
        'Content-Type': 'application/json',
        'x-test-user-id': '6500000000000000000000bb',
      };

      const emptyMsg = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ message: '   ' }),
      });
      assert.equal(emptyMsg.status, 400);

      const tooLong = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ message: 'x'.repeat(2005) }),
      });
      assert.equal(tooLong.status, 400);

      const badHistory = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ message: 'Hello', history: 'invalid' }),
      });
      assert.equal(badHistory.status, 400);

      const badMeetingId = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ message: 'Hello', meetingId: 'not-an-objectid' }),
      });
      assert.equal(badMeetingId.status, 400);

      const foreignMeeting = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: headersB,
        body: JSON.stringify({
          message: 'Summarize this meeting',
          meetingId: String(SAMPLE_MEETINGS[0]._id),
        }),
      });
      assert.equal(foreignMeeting.status, 404);
      assert.equal(findStub.capturedFilters[0].ownerId, '6500000000000000000000bb');
      assert.equal(findStub.capturedFilters[0]._id, String(SAMPLE_MEETINGS[0]._id));

      nextBehavior = 'rate_limit';
      const rlRes = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ message: 'Status update?' }),
      });
      assert.equal(rlRes.status, 429);
      const rlBody = await rlRes.json();
      assert.equal(rlBody.code, 'AI_RATE_LIMITED');
      assert.doesNotMatch(rlBody.error, /AIzaSy/);

      nextBehavior = 'no_config';
      const cfgRes = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ message: 'Status update?' }),
      });
      assert.equal(cfgRes.status, 503);
      const cfgBody = await cfgRes.json();
      assert.equal(cfgBody.code, 'AI_UNCONFIGURED');

      nextBehavior = 'leaked_key';
      const leakRes = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ message: 'Status update?' }),
      });
      assert.equal(leakRes.status, 502);
      const leakBody = await leakRes.json();
      assert.doesNotMatch(leakBody.error, /AIzaSySecretKeyLeak1234567890/);
      assert.match(leakBody.error, /\[REDACTED_KEY\]/);

      nextBehavior = 'ok';
      const okRes = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ message: 'Status update?' }),
      });
      assert.equal(okRes.status, 200);
      const okBody = await okRes.json();
      assert.equal(okBody.reply, 'Verified answer from Q3 Roadmap Sync.');

      const badMode = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ message: 'Status update?', contextMode: 'everything' }),
      });
      assert.equal(badMode.status, 400);

      const missingSpecificId = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: headersA,
        body: JSON.stringify({ message: 'Status update?', contextMode: 'specific' }),
      });
      assert.equal(missingSpecificId.status, 400);
    });
  } finally {
    findStub.restore();
  }
});

test('Case 8: Ambiguous meeting references ask user to clarify instead of mixing unrelated meetings', async () => {
  const ambiguousMeetings = [
    {
      _id: new mongoose.Types.ObjectId('650000000000000000000011'),
      title: 'Mobile Deployment Sync',
      startedAt: new Date('2026-10-05T10:00:00.000Z'),
      durationSeconds: 1200,
      notes: {
        summary: 'Discussed deployment rollout timeline for iOS.',
        decisions: ['Approved iOS deployment timeline for Oct 15'],
        actionItems: [],
        deadlines: [],
        highlights: [],
      },
      transcript: [
        {
          segmentId: 'm1',
          timestampLabel: '00:01:00',
          speaker: 'Dana',
          text: 'Our mobile deployment timeline targets October 15.',
        },
      ],
    },
    {
      _id: new mongoose.Types.ObjectId('650000000000000000000012'),
      title: 'Backend Deployment Sync',
      startedAt: new Date('2026-10-07T11:00:00.000Z'),
      durationSeconds: 1500,
      notes: {
        summary: 'Discussed deployment rollout timeline for API cluster.',
        decisions: ['Approved backend deployment timeline for Oct 20'],
        actionItems: [],
        deadlines: [],
        highlights: [],
      },
      transcript: [
        {
          segmentId: 'b1',
          timestampLabel: '00:02:00',
          speaker: 'Leo',
          text: 'Backend deployment timeline targets October 20.',
        },
      ],
    },
  ];

  let modelCalled = false;
  const clarifyResult = await chatWithMeetingsAI(
    'What did we decide about the deployment timeline?',
    ambiguousMeetings,
    {
      contextMode: 'all',
      _callModel: async () => {
        modelCalled = true;
        return { text: '{}', providerUsed: 'gemini' };
      },
    }
  );

  assert.equal(modelCalled, false, 'Ambiguous match should ask user before calling Gemini');
  assert.equal(clarifyResult.needsClarification, true);
  assert.equal(clarifyResult.clarificationCandidates.length, 2);
  assert.equal(clarifyResult.referencedMeetings.length, 2);
  assert.match(clarifyResult.reply, /Which meeting did you mean/i);
  assert.match(clarifyResult.reply, /Mobile Deployment Sync/);
  assert.match(clarifyResult.reply, /Backend Deployment Sync/);

  // Explicit multi-meeting comparison must NOT trigger clarification
  let compareCalled = false;
  const compareResult = await chatWithMeetingsAI(
    'Compare the deployment timeline across all meetings',
    ambiguousMeetings,
    {
      contextMode: 'all',
      _callModel: async () => {
        compareCalled = true;
        return {
          text: JSON.stringify({
            answer: '- Mobile: Oct 15\n- Backend: Oct 20',
            referencedIndices: [1, 2],
          }),
          providerUsed: 'gemini:gemini-3.5-flash-lite',
        };
      },
    }
  );
  assert.equal(compareCalled, true);
  assert.equal(compareResult.needsClarification, false);
});

test('Case 9 & 11: Explicit specific meeting selection and recent mode strictly isolate context', async () => {
  const targetId = String(SAMPLE_MEETINGS[0]._id);
  let capturedPrompt = '';

  const specificResult = await chatWithMeetingsAI(
    'What did we decide about SSRF checks or launch date?',
    SAMPLE_MEETINGS,
    {
      contextMode: 'specific',
      explicitMeetingId: targetId,
      _callModel: async (prompt) => {
        capturedPrompt = prompt;
        return {
          text: JSON.stringify({
            answer: 'In Q3 Roadmap Sync (2026-10-01), the team approved the v2 launch date for November 15.',
            referencedIndices: [],
          }),
          providerUsed: 'gemini:gemini-3.5-flash-lite',
        };
      },
    }
  );

  assert.match(capturedPrompt, /Q3 Roadmap Sync/);
  assert.doesNotMatch(capturedPrompt, /Security Architecture Review/);
  assert.doesNotMatch(capturedPrompt, /Sprint 14 Retrospective/);
  assert.equal(specificResult.contextMode, 'specific');
  assert.equal(specificResult.contextMeetingsCount, 1);
  assert.equal(specificResult.referencedMeetings.length, 1);
  assert.equal(specificResult.referencedMeetings[0].meetingId, targetId);
  assert.equal(specificResult.referencedMeetings[0].title, 'Q3 Roadmap Sync');
  assert.ok(specificResult.referencedMeetings[0].startedAt);

  // Recent mode limits retrieval pool strictly to most recent meetings (excluding older Sept 15 retro when 4+ meetings exist)
  const fiveMeetings = [
    ...SAMPLE_MEETINGS,
    {
      _id: new mongoose.Types.ObjectId('650000000000000000000004'),
      title: 'Very Old Kickoff',
      startedAt: new Date('2026-01-05T09:00:00.000Z'),
      durationSeconds: 900,
      notes: { summary: 'SecretLegacyToken88 discussed here.' },
      transcript: [{ segmentId: 'old1', timestampLabel: '00:00:05', speaker: 'Bob', text: 'SecretLegacyToken88' }],
    },
    {
      _id: new mongoose.Types.ObjectId('650000000000000000000005'),
      title: 'Latest Planning',
      startedAt: new Date('2026-11-20T09:00:00.000Z'),
      durationSeconds: 900,
      notes: { summary: 'November planning summary.' },
      transcript: [],
    },
  ];

  let recentPrompt = '';
  await chatWithMeetingsAI('What happened with SecretLegacyToken88?', fiveMeetings, {
    contextMode: 'recent',
    _callModel: async (prompt) => {
      recentPrompt = prompt;
      return {
        text: JSON.stringify({
          answer: 'I could not find that information in your available meeting records.',
          referencedIndices: [],
        }),
        providerUsed: 'gemini:gemini-3.5-flash-lite',
      };
    },
  });
  assert.doesNotMatch(recentPrompt, /Very Old Kickoff/);
  const recordsSection = recentPrompt.split('Available Meeting Records:')[1] || '';
  assert.doesNotMatch(recordsSection, /SecretLegacyToken88/);

  // Cross-meeting isolation via HTTP POST /api/chat with explicit meetingId
  const filterStub = mockMeetingFind((filter) =>
    SAMPLE_MEETINGS.filter(
      (m) =>
        filter.ownerId === '6500000000000000000000aa' &&
        (!filter._id || String(m._id) === String(filter._id))
    )
  );
  const app = express();
  app.use(express.json());
  let seenMeetingsInRoute = [];
  app.use(
    '/api/chat',
    createChatRouter({
      authMiddleware: (req, _res, next) => {
        req.user = { id: req.headers['x-test-user-id'] };
        next();
      },
      chatFn: async (msg, docs, opts) => {
        seenMeetingsInRoute = docs;
        return chatWithMeetingsAI(msg, docs, {
          ...opts,
          _callModel: async () => ({
            text: JSON.stringify({ answer: 'Scoped ok', referencedIndices: [1] }),
            providerUsed: 'gemini:mock',
          }),
        });
      },
    })
  );

  try {
    await withServer(app, async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-test-user-id': '6500000000000000000000aa',
        },
        body: JSON.stringify({
          message: 'Summarize this meeting',
          contextMode: 'specific',
          meetingId: targetId,
        }),
      });
      assert.equal(res.status, 200);
      assert.equal(seenMeetingsInRoute.length, 1);
      assert.equal(String(seenMeetingsInRoute[0]._id), targetId);
    });
  } finally {
    filterStub.restore();
  }
});

test('Case 10: Follow-up resolution understands "that meeting", "the previous task", "who was responsible?", and "what about its deadline?"', async () => {
  let followUpPrompt1 = '';
  const taskFollowUp = await chatWithMeetingsAI(
    'Who was responsible for the previous task and what about its deadline?',
    SAMPLE_MEETINGS,
    {
      history: [
        { role: 'user', content: 'What tasks came out of the roadmap discussion?' },
        {
          role: 'assistant',
          content: 'In Q3 Roadmap Sync, the main action item was completing the mobile offline cache sync.',
          referencedMeetings: [{ meetingId: String(SAMPLE_MEETINGS[0]._id), title: 'Q3 Roadmap Sync' }],
        },
      ],
      _callModel: async (prompt) => {
        followUpPrompt1 = prompt;
        return {
          text: JSON.stringify({
            answer: '- **Alice** is responsible for completing mobile offline cache sync, due **2026-10-12** (Q3 Roadmap Sync, 2026-10-01).',
            referencedIndices: [1],
          }),
          providerUsed: 'gemini:gemini-3.5-flash-lite',
        };
      },
    }
  );
  assert.equal(taskFollowUp.needsClarification, false);
  assert.match(followUpPrompt1, /\[Record #1\]\n=== Meeting: "Q3 Roadmap Sync"/);
  assert.match(taskFollowUp.reply, /Alice/);
  assert.match(taskFollowUp.reply, /2026-10-12/);

  // Singular "that meeting" after an assistant turn referencing 2 meetings should ask which meeting
  const multiAnchorFollowUp = await chatWithMeetingsAI(
    'What else was agreed in that meeting?',
    SAMPLE_MEETINGS,
    {
      history: [
        { role: 'user', content: 'Compare decisions across our last two meetings' },
        {
          role: 'assistant',
          content: 'Security Architecture Review approved SSRF checks, and Q3 Roadmap Sync approved November 15.',
          referencedMeetings: [
            { meetingId: String(SAMPLE_MEETINGS[1]._id), title: 'Security Architecture Review' },
            { meetingId: String(SAMPLE_MEETINGS[0]._id), title: 'Q3 Roadmap Sync' },
          ],
        },
      ],
      _callModel: async () => {
        throw new Error('Should ask for clarification before calling Gemini');
      },
    }
  );
  assert.equal(multiAnchorFollowUp.needsClarification, true);
  assert.equal(multiAnchorFollowUp.clarificationCandidates.length, 2);
});
