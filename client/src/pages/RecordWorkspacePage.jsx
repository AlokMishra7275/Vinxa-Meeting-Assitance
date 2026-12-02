import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Mic,
  Pause,
  Play,
  Square,
  AlertTriangle,
  Wifi,
  WifiOff,
  Loader2,
  ShieldAlert,
  RotateCcw,
  Languages,
  Info,
  BookmarkPlus,
  Activity,
  Volume2,
  LayoutTemplate,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useI18n } from '../context/I18nContext.jsx';
import { api } from '../services/api.js';
import { createRecordingSocket } from '../services/socket.js';
import { VinxaAudioEngine, checkBrowserSupport } from '../services/audioEngine.js';
import { recoveryStore } from '../services/recoveryStore.js';
import {
  RECORDING_STATES,
  isRecordingActiveState,
} from '../services/recordingStateMachine.js';
import {
  OUTPUT_LANGUAGES,
  TRANSCRIPT_LANGUAGES,
  getTranscriptLanguageMeta,
} from '../utils/languages.js';
import { MEETING_TEMPLATES } from '../utils/templates.js';
import { formatDuration } from '../utils/formatters.js';
import { StatusBadge } from '../components/ui/StatusBadge.jsx';
import { AudioSourceSelector } from '../components/recording/AudioSourceSelector.jsx';
import { WaveformVisualizer } from '../components/recording/WaveformVisualizer.jsx';
import { TranscriptFeed } from '../components/recording/TranscriptFeed.jsx';

