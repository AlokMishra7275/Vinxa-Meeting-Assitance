import { useEffect, useState } from 'react';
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
  Languages,
  Info,
  BookmarkPlus,
  Activity,
  Volume2,
  LayoutTemplate,
  FileText,
  Sparkles,
  CloudUpload,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useI18n } from '../context/I18nContext.jsx';
import { useRecording } from '../context/RecordingContext.jsx';
import { checkBrowserSupport } from '../services/audioEngine.js';
import { RECORDING_STATES } from '../services/recordingStateMachine.js';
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
  const {
    meetingId,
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
    notesState,
    summaryState,
    isSessionActive,
    startRecording,
    continueRestoredAudio,
    pauseRecording,
    resumeRecording,
    stopRecording,
    generateLiveNotes,
    generateLiveSummary,
    handleTranscriptLanguageChange,
    handleOutputLanguageChange,
    handleTitleBlur,
    saveHighlight,
    resetFromError,
  } = useRecording();

  const [audioLevel, setAudioLevel] = useState({ peak: 0, average: 0 });
  const [highlightOpen, setHighlightOpen] = useState(false);
  const [highlightNote, setHighlightNote] = useState('');
  const [highlightCategory, setHighlightCategory] = useState('key_point');
  const [savingHighlight, setSavingHighlight] = useState(false);

  const browserSupport = checkBrowserSupport();

  // Poll live input level bar only while this workspace view is mounted and actively recording
  useEffect(() => {
    if (status !== RECORDING_STATES.RECORDING || !audioEngine) {
      setAudioLevel({ peak: 0, average: 0 });
      return undefined;
    }
    const meterTimer = setInterval(() => {
      const level = audioEngine.getInputLevel?.();
      if (level) {
        setAudioLevel(level);
      }
    }, 120);
    return () => clearInterval(meterTimer);
  }, [status, audioEngine]);

  const handleSaveHighlight = async (e) => {
    e?.preventDefault();
    setSavingHighlight(true);
    try {
      const ok = await saveHighlight({ note: highlightNote, category: highlightCategory });
      if (ok) {
        setHighlightNote('');
        setHighlightOpen(false);
      }
    } finally {
      setSavingHighlight(false);
    }
  };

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
      {/* Automatic Seamless Recovery Notice (never discards or stops active meeting) */}
      {restoredSessionNotice && (
        <div
          data-testid="restored-session-notice"
          className="p-4 rounded-xl bg-indigo-500/10 border border-indigo-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <Info className="w-5 h-5 text-indigo-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium text-indigo-100">{restoredSessionNotice}</p>
              <p className="text-xs text-indigo-300/80 mt-0.5">
                Session ID: <span className="font-mono">{meetingId}</span> · {segments.length}{' '}
                segments preserved · Duration {formatDuration(elapsedSeconds)}
              </p>
            </div>
          </div>
          {needsAudioReattach && (
            <button
              type="button"
              onClick={continueRestoredAudio}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Continue Audio
            </button>
          )}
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
              onClick={resetFromError}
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
                onClick={startRecording}
                data-testid="start-recording-btn"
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
                  onClick={pauseRecording}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/30 text-sm font-medium transition-colors cursor-pointer"
                >
                  <Pause className="w-4 h-4" />
                  {t('record.pause')}
                </button>
                <button
                  type="button"
                  onClick={stopRecording}
                  data-testid="stop-recording-btn"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors cursor-pointer shadow-sm shadow-rose-500/25"
                >
                  <Square className="w-4 h-4 fill-current" />
                  {t('record.stopRecording')}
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
                  onClick={resumeRecording}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  {needsAudioReattach ? 'Continue Audio' : t('record.resume')}
                </button>
                <button
                  type="button"
                  onClick={stopRecording}
                  data-testid="stop-recording-btn"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-sm font-medium transition-colors cursor-pointer shadow-sm shadow-rose-500/25"
                >
                  <Square className="w-4 h-4 fill-current" />
                  {t('record.stopRecording')}
                </button>
              </>
            )}

            {meetingId && (status === RECORDING_STATES.RECORDING || status === RECORDING_STATES.PAUSED) && (
              <>
                <button
                  type="button"
                  disabled={notesState.loading}
                  onClick={generateLiveNotes}
                  data-testid="generate-notes-btn"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#151e32] hover:bg-[#1b2740] text-slate-100 border border-white/[0.14] text-sm font-medium transition-colors cursor-pointer disabled:opacity-60"
                >
                  {notesState.loading ? (
                    <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                  ) : (
                    <FileText className="w-4 h-4 text-indigo-400" />
                  )}
                  {notesState.loading
                    ? 'Generating Notes...'
                    : notesState.data
                      ? 'Regenerate Meeting Notes'
                      : t('record.generateMeetingNotes')}
                </button>
                <button
                  type="button"
                  disabled={summaryState.loading}
                  onClick={generateLiveSummary}
                  data-testid="generate-summary-btn"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 border border-indigo-500/30 text-sm font-medium transition-colors cursor-pointer disabled:opacity-60"
                >
                  {summaryState.loading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  {summaryState.loading
                    ? 'Summarizing...'
                    : summaryState.text
                      ? 'Regenerate AI Summary'
                      : t('record.generateAiSummary')}
                </button>
              </>
            )}

            {status === RECORDING_STATES.STOPPING && (
              <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-rose-500/15 text-rose-200 border border-rose-500/30 text-sm font-medium">
                <Loader2 className="w-4 h-4 animate-spin" />
                {t('record.finalizingAudio')}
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
              <span
                data-testid="language-mode-badge"
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-medium border ${
                  selectedTxLangMeta?.recordingMode === 'auto'
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-200'
                    : 'bg-indigo-500/15 border-indigo-500/25 text-indigo-200'
                }`}
              >
                {selectedTxLangMeta?.recordingMode === 'auto' && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full bg-emerald-400 ${
                      status === RECORDING_STATES.RECORDING ? 'animate-pulse' : ''
                    }`}
                  />
                )}
                {selectedTxLangMeta?.recordingMode === 'mixed'
                  ? t('record.modeMixed')
                  : selectedTxLangMeta?.recordingMode === 'auto'
                    ? 'Auto-Detect Active'
                    : `${t('record.modeSingle')}: ${selectedTxLangMeta.label}`}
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
            audioEngine={audioEngine}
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
                <strong className="text-indigo-300" data-testid="active-language-display">
                  {selectedTxLangMeta.label}
                </strong>
                {transcriptLanguage === 'auto' && (
                  <span className="ml-1.5 text-[11px] text-emerald-300">
                    (Auto-Detect{detectedLanguages.length > 0 ? `: ${detectedLanguages.map((c) => c.toUpperCase()).join(', ')}` : ''})
                  </span>
                )}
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

            <div className="flex items-center gap-3 flex-wrap">
              {(meetingId || syncStats.lastChunkSeq > 0 || syncStats.pendingChunks > 0) && (
                <span
                  data-testid="audio-sync-status"
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-mono text-[11px] border ${
                    !syncStats.isOnline || syncStats.pendingChunks > 0
                      ? 'bg-amber-500/15 text-amber-200 border-amber-500/30'
                      : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                  }`}
                >
                  <CloudUpload className="w-3 h-3" />
                  {!syncStats.isOnline
                    ? `Offline · Buffering locally (${syncStats.pendingChunks} queued)`
                    : syncStats.pendingChunks > 0
                      ? `Syncing ${syncStats.pendingChunks} chunk(s)...`
                      : `Audio synced (#${syncStats.lastChunkSeq})`}
                </span>
              )}

              <span className="inline-flex items-center gap-1.5">
                {!syncStats.isOnline ? (
                  <>
                    <WifiOff className="w-3.5 h-3.5 text-amber-400" />
                    <span className="text-amber-300">Offline (Buffered in IndexedDB)</span>
                  </>
                ) : socketState === 'connected' ? (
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

      {/* Independent AI Summary & Meeting Notes Live Snapshot Panels */}
      {(summaryState.loading || summaryState.text || summaryState.error || summaryState.success) && (
        <div
          data-testid="live-summary-panel"
          className="p-5 rounded-2xl bg-[#0e1422] border border-indigo-500/25 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Sparkles className="w-4 h-4 text-indigo-400" />
              AI Summary
              {summaryState.isLiveSnapshot && (
                <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/25 text-[10px] font-medium text-amber-200">
                  Live Snapshot
                  {typeof summaryState.snapshotAtSeconds === 'number'
                    ? ` @ ${formatDuration(summaryState.snapshotAtSeconds)}`
                    : ''}
                </span>
              )}
            </div>
            <button
              type="button"
              disabled={summaryState.loading || !meetingId}
              onClick={generateLiveSummary}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs text-slate-200 cursor-pointer disabled:opacity-50"
            >
              {summaryState.loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              Regenerate Summary
            </button>
          </div>
          {summaryState.error && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
              {summaryState.error}
            </div>
          )}
          {summaryState.success && (
            <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{summaryState.success}</span>
            </div>
          )}
          {summaryState.text && (
            <p className="text-sm text-slate-200 leading-relaxed">{summaryState.text}</p>
          )}
        </div>
      )}

      {(notesState.loading || notesState.data || notesState.error || notesState.success) && (
        <div
          data-testid="live-notes-panel"
          className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <FileText className="w-4 h-4 text-indigo-400" />
              Meeting Notes
              {notesState.isLiveSnapshot && (
                <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/25 text-[10px] font-medium text-amber-200">
                  Live Snapshot
                  {typeof notesState.snapshotAtSeconds === 'number'
                    ? ` @ ${formatDuration(notesState.snapshotAtSeconds)}`
                    : ''}
                </span>
              )}
            </div>
            <button
              type="button"
              disabled={notesState.loading || !meetingId}
              onClick={generateLiveNotes}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs text-slate-200 cursor-pointer disabled:opacity-50"
            >
              {notesState.loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              Regenerate Notes
            </button>
          </div>
          {notesState.error && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
              {notesState.error}
            </div>
          )}
          {notesState.success && (
            <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{notesState.success}</span>
            </div>
          )}
          {notesState.data && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-300">
              <div className="space-y-1.5">
                <p className="font-semibold text-white uppercase tracking-wider text-[11px]">
                  Key Points ({notesState.data.keyPoints?.length || 0})
                </p>
                {notesState.data.keyPoints?.length ? (
                  <ul className="list-disc pl-4 space-y-1">
                    {notesState.data.keyPoints.map((kp, i) => (
                      <li key={i}>{kp}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-slate-500">None extracted yet.</p>
                )}
              </div>
              <div className="space-y-1.5">
                <p className="font-semibold text-white uppercase tracking-wider text-[11px]">
                  Action Items ({notesState.data.actionItems?.length || 0})
                </p>
                {notesState.data.actionItems?.length ? (
                  <ul className="space-y-1">
                    {notesState.data.actionItems.map((ai, i) => (
                      <li key={i} className="p-2 rounded bg-[#090d16] border border-white/[0.06]">
                        <span className="text-white font-medium">{ai.task}</span>
                        <span className="block text-slate-400 text-[11px]">
                          Owner: {ai.assignee || 'Unassigned'} · Due: {ai.deadline || 'Unspecified'}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-slate-500">No action items identified yet.</p>
                )}
              </div>
            </div>
          )}
        </div>
      )}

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
