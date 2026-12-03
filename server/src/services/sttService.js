import WebSocket from 'ws';
import { env } from '../config/env.js';
import { resolveDeepgramLanguageConfig } from '../config/languages.js';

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

export function extractProviderLanguage(data, alt) {
  const channelDetected =
    typeof data?.channel?.detected_language === 'string' && data.channel.detected_language.trim()
      ? data.channel.detected_language.trim().toLowerCase()
      : null;
  if (channelDetected) return channelDetected;

  if (Array.isArray(alt?.words) && alt.words.length > 0) {
    const counts = new Map();
    for (const w of alt.words) {
      if (typeof w?.language === 'string' && w.language.trim()) {
        const code = w.language.trim().toLowerCase();
        counts.set(code, (counts.get(code) || 0) + 1);
      }
    }
    if (counts.size > 0) {
      let best = null;
      let max = -1;
      for (const [code, cnt] of counts.entries()) {
        if (cnt > max) {
          max = cnt;
          best = code;
        }
      }
      if (best) return best;
    }
  }

  if (Array.isArray(alt?.languages) && alt.languages.length > 0) {
    const first = String(alt.languages[0] || '').trim().toLowerCase();
    if (first) return first;
  }

  return null;
}

/**
 * Normalizes a Deepgram Results payload into a Vinxa transcript segment (or null if empty).
 */
export function parseDeepgramResult(
  data,
  { meetingId, timeOffsetSeconds = 0, configuredLanguage = null } = {}
) {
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

  const providerLanguage = extractProviderLanguage(data, alt);
  const langConfig = configuredLanguage ? resolveDeepgramLanguageConfig(configuredLanguage) : null;
  // Never guess segment language in multi/auto mode: only store provider-reported code (or explicit single-language stream setting)
  const language =
    providerLanguage ||
    (langConfig && langConfig.recordingMode === 'single' ? langConfig.code : null);

  return {
    segmentId: `${meetingId}-${Math.round(start * 1000)}-${Math.round(end * 1000)}-${speaker.replace(/\s+/g, '')}`,
    speaker,
    text,
    startSeconds: Number(start.toFixed(2)),
    endSeconds: Number(end.toFixed(2)),
    timestampLabel: formatTimestamp(start),
    confidence,
    language,
    providerDetectedLanguage: providerLanguage,
    isFinal,
  };
}

/**
 * Real-time Deepgram streaming WebSocket session for containerized WebM/Opus or Ogg/Opus audio chunks.
 */
export class DeepgramStreamSession {
  constructor({
    meetingId,
    timeOffsetSeconds = 0,
    mimeType = '',
    language = 'auto',
    onTranscript,
    onStatus,
    onError,
  }) {
    this.meetingId = meetingId;
    this.timeOffsetSeconds = timeOffsetSeconds;
    this.mimeType = mimeType;
    this.language = language;
    this.languageConfig = resolveDeepgramLanguageConfig(language);
    this.onTranscript = onTranscript;
    this.onStatus = onStatus;
    this.onError = onError;
    this.ws = null;
    this.keepAliveTimer = null;
    this.isClosing = false;
    this.isReady = false;
    this.hasFailed = false;
    this.pendingChunks = [];
    this.forwardedChunks = 0;
    this.forwardedBytes = 0;
    this.lastAudioForwardedAt = null;
    this.readyPromise = null;
    this._resolveReady = null;
  }

  _settleReady(result) {
    if (this._resolveReady) {
      const resolve = this._resolveReady;
      this._resolveReady = null;
      resolve(result);
    }
  }

