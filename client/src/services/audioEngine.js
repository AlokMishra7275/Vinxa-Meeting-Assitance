/**
 * Vinxa Real-Time Audio Capture Engine
 * Supports:
 * 1. Microphone via navigator.mediaDevices.getUserMedia()
 * 2. Browser Tab via navigator.mediaDevices.getDisplayMedia()
 * 3. Combined (Mic + Tab) mixed cleanly via Web Audio API AudioContext + MediaStreamAudioDestinationNode
 */

export function checkBrowserSupport() {
  const hasMediaDevices = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices);
  const hasGetUserMedia = hasMediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function';
  const hasGetDisplayMedia = hasMediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function';
  const hasMediaRecorder = typeof window !== 'undefined' && typeof window.MediaRecorder === 'function';
  const hasAudioContext =
    typeof window !== 'undefined' &&
    Boolean(window.AudioContext || window.webkitAudioContext);

  return {
    hasGetUserMedia,
    hasGetDisplayMedia,
    hasMediaRecorder,
    hasAudioContext,
    supported: hasGetUserMedia && hasMediaRecorder && hasAudioContext,
  };
}

export function getSupportedMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) {
      return type;
    }
  }
  return '';
}

function mapMediaError(err, sourceType) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return sourceType === 'tab'
      ? 'Browser tab audio is unavailable: screen/tab sharing permission was denied or cancelled.'
      : 'Microphone permission denied. Please allow microphone access in your browser address bar.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone detected on your system. Connect a microphone and try again.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your audio device is currently busy or unavailable to the browser.';
  }
  if (name === 'AbortError') {
    return 'Audio capture request was aborted.';
  }
  return err?.message || 'Unable to access audio input.';
}

export class VinxaAudioEngine {
  constructor() {
    this.micStream = null;
    this.tabStream = null;
    this.mixedStream = null;
    this.audioContext = null;
    this.analyser = null;
    this.mediaRecorder = null;
    this.mimeType = getSupportedMimeType();
    this.onChunk = null;
    this.onExternalStop = null;
    this.onTrackStateChange = null;
    this.onError = null;
    this.isActive = false;
    this.chunkCount = 0;
    this.recorderEpoch = 0;
    this.recorderInstanceId = null;
    this.chunkReadQueue = Promise.resolve();
  }

