import { AudioChunk } from '../models/AudioChunk.js';
import { Meeting } from '../models/Meeting.js';
import { normalizeOutputLanguage } from '../config/languages.js';
import { normalizeMeetingTemplate } from '../config/templates.js';

export const MAX_AUDIO_CHUNK_BYTES = 1024 * 1024; // 1 MB per chunk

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

/**
 * Idempotently persists an audio chunk keyed by (meetingId, seq) and updates
 * incremental persistence counters on the owning Meeting document.
 */
export async function persistAudioChunk({
  meetingId,
  ownerId,
  seq,
  buffer,
  mimeType = 'audio/webm',
  clientSentAt = null,
  skipOwnershipLookup = false,
  _AudioChunk = AudioChunk,
  _Meeting = Meeting,
}) {
  const cleanSeq = Number(seq);
  if (!Number.isInteger(cleanSeq) || cleanSeq < 1) {
    const err = new Error('Chunk sequence number must be a positive integer.');
    err.status = 400;
    throw err;
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > MAX_AUDIO_CHUNK_BYTES) {
    const err = new Error('Invalid audio chunk byte length.');
    err.status = 400;
    throw err;
  }

  if (!skipOwnershipLookup) {
    const owned = await _Meeting.exists({ _id: meetingId, ownerId });
    if (!owned) {
      const err = new Error('Meeting not found.');
      err.status = 404;
      throw err;
    }
  }

  const now = new Date();
  const cleanMime = String(mimeType || 'audio/webm').trim().slice(0, 120);
  let deduplicated = false;

  try {
    await _AudioChunk.create({
      meetingId,
      ownerId,
      seq: cleanSeq,
      mimeType: cleanMime || 'audio/webm',
      byteLength: buffer.length,
      data: buffer,
      clientSentAt: typeof clientSentAt === 'number' ? clientSentAt : null,
      uploadedAt: now,
    });
  } catch (err) {
    if (err?.code === 11000) {
      deduplicated = true;
    } else {
      throw err;
    }
  }

  if (!deduplicated) {
    await _Meeting.updateOne(
      { _id: meetingId, ownerId },
      {
        $max: { 'audioPersistence.lastChunkSeq': cleanSeq },
        $inc: {
          'audioPersistence.uploadedChunksCount': 1,
          'audioPersistence.totalBytes': buffer.length,
        },
        $set: {
          'audioPersistence.lastUploadAt': now,
          ...(cleanMime ? { 'audioPersistence.mimeType': cleanMime } : {}),
          lastHeartbeatAt: now,
          lastCaptureAt:
            typeof clientSentAt === 'number' && Number.isFinite(clientSentAt)
              ? new Date(clientSentAt)
              : now,
          connectionLostAt: null,
        },
      }
    );
  }

  return {
    ok: true,
    seq: cleanSeq,
    deduplicated,
    persisted: true,
    uploadedAt: now.toISOString(),
  };
}

/**
 * Batch-persists sorted audio chunks in one insertMany + one Meeting update
 * for fast offline drain over remote DB connections, with E11000 deduplication.
 */
