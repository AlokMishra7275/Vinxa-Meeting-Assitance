import { Meeting } from '../models/Meeting.js';
import { isDatabaseConnected } from '../config/db.js';
import { getProviderReadiness } from '../config/env.js';
import {
  normalizeOutputLanguage,
  normalizeTranscriptLanguage,
  resolveRecordingLanguageMode,
} from '../config/languages.js';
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
        language: typeof seg.language === 'string' && seg.language.trim() ? seg.language.trim() : null,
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

  async function createSttForSession(socket, sessionState, { timeOffsetSeconds = 0, mimeType = '' } = {}) {
    sessionState.stt?.close();
    sessionState.stt = null;

    const { sttConfigured } = getProviderReadiness();
    if (!sttConfigured) {
      socket.emit('stt-status', {
        status: 'unconfigured',
        message: 'Deepgram API key is missing on the server. Audio is still captured locally.',
      });
      return { ready: false, status: 'unconfigured', message: 'Deepgram API key is missing on the server.' };
    }

    const stt = new DeepgramStreamSession({
      meetingId: sessionState.meetingId,
      timeOffsetSeconds,
      mimeType,
      language: sessionState.transcriptLanguage || 'en',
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
          language: segment.language || null,
        };

        sessionState.segments.push(persistedSegment);
        if (segment.providerDetectedLanguage) {
          sessionState.detectedLanguages.add(segment.providerDetectedLanguage);
        } else if (persistedSegment.language) {
          sessionState.detectedLanguages.add(persistedSegment.language);
        }
        socket.emit('transcript-final', persistedSegment);

        if (isDatabaseConnected()) {
          try {
            const updateDoc = {
              $push: { transcript: persistedSegment },
              $set: {
                speakerCount: new Set(sessionState.segments.map((s) => s.speaker)).size,
              },
            };
            const langToAdd = segment.providerDetectedLanguage || persistedSegment.language;
            if (langToAdd) {
              updateDoc.$addToSet = { detectedLanguages: langToAdd };
            }
            await Meeting.updateOne(
              { _id: sessionState.meetingId, ownerId: sessionState.userId },
              updateDoc
            );
            console.log(
              `[Transcript] Segment saved (meeting: ${sessionState.meetingId}, id: ${persistedSegment.segmentId}, lang: ${persistedSegment.language || 'n/a'})`
            );
          } catch (dbErr) {
            console.error('[Transcript] Failed to save segment:', dbErr.message);
          }
        }
      },
    });

    sessionState.stt = stt;
    stt.connect();
    return stt.waitUntilReady(4000);
  }

  io.on('connection', (socket) => {
    console.log(`[Socket] Connected (user: ${socket.user.id}, socket: ${socket.id})`);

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
          transcriptLanguage = 'en',
          outputLanguage = 'same',
          timeOffsetSeconds = 0,
          mimeType = '',
        } = payload;

        const cleanTxLang = normalizeTranscriptLanguage(transcriptLanguage);
        const cleanOutLang = normalizeOutputLanguage(outputLanguage);
        const cleanMode = resolveRecordingLanguageMode(cleanTxLang);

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
          if (payload.transcriptLanguage) {
            meeting.transcriptLanguage = cleanTxLang;
            meeting.recordingLanguageMode = cleanMode;
          }
          if (payload.outputLanguage) meeting.outputLanguage = cleanOutLang;
          await meeting.save();
        } else {
          meeting = await Meeting.create({
            ownerId: socket.user.id,
            title: String(title || 'Untitled Meeting').trim() || 'Untitled Meeting',
            audioSource: ['microphone', 'tab', 'combined'].includes(audioSource)
              ? audioSource
              : 'microphone',
            transcriptLanguage: cleanTxLang,
            recordingLanguageMode: cleanMode,
            outputLanguage: cleanOutLang,
            status: 'recording',
            startedAt: new Date(),
          });
        }

        const existingSegments = meeting.transcript || [];
        const sessionState = {
          meetingId: String(meeting._id),
          userId: socket.user.id,
          mimeType,
          transcriptLanguage: meeting.transcriptLanguage || cleanTxLang,
          recordingLanguageMode: meeting.recordingLanguageMode || cleanMode,
          outputLanguage: meeting.outputLanguage || cleanOutLang,
          detectedLanguages: new Set(meeting.detectedLanguages || []),
          segments: [...existingSegments],
          seenSegmentIds: new Set(existingSegments.map((s) => s.segmentId)),
          stt: null,
          chunkCount: 0,
          isStopping: false,
        };

        activeSessions.set(socket.id, sessionState);
        const sttInit = await createSttForSession(socket, sessionState, {
          timeOffsetSeconds: Number(timeOffsetSeconds) || 0,
          mimeType,
        });

        const readiness = getProviderReadiness();
        const response = {
          ok: true,
          meetingId: sessionState.meetingId,
          transcriptLanguage: sessionState.transcriptLanguage,
          recordingLanguageMode: sessionState.recordingLanguageMode,
          outputLanguage: sessionState.outputLanguage,
          sttConfigured: readiness.sttConfigured,
          sttReady: Boolean(sttInit?.ready),
          sttError: sttInit?.ready ? null : sttInit?.message || null,
          aiConfigured: readiness.aiConfigured,
          databaseConnected: isDatabaseConnected(),
        };
        ack?.(response);
        socket.emit('session-started', response);
        console.log(
          `[Recording] Session started (user: ${socket.user.id}, meeting: ${sessionState.meetingId}, source: ${meeting.audioSource}, txLang: ${sessionState.transcriptLanguage}, outLang: ${sessionState.outputLanguage}, mimeType: ${mimeType || 'auto'}, sttReady: ${response.sttReady})`
        );
      } catch (err) {
        console.error('[Socket] start-session error:', err.message);
        const msg = err.message || 'Failed to start recording session.';
        ack?.({ ok: false, error: msg });
        socket.emit('session-error', { message: msg });
      }
    });

    socket.on(
      'restart-stt-stream',
      async ({ timeOffsetSeconds = 0, mimeType = '', transcriptLanguage } = {}, ack) => {
        const session = activeSessions.get(socket.id);
        if (!session || session.isStopping) {
          ack?.({ ok: false, error: 'No active session.' });
          return;
        }
        if (transcriptLanguage) {
          const cleanTxLang = normalizeTranscriptLanguage(transcriptLanguage);
          const cleanMode = resolveRecordingLanguageMode(cleanTxLang);
          session.transcriptLanguage = cleanTxLang;
          session.recordingLanguageMode = cleanMode;
          if (session.stt) {
            await session.stt.finishAndClose(2500);
            session.stt = null;
          }
          if (isDatabaseConnected()) {
            await Meeting.updateOne(
              { _id: session.meetingId, ownerId: session.userId },
              {
                $set: {
                  transcriptLanguage: cleanTxLang,
                  recordingLanguageMode: cleanMode,
                },
              }
            );
          }
          console.log(
            `[Recording] Switched transcription language mid-meeting (meeting: ${session.meetingId}, txLang: ${cleanTxLang}, mode: ${cleanMode})`
          );
        }
        const sttInit = await createSttForSession(socket, session, {
          timeOffsetSeconds: Number(timeOffsetSeconds) || 0,
          mimeType: mimeType || session.mimeType || '',
        });
        ack?.({
          ok: true,
          sttReady: Boolean(sttInit?.ready),
          sttError: sttInit?.message || null,
          transcriptLanguage: session.transcriptLanguage,
          recordingLanguageMode: session.recordingLanguageMode,
        });
      }
    );

    socket.on('audio-chunk', (chunk) => {
      const session = activeSessions.get(socket.id);
      if (!session || session.isStopping) return;
      if (!session.stt) {
        if (session.chunkCount === 0) {
          console.warn(`[Audio] Chunk arrived without active STT session (meeting: ${session.meetingId})`);
        }
        return;
      }

      let buffer;
      if (Buffer.isBuffer(chunk)) {
        buffer = chunk;
      } else if (chunk instanceof ArrayBuffer) {
        buffer = Buffer.from(chunk);
      } else if (ArrayBuffer.isView(chunk)) {
        buffer = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      } else {
        console.warn(`[Audio] Rejected non-binary chunk (type: ${typeof chunk})`);
        return;
      }

      if (buffer.length === 0 || buffer.length > MAX_AUDIO_CHUNK_BYTES) {
        console.warn(`[Audio] Rejected invalid chunk size: ${buffer.length} bytes`);
        return;
      }

      session.chunkCount += 1;
      if (session.chunkCount === 1) {
        const magic = buffer.subarray(0, 4).toString('hex');
        const containerHint =
          magic === '1a45dfa3'
            ? 'WebM'
            : magic === '4f676753'
              ? 'Ogg'
              : `unknown(${magic})`;
        console.log(
          `[Audio] Audio chunk received (#1, ${buffer.length} bytes, container: ${containerHint})`
        );
      } else if (session.chunkCount % 20 === 0) {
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

    socket.on('update-output-language', async ({ outputLanguage }) => {
      const session = activeSessions.get(socket.id);
      if (!session || !outputLanguage) return;
      const cleanOut = normalizeOutputLanguage(outputLanguage);
      session.outputLanguage = cleanOut;
      if (isDatabaseConnected()) {
        await Meeting.updateOne(
          { _id: session.meetingId, ownerId: session.userId },
          { $set: { outputLanguage: cleanOut } }
        );
      }
    });

    socket.on('pause-session', async ({ durationSeconds = 0 } = {}) => {
      const session = activeSessions.get(socket.id);
      if (!session) return;
      session.stt?.close();
      session.stt = null;
      if (isDatabaseConnected()) {
        await Meeting.updateOne(
          { _id: session.meetingId, ownerId: session.userId },
          { $set: { status: 'paused', durationSeconds: Math.max(0, Math.round(durationSeconds)) } }
        );
      }
    });

    socket.on(
      'resume-session',
      async ({ timeOffsetSeconds = 0, mimeType = '', transcriptLanguage } = {}, ack) => {
        const session = activeSessions.get(socket.id);
        if (!session || session.isStopping) {
          ack?.({ ok: false, error: 'No active session to resume.' });
          return;
        }
        const updateSet = { status: 'recording' };
        if (transcriptLanguage) {
          const cleanTxLang = normalizeTranscriptLanguage(transcriptLanguage);
          const cleanMode = resolveRecordingLanguageMode(cleanTxLang);
          session.transcriptLanguage = cleanTxLang;
          session.recordingLanguageMode = cleanMode;
          updateSet.transcriptLanguage = cleanTxLang;
          updateSet.recordingLanguageMode = cleanMode;
        }
        if (isDatabaseConnected()) {
          await Meeting.updateOne(
            { _id: session.meetingId, ownerId: session.userId },
            { $set: updateSet }
          );
        }
        const sttInit = await createSttForSession(socket, session, {
          timeOffsetSeconds: Number(timeOffsetSeconds) || 0,
          mimeType: mimeType || session.mimeType || '',
        });
        ack?.({ ok: true, sttReady: Boolean(sttInit?.ready), sttError: sttInit?.message || null });
      }
    );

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
          await session.stt.finishAndClose(4000);
        }
        const chunksReceived = session?.chunkCount || 0;
        const forwardedChunks = session?.stt?.forwardedChunks || 0;
        const sessionDetectedLangs = session ? Array.from(session.detectedLanguages || []) : [];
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

        const combinedDetectedLangs = Array.from(
          new Set([
            ...(meeting.detectedLanguages || []),
            ...sessionDetectedLangs,
            ...mergedTranscript.map((s) => s.language).filter(Boolean),
          ])
        );

        meeting.title =
          payload.title && String(payload.title).trim()
            ? String(payload.title).trim().slice(0, 200)
            : meeting.title;
        if (payload.outputLanguage) {
          meeting.outputLanguage = normalizeOutputLanguage(payload.outputLanguage);
        }
        meeting.transcript = mergedTranscript;
        meeting.detectedLanguages = combinedDetectedLangs;
        meeting.durationSeconds = Math.max(
          meeting.durationSeconds || 0,
          Math.round(Number(payload.durationSeconds) || 0)
        );
        meeting.speakerCount = new Set(mergedTranscript.map((s) => s.speaker)).size;
        meeting.endedAt = new Date();
        meeting.status = 'processing';
        await meeting.save();

        ack?.({
          ok: true,
          meetingId: String(meeting._id),
          status: 'processing',
          chunksReceived,
          forwardedChunks,
        });
        socket.emit('session-processing', { meetingId: String(meeting._id) });

        try {
          const generatedNotes = await generateMeetingNotes(mergedTranscript, meeting.title, {
            transcriptLanguage: meeting.transcriptLanguage || 'en',
            outputLanguage: meeting.outputLanguage || 'same',
          });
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

    socket.on('disconnect', async (reason) => {
      console.log(`[Socket] Disconnected (user: ${socket.user.id}, socket: ${socket.id}, reason: ${reason})`);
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