export function RecordWorkspacePage() {
  const { user } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();

  const [title, setTitle] = useState('Team Sync Meeting');
  const [audioSource, setAudioSource] = useState(
    user?.preferences?.defaultAudioSource || 'microphone'
  );
  const [transcriptLanguage, setTranscriptLanguage] = useState(
    user?.preferences?.defaultTranscriptLanguage || 'en'
  );
  const [outputLanguage, setOutputLanguage] = useState(
    user?.preferences?.defaultOutputLanguage || 'same'
  );
  const [template, setTemplate] = useState('general');
  const [status, setStatus] = useState(RECORDING_STATES.IDLE);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [socketState, setSocketState] = useState('disconnected'); // disconnected | connected | reconnecting
  const [sttState, setSttState] = useState({ status: 'idle', message: '' });
  const [sourceInfo, setSourceInfo] = useState({
    micLabel: null,
    tabLabel: null,
    mimeType: '',
  });
  const [audioLevel, setAudioLevel] = useState({ peak: 0, average: 0 });
  const [latencyStats, setLatencyStats] = useState({
    lastMs: null,
    avgMs: null,
    minMs: null,
    maxMs: null,
    sampleCount: 0,
    serverToSttMs: null,
  });
  const [highlightOpen, setHighlightOpen] = useState(false);
  const [highlightNote, setHighlightNote] = useState('');
  const [highlightCategory, setHighlightCategory] = useState('key_point');
  const [highlightsSaved, setHighlightsSaved] = useState([]);
  const [savingHighlight, setSavingHighlight] = useState(false);
  const [segments, setSegments] = useState([]);
  const [interimSegment, setInterimSegment] = useState(null);
  const [errorBanner, setErrorBanner] = useState('');
  const [errorRecoverable, setErrorRecoverable] = useState(false);
  const [audioWarning, setAudioWarning] = useState('');
  const [recoveryCandidate, setRecoveryCandidate] = useState(() => recoveryStore.load());

  const audioEngineRef = useRef(null);
  const socketRef = useRef(null);
  const meetingIdRef = useRef(null);
  const clientSessionIdRef = useRef(null);
  const isStartingRef = useRef(false);
  const silentMsRef = useRef(0);
  const segmentsRef = useRef([]);
  const elapsedRef = useRef(0);
  const statusRef = useRef(RECORDING_STATES.IDLE);
  const seenIdsRef = useRef(new Set());
  const isInitialConnectRef = useRef(true);
  const emittedChunkCountRef = useRef(0);
  const sttRestartCountRef = useRef(0);
  const isRestartingSttRef = useRef(false);
  const latencySamplesRef = useRef([]);

  const browserSupport = checkBrowserSupport();

  const setStatusSynced = (nextState) => {
    statusRef.current = nextState;
    setStatus(nextState);
  };

  useEffect(() => {
    segmentsRef.current = segments;
    if (
      meetingIdRef.current &&
      (status === RECORDING_STATES.RECORDING || status === RECORDING_STATES.PAUSED)
    ) {
      recoveryStore.save({
        meetingId: meetingIdRef.current,
        title,
        audioSource,
        transcriptLanguage,
        outputLanguage,
        elapsedSeconds: elapsedRef.current,
        segments,
      });
    }
  }, [segments, title, audioSource, transcriptLanguage, outputLanguage, status]);

  // Real elapsed timer + live audio level meter & silence detection while recording
  useEffect(() => {
    if (status !== RECORDING_STATES.RECORDING) {
      setAudioLevel({ peak: 0, average: 0 });
      silentMsRef.current = 0;
      if (status !== RECORDING_STATES.PAUSED) setAudioWarning('');
      return undefined;
    }
    const timer = setInterval(() => {
      elapsedRef.current += 1;
      setElapsedSeconds(elapsedRef.current);
    }, 1000);
    const meterTimer = setInterval(() => {
      const level = audioEngineRef.current?.getInputLevel?.();
      if (level) {
        setAudioLevel(level);
        if (level.peak <= 4) {
          silentMsRef.current += 120;
          if (silentMsRef.current >= 4000) {
            setAudioWarning(
              'Selected audio source appears silent (0% signal). Verify your microphone is unmuted or tab audio is playing.'
            );
          }
        } else {
          silentMsRef.current = 0;
          setAudioWarning((cur) => (cur?.includes('silent') ? '' : cur));
        }
      }
    }, 120);
    return () => {
      clearInterval(timer);
      clearInterval(meterTimer);
    };
  }, [status]);

  // Warn user before accidentally closing tab while recording is active
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (
        statusRef.current === RECORDING_STATES.RECORDING ||
        statusRef.current === RECORDING_STATES.PAUSED
      ) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);

  // Full cleanup on unmount
  useEffect(() => {
    return () => {
      audioEngineRef.current?.releaseAll();
      if (socketRef.current) {
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
      }
    };
  }, []);

  const recordLatencySample = (seg) => {
    if (typeof seg?.clientSentAt !== 'number') return;
    const e2eMs = Math.max(0, Date.now() - seg.clientSentAt);
    const samples = latencySamplesRef.current;
    samples.push(e2eMs);
    if (samples.length > 200) samples.shift();
    const sum = samples.reduce((acc, v) => acc + v, 0);
    const avgMs = Math.round(sum / samples.length);
    const minMs = Math.min(...samples);
    const maxMs = Math.max(...samples);
    if (e2eMs > 2000) {
      console.warn(`[Latency] End-to-end lag ${e2eMs}ms exceeded 2000ms target (serverToStt: ${seg.serverToSttMs ?? 'n/a'}ms)`);
    }
    setLatencyStats({
      lastMs: e2eMs,
      avgMs,
      minMs,
      maxMs,
      sampleCount: samples.length,
      serverToSttMs: typeof seg.serverToSttMs === 'number' ? seg.serverToSttMs : null,
    });
  };

  const appendFinalSegment = (seg) => {
    if (!seg?.segmentId || !seg?.text || seenIdsRef.current.has(seg.segmentId)) return;
    seenIdsRef.current.add(seg.segmentId);
    setInterimSegment(null);
    setSegments((prev) => {
      const next = [...prev, seg];
      next.sort((a, b) => (a.startSeconds || 0) - (b.startSeconds || 0));
      return next;
    });
  };

  const cleanupSocket = () => {
    if (socketRef.current) {
      socketRef.current.removeAllListeners();
      socketRef.current.io?.off?.('reconnect_attempt');
      socketRef.current.io?.off?.('reconnect_failed');
      socketRef.current.disconnect();
      socketRef.current = null;
    }
  };

  const setupSocket = (token) => {
    cleanupSocket();
    isInitialConnectRef.current = true;

    const socket = createRecordingSocket(token);
    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketState('connected');
      const transportName = socket.io?.engine?.transport?.name || 'unknown';
      console.info(`[Socket] Connected to Vinxa streaming server (transport: ${transportName})`);
      socket.io?.engine?.once?.('upgrade', (transport) => {
        console.info(`[Socket] Transport upgraded to: ${transport?.name}`);
      });

      const wasReconnect = !isInitialConnectRef.current;
      isInitialConnectRef.current = false;

      // On reconnect mid-recording, halt old recorder BEFORE re-attaching session so stale chunks don't precede the fresh WebM header
      if (
        wasReconnect &&
        meetingIdRef.current &&
        (statusRef.current === RECORDING_STATES.RECORDING ||
          statusRef.current === RECORDING_STATES.PAUSED)
      ) {
        audioEngineRef.current?.haltRecorderForRestart();
        socket.emit(
          'start-session',
          {
            meetingId: meetingIdRef.current,
            clientSessionId: clientSessionIdRef.current,
            title,
            audioSource,
            transcriptLanguage,
            outputLanguage,
            template,
            timeOffsetSeconds: elapsedRef.current,
            mimeType: audioEngineRef.current?.mimeType || '',
          },
          (ack) => {
            if (ack?.ok && statusRef.current === RECORDING_STATES.RECORDING) {
              audioEngineRef.current?.restartRecorder(250);
            }
          }
        );
      }
    });

    socket.on('disconnect', (reason) => {
      setSocketState('disconnected');
      console.warn('[Socket] Disconnected:', reason);
      if (statusRef.current === RECORDING_STATES.RECORDING) {
        audioEngineRef.current?.haltRecorderForRestart();
      }
      if (statusRef.current === RECORDING_STATES.PROCESSING) {
        setStatusSynced(RECORDING_STATES.ERROR);
        setErrorBanner(
          'Connection lost while generating AI notes. Your transcript is preserved locally for recovery.'
        );
      }
    });

    socket.io.on('reconnect_attempt', () => {
      setSocketState('reconnecting');
    });

    socket.io.on('reconnect_failed', () => {
      setSocketState('error');
      setErrorBanner(
        'Unable to reconnect to the streaming server automatically. Your transcript is preserved locally — stop recording or refresh to recover.'
      );
    });

    socket.on('connect_error', (err) => {
      if (statusRef.current === RECORDING_STATES.RECORDING || statusRef.current === RECORDING_STATES.PAUSED) {
        setSocketState('reconnecting');
      } else {
        setSocketState('disconnected');
      }
      console.warn('[Socket] Connection error:', err?.message || 'unknown');
    });

    socket.on('stt-status', (payload) => {
      const nextStatus = payload.status || 'unknown';
      setSttState({
        status: nextStatus,
        message: payload.message || '',
      });

      if (nextStatus === 'connected') {
        sttRestartCountRef.current = 0;
        isRestartingSttRef.current = false;
        console.info('[Transcription] Deepgram live stream ready');
      } else if (nextStatus === 'error') {
        console.error('[Transcription] STT error:', payload.code || '', payload.message);
        setErrorBanner(payload.message || 'Deepgram connection failed.');
      } else if (nextStatus === 'disconnected' && statusRef.current === RECORDING_STATES.RECORDING) {
        console.warn(
          `[Transcription] STT stream disconnected (code: ${payload.code ?? 'n/a'}, reason: ${payload.reason || 'none'}, forwardedChunks: ${payload.forwardedChunks ?? 'n/a'})`
        );
        if (!isRestartingSttRef.current && sttRestartCountRef.current < 5 && socket.connected) {
          isRestartingSttRef.current = true;
          sttRestartCountRef.current += 1;
          audioEngineRef.current?.haltRecorderForRestart();
          console.info(
            `[Transcription] Reconnecting STT stream (attempt ${sttRestartCountRef.current}/5)...`
          );
          setTimeout(() => {
            if (statusRef.current !== RECORDING_STATES.RECORDING || !socket.connected) {
              isRestartingSttRef.current = false;
              return;
            }
            socket.emit(
              'restart-stt-stream',
              {
                timeOffsetSeconds: elapsedRef.current,
                mimeType: audioEngineRef.current?.mimeType || '',
              },
              (ack) => {
                isRestartingSttRef.current = false;
                if (ack?.ok && ack?.sttReady && statusRef.current === RECORDING_STATES.RECORDING) {
                  audioEngineRef.current?.restartRecorder(250);
                } else if (ack?.sttError) {
                  setErrorBanner(ack.sttError);
                }
              }
            );
          }, 800);
        }
      }
    });

    socket.on('transcript-partial', (seg) => {
      recordLatencySample(seg);
      setInterimSegment(seg);
    });

    socket.on('transcript-final', (seg) => {
      recordLatencySample(seg);
      console.info(
        `[Transcription] Final event received (${seg?.speaker} @ ${seg?.timestampLabel}):`,
        seg?.text?.slice(0, 80)
      );
      appendFinalSegment(seg);
    });

    socket.on('session-started', (payload) => {
      console.info(
        `[Socket] session-started acknowledged (meeting: ${payload?.meetingId}, sttReady: ${payload?.sttReady})`
      );
    });

    socket.on('session-processing', (payload) => {
      console.info(`[Transcription] Server processing notes (meeting: ${payload?.meetingId})`);
    });

    socket.on('session-error', (err) => {
      const message = err?.message || 'Recording session error.';
      setErrorBanner(message);
      if (statusRef.current === RECORDING_STATES.PROCESSING) {
        setStatusSynced(RECORDING_STATES.ERROR);
      }
    });

    socket.on('session-completed', ({ meetingId }) => {
      recoveryStore.clear();
      setStatusSynced(RECORDING_STATES.COMPLETED);
      cleanupSocket();
      navigate(`/app/meetings/${meetingId}`);
    });

    return socket;
  };

  const handleStartRecording = async (resumeFromRecovery = false) => {
    if (isStartingRef.current || statusRef.current === RECORDING_STATES.RECORDING) {
      return;
    }
    isStartingRef.current = true;
    setErrorBanner('');
    setAudioWarning('');
    setSttState({ status: 'idle', message: '' });

    if (!browserSupport.supported) {
      isStartingRef.current = false;
      setStatusSynced(RECORDING_STATES.ERROR);
      setErrorBanner(t('record.errUnsupportedBrowser'));
      return;
    }

    const token = localStorage.getItem('vinxa_token');
    if (!token) {
      isStartingRef.current = false;
      navigate('/auth?mode=login');
      return;
    }

    if (!clientSessionIdRef.current) {
      clientSessionIdRef.current = `cs-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }
    setStatusSynced(RECORDING_STATES.REQUESTING_PERMISSION);

    try {
      const engine = new VinxaAudioEngine();
      audioEngineRef.current = engine;

      const acquired = await engine.acquireStreams(audioSource);
      setSourceInfo({
        micLabel: acquired.micLabel,
        tabLabel: acquired.tabLabel,
        mimeType: acquired.mimeType,
      });

      let activeTxLang = transcriptLanguage;
      let activeOutLang = outputLanguage;

      if (!resumeFromRecovery) {
        meetingIdRef.current = null;
        elapsedRef.current = 0;
        setElapsedSeconds(0);
        setSegments([]);
        setInterimSegment(null);
        setHighlightsSaved([]);
        latencySamplesRef.current = [];
        setLatencyStats({ lastMs: null, avgMs: null, minMs: null, maxMs: null, sampleCount: 0, serverToSttMs: null });
        seenIdsRef.current = new Set();
      } else if (recoveryCandidate) {
        meetingIdRef.current = recoveryCandidate.meetingId;
        elapsedRef.current = recoveryCandidate.elapsedSeconds || 0;
        setElapsedSeconds(elapsedRef.current);
        setTitle(recoveryCandidate.title || title);
        if (recoveryCandidate.transcriptLanguage) {
          activeTxLang = recoveryCandidate.transcriptLanguage;
          setTranscriptLanguage(activeTxLang);
        }
        if (recoveryCandidate.outputLanguage) {
          activeOutLang = recoveryCandidate.outputLanguage;
          setOutputLanguage(activeOutLang);
        }
        const restored = recoveryCandidate.segments || [];
        seenIdsRef.current = new Set(restored.map((s) => s.segmentId));
        setSegments(restored);
      }

      const socket = setupSocket(token);

      const sessionAck = await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error(t('record.errConnectTimeout')));
        }, 15000);

        socket.once('connect', () => {
          socket.emit(
            'start-session',
            {
              meetingId: meetingIdRef.current,
              clientSessionId: clientSessionIdRef.current,
              title,
              audioSource,
              transcriptLanguage: activeTxLang,
              outputLanguage: activeOutLang,
              template,
              timeOffsetSeconds: elapsedRef.current,
              mimeType: acquired.mimeType || '',
            },
            (ack) => {
              clearTimeout(timeout);
              if (!ack?.ok) {
                reject(new Error(ack?.error || t('record.errInitFailed')));
                return;
              }
              meetingIdRef.current = ack.meetingId;
              resolve(ack);
            }
          );
        });

        socket.once('connect_error', (err) => {
          clearTimeout(timeout);
          reject(new Error(err?.message || t('record.errConnectFailed')));
        });
      });

      console.info(
        `[Transcription] Session ready (meeting: ${sessionAck.meetingId}, sttReady: ${sessionAck.sttReady})`
      );

      if (sessionAck.sttError) {
        setErrorBanner(sessionAck.sttError);
      }

      // Update statusRef synchronously before starting MediaRecorder so chunk #0 (WebM header) is never dropped
      emittedChunkCountRef.current = 0;
      setRecoveryCandidate(null);
      setStatusSynced(RECORDING_STATES.RECORDING);

      engine.startRecorder({
        timesliceMs: 250,
        onChunk: (arrayBuffer) => {
          const canSend =
            statusRef.current === RECORDING_STATES.RECORDING ||
            statusRef.current === RECORDING_STATES.STOPPING;
          if (socketRef.current?.connected && canSend) {
            socketRef.current.emit('audio-chunk', {
              audio: arrayBuffer,
              clientSentAt: Date.now(),
            });
            emittedChunkCountRef.current += 1;
            if (
              emittedChunkCountRef.current === 1 ||
              emittedChunkCountRef.current % 20 === 0
            ) {
              console.info(
                `[Socket] Emitted audio chunk #${emittedChunkCountRef.current} (${arrayBuffer.byteLength} bytes)`
              );
            }
          } else {
            console.warn(
              `[Socket] Dropped audio chunk (${arrayBuffer.byteLength} bytes) — connected=${Boolean(socketRef.current?.connected)}, status=${statusRef.current}`
            );
          }
        },
        onExternalStop: (reason) => {
          setAudioWarning(reason);
          setErrorBanner(`${reason} Finishing and saving your recording...`);
          handleStopRecording();
        },
        onTrackStateChange: ({ source, state }) => {
          if (state === 'muted') {
            setAudioWarning(
              source === 'tab'
                ? 'Shared browser tab audio is muted or inactive.'
                : 'Microphone input is muted by your device or browser.'
            );
          } else if (state === 'unmuted') {
            setAudioWarning('');
          }
        },
        onError: (msg) => {
          setErrorBanner(msg);
        },
      });
      isStartingRef.current = false;
    } catch (err) {
      isStartingRef.current = false;
      await audioEngineRef.current?.releaseAll();
      cleanupSocket();
      setSocketState('disconnected');
      setStatusSynced(RECORDING_STATES.ERROR);
      setErrorRecoverable(Boolean(meetingIdRef.current || segmentsRef.current.length > 0));
      setErrorBanner(err.message || 'Could not start recording.');
    }
  };

  const handlePauseRecording = () => {
    if (statusRef.current !== RECORDING_STATES.RECORDING) return;
    setStatusSynced(RECORDING_STATES.PAUSED);
    setInterimSegment(null);
    audioEngineRef.current?.pause();
    socketRef.current?.emit('pause-session', { durationSeconds: elapsedRef.current });
  };

  const handleResumeRecording = () => {
    if (statusRef.current !== RECORDING_STATES.PAUSED) return;
    const socket = socketRef.current;
    if (!socket || !socket.connected) {
      setErrorBanner('Stream is disconnected. Waiting for reconnection before resuming...');
      return;
    }

    socket.emit(
      'resume-session',
      {
        timeOffsetSeconds: elapsedRef.current,
        mimeType: audioEngineRef.current?.mimeType || '',
        transcriptLanguage,
      },
      (ack) => {
        if (!ack?.ok) {
          setErrorBanner(ack?.error || 'Could not resume transcription stream.');
          return;
        }
        setStatusSynced(RECORDING_STATES.RECORDING);
        audioEngineRef.current?.resume(250);
      }
    );
  };

  const handleStopRecording = async () => {
    if (
      statusRef.current !== RECORDING_STATES.RECORDING &&
      statusRef.current !== RECORDING_STATES.PAUSED
    ) {
      return;
    }

    setStatusSynced(RECORDING_STATES.STOPPING);
    setInterimSegment(null);

    // Flush final audio chunk before closing STT stream
    await audioEngineRef.current?.releaseAll();
    console.info(`[Socket] Total audio chunks emitted: ${emittedChunkCountRef.current}`);

    const socket = socketRef.current;
    if (socket && socket.connected) {
      setStatusSynced(RECORDING_STATES.PROCESSING);
      socket.emit(
        'stop-session',
        {
          meetingId: meetingIdRef.current,
          title,
          outputLanguage,
          template,
          durationSeconds: elapsedRef.current,
          recoveredTranscript: segmentsRef.current,
          latencyMetrics:
            latencySamplesRef.current.length > 0
              ? {
                  sampleCount: latencyStats.sampleCount,
                  avgEndToEndMs: latencyStats.avgMs,
                  minEndToEndMs: latencyStats.minMs,
                  maxEndToEndMs: latencyStats.maxMs,
                  lastMeasuredMs: latencyStats.lastMs,
                }
              : null,
        },
        (ack) => {
          if (!ack?.ok) {
            setErrorBanner(ack?.error || t('record.errFinalizeFailed'));
            setStatusSynced(RECORDING_STATES.ERROR);
            return;
          }
          console.info(
            `[Transcription] Backend confirmed chunks received: ${ack.chunksReceived ?? 'n/a'}, forwarded to Deepgram: ${ack.forwardedChunks ?? 'n/a'}`
          );
        }
      );
    } else if (meetingIdRef.current) {
      setErrorBanner(t('record.errLostOnStop'));
      setStatusSynced(RECORDING_STATES.ERROR);
    } else {
      setStatusSynced(RECORDING_STATES.IDLE);
    }
  };

  const handleTranscriptLanguageChange = (nextLang) => {
    if (!nextLang || nextLang === transcriptLanguage) return;
    setTranscriptLanguage(nextLang);
    const activeStatus = statusRef.current;

    if (activeStatus === RECORDING_STATES.RECORDING) {
      const socket = socketRef.current;
      if (!socket || !socket.connected) {
        setErrorBanner(t('record.errStreamDisconnectedResume'));
        return;
      }
      isRestartingSttRef.current = true;
      setSttState({ status: 'connecting', message: t('record.switchingLanguage') });
      audioEngineRef.current?.haltRecorderForRestart();
      socket.emit(
        'restart-stt-stream',
        {
          transcriptLanguage: nextLang,
          timeOffsetSeconds: elapsedRef.current,
          mimeType: audioEngineRef.current?.mimeType || '',
        },
        (ack) => {
          isRestartingSttRef.current = false;
          if (ack?.ok) {
            if (ack?.sttError) {
              setErrorBanner(ack.sttError);
            }
            if (ack?.sttReady && statusRef.current === RECORDING_STATES.RECORDING) {
              audioEngineRef.current?.restartRecorder(250);
            }
          } else {
            setErrorBanner(ack?.error || t('record.errResumeFailed'));
          }
        }
      );
    }
  };

  const handleSaveHighlight = async (e) => {
    e?.preventDefault();
    if (!meetingIdRef.current) return;
    setSavingHighlight(true);
    const latestSeg = segmentsRef.current[segmentsRef.current.length - 1] || null;
    const tsLabel = latestSeg?.timestampLabel || formatDuration(elapsedRef.current);
    const payload = {
      meetingId: meetingIdRef.current,
      speaker: latestSeg?.speaker || 'Speaker 1',
      text: latestSeg?.text || highlightNote.trim() || `Marked moment at ${tsLabel}`,
      note: highlightNote.trim(),
      segmentId: latestSeg?.segmentId || null,
      startSeconds: latestSeg?.startSeconds ?? elapsedRef.current,
      timestampLabel: tsLabel,
      category: highlightCategory,
    };

    try {
      let saved = null;
      if (socketRef.current?.connected) {
        const ack = await new Promise((resolve) =>
          socketRef.current.emit('add-highlight', payload, resolve)
        );
        if (ack?.ok) saved = ack.highlight;
      }
      if (!saved) {
        const { data } = await api.post(`/meetings/${meetingIdRef.current}/highlights`, payload);
        saved = data.highlight;
      }
      if (saved) {
        setHighlightsSaved((prev) => [...prev, saved]);
      }
      setHighlightNote('');
      setHighlightOpen(false);
    } catch (err) {
      setErrorBanner(err.response?.data?.error || 'Could not save highlight moment.');
    } finally {
      setSavingHighlight(false);
    }
  };

  const handleOutputLanguageChange = (nextLang) => {
    setOutputLanguage(nextLang);
    if (
      socketRef.current?.connected &&
      (status === RECORDING_STATES.RECORDING || status === RECORDING_STATES.PAUSED)
    ) {
      socketRef.current.emit('update-output-language', { outputLanguage: nextLang });
    }
  };

  const handleTitleBlur = () => {
    if (
      socketRef.current?.connected &&
      (status === RECORDING_STATES.RECORDING || status === RECORDING_STATES.PAUSED)
    ) {
      socketRef.current.emit('update-title', { title });
    }
  };

  const handleResetFromError = () => {
    setErrorBanner('');
    setSttState({ status: 'idle', message: '' });
    setStatusSynced(RECORDING_STATES.IDLE);
  };

  const isSessionActive = isRecordingActiveState(status);
  const canStart = status === RECORDING_STATES.IDLE || status === RECORDING_STATES.ERROR;
  const noSpeechYet =
    status === RECORDING_STATES.RECORDING &&
    elapsedSeconds >= 10 &&
    segments.length === 0 &&
    !interimSegment &&
    sttState.status === 'connected';

  const selectedTxLangMeta = getTranscriptLanguageMeta(transcriptLanguage);

  const sttStatusLabel =
    sttState.status === 'connecting'
      ? t('record.sttConnecting')
      : sttState.status === 'connected'
        ? t('record.sttConnected')
        : sttState.status === 'unconfigured'
          ? t('record.sttUnconfigured')
          : sttState.status === 'error'
            ? t('record.sttError')
            : sttState.status === 'disconnected'
              ? t('record.sttDisconnected')
              : sttState.status;

  return (
    <div className="space-y-6">
      {/* Recovery Banner if previous interrupted session exists */}
      {recoveryCandidate && canStart && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <RotateCcw className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium text-amber-200">
                {t('record.unfinishedTitle', { title: recoveryCandidate.title })}
              </p>
              <p className="text-xs text-amber-300/80 mt-0.5">
                {t('record.unfinishedDesc', {
                  count: recoveryCandidate.segments?.length || 0,
                  duration: formatDuration(recoveryCandidate.elapsedSeconds),
                })}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                recoveryStore.clear();
                setRecoveryCandidate(null);
              }}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-300 hover:bg-white/5"
            >
              {t('record.discard')}
            </button>
            <button
              type="button"
              onClick={() => handleStartRecording(true)}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors"
            >
              {t('record.resumeRecover')}
            </button>
          </div>
        </div>
      )}

      {/* Active Recording Warning */}
      {(status === RECORDING_STATES.RECORDING || status === RECORDING_STATES.PAUSED) && (
        <div className="px-4 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs sm:text-sm text-rose-200">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-rec-dot shrink-0" />
            <span>
              <strong>{t('record.recordingActivePrefix')}</strong>{' '}
              {audioSource === 'combined'
                ? t('record.recordingActiveCombined')
                : audioSource === 'tab'
                  ? t('record.recordingActiveTab')
                  : t('record.recordingActiveMic')}{' '}
              {t('record.recordingActiveSuffix')}
            </span>
          </div>
        </div>
      )}

      {errorBanner && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start justify-between gap-3 text-sm text-rose-200">
          <div className="flex items-start gap-3 flex-1">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div className="flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider bg-rose-500/20 border border-rose-500/30 text-rose-200">
                  {errorRecoverable ? 'Recoverable Session' : 'Action Required'}
                </span>
              </div>
              <p>{errorBanner}</p>
            </div>
          </div>
          {status === RECORDING_STATES.ERROR && (
            <button
              type="button"
              onClick={handleResetFromError}
              className="px-3 py-1 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/15 text-white shrink-0"
            >
              {t('record.dismiss')}
            </button>
          )}
        </div>
      )}

      {(sttState.status === 'unconfigured' || sttState.status === 'disconnected') && (
        <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2.5 text-xs text-amber-200">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>
            {sttState.message ||
              (sttState.status === 'unconfigured'
                ? t('record.errMissingSttKey')
                : t('record.errSttDisconnected'))}
          </span>
        </div>
      )}

      {/* Top Recording Header & Controls */}
      <div className="p-5 sm:p-6 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex-1 min-w-0">
            <label htmlFor="meeting-title" className="block text-xs font-medium text-slate-400 mb-1.5">
              {t('record.meetingTitle')}
            </label>
            <input
              id="meeting-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={handleTitleBlur}
              disabled={status === RECORDING_STATES.PROCESSING || status === RECORDING_STATES.STOPPING}
              placeholder={t('record.titlePlaceholder')}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-white placeholder-slate-500 text-base font-medium focus:outline-none focus:border-indigo-500/60"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 lg:pt-5">
            <div className="px-3.5 py-2 rounded-lg bg-[#090d16] border border-white/[0.08] flex items-center gap-2.5">
              <StatusBadge status={status} />
              <span className="font-mono text-lg font-semibold text-white tracking-tight">
                {formatDuration(elapsedSeconds)}
              </span>
            </div>

            {canStart && (
              <button
                type="button"
                onClick={() => handleStartRecording(false)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors shadow-sm shadow-indigo-500/25 cursor-pointer"
              >
                <Mic className="w-4 h-4" />
                {t('record.startRecording')}
              </button>
            )}

            {status === RECORDING_STATES.REQUESTING_PERMISSION && (
              <button
                type="button"
                disabled
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-indigo-600/70 text-white text-sm font-medium cursor-wait"
              >
                <Loader2 className="w-4 h-4 animate-spin" />
                {t('record.connecting')}
              </button>
            )}

            {status === RECORDING_STATES.RECORDING && (
              <>
                <button
                  type="button"
                  onClick={() => setHighlightOpen((prev) => !prev)}
                  className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 border border-indigo-500/30 text-sm font-medium transition-colors cursor-pointer"
                >
                  <BookmarkPlus className="w-4 h-4" />
                  Highlight Moment{highlightsSaved.length > 0 ? ` (${highlightsSaved.length})` : ''}
                </button>
                <button
                  type="button"
                  onClick={handlePauseRecording}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/30 text-sm font-medium transition-colors cursor-pointer"
                >
                  <Pause className="w-4 h-4" />
                  {t('record.pause')}
                </button>
                <button
                  type="button"
                  onClick={handleStopRecording}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  <Square className="w-4 h-4 fill-current" />
                  {t('record.stopAndGenerate')}
                </button>
              </>
            )}

            {status === RECORDING_STATES.PAUSED && (
              <>
                <button
                  type="button"
                  onClick={() => setHighlightOpen((prev) => !prev)}
                  className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 border border-indigo-500/30 text-sm font-medium transition-colors cursor-pointer"
                >
                  <BookmarkPlus className="w-4 h-4" />
                  Highlight Moment{highlightsSaved.length > 0 ? ` (${highlightsSaved.length})` : ''}
                </button>
                <button
                  type="button"
                  onClick={handleResumeRecording}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  {t('record.resume')}
                </button>
                <button
                  type="button"
                  onClick={handleStopRecording}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  <Square className="w-4 h-4 fill-current" />
                  {t('record.stopAndGenerate')}
                </button>
              </>
            )}

            {(status === RECORDING_STATES.STOPPING || status === RECORDING_STATES.PROCESSING) && (
              <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-500/15 text-indigo-200 border border-indigo-500/30 text-sm font-medium">
                <Loader2 className="w-4 h-4 animate-spin" />
                {status === RECORDING_STATES.STOPPING
                  ? t('record.finalizingAudio')
                  : t('record.generatingNotes')}
              </div>
            )}
          </div>
        </div>

        {/* Live Highlight Moment Capture Form */}
        {highlightOpen && (status === RECORDING_STATES.RECORDING || status === RECORDING_STATES.PAUSED) && (
          <form
            onSubmit={handleSaveHighlight}
            className="p-3.5 rounded-xl bg-indigo-500/[0.08] border border-indigo-500/30 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
          >
            <span className="font-mono text-xs px-2 py-1 rounded bg-[#090d16] text-indigo-300 border border-white/[0.08] shrink-0 self-start sm:self-center">
              @{formatDuration(elapsedSeconds)}
            </span>
            <select
              value={highlightCategory}
              onChange={(e) => setHighlightCategory(e.target.value)}
              className="px-2.5 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-slate-200"
            >
              <option value="key_point">Key Point</option>
              <option value="decision">Decision</option>
              <option value="action">Action</option>
              <option value="commitment">Commitment</option>
              <option value="discussion">Discussion</option>
              <option value="risk">Risk</option>
              <option value="blocker">Blocker</option>
              <option value="question">Question</option>
            </select>
            <input
              type="text"
              value={highlightNote}
              onChange={(e) => setHighlightNote(e.target.value)}
              placeholder="Optional note for this moment (or leave blank to bookmark current speech)..."
              className="flex-1 px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500/60"
            />
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="submit"
                disabled={savingHighlight}
                className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer disabled:opacity-60"
              >
                {savingHighlight ? 'Saving...' : 'Save Highlight'}
              </button>
              <button
                type="button"
                onClick={() => setHighlightOpen(false)}
                className="px-2.5 py-2 rounded-lg text-xs text-slate-400 hover:text-white"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {highlightsSaved.length > 0 &&
          (status === RECORDING_STATES.RECORDING || status === RECORDING_STATES.PAUSED) && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-amber-300 font-medium">Live Bookmarks:</span>
              {highlightsSaved.slice(-4).map((hl, idx) => (
                <span
                  key={hl._id || idx}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-200"
                >
                  <span className="font-mono">[{hl.timestampLabel}]</span>
                  <span className="truncate max-w-[180px]">{hl.note || hl.text}</span>
                </span>
              ))}
            </div>
          )}

        {/* Language & Template Configuration Row */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="transcript-language"
                className="flex items-center gap-1.5 text-xs font-medium text-slate-400"
              >
                <Languages className="w-3.5 h-3.5 text-indigo-400" />
                {t('record.speechLanguage')}
              </label>
              <span className="px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/25 text-[10px] font-medium text-indigo-200">
                {selectedTxLangMeta?.recordingMode === 'mixed'
                  ? t('record.modeMixed')
                  : selectedTxLangMeta?.recordingMode === 'auto'
                    ? t('record.modeAuto')
                    : t('record.modeSingle')}
              </span>
            </div>
            <select
              id="transcript-language"
              value={transcriptLanguage}
              onChange={(e) => handleTranscriptLanguageChange(e.target.value)}
              disabled={
                status === RECORDING_STATES.REQUESTING_PERMISSION ||
                status === RECORDING_STATES.STOPPING ||
                status === RECORDING_STATES.PROCESSING
              }
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-indigo-500/60 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {TRANSCRIPT_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                  {lang.nativeLabel !== lang.label && lang.code !== 'auto'
                    ? ` (${lang.nativeLabel})`
                    : ''}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500 mt-1">{t('record.switchLanguageHint')}</p>
          </div>

          <div>
            <label
              htmlFor="output-language"
              className="flex items-center gap-1.5 text-xs font-medium text-slate-400 mb-1.5"
            >
              <Languages className="w-3.5 h-3.5 text-sky-400" />
              {t('record.aiOutputLanguage')}
            </label>
            <select
              id="output-language"
              value={outputLanguage}
              onChange={(e) => handleOutputLanguageChange(e.target.value)}
              disabled={status === RECORDING_STATES.PROCESSING || status === RECORDING_STATES.STOPPING}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-indigo-500/60 disabled:opacity-60"
            >
              {OUTPUT_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                  {lang.nativeLabel !== lang.label ? ` (${lang.nativeLabel})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="meeting-template"
              className="flex items-center gap-1.5 text-xs font-medium text-slate-400 mb-1.5"
            >
              <LayoutTemplate className="w-3.5 h-3.5 text-emerald-400" />
              Meeting Template
            </label>
            <select
              id="meeting-template"
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
              disabled={status === RECORDING_STATES.PROCESSING || status === RECORDING_STATES.STOPPING}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-indigo-500/60 disabled:opacity-60"
            >
              {MEETING_TEMPLATES.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {selectedTxLangMeta?.note && (
          <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-xs text-indigo-200">
            <Info className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">{selectedTxLangMeta.note}</p>
          </div>
        )}

        {/* Audio source selection (locked once recording begins) */}
        <AudioSourceSelector
          value={audioSource}
          onChange={setAudioSource}
          disabled={isSessionActive || status === RECORDING_STATES.PROCESSING}
        />

        {/* Real-time Audio Waveform + Input Level + Latency Telemetry */}
        <div className="space-y-2.5">
          <WaveformVisualizer
            audioEngine={audioEngineRef.current}
            isRecording={status === RECORDING_STATES.RECORDING}
            isPaused={status === RECORDING_STATES.PAUSED}
          />

          <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[#090d16] border border-white/[0.06] text-xs">
            <div className="flex items-center gap-2.5 min-w-[200px] flex-1 max-w-xs">
              <Volume2 className={`w-3.5 h-3.5 shrink-0 ${audioLevel.peak > 12 ? 'text-emerald-400' : 'text-slate-500'}`} />
              <span className="text-slate-400 shrink-0">Input Level</span>
              <div className="flex-1 h-2 rounded-full bg-white/[0.06] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-100 ${
                    audioLevel.peak > 180
                      ? 'bg-amber-400'
                      : audioLevel.peak > 12
                        ? 'bg-emerald-400'
                        : 'bg-slate-600'
                  }`}
                  style={{ width: `${Math.min(100, Math.round((audioLevel.peak / 255) * 100))}%` }}
                />
              </div>
              <span className="font-mono text-[11px] text-slate-400 w-9 text-right">
                {Math.round((audioLevel.peak / 255) * 100)}%
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {latencyStats.lastMs !== null ? (
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-mono text-[11px] border ${
                    latencyStats.lastMs <= 2000 && latencyStats.avgMs <= 2000
                      ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                      : 'bg-amber-500/15 text-amber-200 border-amber-500/30'
                  }`}
                >
                  <Activity className="w-3 h-3" />
                  Lag: {latencyStats.lastMs}ms (avg {latencyStats.avgMs}ms
                  {typeof latencyStats.serverToSttMs === 'number'
                    ? `, STT ${latencyStats.serverToSttMs}ms`
                    : ''}
                  {latencyStats.lastMs > 2000 || latencyStats.avgMs > 2000
                    ? ' — >2000ms threshold exceeded'
                    : ''}
                  )
                </span>
              ) : (
                <span className="text-[11px] text-slate-500 font-mono">
                  Latency: awaiting speech...
                </span>
              )}
            </div>
          </div>

          {audioWarning && status === RECORDING_STATES.RECORDING && (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center gap-2.5 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>{audioWarning}</span>
            </div>
          )}

          {latencyStats.lastMs !== null &&
            (latencyStats.lastMs > 2000 || latencyStats.avgMs > 2000) &&
            status === RECORDING_STATES.RECORDING && (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center gap-2.5 text-xs text-amber-200">
                <Activity className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  High transcription lag detected ({latencyStats.lastMs}ms latest, {latencyStats.avgMs}ms avg &gt; 2000ms target). Check network stability or microphone buffer.
                </span>
              </div>
            )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <div className="flex flex-wrap items-center gap-4">
              <span>
                {t('record.sourceLabel')}{' '}
                <strong className="text-slate-200 capitalize">
                  {audioSource === 'combined' ? t('sources.combinedTitle') : audioSource === 'tab' ? t('sources.tabTitle') : t('sources.microphoneTitle')}
                </strong>
                {sourceInfo.micLabel && ` (${sourceInfo.micLabel})`}
              </span>
              <span>
                {t('record.languageLabel')}{' '}
                <strong className="text-indigo-300">{selectedTxLangMeta.label}</strong>
              </span>
              {sourceInfo.tabLabel && (
                <span>
                  Tab: <strong className="text-slate-200">{sourceInfo.tabLabel}</strong>
                </span>
              )}
              {sourceInfo.mimeType && (
                <span className="font-mono text-[11px] text-slate-500">
                  {sourceInfo.mimeType}
                </span>
              )}
            </div>

            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                {socketState === 'connected' ? (
                  <>
                    <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-300">{t('record.streamConnected')}</span>
                  </>
                ) : socketState === 'reconnecting' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin" />
                    <span className="text-amber-300">{t('record.reconnecting')}</span>
                  </>
                ) : socketState === 'error' ? (
                  <>
                    <WifiOff className="w-3.5 h-3.5 text-rose-400" />
                    <span className="text-rose-300">Connection Lost</span>
                  </>
                ) : isSessionActive ? (
                  <>
                    <WifiOff className="w-3.5 h-3.5 text-amber-400" />
                    <span className="text-amber-300">Disconnected</span>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3.5 h-3.5 text-slate-500" />
                    <span>{t('record.standby')}</span>
                  </>
                )}
              </span>

              {sttState.status && sttState.status !== 'idle' && (
                <span className="text-slate-400">
                  STT:{' '}
                  <strong
                    className={
                      sttState.status === 'connected'
                        ? 'text-emerald-300'
                        : sttState.status === 'error'
                          ? 'text-rose-300'
                          : 'text-amber-300'
                    }
                  >
                    {sttStatusLabel}
                  </strong>
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Live Transcription Panel */}
      <TranscriptFeed
        segments={segments}
        interimSegment={interimSegment}
        defaultAutoScroll={user?.preferences?.autoScrollTranscript ?? true}
        isRecording={status === RECORDING_STATES.RECORDING}
        noSpeechYet={noSpeechYet}
      />
    </div>
  );
}