export async function persistAudioChunkBatch({
  meetingId,
  ownerId,
  chunks = [],
  _AudioChunk = AudioChunk,
  _Meeting = Meeting,
}) {
  const sorted = [...chunks].sort((a, b) => Number(a?.seq || 0) - Number(b?.seq || 0));
  if (typeof _AudioChunk.insertMany !== 'function') {
    const persistedSeqs = [];
    const deduplicatedSeqs = [];
    let lastUploadAt = null;
    for (const item of sorted) {
      const res = await persistAudioChunk({
        meetingId,
        ownerId,
        seq: item.seq,
        buffer: item.buffer,
        mimeType: item.mimeType,
        clientSentAt: item.clientSentAt,
        skipOwnershipLookup: true,
        _AudioChunk,
        _Meeting,
      });
      if (res.deduplicated) deduplicatedSeqs.push(res.seq);
      else persistedSeqs.push(res.seq);
      lastUploadAt = res.uploadedAt;
    }
    return { persistedSeqs, deduplicatedSeqs, lastUploadAt };
  }

  const now = new Date();
  const docs = [];
  for (const item of sorted) {
    const cleanSeq = Number(item?.seq);
    if (!Number.isInteger(cleanSeq) || cleanSeq < 1) {
      const err = new Error('Chunk sequence number must be a positive integer.');
      err.status = 400;
      throw err;
    }
    if (!Buffer.isBuffer(item.buffer) || item.buffer.length === 0 || item.buffer.length > MAX_AUDIO_CHUNK_BYTES) {
      const err = new Error('Invalid audio chunk byte length.');
      err.status = 400;
      throw err;
    }
    const cleanMime = String(item.mimeType || 'audio/webm').trim().slice(0, 120) || 'audio/webm';
    docs.push({
      meetingId,
      ownerId,
      seq: cleanSeq,
      mimeType: cleanMime,
      byteLength: item.buffer.length,
      data: item.buffer,
      clientSentAt: typeof item.clientSentAt === 'number' ? item.clientSentAt : null,
      uploadedAt: now,
    });
  }

  const duplicateSeqs = new Set();
  try {
    await _AudioChunk.insertMany(docs, { ordered: false });
  } catch (err) {
    const writeErrors = err?.writeErrors || err?.result?.writeErrors || [];
    if (Array.isArray(writeErrors) && writeErrors.length > 0) {
      for (const we of writeErrors) {
        const code = we?.code ?? we?.err?.code;
        if (code !== 11000) throw err;
        const dupSeq = docs[we?.index]?.seq ?? we?.err?.op?.seq ?? we?.err?.keyValue?.seq;
        if (dupSeq != null) duplicateSeqs.add(Number(dupSeq));
      }
    } else if (err?.code === 11000) {
      if (docs.length === 1) {
        duplicateSeqs.add(docs[0].seq);
      } else {
        const keySeq = err?.keyValue?.seq;
        if (keySeq != null) duplicateSeqs.add(Number(keySeq));
        else {
          // Rare fallback if driver omitted both writeErrors and keyValue
          const persistedSeqs = [];
          const deduplicatedSeqs = [];
          let lastUploadAt = now.toISOString();
          for (const item of sorted) {
            const res = await persistAudioChunk({
              meetingId,
              ownerId,
              seq: item.seq,
              buffer: item.buffer,
              mimeType: item.mimeType,
              clientSentAt: item.clientSentAt,
              skipOwnershipLookup: true,
              _AudioChunk,
              _Meeting,
            });
            if (res.deduplicated) deduplicatedSeqs.push(res.seq);
            else persistedSeqs.push(res.seq);
            lastUploadAt = res.uploadedAt;
          }
          return { persistedSeqs, deduplicatedSeqs, lastUploadAt };
        }
      }
    } else {
      throw err;
    }
  }

  const persistedDocs = docs.filter((d) => !duplicateSeqs.has(d.seq));
  const persistedSeqs = persistedDocs.map((d) => d.seq);
  const deduplicatedSeqs = docs.filter((d) => duplicateSeqs.has(d.seq)).map((d) => d.seq);

  if (persistedDocs.length > 0) {
    const maxSeq = Math.max(...persistedSeqs);
    const totalBytes = persistedDocs.reduce((sum, d) => sum + d.byteLength, 0);
    const latestClientSent = persistedDocs.reduce(
      (max, d) => (typeof d.clientSentAt === 'number' && d.clientSentAt > max ? d.clientSentAt : max),
      0
    );
    const lastMime = persistedDocs[persistedDocs.length - 1].mimeType;
    await _Meeting.updateOne(
      { _id: meetingId, ownerId },
      {
        $max: { 'audioPersistence.lastChunkSeq': maxSeq },
        $inc: {
          'audioPersistence.uploadedChunksCount': persistedDocs.length,
          'audioPersistence.totalBytes': totalBytes,
        },
        $set: {
          'audioPersistence.lastUploadAt': now,
          ...(lastMime ? { 'audioPersistence.mimeType': lastMime } : {}),
          lastHeartbeatAt: now,
          lastCaptureAt: latestClientSent > 0 ? new Date(latestClientSent) : now,
          connectionLostAt: null,
        },
      }
    );
  }

  return {
    persistedSeqs,
    deduplicatedSeqs,
    lastUploadAt: now.toISOString(),
  };
}

export async function recordInterruptionGap({
  meetingId,
  ownerId,
  reason = 'browser_reload',
  startedAt,
  endedAt = null,
  durationMs = null,
  seqBefore = 0,
  seqAfter = null,
  _Meeting = Meeting,
}) {
  const startDate = startedAt ? new Date(startedAt) : null;
  if (!startDate || Number.isNaN(startDate.getTime())) {
    const err = new Error('Valid gap startedAt timestamp is required.');
    err.status = 400;
    throw err;
  }

  const endDate = endedAt ? new Date(endedAt) : new Date();
  const safeEnd = Number.isNaN(endDate.getTime()) ? new Date() : endDate;
  const computedDurationMs =
    typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0
      ? Math.round(durationMs)
      : Math.max(0, safeEnd.getTime() - startDate.getTime());

  const meeting = await _Meeting.findOne({ _id: meetingId, ownerId });
  if (!meeting) {
    const err = new Error('Meeting not found.');
    err.status = 404;
    throw err;
  }

  const existing = Array.isArray(meeting.interruptionGaps) ? meeting.interruptionGaps : [];
  const startMs = startDate.getTime();
  const cleanReason = String(reason || 'interruption').trim().slice(0, 120);
  const idx = existing.findIndex((g) => Math.abs(new Date(g.startedAt).getTime() - startMs) <= 2500);

  const entry = {
    reason: cleanReason,
    startedAt: startDate,
    endedAt: safeEnd,
    durationMs: computedDurationMs,
    seqBefore: Math.max(0, Number(seqBefore) || 0),
    seqAfter: seqAfter != null && Number.isFinite(Number(seqAfter)) ? Number(seqAfter) : null,
  };

  if (idx >= 0) {
    existing[idx] = entry;
  } else {
    existing.push(entry);
  }
  meeting.interruptionGaps = existing;
  await meeting.save();
  return entry;
}

