import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import mongoose from 'mongoose';
import { createApp } from '../src/index.js';
import { signAuthToken } from '../src/middleware/auth.js';
import { Meeting } from '../src/models/Meeting.js';
import { AudioChunk } from '../src/models/AudioChunk.js';
import { User } from '../src/models/User.js';
import {
  MAX_AUDIO_CHUNK_BYTES,
  mergeTranscriptSegments,
  persistAudioChunk,
  recordInterruptionGap,
  finalizeRecordedMeeting,
} from '../src/services/recordingPersistenceService.js';
import { registerRecordingSocket } from '../src/sockets/recordingSocket.js';

function createFakeIo() {
  const io = new EventEmitter();
  const socketsMap = new Map();
  io.sockets = { sockets: socketsMap };
  io.connectFakeUser = (id, user) => {
    const s = new EventEmitter();
    s.id = id;
    s.user = user;
    s.connected = true;
    s.emitted = [];
    const origEmit = s.emit.bind(s);
    s.emitLocal = origEmit;
    s.emit = (ev, payload) => {
      s.emitted.push({ ev, payload });
      return true;
    };
    socketsMap.set(id, s);
    io.emit('connection', s);
    return s;
  };
  return io;
}

function createStubTracker(targets) {
  const originals = targets.map(([obj, key]) => [obj, key, Object.getOwnPropertyDescriptor(obj, key)]);
  const origReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
  Object.defineProperty(mongoose.connection, 'readyState', {
    value: 1,
    configurable: true,
    writable: true,
  });
  return {
    restore() {
      for (const [obj, key, desc] of originals) {
        if (desc) Object.defineProperty(obj, key, desc);
        else delete obj[key];
      }
      if (origReadyState) Object.defineProperty(mongoose.connection, 'readyState', origReadyState);
      else delete mongoose.connection.readyState;
    },
  };
}

test('persistAudioChunk validates bounds, persists chunk once, and deduplicates E11000 retries', async () => {
  const meetingId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const seenKeys = new Set();
  const updateCalls = [];

  const fakeAudioChunk = {
    async create(doc) {
      const key = `${String(doc.meetingId)}:${doc.seq}`;
      if (seenKeys.has(key)) {
        const dup = new Error('E11000 duplicate key error');
        dup.code = 11000;
        throw dup;
      }
      seenKeys.add(key);
      return doc;
    },
  };

  const fakeMeeting = {
    async exists(query) {
      return String(query._id) === String(meetingId) && String(query.ownerId) === String(ownerId);
    },
    async updateOne(filter, update) {
      updateCalls.push({ filter, update });
      return { acknowledged: true, modifiedCount: 1 };
    },
  };

  await assert.rejects(
    () =>
      persistAudioChunk({
        meetingId,
        ownerId,
        seq: 0,
        buffer: Buffer.from('abc'),
        _AudioChunk: fakeAudioChunk,
        _Meeting: fakeMeeting,
      }),
    (err) => err.status === 400
  );

  await assert.rejects(
    () =>
      persistAudioChunk({
        meetingId,
        ownerId,
        seq: 1,
        buffer: Buffer.alloc(MAX_AUDIO_CHUNK_BYTES + 1),
        _AudioChunk: fakeAudioChunk,
        _Meeting: fakeMeeting,
      }),
    (err) => err.status === 400
  );

  await assert.rejects(
    () =>
      persistAudioChunk({
        meetingId,
        ownerId: new mongoose.Types.ObjectId(),
        seq: 1,
        buffer: Buffer.from('chunk-bytes'),
        _AudioChunk: fakeAudioChunk,
        _Meeting: fakeMeeting,
      }),
    (err) => err.status === 404
  );

  const first = await persistAudioChunk({
    meetingId,
    ownerId,
    seq: 1,
    buffer: Buffer.from('hello-audio-1'),
    mimeType: 'audio/webm;codecs=opus',
    clientSentAt: 1700000001000,
    _AudioChunk: fakeAudioChunk,
    _Meeting: fakeMeeting,
  });

  assert.equal(first.ok, true);
  assert.equal(first.seq, 1);
  assert.equal(first.deduplicated, false);
  assert.equal(first.persisted, true);
  assert.equal(updateCalls.length, 1);
  assert.equal(updateCalls[0].update.$max['audioPersistence.lastChunkSeq'], 1);
  assert.equal(updateCalls[0].update.$inc['audioPersistence.uploadedChunksCount'], 1);
  assert.equal(updateCalls[0].update.$inc['audioPersistence.totalBytes'], 13);
  assert.equal(updateCalls[0].update.$set.connectionLostAt, null);

  // Retry of same (meetingId, seq) must succeed idempotently without double-counting
  const retry = await persistAudioChunk({
    meetingId,
    ownerId,
    seq: 1,
    buffer: Buffer.from('hello-audio-1'),
    _AudioChunk: fakeAudioChunk,
    _Meeting: fakeMeeting,
  });

  assert.equal(retry.ok, true);
  assert.equal(retry.deduplicated, true);
  assert.equal(updateCalls.length, 1);
});