  /**
   * Acquires real browser media streams based on source ('microphone' | 'tab' | 'combined').
   * Strictly rejects if required audio tracks are missing or inactive.
   */
  async acquireStreams(source = 'microphone') {
    await this.releaseAll();

    const support = checkBrowserSupport();
    if (!support.supported) {
      throw new Error(
        'Your browser does not support required MediaRecorder / Web Audio APIs. Please use desktop Google Chrome or Microsoft Edge.'
      );
    }

    if (!this.mimeType) {
      throw new Error(
        'This browser does not support WebM/Opus or Ogg/Opus audio encoding required for live transcription. Please use desktop Google Chrome or Microsoft Edge.'
      );
    }

    if (source === 'microphone' || source === 'combined') {
      try {
        this.micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
        console.info('[Audio] Microphone permission granted');
      } catch (err) {
        await this.releaseAll();
        throw new Error(mapMediaError(err, 'microphone'));
      }

      const liveMicTracks = this.micStream.getAudioTracks().filter((t) => t.readyState === 'live');
      if (liveMicTracks.length === 0) {
        await this.releaseAll();
        throw new Error('Microphone stream has no active audio track.');
      }
    }

    if (source === 'tab' || source === 'combined') {
      if (!support.hasGetDisplayMedia) {
        await this.releaseAll();
        throw new Error(
          'Browser tab audio capture (getDisplayMedia) is not supported in this browser.'
        );
      }

      try {
        this.tabStream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
      } catch (err) {
        await this.releaseAll();
        throw new Error(mapMediaError(err, 'tab'));
      }

      const tabAudioTracks = this.tabStream.getAudioTracks().filter((t) => t.readyState === 'live');
      if (!tabAudioTracks || tabAudioTracks.length === 0) {
        await this.releaseAll();
        throw new Error(
          'No tab audio track was shared. In Chrome/Edge, choose a browser tab and switch ON "Also share tab audio".'
        );
      }
      console.info('[Audio] Browser tab audio stream granted');

      for (const vt of this.tabStream.getVideoTracks()) {
        vt.stop();
        this.tabStream.removeTrack(vt);
      }

      for (const at of tabAudioTracks) {
        at.addEventListener('ended', () => {
          if (this.isActive) {
            this.onExternalStop?.('Browser tab sharing was stopped.');
          }
        });
        at.addEventListener('mute', () => {
          if (this.isActive) this.onTrackStateChange?.({ source: 'tab', state: 'muted' });
        });
        at.addEventListener('unmute', () => {
          if (this.isActive) this.onTrackStateChange?.({ source: 'tab', state: 'unmuted' });
        });
      }
    }

    if (this.micStream) {
      for (const at of this.micStream.getAudioTracks()) {
        at.addEventListener('ended', () => {
          if (this.isActive) {
            this.onExternalStop?.('Microphone input was disconnected.');
          }
        });
        at.addEventListener('mute', () => {
          if (this.isActive) this.onTrackStateChange?.({ source: 'microphone', state: 'muted' });
        });
        at.addEventListener('unmute', () => {
          if (this.isActive) this.onTrackStateChange?.({ source: 'microphone', state: 'unmuted' });
        });
      }
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.audioContext = new AudioCtx();
    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume();
    }

    this.analyser = this.audioContext.createAnalyser();
    this.analyser.fftSize = 128;
    this.analyser.smoothingTimeConstant = 0.78;

    const gainNode = this.audioContext.createGain();
    gainNode.gain.value = 1.0;

    if (this.micStream && this.micStream.getAudioTracks().length > 0) {
      const micSource = this.audioContext.createMediaStreamSource(this.micStream);
      micSource.connect(gainNode);
    }

    if (this.tabStream && this.tabStream.getAudioTracks().length > 0) {
      const tabSource = this.audioContext.createMediaStreamSource(this.tabStream);
      tabSource.connect(gainNode);
    }

    gainNode.connect(this.analyser);

    // Record native stream directly for single-source capture; mix via MediaStreamDestination only for combined
    if (source === 'microphone') {
      this.mixedStream = this.micStream;
    } else if (source === 'tab') {
      const tabAudioTracks = this.tabStream.getAudioTracks().filter((t) => t.readyState === 'live');
      this.mixedStream = new MediaStream(tabAudioTracks);
    } else {
      const destination = this.audioContext.createMediaStreamDestination();
      gainNode.connect(destination);
      this.mixedStream = destination.stream;
    }

    const recordAudioTracks = this.mixedStream.getAudioTracks().filter((t) => t.readyState === 'live');
    if (recordAudioTracks.length === 0) {
      await this.releaseAll();
      throw new Error('Failed to initialize audio output stream.');
    }

    const trackSummary = recordAudioTracks
      .map((t) => `${t.readyState}${t.muted ? '/muted' : '/unmuted'}`)
      .join(', ');
    console.info(
      `[Audio] Audio stream initialized (source: ${source}, tracks: ${recordAudioTracks.length} [${trackSummary}], mimeType: ${this.mimeType}, sampleRate: ${this.audioContext.sampleRate})`
    );

    return {
      micConnected: Boolean(this.micStream && this.micStream.getAudioTracks().some((t) => t.readyState === 'live')),
      tabConnected: Boolean(this.tabStream && this.tabStream.getAudioTracks().some((t) => t.readyState === 'live')),
      micLabel: this.micStream?.getAudioTracks()?.[0]?.label || null,
      tabLabel: this.tabStream?.getAudioTracks()?.[0]?.label || null,
      mimeType: this.mimeType,
      sampleRate: this.audioContext.sampleRate,
    };
  }

  startRecorder({ onChunk, onExternalStop, onTrackStateChange, onError, timesliceMs = 250 }) {
    if (!this.mixedStream) {
      throw new Error('No active audio stream. Acquire audio source before recording.');
    }

    this.onChunk = onChunk;
    this.onExternalStop = onExternalStop;
    this.onTrackStateChange = onTrackStateChange;
    this.onError = onError;
    this.isActive = true;

    this._createAndStartMediaRecorder(timesliceMs);
  }