  connect() {
    if (!env.deepgramApiKey) {
      const err = {
        code: 'STT_NOT_CONFIGURED',
        message: 'Deepgram API key is missing on the server.',
      };
      this.hasFailed = true;
      this.onError?.(err);
      this.readyPromise = Promise.resolve({ ready: false, ...err });
      return this.readyPromise;
    }

    this.isClosing = false;
    this.isReady = false;
    this.hasFailed = false;

    this.readyPromise = new Promise((resolve) => {
      this._resolveReady = resolve;
    });

    const langCfg = this.languageConfig || resolveDeepgramLanguageConfig('en');
    const params = new URLSearchParams({
      model: langCfg.deepgramModel || 'nova-3',
      language: langCfg.deepgramLanguage || 'en',
      smart_format: 'true',
      punctuate: 'true',
      diarize: 'true',
      interim_results: 'true',
      endpointing: '300',
      utterance_end_ms: '1000',
      vad_events: 'true',
    });

    const url = `wss://api.deepgram.com/v1/listen?${params.toString()}`;
    this.onStatus?.('connecting');
    console.log(
      `[Deepgram] Connecting live stream (meeting: ${this.meetingId}, model: ${langCfg.deepgramModel}, language: ${langCfg.deepgramLanguage}, selected: ${langCfg.code}, mimeType: ${this.mimeType || 'auto'})`
    );

    this.ws = new WebSocket(url, {
      headers: {
        Authorization: `Token ${env.deepgramApiKey}`,
      },
    });

    this.ws.on('open', () => {
      this.isReady = true;
      console.log(`[Deepgram] Streaming connection established (meeting: ${this.meetingId})`);
      this.onStatus?.('connected');
      this.startKeepAlive();
      this._flushPendingChunks();
      this._settleReady({ ready: true });
    });

    this.ws.on('message', (raw) => {
      try {
        const data = JSON.parse(raw.toString());
        if (data.type === 'Error') {
          console.error('[Deepgram] Stream error payload:', data.description || data.message || data.err_msg);
          this.onError?.({
            code: 'STT_PROVIDER_ERROR',
            message: data.description || data.message || 'Deepgram returned a streaming error.',
          });
          return;
        }

        const segment = parseDeepgramResult(data, {
          meetingId: this.meetingId,
          timeOffsetSeconds: this.timeOffsetSeconds,
          configuredLanguage: this.language,
        });
        if (!segment) return;

        const sttReceivedAt = Date.now();
        segment.sttReceivedAt = sttReceivedAt;
        segment.serverToSttMs =
          typeof this.lastAudioForwardedAt === 'number'
            ? Math.max(0, sttReceivedAt - this.lastAudioForwardedAt)
            : null;

        if (segment.isFinal) {
          console.log(
            `[Deepgram] Final transcript received (${segment.speaker} @ ${segment.timestampLabel}): "${segment.text.slice(0, 80)}"`
          );
        } else {
          console.log(
            `[Deepgram] Interim transcript received (@ ${segment.timestampLabel}): "${segment.text.slice(0, 80)}"`
          );
        }
        this.onTranscript?.(segment);
      } catch (err) {
        console.error('[Deepgram] Failed to parse streaming message:', err.message);
      }
    });

    this.ws.on('unexpected-response', (_req, res) => {
      let rawBody = '';
      res.on('data', (chunk) => {
        rawBody += chunk.toString();
      });
      res.on('end', () => {
        let providerDetail = '';
        try {
          const parsedErr = JSON.parse(rawBody);
          providerDetail = parsedErr?.err_msg || parsedErr?.message || '';
        } catch {
          providerDetail = rawBody.slice(0, 160);
        }
        const msg =
          res.statusCode === 400 && providerDetail
            ? `Deepgram rejected language/model configuration (${this.languageConfig?.label || this.language}): ${providerDetail}`
            : `Deepgram connection rejected (HTTP ${res.statusCode} ${res.statusMessage || ''}). ${providerDetail || 'Check DEEPGRAM_API_KEY.'}`;
        console.error('[Deepgram]', msg);
        this.hasFailed = true;
        this.pendingChunks = [];
        const err = { code: res.statusCode === 400 ? 'STT_UNSUPPORTED_LANGUAGE' : 'STT_AUTH_ERROR', message: msg };
        this.onError?.(err);
        this._settleReady({ ready: false, ...err });
      });
    });

    this.ws.on('error', (err) => {
      console.error('[Deepgram] WebSocket error:', err.message);
      this.hasFailed = true;
      const errorPayload = {
        code: 'STT_STREAM_ERROR',
        message: err.message || 'Deepgram connection failed.',
      };
      this.onError?.(errorPayload);
      this._settleReady({ ready: false, ...errorPayload });
    });

    this.ws.on('close', (code, reason) => {
      this.isReady = false;
      this.stopKeepAlive();
      const reasonText = reason ? reason.toString() : '';
      console.log(
        `[Deepgram] Connection closed (meeting: ${this.meetingId}, code: ${code}, forwardedChunks: ${this.forwardedChunks}${reasonText ? `, reason: ${reasonText}` : ''})`
      );
      this._settleReady({ ready: false, code, reason: reasonText, message: 'Deepgram connection closed.' });
      if (!this.isClosing) {
        this.onStatus?.('disconnected', {
          code,
          reason: reasonText,
          forwardedChunks: this.forwardedChunks,
          forwardedBytes: this.forwardedBytes,
          message: `Transcription service disconnected (code ${code}${reasonText ? `: ${reasonText}` : ''}).`,
        });
      }
    });

    return this.readyPromise;
  }

