import { Meeting } from '../models/Meeting.js';
import { isDatabaseConnected } from '../config/db.js';
import { getProviderReadiness } from '../config/env.js';
import { DeepgramStreamSession } from '../services/sttService.js';
import { generateMeetingNotes } from '../services/aiService.js';

const MAX_AUDIO_CHUNK_BYTES = 1024 * 1024; // 1 MB per chunk

export function mergeTranscriptSegments(existing = [], incoming = []) {
  const byId = new Map();
  for (const seg of existing) {
    if (seg?.segmentId && seg?.text) {
      byId.set(seg.segmentId, seg);
    }
  }
  for (const seg of incoming) {
    if (seg?.segmentId && seg?.text) {
      byId.set(seg.segmentId, {
        segmentId: seg.segmentId,
        speaker: seg.speaker || 'Speaker 1',
        text: seg.text,
        startSeconds: Number(seg.startSeconds) || 0,
        endSeconds: Number(seg.endSeconds) || 0,
        timestampLabel: seg.timestampLabel || '00:00:00',
        confidence: typeof seg.confidence === 'number' ? seg.confidence : null,
      });
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.startSeconds - b.startSeconds);
}

export function registerRecordingSocket(io) {
  const activeSessions = new Map();

  function cleanupSession(socketId) {
    const session = activeSessions.get(socketId);
    if (!session) return null;
    session.stt?.close();
    activeSessions.delete(socketId);
    return session;
  }

  function createSttForSession(socket, sessionState, timeOffsetSeconds = 0) {
    sessionState.stt?.close();

    const { sttConfigured } = getProviderReadiness();
    if (!sttConfigured) {
      socket.emit('stt-status', {
        status: 'unconfigured',
        message: 'DEEPGRAM_API_KEY is not configured on the server. Audio is still captured locally.',
      });
      return null;
    }

    const stt = new DeepgramStreamSession({
      meetingId: sessionState.meetingId,
      timeOffsetSeconds,
      onStatus: (status, meta) => {
        socket.emit('stt-status', { status, ...meta });
      },
      onError: (err) => {
        socket.emit('stt-status', { status: 'error', message: err.message, code: err.code });
      },
      onTranscript: async (segment) => {
        if (!segment.isFinal) {
          socket.emit('transcript-partial', segment);
          return;
        }

        if (sessionState.seenSegmentIds.has(segment.segmentId)) {
          return;
        }
        sessionState.seenSegmentIds.add(segment.segmentId);

        const persistedSegment = {
          segmentId: segment.segmentId,
          speaker: segment.speaker,
          text: segment.text,
          startSeconds: segment.startSeconds,
          endSeconds: segment.endSeconds,
          timestampLabel: segment.timestampLabel,
          confidence: segment.confidence,
        };

        sessionState.segments.push(persistedSegment);
        socket.emit('transcript-final', persistedSegment);

        if (isDatabaseConnected()) {
          try {
            await Meeting.updateOne(
              { _id: sessionState.meetingId, ownerId: sessionState.userId },
              {
                $push: { transcript: persistedSegment },
                $set: {
                  speakerCount: new Set(sessionState.segments.map((s) => s.speaker)).size,
                },
              }
            );
            console.log(`[Transcript] Segment saved (${persistedSegment.segmentId})`);
          } catch (dbErr) {
            console.error('[Transcript] Failed to save segment:', dbErr.message);
          }
        }
      },
    });

    stt.connect();
    sessionState.stt = stt;
    return stt;
  }

  io.on('connection', (socket) => {
    console.log(`[Socket] Connected (user: ${socket.user.id})`);

    socket.on('start-session', async (payload = {}, ack) => {
      try {
        if (!isDatabaseConnected()) {
          const msg = 'Database is not connected on the server.';
          ack?.({ ok: false, error: msg });
          socket.emit('session-error', { message: msg });
          return;
        }

        const existingSession = activeSessions.get(socket.id);
        if (existingSession && !existingSession.isStopping && !payload.meetingId) {
          ack?.({ ok: false, error: 'A recording session is already active on this connection.' });
          return;
        }

        cleanupSession(socket.id);

        const {
          meetingId,
          title = 'Untitled Meeting',
          audioSource = 'microphone',
          timeOffsetSeconds = 0,
        } = payload;

        let meeting;
        if (meetingId) {
          meeting = await Meeting.findOne({ _id: meetingId, ownerId: socket.user.id });
          if (!meeting) {
            const msg = 'Meeting session not found.';
            ack?.({ ok: false, error: msg });
            return;
          }
          meeting.status = 'recording';
          if (title) meeting.title = title;
          await meeting.save();
        } else {
          meeting = await Meeting.create({
            ownerId: socket.user.id,
            title: String(title || 'Untitled Meeting').trim() || 'Untitled Meeting',
            audioSource: ['microphone', 'tab', 'combined'].includes(audioSource)
              ? audioSource
              : 'microphone',
            status: 'recording',
            startedAt: new Date(),
          });
        }

        const existingSegments = meeting.transcript || [];
        const sessionState = {
          meetingId: String(meeting._id),
          userId: socket.user.id,
          segments: [...existingSegments],
          seenSegmentIds: new Set(existingSegments.map((s) => s.segmentId)),
          stt: null,
          chunkCount: 0,
          isStopping: false,
        };

        activeSessions.set(socket.id, sessionState);
        createSttForSession(socket, sessionState, Number(timeOffsetSeconds) || 0);

        const readiness = getProviderReadiness();
        const response = {
          ok: true,
          meetingId: sessionState.meetingId,
          sttConfigured: readiness.sttConfigured,
          aiConfigured: readiness.aiConfigured,
          databaseConnected: isDatabaseConnected(),
        };
        ack?.(response);
        socket.emit('session-started', response);
        console.log(`[Recording] Recording started (meeting: ${sessionState.meetingId})`);
      } catch (err) {
        console.error('[Socket] start-session error:', err.message);
        const msg = err.message || 'Failed to start recording session.';
        ack?.({ ok: false, error: msg });
        socket.emit('session-error', { message: msg });
      }
    });

    socket.on('restart-stt-stream', ({ timeOffsetSeconds = 0 } = {}) => {
      const session = activeSessions.get(socket.id);
      if (!session || session.isStopping) return;
      createSttForSession(socket, session, Number(timeOffsetSeconds) || 0);
    });

    socket.on('audio-chunk', (chunk) => {
      const session = activeSessions.get(socket.id);
      if (!session?.stt || session.isStopping) return;

      let buffer;
      if (Buffer.isBuffer(chunk)) {
        buffer = chunk;
      } else if (chunk instanceof ArrayBuffer || ArrayBuffer.isView(chunk)) {
        buffer = Buffer.from(chunk);
      } else {
        return;
      }

      if (buffer.length === 0 || buffer.length > MAX_AUDIO_CHUNK_BYTES) {
        return;
      }

      session.chunkCount += 1;
      if (session.chunkCount === 1 || session.chunkCount % 20 === 0) {
        console.log(`[Audio] Audio chunk received (#${session.chunkCount}, ${buffer.length} bytes)`);
      }
      session.stt.sendAudio(buffer);
    });

    socket.on('update-title', async ({ title }) => {
      const session = activeSessions.get(socket.id);
      if (!session || !isDatabaseConnected() || !title) return;
      await Meeting.updateOne(
        { _id: session.meetingId, ownerId: session.userId },
        { $set: { title: String(title).trim().slice(0, 200) || 'Untitled Meeting' } }
      );
    });

    socket.on('pause-session', async ({ durationSeconds = 0 } = {}) => {
      const session = activeSessions.get(socket.id);
      if (!session || !isDatabaseConnected()) return;
      await Meeting.updateOne(
        { _id: session.meetingId, ownerId: session.userId },
        { $set: { status: 'paused', durationSeconds: Math.max(0, Math.round(durationSeconds)) } }
      );
    });

    socket.on('resume-session', async ({ timeOffsetSeconds = 0 } = {}) => {
      const session = activeSessions.get(socket.id);
      if (!session || session.isStopping) return;
      if (isDatabaseConnected()) {
        await Meeting.updateOne(
          { _id: session.meetingId, ownerId: session.userId },
          { $set: { status: 'recording' } }
        );
      }
      createSttForSession(socket, session, Number(timeOffsetSeconds) || 0);
    });

    socket.on('stop-session', async (payload = {}, ack) => {
      const session = activeSessions.get(socket.id);
      const targetMeetingId = payload.meetingId || session?.meetingId;

      if (!targetMeetingId) {
        ack?.({ ok: false, error: 'No active meeting session found.' });
        return;
      }

      if (session?.isStopping) {
        ack?.({ ok: false, error: 'Meeting stop already in progress.' });
        return;
      }

      if (session) {
        session.isStopping = true;
      }

      try {
        console.log(`[Recording] Recording stopped (meeting: ${targetMeetingId})`);

        if (session?.stt) {
          await session.stt.finishAndClose(1500);
        }
        activeSessions.delete(socket.id);

        if (!isDatabaseConnected()) {
          ack?.({ ok: false, error: 'Database unavailable.' });
          return;
        }

        const meeting = await Meeting.findOne({
          _id: targetMeetingId,
          ownerId: socket.user.id,
        });

        if (!meeting) {
          ack?.({ ok: false, error: 'Meeting not found.' });
          return;
        }

        const recovered = Array.isArray(payload.recoveredTranscript)
          ? payload.recoveredTranscript
          : [];
        const mergedTranscript = mergeTranscriptSegments(meeting.transcript, recovered);

        meeting.title =
          payload.title && String(payload.title).trim()
            ? String(payload.title).trim().slice(0, 200)
            : meeting.title;
        meeting.transcript = mergedTranscript;
        meeting.durationSeconds = Math.max(
          meeting.durationSeconds || 0,
          Math.round(Number(payload.durationSeconds) || 0)
        );
        meeting.speakerCount = new Set(mergedTranscript.map((s) => s.speaker)).size;
        meeting.endedAt = new Date();
        meeting.status = 'processing';
        await meeting.save();

        ack?.({ ok: true, meetingId: String(meeting._id), status: 'processing' });
        socket.emit('session-processing', { meetingId: String(meeting._id) });

        try {
          const generatedNotes = await generateMeetingNotes(mergedTranscript, meeting.title);
          meeting.notes = generatedNotes;
          meeting.status = 'completed';
          meeting.errorMessage = '';
          await meeting.save();

          console.log(`[Meeting] Processing completed (meeting: ${meeting._id})`);
          socket.emit('session-completed', {
            meetingId: String(meeting._id),
            meeting: meeting.toObject(),
          });
        } catch (aiErr) {
          console.error('[AI] Note generation error:', aiErr.message);
          meeting.status = 'completed';
          meeting.errorMessage = `AI note generation failed: ${aiErr.message}`;
          meeting.notes = {
            summary:
              'Transcript saved, but AI summary generation encountered an error. You can retry from the meeting notes page.',
            keyPoints: [],
            decisions: [],
            actionItems: [],
            deadlines: [],
            questions: [],
            followUpTopics: [],
            participants: [...new Set(mergedTranscript.map((s) => s.speaker))],
            highlights: [],
            generatedAt: new Date(),
            providerUsed: 'error',
          };
          await meeting.save();

          console.log(`[Meeting] Processing completed with fallback (meeting: ${meeting._id})`);
          socket.emit('session-completed', {
            meetingId: String(meeting._id),
            meeting: meeting.toObject(),
          });
        }
      } catch (err) {
        console.error('[Socket] stop-session error:', err.message);
        ack?.({ ok: false, error: err.message });
        socket.emit('session-error', { message: err.message });
      }
    });

    socket.on('disconnect', async () => {
      const session = cleanupSession(socket.id);
      if (session && isDatabaseConnected()) {
        try {
          await Meeting.updateOne(
            { _id: session.meetingId, ownerId: session.userId, status: 'recording' },
            { $set: { status: 'paused' } }
          );
        } catch {
          // Ignore cleanup errors on disconnect
        }
      }
    });
  });
}
