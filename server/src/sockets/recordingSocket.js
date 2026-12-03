import mongoose from 'mongoose';
import { Meeting } from '../models/Meeting.js';
import { isDatabaseConnected } from '../config/db.js';
import { getProviderReadiness } from '../config/env.js';
import {
  normalizeOutputLanguage,
  normalizeTranscriptLanguage,
  resolveRecordingLanguageMode,
} from '../config/languages.js';
import { normalizeMeetingTemplate } from '../config/templates.js';
import { DeepgramStreamSession } from '../services/sttService.js';
import { generateMeetingNotes, sanitizeProviderText } from '../services/aiService.js';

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
  const activeMeetings = new Map();

  function cleanupSession(socketId) {
    const session = activeSessions.get(socketId);
    if (!session) return null;
    session.stt?.close();
    activeSessions.delete(socketId);
    if (session.meetingId && activeMeetings.get(session.meetingId) === socketId) {
      activeMeetings.delete(session.meetingId);
    }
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
      language: sessionState.transcriptLanguage || 'auto',
      onStatus: (status, meta) => {
        socket.emit('stt-status', { status, ...meta });
      },
      onError: (err) => {
        socket.emit('stt-status', { status: 'error', message: err.message, code: err.code });
      },
      onTranscript: async (segment) => {
        const latencyMeta = {
          clientSentAt: sessionState.lastChunkClientSentAt || null,
          serverReceivedAt: sessionState.lastChunkServerReceivedAt || null,
          serverToSttMs: typeof segment.serverToSttMs === 'number' ? segment.serverToSttMs : null,
        };

        if (typeof latencyMeta.serverToSttMs === 'number') {
          sessionState.serverToSttSamples.push(latencyMeta.serverToSttMs);
          if (latencyMeta.serverToSttMs > 1800) {
            console.warn(
              `[Latency] Slow Deepgram response (${latencyMeta.serverToSttMs}ms) for meeting ${sessionState.meetingId}`
            );
          }
        }

        if (!segment.isFinal) {
          socket.emit('transcript-partial', { ...segment, ...latencyMeta });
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
        socket.emit('transcript-final', { ...persistedSegment, ...latencyMeta });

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
          clientSessionId = null,
          title = 'Untitled Meeting',
          audioSource = 'microphone',
          transcriptLanguage = 'auto',
          outputLanguage = 'same',
          template = 'general',
          timeOffsetSeconds = 0,
          mimeType = '',
        } = payload;

        if (meetingId) {
          if (!mongoose.isValidObjectId(meetingId)) {
            ack?.({ ok: false, error: 'Invalid meeting ID.' });
            return;
          }
          const existingSocketId = activeMeetings.get(String(meetingId));
          if (existingSocketId && existingSocketId !== socket.id) {
            const otherSocket = io.sockets.sockets.get(existingSocketId);
            const otherSession = activeSessions.get(existingSocketId);
            const sameTabReconnect =
              Boolean(clientSessionId) && otherSession?.clientSessionId === clientSessionId;
            if (otherSocket?.connected && otherSession && !otherSession.isStopping && !sameTabReconnect) {
              ack?.({
                ok: false,
                error: 'This meeting is already actively recording in another tab or window.',
              });
              return;
            }
            cleanupSession(existingSocketId);
          }
        }

        const cleanTxLang = normalizeTranscriptLanguage(transcriptLanguage);
        const cleanOutLang = normalizeOutputLanguage(outputLanguage);
        const cleanMode = resolveRecordingLanguageMode(cleanTxLang);
        const cleanTemplate = normalizeMeetingTemplate(template);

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
          if (payload.template) meeting.template = cleanTemplate;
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
            template: cleanTemplate,
            status: 'recording',
            startedAt: new Date(),
          });
        }

        if (!socket.connected) {
          await Meeting.updateOne(
            { _id: meeting._id, ownerId: socket.user.id, status: 'recording' },
            { $set: { status: 'paused' } }
          ).catch(() => {});
          return;
        }

        const existingSegments = meeting.transcript || [];
        const sessionState = {
          meetingId: String(meeting._id),
          userId: socket.user.id,
          clientSessionId: clientSessionId ? String(clientSessionId) : null,
          mimeType,
          transcriptLanguage: meeting.transcriptLanguage || cleanTxLang,
          recordingLanguageMode: meeting.recordingLanguageMode || cleanMode,
          outputLanguage: meeting.outputLanguage || cleanOutLang,
          template: meeting.template || cleanTemplate,
          detectedLanguages: new Set(meeting.detectedLanguages || []),
          segments: [...existingSegments],
          seenSegmentIds: new Set(existingSegments.map((s) => s.segmentId)),
          stt: null,
          chunkCount: 0,
          lastChunkClientSentAt: null,
          lastChunkServerReceivedAt: null,
          serverToSttSamples: [],
          isStopping: false,
        };

        activeSessions.set(socket.id, sessionState);
        activeMeetings.set(sessionState.meetingId, socket.id);
        const sttInit = await createSttForSession(socket, sessionState, {
          timeOffsetSeconds: Number(timeOffsetSeconds) || 0,
          mimeType,
        });

        if (!socket.connected) {
          cleanupSession(socket.id);
          await Meeting.updateOne(
            { _id: sessionState.meetingId, ownerId: sessionState.userId, status: 'recording' },
            { $set: { status: 'paused' } }
          ).catch(() => {});
          return;
        }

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
        try {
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
            timeOffsetSeconds: Number.isFinite(Number(timeOffsetSeconds)) ? Number(timeOffsetSeconds) : 0,
            mimeType: mimeType || session.mimeType || '',
          });
          ack?.({
            ok: true,
            sttReady: Boolean(sttInit?.ready),
            sttError: sttInit?.message || null,
            transcriptLanguage: session.transcriptLanguage,
            recordingLanguageMode: session.recordingLanguageMode,
          });
        } catch (err) {
          console.error('[Socket] restart-stt-stream error:', err.message);
          ack?.({ ok: false, error: 'Failed to restart transcription stream.' });
        }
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

      const rawPayload = chunk && typeof chunk === 'object' && 'audio' in chunk ? chunk.audio : chunk;
      session.lastChunkServerReceivedAt = Date.now();
      if (chunk && typeof chunk === 'object' && typeof chunk.clientSentAt === 'number') {
        session.lastChunkClientSentAt = chunk.clientSentAt;
      }

      let buffer;
      if (Buffer.isBuffer(rawPayload)) {
        buffer = rawPayload;
      } else if (rawPayload instanceof ArrayBuffer) {
        buffer = Buffer.from(rawPayload);
      } else if (ArrayBuffer.isView(rawPayload)) {
        buffer = Buffer.from(rawPayload.buffer, rawPayload.byteOffset, rawPayload.byteLength);
      } else {
        console.warn(`[Audio] Rejected non-binary chunk (type: ${typeof rawPayload})`);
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

    socket.on('add-highlight', async (payload = {}, ack) => {
      try {
        const session = activeSessions.get(socket.id);
        const targetMeetingId = session?.meetingId || payload.meetingId;
        if (!targetMeetingId || !mongoose.isValidObjectId(targetMeetingId)) {
          ack?.({ ok: false, error: 'Invalid meeting ID for highlight.' });
          return;
        }
        if (!isDatabaseConnected()) {
          ack?.({ ok: false, error: 'Database unavailable for highlight.' });
          return;
        }

        const highlight = {
          speaker: String(payload.speaker || 'Speaker 1').trim() || 'Speaker 1',
          text: String(payload.text || payload.note || 'Highlighted moment').trim(),
          note: String(payload.note || '').trim(),
          segmentId: payload.segmentId ? String(payload.segmentId) : null,
          startSeconds: Math.max(0, Number(payload.startSeconds) || 0),
          timestampLabel: String(payload.timestampLabel || '00:00:00').trim(),
          category: ['decision', 'action', 'commitment', 'key_point', 'discussion', 'risk', 'blocker', 'question'].includes(payload.category)
            ? payload.category
            : 'key_point',
          isManual: true,
          createdAt: new Date(),
        };

        const updated = await Meeting.findOneAndUpdate(
          { _id: targetMeetingId, ownerId: socket.user.id },
          { $push: { 'notes.highlights': highlight } },
          { new: true }
        ).lean();

        if (!updated) {
          ack?.({ ok: false, error: 'Meeting not found.' });
          return;
        }

        const savedHighlight = updated.notes?.highlights?.[updated.notes.highlights.length - 1] || highlight;
        ack?.({ ok: true, highlight: savedHighlight });
      } catch (err) {
        console.error('[Highlight] Failed to save live highlight:', err.message);
        ack?.({ ok: false, error: 'Could not save highlight.' });
      }
    });

    socket.on('update-title', async ({ title } = {}) => {
      try {
        const session = activeSessions.get(socket.id);
        if (!session || !isDatabaseConnected() || !title) return;
        await Meeting.updateOne(
          { _id: session.meetingId, ownerId: session.userId },
          { $set: { title: String(title).trim().slice(0, 200) || 'Untitled Meeting' } }
        );
      } catch (err) {
        console.error('[Socket] update-title error:', err.message);
      }
    });

    socket.on('update-output-language', async ({ outputLanguage } = {}) => {
      try {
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
      } catch (err) {
        console.error('[Socket] update-output-language error:', err.message);
      }
    });

    socket.on('pause-session', async ({ durationSeconds = 0 } = {}) => {
      try {
        const session = activeSessions.get(socket.id);
        if (!session) return;
        session.stt?.close();
        session.stt = null;
        const safeDuration = Number.isFinite(Number(durationSeconds))
          ? Math.max(0, Math.round(Number(durationSeconds)))
          : 0;
        if (isDatabaseConnected()) {
          await Meeting.updateOne(
            { _id: session.meetingId, ownerId: session.userId },
            { $set: { status: 'paused', durationSeconds: safeDuration } }
          );
        }
      } catch (err) {
        console.error('[Socket] pause-session error:', err.message);
      }
    });

    socket.on(
      'resume-session',
      async ({ timeOffsetSeconds = 0, mimeType = '', transcriptLanguage } = {}, ack) => {
        try {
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
            timeOffsetSeconds: Number.isFinite(Number(timeOffsetSeconds)) ? Number(timeOffsetSeconds) : 0,
            mimeType: mimeType || session.mimeType || '',
          });
          ack?.({ ok: true, sttReady: Boolean(sttInit?.ready), sttError: sttInit?.message || null });
        } catch (err) {
          console.error('[Socket] resume-session error:', err.message);
          ack?.({ ok: false, error: 'Failed to resume recording session.' });
        }
      }
    );

    socket.on('stop-session', async (payload = {}, ack) => {
      const session = activeSessions.get(socket.id);
      if (session && payload.meetingId && String(payload.meetingId) !== session.meetingId) {
        ack?.({ ok: false, error: 'Meeting ID mismatch for active recording session.' });
        return;
      }
      const targetMeetingId = session?.meetingId || payload.meetingId;

      if (!targetMeetingId || !mongoose.isValidObjectId(targetMeetingId)) {
        ack?.({ ok: false, error: 'Invalid meeting ID.' });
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
        const serverSttSamples = session?.serverToSttSamples || [];
        activeSessions.delete(socket.id);
        if (session?.meetingId && activeMeetings.get(session.meetingId) === socket.id) {
          activeMeetings.delete(session.meetingId);
        }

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
        if (payload.template) {
          meeting.template = normalizeMeetingTemplate(payload.template);
        }
        meeting.transcript = mergedTranscript;
        meeting.detectedLanguages = combinedDetectedLangs;
        if (payload.latencyMetrics && typeof payload.latencyMetrics === 'object') {
          const avgServerToStt =
            serverSttSamples.length > 0
              ? Math.round(
                  serverSttSamples.reduce((sum, v) => sum + v, 0) / serverSttSamples.length
                )
              : null;
          meeting.latencyMetrics = {
            sampleCount: Number(payload.latencyMetrics.sampleCount) || 0,
            avgEndToEndMs:
              typeof payload.latencyMetrics.avgEndToEndMs === 'number'
                ? Math.round(payload.latencyMetrics.avgEndToEndMs)
                : null,
            minEndToEndMs:
              typeof payload.latencyMetrics.minEndToEndMs === 'number'
                ? Math.round(payload.latencyMetrics.minEndToEndMs)
                : null,
            maxEndToEndMs:
              typeof payload.latencyMetrics.maxEndToEndMs === 'number'
                ? Math.round(payload.latencyMetrics.maxEndToEndMs)
                : null,
            lastMeasuredMs:
              typeof payload.latencyMetrics.lastMeasuredMs === 'number'
                ? Math.round(payload.latencyMetrics.lastMeasuredMs)
                : null,
            avgServerToSttMs: avgServerToStt,
          };
        }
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

        const manualHighlights = (meeting.notes?.highlights || [])
          .filter((h) => h.isManual)
          .map((h) => (typeof h.toObject === 'function' ? h.toObject() : h));

        try {
          const generatedNotes = await generateMeetingNotes(mergedTranscript, meeting.title, {
            transcriptLanguage: meeting.transcriptLanguage || 'auto',
            outputLanguage: meeting.outputLanguage || 'same',
            template: meeting.template || 'general',
          });
          meeting.notes = {
            ...generatedNotes,
            highlights: [...manualHighlights, ...(generatedNotes.highlights || [])],
          };
          meeting.status = 'completed';
          meeting.errorMessage = '';
          await meeting.save();

          console.log(`[Meeting] Processing completed (meeting: ${meeting._id})`);
          socket.emit('session-completed', {
            meetingId: String(meeting._id),
            meeting: meeting.toObject(),
          });
        } catch (aiErr) {
          const safeMsg = sanitizeProviderText(aiErr?.message || 'AI processing error');
          console.error('[AI] Note generation error:', safeMsg);
          meeting.status = 'completed';
          meeting.errorMessage = `AI note generation failed: ${safeMsg}`;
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
            highlights: manualHighlights,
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
