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
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { createRecordingSocket } from '../services/socket.js';
import { VinxaAudioEngine, checkBrowserSupport } from '../services/audioEngine.js';
import { recoveryStore } from '../services/recoveryStore.js';
import { formatDuration } from '../utils/formatters.js';
import { StatusBadge } from '../components/ui/StatusBadge.jsx';
import { AudioSourceSelector } from '../components/recording/AudioSourceSelector.jsx';
import { WaveformVisualizer } from '../components/recording/WaveformVisualizer.jsx';
import { TranscriptFeed } from '../components/recording/TranscriptFeed.jsx';

export function RecordWorkspacePage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [title, setTitle] = useState('Team Sync Meeting');
  const [audioSource, setAudioSource] = useState(
    user?.preferences?.defaultAudioSource || 'microphone'
  );
  const [status, setStatus] = useState('idle'); // idle | connecting | recording | paused | processing
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [socketState, setSocketState] = useState('disconnected'); // disconnected | connected | reconnecting
  const [sttState, setSttState] = useState({ status: 'idle', message: '' });
  const [sourceInfo, setSourceInfo] = useState({ micLabel: null, tabLabel: null });
  const [segments, setSegments] = useState([]);
  const [interimSegment, setInterimSegment] = useState(null);
  const [errorBanner, setErrorBanner] = useState('');
  const [recoveryCandidate, setRecoveryCandidate] = useState(() => recoveryStore.load());

  const audioEngineRef = useRef(null);
  const socketRef = useRef(null);
  const meetingIdRef = useRef(null);
  const segmentsRef = useRef([]);
  const elapsedRef = useRef(0);
  const statusRef = useRef('idle');
  const seenIdsRef = useRef(new Set());

  const browserSupport = checkBrowserSupport();

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    segmentsRef.current = segments;
    if (meetingIdRef.current && (status === 'recording' || status === 'paused')) {
      recoveryStore.save({
        meetingId: meetingIdRef.current,
        title,
        audioSource,
        elapsedSeconds: elapsedRef.current,
        segments,
      });
    }
  }, [segments, title, audioSource, status]);

  // Real elapsed timer that ticks only while status === 'recording'
  useEffect(() => {
    if (status !== 'recording') return undefined;
    const timer = setInterval(() => {
      elapsedRef.current += 1;
      setElapsedSeconds(elapsedRef.current);
    }, 1000);
    return () => clearInterval(timer);
  }, [status]);

  // Warn user before accidentally closing tab while recording is active
  useEffect(() => {
    const handleBeforeUnload = (e) => {
      if (statusRef.current === 'recording' || statusRef.current === 'paused') {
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
      socketRef.current?.disconnect();
    };
  }, []);

  const appendFinalSegment = (seg) => {
    if (!seg?.segmentId || seenIdsRef.current.has(seg.segmentId)) return;
    seenIdsRef.current.add(seg.segmentId);
    setInterimSegment(null);
    setSegments((prev) => [...prev, seg]);
  };

  const setupSocket = (token, { isRecovery = false, existingMeetingId = null } = {}) => {
    if (socketRef.current) {
      socketRef.current.disconnect();
    }

    const socket = createRecordingSocket(token);
    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketState('connected');

      // If reconnecting mid-recording, re-attach session and restart MediaRecorder for fresh WebM header
      if (meetingIdRef.current && (statusRef.current === 'recording' || statusRef.current === 'paused')) {
        socket.emit('start-session', {
          meetingId: meetingIdRef.current,
          title,
          audioSource,
          timeOffsetSeconds: elapsedRef.current,
        });
        if (statusRef.current === 'recording') {
          audioEngineRef.current?.restartRecorder(250);
        }
      } else if (isRecovery && existingMeetingId) {
        socket.emit('start-session', {
          meetingId: existingMeetingId,
          title,
          audioSource,
          timeOffsetSeconds: elapsedRef.current,
        });
      }
    });

    socket.on('disconnect', () => {
      setSocketState('disconnected');
    });

    socket.io.on('reconnect_attempt', () => {
      setSocketState('reconnecting');
    });

    socket.on('stt-status', (payload) => {
      setSttState({
        status: payload.status || 'unknown',
        message: payload.message || '',
      });
    });

    socket.on('transcript-partial', (seg) => {
      console.log('[Vinxa] Partial transcript:', seg?.text?.slice(0, 80));
      setInterimSegment(seg);
    });

    socket.on('transcript-final', (seg) => {
      console.log('[Vinxa] Final transcript:', seg?.speaker, '—', seg?.text?.slice(0, 80));
      appendFinalSegment(seg);
    });

    socket.on('session-error', (err) => {
      setErrorBanner(err?.message || 'Recording session error.');
    });

    socket.on('session-completed', ({ meetingId }) => {
      recoveryStore.clear();
      socket.disconnect();
      navigate(`/app/meetings/${meetingId}`);
    });

    return socket;
  };

  const handleStartRecording = async (resumeFromRecovery = false) => {
    setErrorBanner('');

    if (!browserSupport.supported) {
      setErrorBanner(
        'Audio recording APIs are unavailable in this browser. Please open Vinxa in desktop Google Chrome or Microsoft Edge.'
      );
      return;
    }

    const token = localStorage.getItem('vinxa_token');
    if (!token) {
      navigate('/auth?mode=login');
      return;
    }

    setStatus('connecting');

    try {
      const engine = new VinxaAudioEngine();
      audioEngineRef.current = engine;

      const acquired = await engine.acquireStreams(audioSource);
      setSourceInfo({ micLabel: acquired.micLabel, tabLabel: acquired.tabLabel });

      if (!resumeFromRecovery) {
        meetingIdRef.current = null;
        elapsedRef.current = 0;
        setElapsedSeconds(0);
        setSegments([]);
        setInterimSegment(null);
        seenIdsRef.current = new Set();
      } else if (recoveryCandidate) {
        meetingIdRef.current = recoveryCandidate.meetingId;
        elapsedRef.current = recoveryCandidate.elapsedSeconds || 0;
        setElapsedSeconds(elapsedRef.current);
        setTitle(recoveryCandidate.title || title);
        const restored = recoveryCandidate.segments || [];
        seenIdsRef.current = new Set(restored.map((s) => s.segmentId));
        setSegments(restored);
      }

      const socket = setupSocket(token);

      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error('Timed out connecting to Vinxa streaming server.'));
        }, 10000);

        socket.once('connect', () => {
          socket.emit(
            'start-session',
            {
              meetingId: meetingIdRef.current,
              title,
              audioSource,
              timeOffsetSeconds: elapsedRef.current,
            },
            (ack) => {
              clearTimeout(timeout);
              if (!ack?.ok) {
                reject(new Error(ack?.error || 'Failed to initialize recording session.'));
                return;
              }
              meetingIdRef.current = ack.meetingId;
              resolve(ack);
            }
          );
        });

        socket.once('connect_error', (err) => {
          clearTimeout(timeout);
          reject(new Error(err?.message || 'Unable to connect to real-time transcription server.'));
        });
      });

      // Set statusRef synchronously before starting MediaRecorder so the initial WebM header chunk is never dropped
      statusRef.current = 'recording';
      setRecoveryCandidate(null);
      setStatus('recording');

      engine.startRecorder({
        timesliceMs: 250,
        onChunk: (arrayBuffer) => {
          if (socketRef.current?.connected && statusRef.current === 'recording') {
            socketRef.current.emit('audio-chunk', arrayBuffer);
          }
        },
        onExternalStop: (reason) => {
          setErrorBanner(`${reason} Finishing and saving your recording...`);
          handleStopRecording();
        },
        onError: (msg) => {
          setErrorBanner(msg);
        },
      });
    } catch (err) {
      audioEngineRef.current?.releaseAll();
      socketRef.current?.disconnect();
      statusRef.current = 'idle';
      setStatus('idle');
      setErrorBanner(err.message || 'Could not start recording.');
    }
  };

  const handlePauseRecording = () => {
    if (status !== 'recording' || statusRef.current === 'stopping') return;
    statusRef.current = 'paused';
    audioEngineRef.current?.pause();
    socketRef.current?.emit('pause-session', { durationSeconds: elapsedRef.current });
    setStatus('paused');
  };

  const handleResumeRecording = () => {
    if (status !== 'paused') return;
    statusRef.current = 'recording';
    socketRef.current?.emit('resume-session', { timeOffsetSeconds: elapsedRef.current });
    audioEngineRef.current?.resume(250);
    setStatus('recording');
  };

  const handleStopRecording = async () => {
    if (statusRef.current !== 'recording' && statusRef.current !== 'paused') return;
    statusRef.current = 'stopping';
    setStatus('processing');
    setInterimSegment(null);

    // Await async flush so the final audio chunk reaches the backend before stop-session
    await audioEngineRef.current?.releaseAll();

    const socket = socketRef.current;
    if (socket && socket.connected) {
      socket.emit(
        'stop-session',
        {
          meetingId: meetingIdRef.current,
          title,
          durationSeconds: elapsedRef.current,
          recoveredTranscript: segmentsRef.current,
        },
        (ack) => {
          if (!ack?.ok) {
            setErrorBanner(ack?.error || 'Failed to finalize meeting notes.');
            setStatus('idle');
          }
        }
      );
    } else if (meetingIdRef.current) {
      setErrorBanner(
        'Connection lost while stopping. Your transcript has been preserved locally for recovery.'
      );
      setStatus('idle');
    } else {
      setStatus('idle');
    }
  };

  const handleTitleBlur = () => {
    if (socketRef.current?.connected && (status === 'recording' || status === 'paused')) {
      socketRef.current.emit('update-title', { title });
    }
  };

  const isSessionActive = status === 'recording' || status === 'paused' || status === 'connecting';

  return (
    <div className="space-y-6">
      {/* Recovery Banner if previous interrupted session exists */}
      {recoveryCandidate && status === 'idle' && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <RotateCcw className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium text-amber-200">
                Unfinished session found: &ldquo;{recoveryCandidate.title}&rdquo;
              </p>
              <p className="text-xs text-amber-300/80 mt-0.5">
                {recoveryCandidate.segments?.length || 0} transcript segments preserved locally (
                {formatDuration(recoveryCandidate.elapsedSeconds)}).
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
              Discard
            </button>
            <button
              type="button"
              onClick={() => handleStartRecording(true)}
              className="px-3.5 py-1.5 rounded-lg text-xs font-medium bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors"
            >
              Resume &amp; Recover
            </button>
          </div>
        </div>
      )}

      {/* Active Recording Warning */}
      {(status === 'recording' || status === 'paused') && (
        <div className="px-4 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs sm:text-sm text-rose-200">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-rec-dot shrink-0" />
            <span>
              <strong>Recording is active.</strong> Audio from{' '}
              {audioSource === 'combined'
                ? 'your microphone and browser tab'
                : audioSource === 'tab'
                  ? 'the shared browser tab'
                  : 'your microphone'}{' '}
              is being captured. You can pause or stop at any time.
            </span>
          </div>
        </div>
      )}

      {errorBanner && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-3 text-sm text-rose-200">
          <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          <div className="flex-1">{errorBanner}</div>
        </div>
      )}

      {sttState.status === 'unconfigured' && (
        <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2.5 text-xs text-amber-200">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>{sttState.message}</span>
        </div>
      )}

      {/* Top Recording Header & Controls */}
      <div className="p-5 sm:p-6 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex-1 min-w-0">
            <label htmlFor="meeting-title" className="block text-xs font-medium text-slate-400 mb-1.5">
              Meeting Title
            </label>
            <input
              id="meeting-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={handleTitleBlur}
              disabled={status === 'processing'}
              placeholder="e.g. Product Architecture Review"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-white placeholder-slate-500 text-base font-medium focus:outline-none focus:border-indigo-500/60"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3 lg:pt-5">
            <div className="px-3.5 py-2 rounded-lg bg-[#090d16] border border-white/[0.08] flex items-center gap-2.5">
              <StatusBadge status={status === 'idle' ? 'completed' : status} />
              <span className="font-mono text-lg font-semibold text-white tracking-tight">
                {formatDuration(elapsedSeconds)}
              </span>
            </div>

            {status === 'idle' && (
              <button
                type="button"
                onClick={() => handleStartRecording(false)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors shadow-sm shadow-indigo-500/25 cursor-pointer"
              >
                <Mic className="w-4 h-4" />
                Start Recording
              </button>
            )}

            {status === 'connecting' && (
              <button
                type="button"
                disabled
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-indigo-600/70 text-white text-sm font-medium cursor-wait"
              >
                <Loader2 className="w-4 h-4 animate-spin" />
                Connecting...
              </button>
            )}

            {status === 'recording' && (
              <>
                <button
                  type="button"
                  onClick={handlePauseRecording}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/30 text-sm font-medium transition-colors cursor-pointer"
                >
                  <Pause className="w-4 h-4" />
                  Pause
                </button>
                <button
                  type="button"
                  onClick={handleStopRecording}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  <Square className="w-4 h-4 fill-current" />
                  Stop &amp; Generate Notes
                </button>
              </>
            )}

            {status === 'paused' && (
              <>
                <button
                  type="button"
                  onClick={handleResumeRecording}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  Resume
                </button>
                <button
                  type="button"
                  onClick={handleStopRecording}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  <Square className="w-4 h-4 fill-current" />
                  Stop &amp; Generate Notes
                </button>
              </>
            )}

            {status === 'processing' && (
              <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-500/15 text-indigo-200 border border-indigo-500/30 text-sm font-medium">
                <Loader2 className="w-4 h-4 animate-spin" />
                Generating AI Meeting Notes...
              </div>
            )}
          </div>
        </div>

        {/* Audio source selection (locked once recording begins) */}
        <AudioSourceSelector
          value={audioSource}
          onChange={setAudioSource}
          disabled={isSessionActive || status === 'processing'}
        />

        {/* Real-time Audio Waveform + Connection Telemetry */}
        <div className="space-y-2.5">
          <WaveformVisualizer
            audioEngine={audioEngineRef.current}
            isRecording={status === 'recording'}
            isPaused={status === 'paused'}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <div className="flex flex-wrap items-center gap-4">
              <span>
                Source:{' '}
                <strong className="text-slate-200 capitalize">
                  {audioSource === 'combined' ? 'Mic + Browser Tab' : audioSource}
                </strong>
                {sourceInfo.micLabel && ` (${sourceInfo.micLabel})`}
              </span>
              {sourceInfo.tabLabel && (
                <span>
                  Tab: <strong className="text-slate-200">{sourceInfo.tabLabel}</strong>
                </span>
              )}
            </div>

            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                {socketState === 'connected' ? (
                  <>
                    <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-300">Stream connected</span>
                  </>
                ) : socketState === 'reconnecting' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin" />
                    <span className="text-amber-300">Reconnecting...</span>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3.5 h-3.5 text-slate-500" />
                    <span>Standby</span>
                  </>
                )}
              </span>

              {sttState.status && sttState.status !== 'idle' && (
                <span className="text-slate-400">
                  STT: <strong className="text-slate-200 capitalize">{sttState.status}</strong>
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
      />
    </div>
  );
}