  _createAndStartMediaRecorder(timesliceMs = 250) {
    if (!this.mixedStream) return;

    this.recorderEpoch += 1;
    const epoch = this.recorderEpoch;
    this.recorderInstanceId = `mr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${epoch}`;
    this.chunkCount = 0;
    this.chunkReadQueue = Promise.resolve();

    const options = this.mimeType ? { mimeType: this.mimeType } : undefined;
    const recorder = new MediaRecorder(this.mixedStream, options);
    const activeMime = recorder.mimeType || this.mimeType || 'browser-default';
    this.mimeType = activeMime;

    recorder.ondataavailable = (event) => {
      if (epoch !== this.recorderEpoch || !event.data || event.data.size === 0 || !this.onChunk) {
        return;
      }
      const blob = event.data;
      this.chunkReadQueue = this.chunkReadQueue
        .then(async () => {
          if (epoch !== this.recorderEpoch) return;
          const arrayBuffer = await blob.arrayBuffer();
          if (epoch !== this.recorderEpoch || !arrayBuffer || arrayBuffer.byteLength === 0) return;
          this.chunkCount += 1;
          if (this.chunkCount === 1 || this.chunkCount % 20 === 0) {
            const level = this.getInputLevel();
            console.info(
              `[Audio] Audio chunk generated (#${this.chunkCount}, ${arrayBuffer.byteLength} bytes, inputPeak: ${level.peak}/255)`
            );
          }
          this.onChunk?.(arrayBuffer);
        })
        .catch((err) => {
          if (epoch === this.recorderEpoch) {
            this.onError?.(err?.message || 'Failed to read audio chunk.');
          }
        });
    };

    recorder.onerror = (event) => {
      if (epoch === this.recorderEpoch) {
        this.onError?.(event?.error?.message || 'MediaRecorder encountered an error.');
      }
    };

    recorder.start(timesliceMs);
    this.mediaRecorder = recorder;
    console.info(
      `[Recording] MediaRecorder started (mimeType: ${activeMime}, timeslice: ${timesliceMs}ms)`
    );
  }

  haltRecorderForRestart() {
    this.recorderEpoch += 1;
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.ondataavailable = null;
        this.mediaRecorder.onerror = null;
        this.mediaRecorder.stop();
      } catch {
        // Ignore stop errors
      }
    }
    this.mediaRecorder = null;
  }

  restartRecorder(timesliceMs = 250) {
    if (!this.mixedStream || !this.isActive) return;
    this.haltRecorderForRestart();
    this._createAndStartMediaRecorder(timesliceMs);
  }

  pause() {
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
      this.mediaRecorder.pause();
    }
  }

  resume(timesliceMs = 250) {
    this.restartRecorder(timesliceMs);
  }

  getInputLevel() {
    if (!this.analyser) return { peak: 0, average: 0 };
    const data = new Uint8Array(this.analyser.frequencyBinCount);
    this.analyser.getByteFrequencyData(data);
    let peak = 0;
    let sum = 0;
    for (let i = 0; i < data.length; i += 1) {
      if (data[i] > peak) peak = data[i];
      sum += data[i];
    }
    return {
      peak,
      average: data.length > 0 ? Math.round(sum / data.length) : 0,
    };
  }

  getWaveformData(targetArray) {
    if (!this.analyser || !targetArray) return false;
    this.analyser.getByteFrequencyData(targetArray);
    return true;
  }

  /**
   * Stops MediaRecorder gracefully and awaits the final flushed chunk before resolving.
   */
  async stopRecordingAsync() {
    const recorder = this.mediaRecorder;

    // Capture whether something was actively recording BEFORE clearing state
    const wasActive = this.isActive && recorder != null && recorder.state !== 'inactive';

    this.isActive = false;
    this.mediaRecorder = null;

    if (recorder && recorder.state !== 'inactive') {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        recorder.addEventListener(
          'stop',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true }
        );
        try {
          if (recorder.state === 'recording') {
            recorder.requestData();
          }
          recorder.stop();
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    }

    await this.chunkReadQueue;

    if (wasActive) {
      console.info('[Recording] Recording stopped');
    }
  }

  async releaseAll() {
    await this.stopRecordingAsync();

    const stopTracks = (stream) => {
      if (!stream) return;
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
    };

    stopTracks(this.micStream);
    stopTracks(this.tabStream);
    stopTracks(this.mixedStream);

    this.micStream = null;
    this.tabStream = null;
    this.mixedStream = null;

    if (this.audioContext) {
      try {
        await this.audioContext.close();
      } catch {
        // Ignore
      }
      this.audioContext = null;
    }
    this.analyser = null;
  }
}