test('finalizeRecordedMeeting merges transcript and marks completed with zero AI generation', async () => {
  const meetingId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  let savedCount = 0;

  const doc = {
    _id: meetingId,
    ownerId,
    title: 'Initial Title',
    status: 'recording',
    outputLanguage: 'same',
    template: 'general',
    durationSeconds: 42,
    connectionLostAt: new Date('2026-12-01T10:00:00Z'),
    detectedLanguages: ['en'],
    transcript: [
      { segmentId: 'seg-2', speaker: 'Speaker 2', text: 'Second line', startSeconds: 10, endSeconds: 12, timestampLabel: '00:00:10' },
    ],
    notes: {
      summary: '',
      keyPoints: [],
      decisions: [],
      actionItems: [],
      providerUsed: null,
    },
    async save() {
      savedCount += 1;
      return this;
    },
  };

  const fakeMeetingModel = {
    async findOne(query) {
      if (String(query._id) === String(meetingId) && String(query.ownerId) === String(ownerId)) {
        return doc;
      }
      return null;
    },
  };

  await assert.rejects(
    () =>
      finalizeRecordedMeeting({
        meetingId,
        ownerId: new mongoose.Types.ObjectId(),
        _Meeting: fakeMeetingModel,
      }),
    (err) => err.status === 404
  );

  const finalized = await finalizeRecordedMeeting({
    meetingId,
    ownerId,
    title: 'Sprint Sync Updated',
    durationSeconds: 125,
    recoveredTranscript: [
      { segmentId: 'seg-1', speaker: 'Speaker 1', text: 'First line', startSeconds: 2, endSeconds: 5, timestampLabel: '00:00:02', language: 'hi' },
      { segmentId: 'seg-2', speaker: 'Speaker 2', text: 'Second line', startSeconds: 10, endSeconds: 12, timestampLabel: '00:00:10' },
    ],
    _Meeting: fakeMeetingModel,
  });

  assert.equal(savedCount, 1);
  assert.equal(finalized.status, 'completed');
  assert.equal(finalized.title, 'Sprint Sync Updated');
  assert.equal(finalized.durationSeconds, 125);
  assert.equal(finalized.speakerCount, 2);
  assert.equal(finalized.connectionLostAt, null);
  assert.equal(finalized.transcript.length, 2);
  assert.equal(finalized.transcript[0].segmentId, 'seg-1');
  assert.deepEqual(finalized.detectedLanguages, ['en', 'hi']);
  // Verify ZERO AI generation ran
  assert.equal(finalized.notes.summary, '');
  assert.equal(finalized.notes.providerUsed, null);
});