  async waitUntilReady(timeoutMs = 4000) {
    if (this.isReady) return { ready: true };
    if (!this.readyPromise) return { ready: false, code: 'STT_NOT_STARTED', message: 'Deepgram session not initialized.' };
    return Promise.race([
      this.readyPromise,
      new Promise((resolve) =>
        setTimeout(() => resolve({ ready: this.isReady, timedOut: true }), timeoutMs)
      ),
    ]);
  }

  _sendBuffer(buffer) {
    this.ws.send(buffer);
    this.lastAudioForwardedAt = Date.now();
    this.forwardedChunks += 1;
    this.forwardedBytes += buffer.length;
    if (this.forwardedChunks === 1 || this.forwardedChunks % 20 === 0) {
      console.log(
        `[Deepgram] Audio forwarded (#${this.forwardedChunks}, ${buffer.length} bytes, total: ${this.forwardedBytes} bytes)`
      );
    }
  }

  _flushPendingChunks() {
    while (this.pendingChunks.length > 0 && this.ws?.readyState === WebSocket.OPEN && this.isReady) {
      const chunk = this.pendingChunks.shift();
      this._sendBuffer(chunk);
    }
  }

  _hasExpectedHeader(buffer) {
    if (!buffer || buffer.length < 4) return false;
    const magic = buffer.subarray(0, 4).toString('hex');
    const mime = (this.mimeType || '').toLowerCase();
    if (mime.includes('webm')) return magic === '1a45dfa3';
    if (mime.includes('ogg')) return magic === '4f676753';
    return true;
  }

  sendAudio(buffer) {
    if (!buffer || buffer.length === 0) return;
    if (this.isClosing || this.hasFailed) {
      console.warn(
        `[Deepgram] Skipped audio chunk (${buffer.length} bytes) — isClosing=${this.isClosing}, hasFailed=${this.hasFailed}`
      );
      return;
    }
    if (this.forwardedChunks === 0 && this.pendingChunks.length === 0 && !this._hasExpectedHeader(buffer)) {
      console.warn(
        `[Deepgram] Ignored headerless audio chunk (${buffer.length} bytes, magic: ${buffer.subarray(0, 4).toString('hex')}) before ${this.mimeType || 'container'} header`
      );
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.isReady) {
      this._flushPendingChunks();
      this._sendBuffer(buffer);
    } else if (this.pendingChunks.length < 120) {
      this.pendingChunks.push(buffer);
      if (this.pendingChunks.length === 1) {
        console.log(`[Deepgram] Queued initial audio chunk while connecting (${buffer.length} bytes)`);
      }
    } else {
      console.warn('[Deepgram] Dropped audio chunk — pending buffer full (120 chunks)');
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
   * Flushes any pending audio, sends Finalize + CloseStream, and waits briefly for final transcripts.
   */
  async finishAndClose(timeoutMs = 4000) {
    this.isClosing = true;
    this.stopKeepAlive();

    if (!this.ws) {
      this.pendingChunks = [];
      return;
    }

    const ws = this.ws;

    if (ws.readyState === WebSocket.CONNECTING && this.pendingChunks.length > 0) {
      await Promise.race([
        this.readyPromise,
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ]);
    }

    if (ws.readyState === WebSocket.OPEN) {
      while (this.pendingChunks.length > 0) {
        const chunk = this.pendingChunks.shift();
        this._sendBuffer(chunk);
      }

      console.log(
        `[Deepgram] Finalizing stream (meeting: ${this.meetingId}, forwardedChunks: ${this.forwardedChunks}, forwardedBytes: ${this.forwardedBytes})`
      );

      await new Promise((resolve) => {
        let closeTimer = null;
        const done = () => {
          clearTimeout(timer);
          clearTimeout(closeTimer);
          resolve();
        };

        const timer = setTimeout(() => {
          try {
            ws.close();
          } catch {
            // Ignore
          }
          done();
        }, timeoutMs);

        ws.once('close', done);

        try {
          ws.send(JSON.stringify({ type: 'Finalize' }));
          // Give Deepgram a brief window to finalize the trailing speech before CloseStream
          closeTimer = setTimeout(() => {
            try {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'CloseStream' }));
              }
            } catch {
              done();
            }
          }, 450);
        } catch {
          done();
        }
      });
    } else {
      this.pendingChunks = [];
      try {
        ws.close();
      } catch {
        // Ignore
      }
    }

    this.ws = null;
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
