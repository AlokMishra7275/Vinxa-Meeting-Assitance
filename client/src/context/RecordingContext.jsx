import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext.jsx';
import { useI18n } from './I18nContext.jsx';
import { api } from '../services/api.js';
import { createRecordingSocket } from '../services/socket.js';
import { VinxaAudioEngine, checkBrowserSupport } from '../services/audioEngine.js';
import { audioBackupDb } from '../services/audioBackupDb.js';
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

const INITIAL_SYNC_STATS = {
  lastChunkSeq: 0,
  lastUploadAt: null,
  pendingChunks: 0,
  uploading: false,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine !== false : true,
};

const INITIAL_NOTES_STATE = {
  loading: false,
  error: '',
  success: '',
  data: null,
  isLiveSnapshot: false,
  snapshotAtSeconds: null,
};

const INITIAL_SUMMARY_STATE = {
  loading: false,
  error: '',
  success: '',
  text: '',
  generatedAt: null,
  providerUsed: null,
  isLiveSnapshot: false,
  snapshotAtSeconds: null,
};

function arrayBufferToBase64(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function mergeClientSegments(existing = [], incoming = []) {
  const byId = new Map();
  for (const seg of existing) {
    if (seg?.segmentId && seg?.text) byId.set(seg.segmentId, seg);
  }
  for (const seg of incoming) {
    if (seg?.segmentId && seg?.text) byId.set(seg.segmentId, seg);
  }
  return Array.from(byId.values()).sort((a, b) => (a.startSeconds || 0) - (b.startSeconds || 0));
}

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
  const [syncStats, setSyncStats] = useState(INITIAL_SYNC_STATS);
  const [highlightsSaved, setHighlightsSaved] = useState([]);
  const [segments, setSegments] = useState([]);
  const [interimSegment, setInterimSegment] = useState(null);
  const [errorBanner, setErrorBanner] = useState('');
  const [errorRecoverable, setErrorRecoverable] = useState(false);
  const [audioWarning, setAudioWarning] = useState('');
  const [audioEngine, setAudioEngine] = useState(null);
  const [restoredSessionNotice, setRestoredSessionNotice] = useState('');
  const [needsAudioReattach, setNeedsAudioReattach] = useState(false);

  // Independent AI generation states (never stop or interrupt recording)
  const [notesState, setNotesState] = useState(INITIAL_NOTES_STATE);
  const [summaryState, setSummaryState] = useState(INITIAL_SUMMARY_STATE);
  const [activeMeetingId, setActiveMeetingId] = useState(null);
  const [interruptionGaps, setInterruptionGaps] = useState([]);

  const audioEngineRef = useRef(null);
  const socketRef = useRef(null);
  const meetingIdRef = useRef(null);
  const clientSessionIdRef = useRef(null);
  const isStartingRef = useRef(false);
  const silentMsRef = useRef(0);
  const segmentsRef = useRef([]);
  const highlightsRef = useRef([]);
  const elapsedRef = useRef(0);
  const accumulatedMsRef = useRef(0);
  const activeStartWallMsRef = useRef(null);
  const lastCaptureAtRef = useRef(null);
  const pendingGapRef = useRef(null);
  const interruptionGapsRef = useRef([]);
  const sessionJoinedOnSocketRef = useRef(false);
  const needsAudioReattachRef = useRef(false);
  const statusRef = useRef(RECORDING_STATES.IDLE);
  const seenIdsRef = useRef(new Set());
  const isInitialConnectRef = useRef(true);
  const chunkSeqRef = useRef(0);
  const lastUploadedSeqRef = useRef(0);
  const flushPromiseRef = useRef(null);
  const sttRestartCountRef = useRef(0);
  const isRestartingSttRef = useRef(false);
  const latencySamplesRef = useRef([]);
  const hasCustomTranscriptLangRef = useRef(false);
  const recoveryCheckedForUserRef = useRef(null);
  const notesInFlightRef = useRef(false);
  const summaryInFlightRef = useRef(false);
  const stopRecordingRef = useRef(null);
  const isOnlineRef = useRef(
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );

  // Refs for latest metadata so socket reconnect and stop handlers never read stale closures
  const titleRef = useRef(title);
  const audioSourceRef = useRef(audioSource);
  const transcriptLanguageRef = useRef(transcriptLanguage);
  const outputLanguageRef = useRef(outputLanguage);
  const templateRef = useRef(template);
  const detectedLanguagesRef = useRef(detectedLanguages);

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

  const setNeedsAudioReattachSynced = (nextVal) => {
    const clean = Boolean(nextVal);
    needsAudioReattachRef.current = clean;
    setNeedsAudioReattach(clean);
  };

  const publishDebugSnapshot = useCallback((extra = {}) => {
    if (typeof window === 'undefined') return;
    window.__vinxaRecordingDebug = {
      meetingId: meetingIdRef.current,
      status: statusRef.current,
      elapsedSeconds: elapsedRef.current,
      recorderInstanceId: audioEngineRef.current?.recorderInstanceId || null,
      mediaRecorderState: audioEngineRef.current?.mediaRecorder?.state || 'none',
      chunkSeq: chunkSeqRef.current,
      lastUploadedSeq: lastUploadedSeqRef.current,
      needsAudioReattach: needsAudioReattachRef.current,
      interruptionGaps: [...interruptionGapsRef.current],
      pendingGap: pendingGapRef.current ? { ...pendingGapRef.current } : null,
      lastCaptureAt: lastCaptureAtRef.current,
      isOnline: isOnlineRef.current,
      updatedAt: Date.now(),
      ...extra,
    };
  }, []);

  const persistSessionSnapshot = useCallback(async (extra = {}) => {
    const mid = meetingIdRef.current;
    if (!mid) return;
    if (
      statusRef.current !== RECORDING_STATES.RECORDING &&
      statusRef.current !== RECORDING_STATES.PAUSED
    ) {
      return;
    }

    const liveElapsed =
      statusRef.current === RECORDING_STATES.RECORDING && activeStartWallMsRef.current !== null
        ? Math.max(
            elapsedRef.current,
            Math.floor((accumulatedMsRef.current + (Date.now() - activeStartWallMsRef.current)) / 1000)
          )
        : elapsedRef.current;

    const snapshot = {
      meetingId: mid,
      userId: user?.id || '',
      title: titleRef.current,
      audioSource: audioSourceRef.current,
      transcriptLanguage: transcriptLanguageRef.current,
      detectedLanguages: detectedLanguagesRef.current,
      outputLanguage: outputLanguageRef.current,
      template: templateRef.current,
      status: statusRef.current === RECORDING_STATES.PAUSED ? 'paused' : 'recording',
      elapsedSeconds: liveElapsed,
      lastChunkSeq: Math.max(chunkSeqRef.current, lastUploadedSeqRef.current),
      lastCaptureAt: lastCaptureAtRef.current,
      unloadedAt: extra.unloadedAt || null,
      segments: segmentsRef.current,
      highlights: highlightsRef.current,
      interruptionGaps: interruptionGapsRef.current,
      mimeType: audioEngineRef.current?.mimeType || '',
    };

    recoveryStore.save(snapshot);
    publishDebugSnapshot();
    if (!extra.syncOnly) {
      await audioBackupDb.saveSession(snapshot);
    }
  }, [user?.id, publishDebugSnapshot]);

  // Keep refs & IndexedDB session snapshot synchronized continuously
  useEffect(() => {
    segmentsRef.current = segments;
    highlightsRef.current = highlightsSaved;
    detectedLanguagesRef.current = detectedLanguages;
    persistSessionSnapshot();
  }, [
    segments,
    highlightsSaved,
    detectedLanguages,
    title,
    audioSource,
    transcriptLanguage,
    outputLanguage,
    template,
    status,
    persistSessionSnapshot,
  ]);

  // Flush queued audio chunks from IndexedDB in strict ascending sequence order
  const flushPendingChunks = useCallback(async (overrideMeetingId = null) => {
    const targetMeetingId = overrideMeetingId || meetingIdRef.current;
    if (!targetMeetingId || !isOnlineRef.current) return false;
    if (!localStorage.getItem('vinxa_token')) return false;

    if (flushPromiseRef.current) {
      return flushPromiseRef.current;
    }

    const work = (async () => {
      try {
        const pending = await audioBackupDb.getPendingChunks(targetMeetingId);
        if (pending.length === 0) {
          setSyncStats((s) => ({ ...s, pendingChunks: 0, uploading: false }));
          return true;
        }

        setSyncStats((s) => ({ ...s, pendingChunks: pending.length, uploading: true }));

        let idx = 0;
        while (idx < pending.length) {
          if (!isOnlineRef.current) break;

          // Build a bounded batch (max 8 chunks and <= 900 KB raw bytes)
          const batch = [];
          let batchBytes = 0;
          while (idx < pending.length && batch.length < 8) {
            const item = pending[idx];
            const size = item.byteLength || item.buffer?.byteLength || 0;
            if (batch.length > 0 && batchBytes + size > 900 * 1024) break;
            batch.push(item);
            batchBytes += size;
            idx += 1;
          }

          const payload = {
            chunks: batch.map((c) => ({
              seq: c.seq,
              audioBase64: arrayBufferToBase64(c.buffer),
              mimeType: c.mimeType || 'audio/webm',
              clientSentAt: c.clientSentAt,
            })),
          };

          try {
            const { data } = await api.post(
              `/meetings/${targetMeetingId}/audio-chunks`,
              payload
            );
            const confirmed = [
              ...(data?.persistedSeqs || []),
              ...(data?.deduplicatedSeqs || []),
            ];
            if (confirmed.length > 0) {
              await audioBackupDb.deleteConfirmedChunks(targetMeetingId, confirmed);
              const maxConfirmed = Math.max(...confirmed, lastUploadedSeqRef.current);
              lastUploadedSeqRef.current = maxConfirmed;
            }
            const remaining = await audioBackupDb.countPendingChunks(targetMeetingId);
            setSyncStats((s) => ({
              ...s,
              lastChunkSeq: Math.max(s.lastChunkSeq, data?.lastChunkSeq || lastUploadedSeqRef.current),
              lastUploadAt: data?.lastUploadAt || new Date().toISOString(),
              pendingChunks: remaining,
            }));
          } catch {
            for (const item of batch) {
              await audioBackupDb.markChunkRetry(targetMeetingId, item.seq);
            }
            const remaining = await audioBackupDb.countPendingChunks(targetMeetingId);
            setSyncStats((s) => ({ ...s, pendingChunks: remaining, uploading: false }));
            return false;
          }
        }

        const remaining = await audioBackupDb.countPendingChunks(targetMeetingId);
        setSyncStats((s) => ({ ...s, pendingChunks: remaining, uploading: false }));
        return remaining === 0;
      } finally {
        flushPromiseRef.current = null;
      }
    })();

    flushPromiseRef.current = work;
    return work;
  }, []);

  // Track browser online/offline transitions and periodically retry queued chunks
  useEffect(() => {
    const handleOnline = () => {
      isOnlineRef.current = true;
      setSyncStats((s) => ({ ...s, isOnline: true }));
      if (meetingIdRef.current) {
        flushPendingChunks(meetingIdRef.current);
      }
    };
    const handleOffline = () => {
      isOnlineRef.current = false;
      setSyncStats((s) => ({ ...s, isOnline: false, uploading: false }));
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    const retryTimer = setInterval(() => {
      if (meetingIdRef.current && isOnlineRef.current) {
        audioBackupDb.countPendingChunks(meetingIdRef.current).then((count) => {
          if (count > 0) flushPendingChunks(meetingIdRef.current);
        });
      }
    }, 8000);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearInterval(retryTimer);
    };
  }, [flushPendingChunks]);

  // Keep wall-clock accurate duration ticking and monitor silence across internal routes
  useEffect(() => {
    if (status !== RECORDING_STATES.RECORDING) {
      if (activeStartWallMsRef.current !== null) {
        accumulatedMsRef.current += Math.max(0, Date.now() - activeStartWallMsRef.current);
        activeStartWallMsRef.current = null;
      }
      silentMsRef.current = 0;
      if (status !== RECORDING_STATES.PAUSED) setAudioWarning('');
      return undefined;
    }

    if (activeStartWallMsRef.current === null) {
      activeStartWallMsRef.current = Date.now();
    }

    const timer = setInterval(() => {
      const totalMs =
        accumulatedMsRef.current +
        (activeStartWallMsRef.current ? Date.now() - activeStartWallMsRef.current : 0);
      const nextSeconds = Math.floor(totalMs / 1000);
      if (nextSeconds !== elapsedRef.current) {
        elapsedRef.current = nextSeconds;
        setElapsedSeconds(nextSeconds);
        if (nextSeconds % 3 === 0) {
          persistSessionSnapshot();
        } else {
          publishDebugSnapshot();
        }
      }

      const level = audioEngineRef.current?.getInputLevel?.();
      if (level) {
        if (level.peak <= 4) {
          silentMsRef.current += 500;
          if (silentMsRef.current >= 4000) {
            setAudioWarning(
              (cur) =>
                cur ||
                'Selected audio source appears silent (0% signal). Verify your microphone is unmuted or tab audio is playing.'
            );
          }
        } else {
          silentMsRef.current = 0;
          setAudioWarning((cur) => (cur?.includes('silent') ? '' : cur));
        }
      }
    }, 500);

    return () => clearInterval(timer);
  }, [status]);

  // Warn user before closing tab or refreshing ONLY while recording/paused is genuinely active
  // Never auto-stop, finalize, or delete on beforeunload, pagehide, or visibilitychange
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (
        statusRef.current === RECORDING_STATES.RECORDING ||
        statusRef.current === RECORDING_STATES.PAUSED
      ) {
        persistSessionSnapshot({ syncOnly: true, unloadedAt: Date.now() });
        e.preventDefault();
        e.returnValue = '';
      }
    };
    const handlePageHide = () => {
      if (
        statusRef.current === RECORDING_STATES.RECORDING ||
        statusRef.current === RECORDING_STATES.PAUSED
      ) {
        persistSessionSnapshot({ unloadedAt: Date.now() });
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [persistSessionSnapshot]);

  const cleanupSocket = () => {
    if (socketRef.current) {
      socketRef.current.removeAllListeners();
      socketRef.current.io?.off?.('reconnect_attempt');
      socketRef.current.io?.off?.('reconnect_failed');
      socketRef.current.disconnect();
      socketRef.current = null;
    }
  };

  // Cleanup ONLY when the entire authenticated workspace unmounts (logout)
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

  const resetCompletedSession = useCallback(() => {
    meetingIdRef.current = null;
    setActiveMeetingId(null);
    clientSessionIdRef.current = null;
    elapsedRef.current = 0;
    accumulatedMsRef.current = 0;
    activeStartWallMsRef.current = null;
    lastCaptureAtRef.current = null;
    pendingGapRef.current = null;
    interruptionGapsRef.current = [];
    sessionJoinedOnSocketRef.current = false;
    silentMsRef.current = 0;
    segmentsRef.current = [];
    highlightsRef.current = [];
    seenIdsRef.current = new Set();
    latencySamplesRef.current = [];
    chunkSeqRef.current = 0;
    lastUploadedSeqRef.current = 0;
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
    setInterruptionGaps([]);
    setLatencyStats(INITIAL_LATENCY);
    setSyncStats({
      ...INITIAL_SYNC_STATS,
      isOnline: isOnlineRef.current,
    });
    setSourceInfo({ micLabel: null, tabLabel: null, mimeType: '' });
    setAudioWarning('');
    setErrorBanner('');
    setErrorRecoverable(false);
    setRestoredSessionNotice('');
    setNeedsAudioReattachSynced(false);
    setNotesState(INITIAL_NOTES_STATE);
    setSummaryState(INITIAL_SUMMARY_STATE);
    setSttState({ status: 'idle', message: '' });
    setSocketState('disconnected');
    setStatusSynced(RECORDING_STATES.IDLE);
    publishDebugSnapshot({ needsAudioReattach: false });
  }, [user?.preferences?.defaultTranscriptLanguage, publishDebugSnapshot]);

  const setupSocket = useCallback(
    (token) => {
      cleanupSocket();
      isInitialConnectRef.current = true;
      sessionJoinedOnSocketRef.current = false;

      const socket = createRecordingSocket(token);
      socketRef.current = socket;

      socket.on('connect', () => {
        setSocketState('connected');
        const wasReconnect = !isInitialConnectRef.current;
        isInitialConnectRef.current = false;

        if (meetingIdRef.current) {
          flushPendingChunks(meetingIdRef.current);
        }

        const shouldJoinExisting =
          Boolean(meetingIdRef.current) &&
          (statusRef.current === RECORDING_STATES.RECORDING ||
            statusRef.current === RECORDING_STATES.PAUSED) &&
          (wasReconnect || !sessionJoinedOnSocketRef.current);

        if (shouldJoinExisting) {
          // Keep MediaRecorder capturing continuously into IndexedDB until start-session ACKs,
          // then restartRecorder(250) emits a fresh WebM header for live STT without dropping local audio.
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
              if (ack?.ok) {
                sessionJoinedOnSocketRef.current = true;
                lastUploadedSeqRef.current = Math.max(
                  lastUploadedSeqRef.current,
                  ack.lastChunkSeq || 0
                );
                if (statusRef.current === RECORDING_STATES.RECORDING) {
                  audioEngineRef.current?.restartRecorder(250);
                  publishDebugSnapshot();
                }
              }
            }
          );
        }
      });

      socket.on('disconnect', (reason) => {
        sessionJoinedOnSocketRef.current = false;
        setSocketState('disconnected');
        console.warn('[Socket] Disconnected (recording preserved locally):', reason);
        // Never finalize/stop recording when socket drops; keep MediaRecorder capturing to IndexedDB
      });

      socket.io.on('reconnect_attempt', () => {
        setSocketState('reconnecting');
      });

      socket.io.on('reconnect_failed', () => {
        setSocketState('error');
        setErrorRecoverable(true);
        setErrorBanner(
          'Streaming server unreachable. Audio is still buffering safely in IndexedDB and will sync when connectivity returns.'
        );
      });

      socket.on('connect_error', () => {
        if (
          statusRef.current === RECORDING_STATES.RECORDING ||
          statusRef.current === RECORDING_STATES.PAUSED
        ) {
          setSocketState('reconnecting');
        } else {
          setSocketState('disconnected');
        }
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
        } else if (nextStatus === 'error') {
          setErrorBanner(payload.message || 'Deepgram connection failed.');
        } else if (nextStatus === 'disconnected' && statusRef.current === RECORDING_STATES.RECORDING) {
          if (!isRestartingSttRef.current && sttRestartCountRef.current < 5 && socket.connected) {
            isRestartingSttRef.current = true;
            sttRestartCountRef.current += 1;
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
        appendFinalSegment(seg);
      });

      socket.on('session-error', (err) => {
        setErrorBanner(err?.message || 'Recording session error.');
      });

      return socket;
    },
    [flushPendingChunks]
  );

  const wireEngineCallbacks = useCallback(
    (engine) => {
      engine.startRecorder({
        timesliceMs: 250,
        onChunk: async (arrayBuffer) => {
          const mid = meetingIdRef.current;
          if (!mid) return;
          const canCapture =
            statusRef.current === RECORDING_STATES.RECORDING ||
            statusRef.current === RECORDING_STATES.STOPPING;
          if (!canCapture) return;

          const seq = ++chunkSeqRef.current;
          const sentAt = Date.now();
          const mimeType = engine.mimeType || 'audio/webm';
          lastCaptureAtRef.current = sentAt;

          if (pendingGapRef.current) {
            const pendingGap = pendingGapRef.current;
            pendingGapRef.current = null;
            const startedMs = new Date(pendingGap.startedAt).getTime();
            const gapRecord = {
              reason: pendingGap.reason || 'browser_reload_or_reopen',
              startedAt: pendingGap.startedAt,
              endedAt: new Date(sentAt).toISOString(),
              durationMs: Number.isFinite(startedMs) ? Math.max(0, sentAt - startedMs) : 0,
              seqBefore: pendingGap.seqBefore || 0,
              seqAfter: seq,
            };
            interruptionGapsRef.current = [...interruptionGapsRef.current, gapRecord];
            setInterruptionGaps(interruptionGapsRef.current);
            publishDebugSnapshot();
            if (isOnlineRef.current) {
              api.post(`/meetings/${mid}/gaps`, gapRecord).catch(() => {
                // Retained in interruptionGapsRef & flushed during finalization if needed
              });
            }
          } else {
            publishDebugSnapshot();
          }

          // Always persist locally in IndexedDB first (never localStorage)
          await audioBackupDb.putChunk({
            meetingId: mid,
            seq,
            arrayBuffer,
            mimeType,
            clientSentAt: sentAt,
          });
          const pendingNow = await audioBackupDb.countPendingChunks(mid);
          setSyncStats((s) => ({ ...s, pendingChunks: pendingNow }));

          const socket = socketRef.current;
          if (socket?.connected && isOnlineRef.current) {
            socket.emit(
              'audio-chunk',
              {
                meetingId: mid,
                seq,
                audio: arrayBuffer,
                mimeType,
                clientSentAt: sentAt,
              },
              async (ack) => {
                if (ack?.ok && ack?.persisted) {
                  await audioBackupDb.deleteConfirmedChunks(mid, [seq]);
                  lastUploadedSeqRef.current = Math.max(lastUploadedSeqRef.current, seq);
                  const remaining = await audioBackupDb.countPendingChunks(mid);
                  setSyncStats((s) => ({
                    ...s,
                    lastChunkSeq: Math.max(s.lastChunkSeq, seq),
                    lastUploadAt: ack.uploadedAt || new Date().toISOString(),
                    pendingChunks: remaining,
                  }));
                }
              }
            );
          }
        },
        onExternalStop: async (reason) => {
          const capturedAt = lastCaptureAtRef.current || Date.now();
          pendingGapRef.current = {
            reason: 'audio_source_interrupted',
            startedAt: new Date(capturedAt).toISOString(),
            seqBefore: Math.max(chunkSeqRef.current, lastUploadedSeqRef.current),
          };
          await audioEngineRef.current?.releaseAll();
          audioEngineRef.current = null;
          setAudioEngine(null);
          setNeedsAudioReattachSynced(true);
          setStatusSynced(RECORDING_STATES.PAUSED);
          setErrorRecoverable(true);
          setAudioWarning(reason);
          setRestoredSessionNotice(
            `${reason} Recording stays active safely. Click Continue Audio to reconnect audio or Stop Recording to finalize.`
          );
          socketRef.current?.emit('pause-session', { durationSeconds: elapsedRef.current });
          publishDebugSnapshot({ needsAudioReattach: true });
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
    },
    []
  );

  // Start a new recording OR attach live audio to an already-restored active meeting
  const startRecording = useCallback(
    async ({ attachToExisting = false } = {}) => {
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

        const existingId = attachToExisting ? meetingIdRef.current : null;
        if (!existingId) {
          meetingIdRef.current = null;
          setActiveMeetingId(null);
          elapsedRef.current = 0;
          accumulatedMsRef.current = 0;
          activeStartWallMsRef.current = null;
          setElapsedSeconds(0);
          setSegments([]);
          setDetectedLanguages([]);
          setInterimSegment(null);
          setHighlightsSaved([]);
          setNotesState(INITIAL_NOTES_STATE);
          setSummaryState(INITIAL_SUMMARY_STATE);
          latencySamplesRef.current = [];
          setLatencyStats(INITIAL_LATENCY);
          chunkSeqRef.current = 0;
          lastUploadedSeqRef.current = 0;
          lastCaptureAtRef.current = null;
          pendingGapRef.current = null;
          interruptionGapsRef.current = [];
          setInterruptionGaps([]);
          seenIdsRef.current = new Set();
        }

        const socket = setupSocket(token);

        let sessionAck = null;
        if (existingId && !isOnlineRef.current) {
          // Offline reattach for an existing meeting: record locally into IndexedDB and sync once online
          sessionJoinedOnSocketRef.current = false;
          setSocketState('reconnecting');
          setErrorRecoverable(true);
          setErrorBanner(
            'Recording offline — audio is capturing locally in IndexedDB and will sync automatically when the backend reconnects.'
          );
        } else {
          try {
            sessionAck = await new Promise((resolve, reject) => {
              const timeoutMs = existingId ? 4000 : 15000;
              const timeout = setTimeout(() => {
                socket.off('connect', handleConnect);
                socket.off('connect_error', handleConnErr);
                reject(new Error(t('record.errConnectTimeout')));
              }, timeoutMs);

              const handleConnect = () => {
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
                    mimeType: acquired.mimeType || '',
                  },
                  (ack) => {
                    clearTimeout(timeout);
                    socket.off('connect_error', handleConnErr);
                    if (!ack?.ok) {
                      reject(new Error(ack?.error || t('record.errInitFailed')));
                      return;
                    }
                    sessionJoinedOnSocketRef.current = true;
                    meetingIdRef.current = ack.meetingId;
                    setActiveMeetingId(ack.meetingId);
                    resolve(ack);
                  }
                );
              };

              const handleConnErr = (err) => {
                clearTimeout(timeout);
                socket.off('connect', handleConnect);
                reject(new Error(err?.message || t('record.errConnectFailed')));
              };

              socket.once('connect', handleConnect);
              socket.once('connect_error', handleConnErr);
            });
          } catch (connectErr) {
            if (!existingId) {
              throw connectErr;
            }
            // Existing meeting reattach: degrade cleanly to offline IndexedDB capture while socket retries
            sessionJoinedOnSocketRef.current = false;
            setSocketState('reconnecting');
            setErrorRecoverable(true);
            setErrorBanner(
              'Backend temporarily unreachable. Audio capture continues locally in IndexedDB and will sync automatically on reconnect.'
            );
          }
        }

        if (sessionAck?.sttError) {
          setErrorBanner(sessionAck.sttError);
        }

        chunkSeqRef.current = Math.max(chunkSeqRef.current, sessionAck?.lastChunkSeq || 0);
        lastUploadedSeqRef.current = Math.max(
          lastUploadedSeqRef.current,
          sessionAck?.lastChunkSeq || 0
        );
        activeStartWallMsRef.current = Date.now();
        setNeedsAudioReattachSynced(false);
        setRestoredSessionNotice('');
        setStatusSynced(RECORDING_STATES.RECORDING);

        wireEngineCallbacks(engine);
        publishDebugSnapshot({ needsAudioReattach: false });
        if (meetingIdRef.current && isOnlineRef.current) {
          flushPendingChunks(meetingIdRef.current);
        }
        isStartingRef.current = false;
      } catch (err) {
        isStartingRef.current = false;
        await audioEngineRef.current?.releaseAll();
        audioEngineRef.current = null;
        setAudioEngine(null);
        cleanupSocket();
        setSocketState('disconnected');
        if (meetingIdRef.current) {
          // Preserve active session even if stream acquisition failed cleanly
          setNeedsAudioReattachSynced(true);
          setStatusSynced(RECORDING_STATES.PAUSED);
          setErrorRecoverable(true);
          setErrorBanner(
            err.message || 'Could not reattach audio stream. Your meeting session is preserved.'
          );
          publishDebugSnapshot({ needsAudioReattach: true });
        } else {
          setStatusSynced(RECORDING_STATES.ERROR);
          setErrorRecoverable(Boolean(segmentsRef.current.length > 0));
          setErrorBanner(err.message || 'Could not start recording.');
        }
      }
    },
    [flushPendingChunks, navigate, setupSocket, t, wireEngineCallbacks]
  );

  // Automatic seamless meeting recovery on mount / page refresh / tab reopen
  useEffect(() => {
    if (!user?.id) return;
    if (recoveryCheckedForUserRef.current === user.id) return;
    if (statusRef.current !== RECORDING_STATES.IDLE || meetingIdRef.current) return;

    recoveryCheckedForUserRef.current = user.id;
    let cancelled = false;

    (async () => {
      try {
        const [idbSession, apiRes] = await Promise.all([
          audioBackupDb.getLatestActiveSession(user.id),
          api.get('/meetings/active').catch(() => ({ data: { meeting: null } })),
        ]);
        if (
          cancelled ||
          isStartingRef.current ||
          statusRef.current !== RECORDING_STATES.IDLE ||
          meetingIdRef.current
        ) {
          return;
        }

        const dbMeeting = apiRes?.data?.meeting || null;
        const localHint = recoveryStore.load();
        const candidateId = dbMeeting?._id || idbSession?.meetingId || localHint?.meetingId;
        if (!candidateId) return;

        // Ignore completed meetings already finalized earlier
        if (!dbMeeting && !idbSession) return;

        const mergedSegs = mergeClientSegments(
          dbMeeting?.transcript || [],
          idbSession?.segments || []
        );
        const mergedHighlights =
          (dbMeeting?.notes?.highlights?.length || 0) >= (idbSession?.highlights?.length || 0)
            ? dbMeeting?.notes?.highlights || []
            : idbSession?.highlights || [];

        const restoredSeconds = Math.max(
          Number(dbMeeting?.durationSeconds) || 0,
          Number(idbSession?.elapsedSeconds) || 0
        );
        const pendingList = await audioBackupDb.getPendingChunks(String(candidateId));
        const maxPendingSeq =
          pendingList.length > 0 ? Math.max(...pendingList.map((p) => p.seq)) : 0;
        const maxSeq = Math.max(
          dbMeeting?.audioPersistence?.lastChunkSeq || 0,
          idbSession?.lastChunkSeq || 0,
          maxPendingSeq
        );

        meetingIdRef.current = String(candidateId);
        setActiveMeetingId(String(candidateId));
        elapsedRef.current = restoredSeconds;
        accumulatedMsRef.current = restoredSeconds * 1000;
        activeStartWallMsRef.current = null;
        setElapsedSeconds(restoredSeconds);

        setTitle(dbMeeting?.title || idbSession?.title || 'Recovered Meeting');
        const restoredSource = dbMeeting?.audioSource || idbSession?.audioSource || 'microphone';
        setAudioSource(restoredSource);
        setTranscriptLanguage(
          dbMeeting?.transcriptLanguage || idbSession?.transcriptLanguage || 'auto',
          { custom: true }
        );
        setOutputLanguage(dbMeeting?.outputLanguage || idbSession?.outputLanguage || 'same');
        setTemplate(dbMeeting?.template || idbSession?.template || 'general');

        seenIdsRef.current = new Set(mergedSegs.map((s) => s.segmentId));
        setSegments(mergedSegs);
        setHighlightsSaved(mergedHighlights);
        setDetectedLanguages([
          ...new Set([
            ...(dbMeeting?.detectedLanguages || []),
            ...(idbSession?.detectedLanguages || []),
            ...mergedSegs.map((s) => String(s?.language || '').trim().toLowerCase()).filter(Boolean),
          ]),
        ]);

        if (dbMeeting?.notes?.summary) {
          setSummaryState((prev) => ({
            ...prev,
            text: dbMeeting.notes.summary,
            generatedAt: dbMeeting.notes.generatedAt || null,
            providerUsed: dbMeeting.notes.providerUsed || null,
            isLiveSnapshot: true,
          }));
        }
        if (
          (dbMeeting?.notes?.keyPoints?.length || 0) > 0 ||
          (dbMeeting?.notes?.decisions?.length || 0) > 0 ||
          (dbMeeting?.notes?.actionItems?.length || 0) > 0
        ) {
          setNotesState((prev) => ({
            ...prev,
            data: dbMeeting.notes,
            isLiveSnapshot: true,
          }));
        }

        chunkSeqRef.current = maxSeq;
        lastUploadedSeqRef.current = dbMeeting?.audioPersistence?.lastChunkSeq || 0;
        lastCaptureAtRef.current =
          idbSession?.lastCaptureAt ||
          localHint?.lastCaptureAt ||
          localHint?.unloadedAt ||
          (dbMeeting?.lastCaptureAt ? new Date(dbMeeting.lastCaptureAt).getTime() : null) ||
          (dbMeeting?.audioPersistence?.lastUploadAt
            ? new Date(dbMeeting.audioPersistence.lastUploadAt).getTime()
            : null);

        const existingGaps = Array.isArray(dbMeeting?.interruptionGaps)
          ? dbMeeting.interruptionGaps
          : Array.isArray(idbSession?.interruptionGaps)
            ? idbSession.interruptionGaps
            : [];
        interruptionGapsRef.current = existingGaps;
        setInterruptionGaps(existingGaps);

        const inferredGapStart =
          idbSession?.lastCaptureAt ||
          localHint?.lastCaptureAt ||
          localHint?.unloadedAt ||
          (dbMeeting?.connectionLostAt ? new Date(dbMeeting.connectionLostAt).getTime() : null) ||
          (dbMeeting?.lastCaptureAt ? new Date(dbMeeting.lastCaptureAt).getTime() : null) ||
          (dbMeeting?.audioPersistence?.lastUploadAt
            ? new Date(dbMeeting.audioPersistence.lastUploadAt).getTime()
            : Date.now());

        pendingGapRef.current = {
          reason:
            localHint?.unloadedAt || dbMeeting?.connectionLostAt
              ? 'browser_reload_or_reopen'
              : 'session_recovery',
          startedAt: new Date(inferredGapStart).toISOString(),
          seqBefore: maxSeq,
        };

        setSyncStats({
          lastChunkSeq: lastUploadedSeqRef.current,
          lastUploadAt: dbMeeting?.audioPersistence?.lastUploadAt || null,
          pendingChunks: pendingList.length,
          uploading: false,
          isOnline: isOnlineRef.current,
        });

        // Drain any unsaved offline chunks immediately
        if (pendingList.length > 0 && isOnlineRef.current) {
          flushPendingChunks(String(candidateId));
        }

        // Attempt seamless auto-reattach for microphone recordings when permission is already granted
        let canAutoReattach = false;
        if (restoredSource === 'microphone' && navigator.permissions?.query) {
          try {
            const perm = await navigator.permissions.query({ name: 'microphone' });
            canAutoReattach = perm?.state === 'granted';
          } catch {
            canAutoReattach = false;
          }
        }

        const wasRecording = (dbMeeting?.status || idbSession?.status) === 'recording';
        if (canAutoReattach && wasRecording) {
          setRestoredSessionNotice(
            'Active meeting restored after reload. A new microphone recorder was attached automatically under the same meeting.'
          );
          await startRecording({ attachToExisting: true });
        } else {
          setNeedsAudioReattachSynced(true);
          setStatusSynced(RECORDING_STATES.PAUSED);
          setRestoredSessionNotice(
            restoredSource === 'microphone'
              ? 'Active meeting restored automatically. Click Continue Audio to grant/resume live microphone capture or Stop Recording to finalize.'
              : 'Active tab-audio meeting restored automatically. Click Continue Audio to re-share your tab audio or Stop Recording to finalize.'
          );
          publishDebugSnapshot({ needsAudioReattach: true });
        }
      } catch (err) {
        console.warn('[Recovery] Unable to restore active session:', err?.message);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.id, flushPendingChunks, startRecording]);

  // Explicit Stop Recording ONLY — stops audio, stops timer, flushes chunks, saves transcript/bookmarks, NO AI API calls!
  const stopRecording = async () => {
    const activeId = meetingIdRef.current;
    if (
      statusRef.current !== RECORDING_STATES.RECORDING &&
      statusRef.current !== RECORDING_STATES.PAUSED
    ) {
      return;
    }

    setStatusSynced(RECORDING_STATES.STOPPING);
    setInterimSegment(null);

    if (activeStartWallMsRef.current !== null) {
      accumulatedMsRef.current += Math.max(0, Date.now() - activeStartWallMsRef.current);
      activeStartWallMsRef.current = null;
    }
    const finalSeconds = Math.max(
      elapsedRef.current,
      Math.floor(accumulatedMsRef.current / 1000)
    );
    elapsedRef.current = finalSeconds;
    setElapsedSeconds(finalSeconds);

    await audioEngineRef.current?.releaseAll();
    setAudioEngine(null);

    if (activeId) {
      await flushPendingChunks(activeId);
    }

    const finalGaps = [...interruptionGapsRef.current];
    if (pendingGapRef.current) {
      const stopIso = new Date().toISOString();
      const startMs = new Date(pendingGapRef.current.startedAt).getTime();
      finalGaps.push({
        reason: pendingGapRef.current.reason || 'unresumed_interruption',
        startedAt: pendingGapRef.current.startedAt,
        endedAt: stopIso,
        durationMs: Number.isFinite(startMs) ? Math.max(0, Date.now() - startMs) : 0,
        seqBefore: pendingGapRef.current.seqBefore || 0,
        seqAfter: null,
      });
    }

    const finalizePayload = {
      meetingId: activeId,
      title: titleRef.current,
      outputLanguage: outputLanguageRef.current,
      template: templateRef.current,
      durationSeconds: finalSeconds,
      recoveredTranscript: segmentsRef.current,
      pendingGaps: finalGaps,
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
    };

    try {
      const socket = socketRef.current;
      let finalized = false;

      if (socket && socket.connected && activeId) {
        finalized = await new Promise((resolve) => {
          const timer = setTimeout(() => resolve(false), 7000);
          socket.once('session-completed', () => {
            clearTimeout(timer);
            resolve(true);
          });
          socket.emit('stop-session', finalizePayload, (ack) => {
            if (!ack?.ok) {
              clearTimeout(timer);
              resolve(false);
            }
          });
        });
      }

      if (!finalized && activeId) {
        await api.post(`/meetings/${activeId}/finalize`, finalizePayload);
        finalized = true;
      }

      if (finalized && activeId) {
        await Promise.all([
          audioBackupDb.clearMeetingChunks(activeId),
          audioBackupDb.deleteSession(activeId),
        ]);
        recoveryStore.clear();
        cleanupSocket();
        resetCompletedSession();
        navigate(`/app/meetings/${activeId}`);
      } else {
        setErrorRecoverable(true);
        setErrorBanner(t('record.errLostOnStop'));
        setStatusSynced(RECORDING_STATES.ERROR);
      }
    } catch (err) {
      setErrorRecoverable(true);
      setErrorBanner(err.response?.data?.error || err.message || t('record.errFinalizeFailed'));
      setStatusSynced(RECORDING_STATES.ERROR);
    }
  };
  stopRecordingRef.current = stopRecording;

  // Independent Generate Meeting Notes (never stops/pauses recording or socket)
  const generateLiveNotes = async () => {
    const mid = meetingIdRef.current;
    if (!mid || notesInFlightRef.current) return null;

    notesInFlightRef.current = true;
    const isLive =
      statusRef.current === RECORDING_STATES.RECORDING ||
      statusRef.current === RECORDING_STATES.PAUSED;

    setNotesState((prev) => ({
      ...prev,
      loading: true,
      error: '',
      success: '',
    }));

    try {
      const { data } = await api.post(`/meetings/${mid}/notes/generate`, {
        transcriptSnapshot: segmentsRef.current,
        outputLanguage: outputLanguageRef.current,
        template: templateRef.current,
      });

      const snapshotSec = elapsedRef.current;
      setNotesState({
        loading: false,
        error: '',
        success: isLive
          ? `Meeting notes generated from live transcript snapshot up to ${formatDuration(snapshotSec)}. Subsequent discussion is not included until you regenerate.`
          : 'Meeting notes generated successfully.',
        data: data?.meeting?.notes || null,
        isLiveSnapshot: Boolean(data?.isLiveSnapshot ?? isLive),
        snapshotAtSeconds: snapshotSec,
      });
      return data?.meeting?.notes || null;
    } catch (err) {
      setNotesState((prev) => ({
        ...prev,
        loading: false,
        error: err.response?.data?.error || 'Failed to generate meeting notes.',
        success: '',
      }));
      return null;
    } finally {
      notesInFlightRef.current = false;
    }
  };

  // Independent Generate AI Summary (never stops/pauses recording & never overwrites full Notes)
  const generateLiveSummary = async () => {
    const mid = meetingIdRef.current;
    if (!mid || summaryInFlightRef.current) return null;

    summaryInFlightRef.current = true;
    const isLive =
      statusRef.current === RECORDING_STATES.RECORDING ||
      statusRef.current === RECORDING_STATES.PAUSED;

    setSummaryState((prev) => ({
      ...prev,
      loading: true,
      error: '',
      success: '',
    }));

    try {
      const { data } = await api.post(`/meetings/${mid}/summary/generate`, {
        transcriptSnapshot: segmentsRef.current,
        outputLanguage: outputLanguageRef.current,
      });

      const snapshotSec = elapsedRef.current;
      setSummaryState({
        loading: false,
        error: '',
        success: isLive
          ? `AI summary generated from transcript snapshot up to ${formatDuration(snapshotSec)}. Regenerate anytime to include new speech.`
          : 'AI summary generated successfully.',
        text: data?.summary || '',
        generatedAt: data?.generatedAt || new Date().toISOString(),
        providerUsed: data?.providerUsed || null,
        isLiveSnapshot: Boolean(data?.isLiveSnapshot ?? isLive),
        snapshotAtSeconds: snapshotSec,
      });
      return data?.summary || '';
    } catch (err) {
      setSummaryState((prev) => ({
        ...prev,
        loading: false,
        error: err.response?.data?.error || 'Failed to generate AI summary.',
        success: '',
      }));
      return null;
    } finally {
      summaryInFlightRef.current = false;
    }
  };

  const pauseRecording = () => {
    if (statusRef.current !== RECORDING_STATES.RECORDING) return;
    setStatusSynced(RECORDING_STATES.PAUSED);
    setInterimSegment(null);
    audioEngineRef.current?.pause();
    socketRef.current?.emit('pause-session', { durationSeconds: elapsedRef.current });
  };

  const resumeRecording = async () => {
    if (statusRef.current !== RECORDING_STATES.PAUSED) return;

    // If audio engine wasn't attached yet (e.g. after browser refresh), reattach capture to the SAME meetingId
    if (!audioEngineRef.current || needsAudioReattach) {
      await startRecording({ attachToExisting: true });
      return;
    }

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
        activeStartWallMsRef.current = Date.now();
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
            if (ack?.sttError) setErrorBanner(ack.sttError);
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

  const resetFromError = () => {
    setErrorBanner('');
    setSttState({ status: 'idle', message: '' });
    if (meetingIdRef.current) {
      setStatusSynced(RECORDING_STATES.PAUSED);
    } else {
      setStatusSynced(RECORDING_STATES.IDLE);
    }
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
        meetingId: activeMeetingId,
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
        syncStats,
        highlightsSaved,
        segments,
        interimSegment,
        errorBanner,
        errorRecoverable,
        audioWarning,
        audioEngine,
        restoredSessionNotice,
        needsAudioReattach,
        interruptionGaps,
        notesState,
        summaryState,
        isSessionActive: isRecordingActiveState(status),
        startRecording: () => startRecording({ attachToExisting: false }),
        continueRestoredAudio: () => startRecording({ attachToExisting: true }),
        pauseRecording,
        resumeRecording,
        stopRecording,
        generateLiveNotes,
        generateLiveSummary,
        flushPendingChunks,
        handleTranscriptLanguageChange,
        handleOutputLanguageChange,
        handleTitleBlur,
        saveHighlight,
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