test('Recording persistence HTTP routes handle active lookup, ordered chunk batching, finalize, live notes, and isolated AI summary', async () => {
  const userA = new mongoose.Types.ObjectId('660000000000000000000001');
  const userB = new mongoose.Types.ObjectId('660000000000000000000002');
  const meetingId = new mongoose.Types.ObjectId('660000000000000000000099');
  const tokenA = signAuthToken({ _id: String(userA), email: 'a@vinxa.test', name: 'User A' });
  const tokenB = signAuthToken({ _id: String(userB), email: 'b@vinxa.test', name: 'User B' });

  const storedChunks = new Set();
  const meetingDoc = {
    _id: meetingId,
    ownerId: userA,
    title: 'Product Kickoff',
    status: 'recording',
    transcriptLanguage: 'auto',
    outputLanguage: 'same',
    template: 'general',
    startedAt: new Date('2026-12-03T10:00:00Z'),
    durationSeconds: 30,
    audioPersistence: {
      lastChunkSeq: 0,
      uploadedChunksCount: 0,
      totalBytes: 0,
      lastUploadAt: null,
      mimeType: 'audio/webm',
    },
    transcript: [
      { segmentId: 's1', speaker: 'Speaker 1', text: 'Ship persistence fix today.', startSeconds: 1, endSeconds: 3, timestampLabel: '00:00:01' },
    ],
    detectedLanguages: ['en'],
    notes: {
      summary: '',
      keyPoints: ['Initial preserved key point'],
      decisions: ['Initial preserved decision'],
      actionItems: [{ task: 'Initial preserved action', assignee: 'Alice', deadline: 'Tomorrow', priority: 'high', status: 'pending' }],
      deadlines: [],
      participants: ['Alice'],
      highlights: [],
      providerUsed: null,
    },
    async save() {
      return this;
    },
  };

  const tracker = createStubTracker([
    [Meeting, 'findOne'],
    [Meeting, 'updateOne'],
    [AudioChunk, 'create'],
    [AudioChunk, 'insertMany'],
    [User, 'findById'],
  ]);

  User.findById = (id) => ({
    lean() {
      if (String(id) === String(userA)) {
        return Promise.resolve({ _id: userA, email: 'a@vinxa.test', name: 'User A', preferences: {} });
      }
      if (String(id) === String(userB)) {
        return Promise.resolve({ _id: userB, email: 'b@vinxa.test', name: 'User B', preferences: {} });
      }
      return Promise.resolve(null);
    },
  });

  let lastActiveQuery = null;
  Meeting.findOne = (query) => {
    const isOwner = String(query?.ownerId) === String(userA);
    const matchesStatus = !query?.status || (query.status.$in && query.status.$in.includes(meetingDoc.status));
    const matchesId = !query?._id || String(query._id) === String(meetingId);
    if (query?.status?.$in) {
      lastActiveQuery = query;
    }
    const matched = isOwner && matchesStatus && matchesId ? meetingDoc : null;
    const chain = {
      sort() { return chain; },
      select() { return chain; },
      lean() { return Promise.resolve(matched ? { ...matched } : null); },
      then(resolve, reject) { return Promise.resolve(matched).then(resolve, reject); },
    };
    return chain;
  };

  Meeting.updateOne = async (filter, update) => {
    if (String(filter._id) !== String(meetingId) || String(filter.ownerId) !== String(userA)) {
      return { modifiedCount: 0 };
    }
    if (update.$max?.['audioPersistence.lastChunkSeq']) {
      meetingDoc.audioPersistence.lastChunkSeq = Math.max(
        meetingDoc.audioPersistence.lastChunkSeq,
        update.$max['audioPersistence.lastChunkSeq']
      );
    }
    if (update.$inc) {
      meetingDoc.audioPersistence.uploadedChunksCount += update.$inc['audioPersistence.uploadedChunksCount'] || 0;
      meetingDoc.audioPersistence.totalBytes += update.$inc['audioPersistence.totalBytes'] || 0;
    }
    if (update.$set) {
      if (update.$set['audioPersistence.lastUploadAt']) {
        meetingDoc.audioPersistence.lastUploadAt = update.$set['audioPersistence.lastUploadAt'];
      }
      if (update.$set['audioPersistence.mimeType']) {
        meetingDoc.audioPersistence.mimeType = update.$set['audioPersistence.mimeType'];
      }
    }
    return { modifiedCount: 1 };
  };

  AudioChunk.insertMany = async (docs) => {
    const writeErrors = [];
    const inserted = [];
    docs.forEach((doc, index) => {
      const key = `${String(doc.meetingId)}:${doc.seq}`;
      if (storedChunks.has(key)) {
        writeErrors.push({ index, code: 11000, err: { op: doc } });
      } else {
        storedChunks.add(key);
        inserted.push(doc);
      }
    });
    if (writeErrors.length > 0) {
      const err = new Error('E11000 duplicate key batch');
      err.code = 11000;
      err.writeErrors = writeErrors;
      throw err;
    }
    return inserted;
  };

  AudioChunk.create = async (doc) => {
    const key = `${String(doc.meetingId)}:${doc.seq}`;
    if (storedChunks.has(key)) {
      const err = new Error('E11000 duplicate key');
      err.code = 11000;
      throw err;
    }
    storedChunks.add(key);
    return doc;
  };

  const app = createApp();
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));

  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}/api/meetings`;

    // 1. Unauthenticated access rejected
    const unauth = await fetch(`${base}/active`);
    assert.equal(unauth.status, 401);

    // 2. Owner sees active recording session; another user gets null
    const activeResA = await fetch(`${base}/active`, { headers: { Authorization: `Bearer ${tokenA}` } });
    assert.equal(activeResA.status, 200);
    const activeBodyA = await activeResA.json();
    assert.equal(String(activeBodyA.meeting._id), String(meetingId));
    assert.deepEqual(lastActiveQuery.status.$in, ['recording', 'paused']);

    const activeResB = await fetch(`${base}/active`, { headers: { Authorization: `Bearer ${tokenB}` } });
    assert.equal(activeResB.status, 200);
    const activeBodyB = await activeResB.json();
    assert.equal(activeBodyB.meeting, null);

    // 3. Batch chunk upload orders out-of-order seqs and deduplicates duplicates, rejecting other users
    const crossUserChunkRes = await fetch(`${base}/${meetingId}/audio-chunks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ chunks: [{ seq: 1, audioBase64: Buffer.from('x').toString('base64') }] }),
    });
    assert.equal(crossUserChunkRes.status, 404);

    // Pre-seed seq 1 so retry returns deduplicatedSeqs: [1], persistedSeqs: [2, 3]
    storedChunks.add(`${meetingId}:1`);
    const chunkRes = await fetch(`${base}/${meetingId}/audio-chunks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        chunks: [
          { seq: 3, audioBase64: Buffer.from('three').toString('base64'), mimeType: 'audio/webm' },
          { seq: 1, audioBase64: Buffer.from('one').toString('base64'), mimeType: 'audio/webm' },
          { seq: 2, audioBase64: Buffer.from('two').toString('base64'), mimeType: 'audio/webm' },
        ],
      }),
    });
    assert.equal(chunkRes.status, 200);
    const chunkBody = await chunkRes.json();
    assert.equal(chunkBody.ok, true);
    assert.deepEqual(chunkBody.persistedSeqs, [2, 3]);
    assert.deepEqual(chunkBody.deduplicatedSeqs, [1]);
    assert.equal(chunkBody.lastChunkSeq, 3);
    assert.equal(chunkBody.uploadedChunksCount, 2);

    // 4. Independent AI Summary while STILL recording preserves live 'recording' status & structured notes
    const origGeminiKey = process.env.GEMINI_API_KEY;
    const origAiKey = process.env.AI_API_KEY;
    process.env.GEMINI_API_KEY = '';
    process.env.AI_API_KEY = '';
    try {
      const summaryRes = await fetch(`${base}/${meetingId}/summary/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({
          transcriptSnapshot: [
            { segmentId: 's2', speaker: 'Speaker 2', text: 'Reviewed live audio backup.', startSeconds: 4, endSeconds: 6, timestampLabel: '00:00:04' },
          ],
        }),
      });
      assert.equal(summaryRes.status, 200);
      const summaryBody = await summaryRes.json();
      assert.equal(summaryBody.isLiveSnapshot, true);
      assert.equal(summaryBody.meeting.status, 'recording');
      assert.ok(typeof summaryBody.summary === 'string' && summaryBody.summary.length > 0);
      // Preserves existing structured notes without overwriting keyPoints/decisions/actionItems
      assert.deepEqual(summaryBody.meeting.notes.keyPoints, ['Initial preserved key point']);
      assert.deepEqual(summaryBody.meeting.notes.decisions, ['Initial preserved decision']);
      assert.equal(summaryBody.meeting.notes.actionItems.length, 1);

      // 5. Generate live Meeting Notes mid-recording keeps status === 'recording'
      const notesRes = await fetch(`${base}/${meetingId}/notes/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ outputLanguage: 'en', template: 'general' }),
      });
      assert.equal(notesRes.status, 200);
      const notesBody = await notesRes.json();
      assert.equal(notesBody.isLiveSnapshot, true);
      assert.equal(notesBody.meeting.status, 'recording');
      assert.equal(notesBody.meeting.transcript.length, 2);
    } finally {
      if (origGeminiKey !== undefined) process.env.GEMINI_API_KEY = origGeminiKey;
      else delete process.env.GEMINI_API_KEY;
      if (origAiKey !== undefined) process.env.AI_API_KEY = origAiKey;
      else delete process.env.AI_API_KEY;
    }

    // 6. Explicit Stop / Finalize transitions status to 'completed' without deleting or overwriting notes
    const finalizeRes = await fetch(`${base}/${meetingId}/finalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        title: 'Product Kickoff Final',
        durationSeconds: 95,
        recoveredTranscript: [],
      }),
    });
    assert.equal(finalizeRes.status, 200);
    const finalizeBody = await finalizeRes.json();
    assert.equal(finalizeBody.meeting.status, 'completed');
    assert.equal(finalizeBody.meeting.title, 'Product Kickoff Final');
    assert.equal(finalizeBody.meeting.durationSeconds, 95);

    // After completion, /active returns null
    const afterStopActive = await fetch(`${base}/active`, { headers: { Authorization: `Bearer ${tokenA}` } });
    const afterStopBody = await afterStopActive.json();
    assert.equal(afterStopBody.meeting, null);
  } finally {
    tracker.restore();
    await new Promise((r) => server.close(r));
  }
});