/**
 * Stops and finalizes a recorded meeting session cleanly without triggering any
 * AI note generation, AI summary generation, or PDF export.
 */
export async function finalizeRecordedMeeting({
  meetingId,
  ownerId,
  title = null,
  outputLanguage = null,
  template = null,
  durationSeconds = 0,
  recoveredTranscript = [],
  latencyMetrics = null,
  sessionDetectedLangs = [],
  serverSttSamples = [],
  pendingGaps = [],
  _Meeting = Meeting,
}) {
  const meeting = await _Meeting.findOne({ _id: meetingId, ownerId });
  if (!meeting) {
    const err = new Error('Meeting not found.');
    err.status = 404;
    throw err;
  }

  const incoming = Array.isArray(recoveredTranscript) ? recoveredTranscript : [];
  const mergedTranscript = mergeTranscriptSegments(meeting.transcript, incoming);
  const combinedDetectedLangs = Array.from(
    new Set([
      ...(meeting.detectedLanguages || []),
      ...sessionDetectedLangs,
      ...mergedTranscript.map((s) => s.language).filter(Boolean),
    ])
  );

  if (title && String(title).trim()) {
    meeting.title = String(title).trim().slice(0, 200);
  }
  if (outputLanguage) {
    meeting.outputLanguage = normalizeOutputLanguage(outputLanguage);
  }
  if (template) {
    meeting.template = normalizeMeetingTemplate(template);
  }

  meeting.transcript = mergedTranscript;
  meeting.detectedLanguages = combinedDetectedLangs;

  if (latencyMetrics && typeof latencyMetrics === 'object') {
    const avgServerToStt =
      serverSttSamples.length > 0
        ? Math.round(
            serverSttSamples.reduce((sum, v) => sum + v, 0) / serverSttSamples.length
          )
        : null;
    meeting.latencyMetrics = {
      sampleCount: Number(latencyMetrics.sampleCount) || 0,
      avgEndToEndMs:
        typeof latencyMetrics.avgEndToEndMs === 'number'
          ? Math.round(latencyMetrics.avgEndToEndMs)
          : null,
      minEndToEndMs:
        typeof latencyMetrics.minEndToEndMs === 'number'
          ? Math.round(latencyMetrics.minEndToEndMs)
          : null,
      maxEndToEndMs:
        typeof latencyMetrics.maxEndToEndMs === 'number'
          ? Math.round(latencyMetrics.maxEndToEndMs)
          : null,
      lastMeasuredMs:
        typeof latencyMetrics.lastMeasuredMs === 'number'
          ? Math.round(latencyMetrics.lastMeasuredMs)
          : null,
      avgServerToSttMs: avgServerToStt,
    };
  }

  meeting.durationSeconds = Math.max(
    meeting.durationSeconds || 0,
    Math.round(Number(durationSeconds) || 0)
  );
  meeting.speakerCount = new Set(mergedTranscript.map((s) => s.speaker)).size;
  if (Array.isArray(pendingGaps) && pendingGaps.length > 0) {
    const existingGaps = Array.isArray(meeting.interruptionGaps) ? [...meeting.interruptionGaps] : [];
    for (const gap of pendingGaps) {
      if (!gap?.startedAt) continue;
      const startDate = new Date(gap.startedAt);
      if (Number.isNaN(startDate.getTime())) continue;
      const endDate = gap.endedAt ? new Date(gap.endedAt) : new Date();
      const safeEnd = Number.isNaN(endDate.getTime()) ? new Date() : endDate;
      const startMs = startDate.getTime();
      const dupIdx = existingGaps.findIndex(
        (g) => Math.abs(new Date(g.startedAt).getTime() - startMs) <= 2500
      );
      const item = {
        reason: String(gap.reason || 'interruption').trim().slice(0, 120),
        startedAt: startDate,
        endedAt: safeEnd,
        durationMs: Math.max(0, Number(gap.durationMs) || safeEnd.getTime() - startMs),
        seqBefore: Math.max(0, Number(gap.seqBefore) || 0),
        seqAfter: gap.seqAfter != null && Number.isFinite(Number(gap.seqAfter)) ? Number(gap.seqAfter) : null,
      };
      if (dupIdx >= 0) existingGaps[dupIdx] = item;
      else existingGaps.push(item);
    }
    meeting.interruptionGaps = existingGaps;
  }

  meeting.endedAt = meeting.endedAt || new Date();
  meeting.connectionLostAt = null;
  meeting.lastHeartbeatAt = new Date();
  meeting.status = 'completed';
  meeting.errorMessage = '';

  await meeting.save();
  return meeting;
}
