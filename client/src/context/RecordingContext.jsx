import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext.jsx';
import { useI18n } from './I18nContext.jsx';
import { api } from '../services/api.js';
import { createRecordingSocket } from '../services/socket.js';
import { VinxaAudioEngine, checkBrowserSupport } from '../services/audioEngine.js';
import { recoveryStore } from '../services/recoveryStore.js';
import {
  RECORDING_STATES,
  isRecordingActiveState,
} from '../services/recordingStateMachine.js';
import { formatDuration } from '../utils/formatters.js';

const RecordingContext = createContext(null);

const INITIAL_LATENCY = {
  lastMs: null,
  avgMs: null,
  minMs: null,
  maxMs: null,
  sampleCount: 0,
  serverToSttMs: null,
};

export function RecordingProvider({ children }) {
  const { user } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();

  const defaultPreferredLang = user?.preferences?.defaultTranscriptLanguage || 'auto';
  const [title, setTitleState] = useState('Team Sync Meeting');
  const [audioSource, setAudioSourceState] = useState(
    user?.preferences?.defaultAudioSource || 'microphone'
  );
  const [transcriptLanguage, setTranscriptLanguageState] = useState(defaultPreferredLang);
  const [detectedLanguages, setDetectedLanguages] = useState([]);
  const [outputLanguage, setOutputLanguageState] = useState(
    user?.preferences?.defaultOutputLanguage || 'same'
  );
  const [template, setTemplateState] = useState('general');
  const [status, setStatus] = useState(RECORDING_STATES.IDLE);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [socketState, setSocketState] = useState('disconnected'); // disconnected | connected | reconnecting | error
  const [sttState, setSttState] = useState({ status: 'idle', message: '' });
  const [sourceInfo, setSourceInfo] = useState({
    micLabel: null,
    tabLabel: null,
    mimeType: '',
  });
  const [latencyStats, setLatencyStats] = useState(INITIAL_LATENCY);
  const [highlightsSaved, setHighlightsSaved] = useState([]);
  const [segments, setSegments] = useState([]);
  const [interimSegment, setInterimSegment] = useState(null);
  const [errorBanner, setErrorBanner] = useState('');
  const [errorRecoverable, setErrorRecoverable] = useState(false);
  const [audioWarning, setAudioWarning] = useState('');
  const [audioEngine, setAudioEngine] = useState(null);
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
  const hasCustomTranscriptLangRef = useRef(false);

  // Refs for latest metadata so socket reconnect and stop handlers never read stale closures
  const titleRef = useRef(title);
  const audioSourceRef = useRef(audioSource);
  const transcriptLanguageRef = useRef(transcriptLanguage);
  const outputLanguageRef = useRef(outputLanguage);
  const templateRef = useRef(template);

  const setTitle = (val) => {
    titleRef.current = val;
    setTitleState(val);
  };
  const setAudioSource = (val) => {
    audioSourceRef.current = val;
    setAudioSourceState(val);
  };
  const setTranscriptLanguage = (val, { custom = true } = {}) => {
    if (custom) hasCustomTranscriptLangRef.current = true;
    transcriptLanguageRef.current = val;
    setTranscriptLanguageState(val);
  };

  useEffect(() => {
    if (
      !hasCustomTranscriptLangRef.current &&
      statusRef.current === RECORDING_STATES.IDLE &&
      !meetingIdRef.current
    ) {
      const nextPref = user?.preferences?.defaultTranscriptLanguage || 'auto';
      transcriptLanguageRef.current = nextPref;
      setTranscriptLanguageState(nextPref);
    }
  }, [user?.preferences?.defaultTranscriptLanguage]);
  const setOutputLanguage = (val) => {
    outputLanguageRef.current = val;
    setOutputLanguageState(val);
  };
  const setTemplate = (val) => {
    templateRef.current = val;
    setTemplateState(val);
  };

  const setStatusSynced = (nextState) => {
    statusRef.current = nextState;
    setStatus(nextState);
  };

  // Persist crash-recovery snapshot locally while recording/paused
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
        detectedLanguages,
        outputLanguage,
        elapsedSeconds: elapsedRef.current,
        segments,
      });
    }
  }, [segments, title, audioSource, transcriptLanguage, outputLanguage, status]);

  // Keep elapsed duration ticking and monitor silence continuously across internal routes
  useEffect(() => {
    if (status !== RECORDING_STATES.RECORDING) {
      silentMsRef.current = 0;
      if (status !== RECORDING_STATES.PAUSED) setAudioWarning('');
      return undefined;
    }

    const timer = setInterval(() => {
      elapsedRef.current += 1;
      setElapsedSeconds(elapsedRef.current);

      const level = audioEngineRef.current?.getInputLevel?.();
      if (level) {
        if (level.peak <= 4) {
          silentMsRef.current += 1000;
          if (silentMsRef.current >= 4000) {
            setAudioWarning((cur) =>
              cur ||
              'Selected audio source appears silent (0% signal). Verify your microphone is unmuted or tab audio is playing.'
            );
          }
        } else {
          silentMsRef.current = 0;
          setAudioWarning((cur) => (cur?.includes('silent') ? '' : cur));
        }
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [status]);

  // Warn user before closing browser tab or refreshing while recording is active across any /app/* route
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

  const cleanupSocket = () => {
    if (socketRef.current) {
      socketRef.current.removeAllListeners();
      socketRef.current.io?.off?.('reconnect_attempt');
      socketRef.current.io?.off?.('reconnect_failed');
      socketRef.current.disconnect();
      socketRef.current = null;
    }
  };

  // Cleanup ONLY when leaving the authenticated workspace (logout / app unmount)
  useEffect(() => {
    return () => {
      audioEngineRef.current?.releaseAll();
      audioEngineRef.current = null;
      cleanupSocket();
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
      console.warn(
        `[Latency] End-to-end lag ${e2eMs}ms exceeded 2000ms target (serverToStt: ${seg.serverToSttMs ?? 'n/a'}ms)`
      );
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

  const noteDetectedLanguage = (seg) => {
    const code = String(seg?.providerDetectedLanguage || seg?.language || '').trim().toLowerCase();
    if (!code) return;
    setDetectedLanguages((prev) => (prev.includes(code) ? prev : [...prev, code]));
  };

  const appendFinalSegment = (seg) => {
    if (!seg?.segmentId || !seg?.text || seenIdsRef.current.has(seg.segmentId)) return;
    seenIdsRef.current.add(seg.segmentId);
    noteDetectedLanguage(seg);
    setInterimSegment(null);
    setSegments((prev) => {
      const next = [...prev, seg];
      next.sort((a, b) => (a.startSeconds || 0) - (b.startSeconds || 0));
      return next;
    });
  };

  const resetCompletedSession = () => {
    meetingIdRef.current = null;
    clientSessionIdRef.current = null;
    elapsedRef.current = 0;
    silentMsRef.current = 0;
    segmentsRef.current = [];
    seenIdsRef.current = new Set();
    latencySamplesRef.current = [];
    emittedChunkCountRef.current = 0;
    hasCustomTranscriptLangRef.current = false;
    const defaultLang = user?.preferences?.defaultTranscriptLanguage || 'auto';
    transcriptLanguageRef.current = defaultLang;
    setTranscriptLanguageState(defaultLang);
    audioEngineRef.current = null;
    setAudioEngine(null);
    setElapsedSeconds(0);
    setSegments([]);
    setDetectedLanguages([]);
    setInterimSegment(null);
    setHighlightsSaved([]);
    setLatencyStats(INITIAL_LATENCY);
    setSourceInfo({ micLabel: null, tabLabel: null, mimeType: '' });
    setAudioWarning('');
    setErrorBanner('');
    setErrorRecoverable(false);
    setSttState({ status: 'idle', message: '' });
    setSocketState('disconnected');
    setStatusSynced(RECORDING_STATES.IDLE);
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
            title: titleRef.current,
            audioSource: audioSourceRef.current,
            transcriptLanguage: transcriptLanguageRef.current,
            outputLanguage: outputLanguageRef.current,
            template: templateRef.current,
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
      noteDetectedLanguage(seg);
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
      setRecoveryCandidate(null);
      cleanupSocket();
      resetCompletedSession();
      navigate(`/app/meetings/${meetingId}`);
    });

    return socket;
  };

  const stopRecording = async () => {
    if (
      statusRef.current !== RECORDING_STATES.RECORDING &&
      statusRef.current !== RECORDING_STATES.PAUSED
    ) {
      return;
    }

    setStatusSynced(RECORDING_STATES.STOPPING);
    setInterimSegment(null);

    await audioEngineRef.current?.releaseAll();
    setAudioEngine(null);
    console.info(`[Socket] Total audio chunks emitted: ${emittedChunkCountRef.current}`);

    const socket = socketRef.current;
    if (socket && socket.connected) {
      setStatusSynced(RECORDING_STATES.PROCESSING);
      socket.emit(
        'stop-session',
        {
          meetingId: meetingIdRef.current,
          title: titleRef.current,
          outputLanguage: outputLanguageRef.current,
          template: templateRef.current,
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
      resetCompletedSession();
    }
  };

  const startRecording = async (resumeFromRecovery = false) => {
    if (isStartingRef.current || statusRef.current === RECORDING_STATES.RECORDING) {
      return;
    }
    isStartingRef.current = true;
    setErrorBanner('');
    setAudioWarning('');
    setSttState({ status: 'idle', message: '' });

    const support = checkBrowserSupport();
    if (!support.supported) {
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
      setAudioEngine(engine);

      const acquired = await engine.acquireStreams(audioSourceRef.current);
      setSourceInfo({
        micLabel: acquired.micLabel,
        tabLabel: acquired.tabLabel,
        mimeType: acquired.mimeType,
      });

      let activeTxLang = transcriptLanguageRef.current;
      let activeOutLang = outputLanguageRef.current;

      if (!resumeFromRecovery) {
        meetingIdRef.current = null;
        elapsedRef.current = 0;
        setElapsedSeconds(0);
        setSegments([]);
        setDetectedLanguages([]);
        setInterimSegment(null);
        setHighlightsSaved([]);
        latencySamplesRef.current = [];
        setLatencyStats(INITIAL_LATENCY);
        seenIdsRef.current = new Set();
      } else if (recoveryCandidate) {
        meetingIdRef.current = recoveryCandidate.meetingId;
        elapsedRef.current = recoveryCandidate.elapsedSeconds || 0;
        setElapsedSeconds(elapsedRef.current);
        setTitle(recoveryCandidate.title || titleRef.current);
        if (recoveryCandidate.transcriptLanguage) {
          activeTxLang = recoveryCandidate.transcriptLanguage;
          setTranscriptLanguage(activeTxLang, { custom: true });
        }
        if (recoveryCandidate.outputLanguage) {
          activeOutLang = recoveryCandidate.outputLanguage;
          setOutputLanguage(activeOutLang);
        }
        const restored = recoveryCandidate.segments || [];
        seenIdsRef.current = new Set(restored.map((s) => s.segmentId));
        setDetectedLanguages([
          ...new Set(restored.map((s) => String(s?.language || '').trim().toLowerCase()).filter(Boolean)),
        ]);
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
              title: titleRef.current,
              audioSource: audioSourceRef.current,
              transcriptLanguage: activeTxLang,
              outputLanguage: activeOutLang,
              template: templateRef.current,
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
          stopRecording();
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
      audioEngineRef.current = null;
      setAudioEngine(null);
      cleanupSocket();
      setSocketState('disconnected');
      setStatusSynced(RECORDING_STATES.ERROR);
      setErrorRecoverable(Boolean(meetingIdRef.current || segmentsRef.current.length > 0));
      setErrorBanner(err.message || 'Could not start recording.');
    }
  };

  const pauseRecording = () => {
    if (statusRef.current !== RECORDING_STATES.RECORDING) return;
    setStatusSynced(RECORDING_STATES.PAUSED);
    setInterimSegment(null);
    audioEngineRef.current?.pause();
    socketRef.current?.emit('pause-session', { durationSeconds: elapsedRef.current });
  };

  const resumeRecording = () => {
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
        transcriptLanguage: transcriptLanguageRef.current,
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

  const handleTranscriptLanguageChange = (nextLang) => {
    if (!nextLang || nextLang === transcriptLanguageRef.current) return;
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

  const handleOutputLanguageChange = (nextLang) => {
    setOutputLanguage(nextLang);
    if (
      socketRef.current?.connected &&
      (statusRef.current === RECORDING_STATES.RECORDING ||
        statusRef.current === RECORDING_STATES.PAUSED)
    ) {
      socketRef.current.emit('update-output-language', { outputLanguage: nextLang });
    }
  };

  const handleTitleBlur = () => {
    if (
      socketRef.current?.connected &&
      (statusRef.current === RECORDING_STATES.RECORDING ||
        statusRef.current === RECORDING_STATES.PAUSED)
    ) {
      socketRef.current.emit('update-title', { title: titleRef.current });
    }
  };

  const saveHighlight = async ({ note = '', category = 'key_point' } = {}) => {
    if (!meetingIdRef.current) return false;
    const latestSeg = segmentsRef.current[segmentsRef.current.length - 1] || null;
    const tsLabel = latestSeg?.timestampLabel || formatDuration(elapsedRef.current);
    const trimmedNote = String(note || '').trim();
    const payload = {
      meetingId: meetingIdRef.current,
      speaker: latestSeg?.speaker || 'Speaker 1',
      text: latestSeg?.text || trimmedNote || `Marked moment at ${tsLabel}`,
      note: trimmedNote,
      segmentId: latestSeg?.segmentId || null,
      startSeconds: latestSeg?.startSeconds ?? elapsedRef.current,
      timestampLabel: tsLabel,
      category,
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
      return true;
    } catch (err) {
      setErrorBanner(err.response?.data?.error || 'Could not save highlight moment.');
      return false;
    }
  };

  const dismissRecovery = () => {
    recoveryStore.clear();
    setRecoveryCandidate(null);
  };

  const resetFromError = () => {
    setErrorBanner('');
    setSttState({ status: 'idle', message: '' });
    setStatusSynced(RECORDING_STATES.IDLE);
  };

  const abortOnLogout = () => {
    audioEngineRef.current?.releaseAll();
    audioEngineRef.current = null;
    setAudioEngine(null);
    cleanupSocket();
  };

  return (
    <RecordingContext.Provider
      value={{
        title,
        setTitle,
        audioSource,
        setAudioSource,
        transcriptLanguage,
        detectedLanguages,
        outputLanguage,
        template,
        setTemplate,
        status,
        elapsedSeconds,
        socketState,
        sttState,
        sourceInfo,
        latencyStats,
        highlightsSaved,
        segments,
        interimSegment,
        errorBanner,
        errorRecoverable,
        audioWarning,
        audioEngine,
        recoveryCandidate,
        isSessionActive: isRecordingActiveState(status),
        startRecording,
        pauseRecording,
        resumeRecording,
        stopRecording,
        handleTranscriptLanguageChange,
        handleOutputLanguageChange,
        handleTitleBlur,
        saveHighlight,
        dismissRecovery,
        resetFromError,
        abortOnLogout,
      }}
    >
      {children}
    </RecordingContext.Provider>
  );
}

export function useRecording() {
  const ctx = useContext(RecordingContext);
  if (!ctx) {
    throw new Error('useRecording must be used inside RecordingProvider');
  }
  return ctx;
}