test('Socket.IO registerRecordingSocket persists chunks idempotently and never finalizes or pauses on disconnect', async () => {
  const userId = new mongoose.Types.ObjectId('660000000000000000000005');
  const meetingId = new mongoose.Types.ObjectId('660000000000000000000055');
  const seenChunks = new Set();

  const liveMeeting = {
    _id: meetingId,
    ownerId: userId,
    title: 'Socket Session Test',
    status: 'recording',
    transcriptLanguage: 'auto',
    outputLanguage: 'same',
    template: 'general',
    durationSeconds: 10,
    connectionLostAt: null,
    audioPersistence: { lastChunkSeq: 2, uploadedChunksCount: 2, totalBytes: 100 },
    transcript: [],
    detectedLanguages: [],
    notes: { summary: '', providerUsed: null },
    async save() {
      return this;
    },
    toObject() {
      const { save: _save, toObject: _toObject, ...rest } = this;
      return rest;
    },
  };

  const tracker = createStubTracker([
    [Meeting, 'findOne'],
    [Meeting, 'exists'],
    [Meeting, 'updateOne'],
    [AudioChunk, 'create'],
  ]);

  Meeting.findOne = (query) => {
    const matched =
      String(query?._id) === String(meetingId) && String(query?.ownerId) === String(userId)
        ? liveMeeting
        : null;
    const chain = {
      select() { return chain; },
      lean() { return Promise.resolve(matched ? { ...matched } : null); },
      then(resolve, reject) { return Promise.resolve(matched).then(resolve, reject); },
    };
    return chain;
  };
  Meeting.exists = async (query) =>
    String(query?._id) === String(meetingId) && String(query?.ownerId) === String(userId);
  Meeting.updateOne = async (_filter, update) => {
    if (update.$set?.status) {
      liveMeeting.status = update.$set.status;
    }
    if (Object.prototype.hasOwnProperty.call(update.$set || {}, 'connectionLostAt')) {
      liveMeeting.connectionLostAt = update.$set.connectionLostAt;
    }
    return { modifiedCount: 1 };
  };
  AudioChunk.insertMany = async (docs) => {
    const writeErrors = [];
    const inserted = [];
    docs.forEach((doc, index) => {
      const key = `${String(doc.meetingId)}:${doc.seq}`;
      if (storedChunks.has(key)) {
        writeErrors.push({ index, code: 11000, err: { op: doc } });
      } else {
        storedChunks.add(key);
        inserted.push(doc);
      }
    });
    if (writeErrors.length > 0) {
      const err = new Error('E11000 duplicate key batch');
      err.code = 11000;
      err.writeErrors = writeErrors;
      throw err;
    }
    return inserted;
  };

  AudioChunk.create = async (doc) => {
    const key = `${String(doc.meetingId)}:${doc.seq}`;
    if (seenChunks.has(key)) {
      const dup = new Error('dup');
      dup.code = 11000;
      throw dup;
    }
    seenChunks.add(key);
    return doc;
  };

  try {
    const io = createFakeIo();
    registerRecordingSocket(io);
    const s = io.connectFakeUser('sock-rec-1', { id: String(userId), email: 'u@vinxa.test', name: 'Tester' });

    const startAck = await new Promise((resolve) =>
      s.emitLocal('start-session', { meetingId: String(meetingId), mimeType: 'audio/webm' }, resolve)
    );
    assert.equal(startAck.ok, true);
    assert.equal(startAck.lastChunkSeq, 2);

    const chunkAck = await new Promise((resolve) =>
      s.emitLocal(
        'audio-chunk',
        {
          meetingId: String(meetingId),
          seq: 3,
          mimeType: 'audio/webm',
          skipStt: true,
          audio: Buffer.from('socket-audio-frame'),
        },
        resolve
      )
    );
    assert.equal(chunkAck.ok, true);
    assert.equal(chunkAck.seq, 3);
    assert.equal(chunkAck.persisted, true);
    assert.equal(chunkAck.deduplicated, false);

    // Simulating browser refresh / tab close / socket disconnect MUST keep meeting status === 'recording'
    s.emitLocal('disconnect', 'transport close');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(liveMeeting.status, 'recording');

    // Reconnect and explicitly stop-session: finalizes without AI generation
    const s2 = io.connectFakeUser('sock-rec-2', { id: String(userId), email: 'u@vinxa.test', name: 'Tester' });
    await new Promise((resolve) =>
      s2.emitLocal('start-session', { meetingId: String(meetingId), mimeType: 'audio/webm' }, resolve)
    );
    const stopAck = await new Promise((resolve) =>
      s2.emitLocal('stop-session', { meetingId: String(meetingId), durationSeconds: 45 }, resolve)
    );
    assert.equal(stopAck.ok, true);
    assert.equal(stopAck.status, 'completed');
    const completedEv = s2.emitted.find((e) => e.ev === 'session-completed');
    assert.ok(completedEv, 'Expected session-completed socket event');
    assert.equal(completedEv.payload.meeting.status, 'completed');
    assert.equal(completedEv.payload.meeting.notes.providerUsed, null);
    assert.equal(completedEv.payload.meeting.notes.summary, '');
  } finally {
    tracker.restore();
  }
});

