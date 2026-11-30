import WebSocket from 'ws';
import { env } from '../config/env.js';

export function formatTimestamp(totalSeconds) {
  const safeSeconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hrs = String(Math.floor(safeSeconds / 3600)).padStart(2, '0');
  const mins = String(Math.floor((safeSeconds % 3600) / 60)).padStart(2, '0');
  const secs = String(safeSeconds % 60).padStart(2, '0');
  return `${hrs}:${mins}:${secs}`;
}

export function extractSpeakerLabel(words = []) {
  if (!Array.isArray(words) || words.length === 0) {
    return 'Speaker 1';
  }
  const counts = new Map();
  for (const w of words) {
    if (typeof w?.speaker === 'number') {
      counts.set(w.speaker, (counts.get(w.speaker) || 0) + 1);
    }
  }
  if (counts.size === 0) {
    return 'Speaker 1';
  }
  let dominantSpeaker = 0;
  let maxCount = -1;
  for (const [speakerIdx, count] of counts.entries()) {
    if (count > maxCount) {
      maxCount = count;
      dominantSpeaker = speakerIdx;
    }
  }
  return `Speaker ${dominantSpeaker + 1}`;
}

/**
 * Normalizes a Deepgram Results payload into a Vinxa transcript segment (or null if empty).
 */
export function parseDeepgramResult(data, { meetingId, timeOffsetSeconds = 0 } = {}) {
  if (!data || data.type !== 'Results') {
    return null;
  }
  const alt = data.channel?.alternatives?.[0];
  const text = (alt?.transcript || '').trim();
  if (!text) {
    return null;
  }

  const isFinal = Boolean(data.is_final);
  const start = timeOffsetSeconds + (Number(data.start) || 0);
  const end = start + (Number(data.duration) || 0);
  const speaker = extractSpeakerLabel(alt?.words);
  const confidence = typeof alt?.confidence === 'number' ? Number(alt.confidence.toFixed(3)) : null;

  return {
    segmentId: `${meetingId}-${Math.round(start * 1000)}-${speaker.replace(/\s+/g, '')}`,
    speaker,
    text,
    startSeconds: Number(start.toFixed(2)),
    endSeconds: Number(end.toFixed(2)),
    timestampLabel: formatTimestamp(start),
    confidence,
    isFinal,
  };
}

/**
 * Real-time Deepgram streaming WebSocket session for containerized WebM/Opus audio chunks.
 */
export class DeepgramStreamSession {
  constructor({ meetingId, timeOffsetSeconds = 0, onTranscript, onStatus, onError }) {
    this.meetingId = meetingId;
    this.timeOffsetSeconds = timeOffsetSeconds;
    this.onTranscript = onTranscript;
    this.onStatus = onStatus;
    this.onError = onError;
    this.ws = null;
    this.keepAliveTimer = null;
    this.isClosing = false;
    this.isReady = false;
    this.pendingChunks = [];
  }

  connect() {
    if (!env.deepgramApiKey) {
      this.onError?.({
        code: 'STT_NOT_CONFIGURED',
        message: 'DEEPGRAM_API_KEY is not configured on the server.',
      });
      return;
    }

    this.isClosing = false;
    this.isReady = false;

    const params = new URLSearchParams({
      model: 'nova-2',
      language: 'en',
      smart_format: 'true',
      punctuate: 'true',
      diarize: 'true',
      interim_results: 'true',
      utterance_end_ms: '1000',
      vad_events: 'true',
    });

    const url = `wss://api.deepgram.com/v1/listen?${params.toString()}`;
    this.onStatus?.('connecting');

    this.ws = new WebSocket(url, {
      headers: {
        Authorization: `Token ${env.deepgramApiKey}`,
      },
    });

    this.ws.on('open', () => {
      this.isReady = true;
      console.log('[Deepgram] Streaming connection established');
      this.onStatus?.('connected');
      this.startKeepAlive();

      while (this.pendingChunks.length > 0 && this.ws?.readyState === WebSocket.OPEN) {
        const chunk = this.pendingChunks.shift();
        this.ws.send(chunk);
      }
    });

    this.ws.on('message', (raw) => {
      try {
        const data = JSON.parse(raw.toString());
        // Diagnostic: log every message type from Deepgram
        const transcript = data.channel?.alternatives?.[0]?.transcript || '';
        console.log(
          `[Deepgram] MSG type=${data.type} is_final=${data.is_final ?? 'n/a'} speech_final=${data.speech_final ?? 'n/a'} text="${transcript.slice(0, 80)}"`
        );
        const segment = parseDeepgramResult(data, {
          meetingId: this.meetingId,
          timeOffsetSeconds: this.timeOffsetSeconds,
        });
        if (!segment) return;

        console.log(
          `[Deepgram] Transcript received (${segment.isFinal ? 'final' : 'interim'} @ ${segment.timestampLabel})`
        );
        this.onTranscript?.(segment);
      } catch (err) {
        console.error('[Deepgram] Failed to parse streaming message:', err.message);
      }
    });

    this.ws.on('unexpected-response', (_req, res) => {
      const msg = `Deepgram rejected streaming connection (HTTP ${res.statusCode} ${res.statusMessage || ''}). Verify DEEPGRAM_API_KEY.`;
      console.error('[Deepgram]', msg);
      this.onError?.({
        code: 'STT_AUTH_ERROR',
        message: msg,
      });
    });

    this.ws.on('error', (err) => {
      console.error('[Deepgram] WebSocket error:', err.message);
      this.onError?.({
        code: 'STT_STREAM_ERROR',
        message: err.message || 'Streaming speech-to-text connection error.',
      });
    });

    this.ws.on('close', (code) => {
      this.isReady = false;
      this.stopKeepAlive();
      if (!this.isClosing) {
        this.onStatus?.('disconnected', { code });
      }
    });
  }

  sendAudio(buffer) {
    if (!buffer || buffer.length === 0) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.isReady) {
      this.ws.send(buffer);
    } else if (!this.isClosing && this.pendingChunks.length < 60) {
      this.pendingChunks.push(buffer);
    }
  }

  startKeepAlive() {
    this.stopKeepAlive();
    this.keepAliveTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'KeepAlive' }));
      }
    }, 8000);
  }

  stopKeepAlive() {
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = null;
    }
  }

  /**
   * Sends Finalize + CloseStream and waits briefly for Deepgram to flush pending final transcripts.
   */
  async finishAndClose(timeoutMs = 1500) {
    this.isClosing = true;
    this.stopKeepAlive();
    this.pendingChunks = [];

    if (!this.ws) return;

    const ws = this.ws;
    this.ws = null;

    if (ws.readyState === WebSocket.OPEN) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          try {
            ws.close();
          } catch {
            // Ignore
          }
          resolve();
        }, timeoutMs);

        ws.once('close', () => {
          clearTimeout(timer);
          resolve();
        });

        try {
          ws.send(JSON.stringify({ type: 'Finalize' }));
          ws.send(JSON.stringify({ type: 'CloseStream' }));
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    } else {
      try {
        ws.close();
      } catch {
        // Ignore
      }
    }
  }

  close() {
    this.isClosing = true;
    this.stopKeepAlive();
    this.pendingChunks = [];
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'CloseStream' }));
        }
        this.ws.close();
      } catch {
        // Ignore close errors during teardown
      }
      this.ws = null;
    }
  }
}