test('mergeTranscriptSegments deduplicates by segmentId and sorts chronologically', () => {
  const merged = mergeTranscriptSegments(
    [{ segmentId: 'b', speaker: 'Speaker 2', text: 'Old text', startSeconds: 8, endSeconds: 10 }],
    [
      { segmentId: 'a', speaker: 'Speaker 1', text: 'First', startSeconds: 1, endSeconds: 2 },
      { segmentId: 'b', speaker: 'Speaker 2', text: 'Updated text', startSeconds: 8, endSeconds: 11 },
    ]
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].segmentId, 'a');
  assert.equal(merged[1].text, 'Updated text');
});

test('recordInterruptionGap records and deduplicates reload/interruption gaps cleanly', async () => {
  const meetingId = new mongoose.Types.ObjectId();
  const ownerId = new mongoose.Types.ObjectId();
  const doc = {
    _id: meetingId,
    ownerId,
    interruptionGaps: [],
    async save() {
      return this;
    },
  };
  const fakeMeeting = {
    async findOne(query) {
      return String(query._id) === String(meetingId) && String(query.ownerId) === String(ownerId)
        ? doc
        : null;
    },
  };

  const t0 = '2026-12-03T18:00:00.000Z';
  const t1 = '2026-12-03T18:00:02.350Z';
  const g1 = await recordInterruptionGap({
    meetingId,
    ownerId,
    reason: 'browser_reload_or_reopen',
    startedAt: t0,
    endedAt: t1,
    seqBefore: 12,
    seqAfter: 13,
    _Meeting: fakeMeeting,
  });

  assert.equal(g1.reason, 'browser_reload_or_reopen');
  assert.equal(g1.durationMs, 2350);
  assert.equal(g1.seqBefore, 12);
  assert.equal(g1.seqAfter, 13);
  assert.equal(doc.interruptionGaps.length, 1);

  // Deduplicates retry within 2500ms window
  await recordInterruptionGap({
    meetingId,
    ownerId,
    reason: 'browser_reload_or_reopen',
    startedAt: t0,
    endedAt: '2026-12-03T18:00:02.450Z',
    seqBefore: 12,
    seqAfter: 13,
    _Meeting: fakeMeeting,
  });
  assert.equal(doc.interruptionGaps.length, 1);
  assert.equal(doc.interruptionGaps[0].durationMs, 2450);
});
