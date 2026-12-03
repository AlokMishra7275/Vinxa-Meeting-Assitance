import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownCircle, Pause, Play, MessageSquareText } from 'lucide-react';
import { getSpeakerColor } from '../../utils/formatters.js';
import { formatLanguageDisplay } from '../../utils/languages.js';
import { useI18n } from '../../context/I18nContext.jsx';

const normalizeSegLang = (lang) => String(lang || '').trim().toLowerCase().split('-')[0];

export function TranscriptFeed({
  segments = [],
  interimSegment = null,
  defaultAutoScroll = true,
  isRecording = false,
  noSpeechYet = false,
}) {
  const { t } = useI18n();
  const [autoScroll, setAutoScroll] = useState(defaultAutoScroll);
  const [languageFilter, setLanguageFilter] = useState('all');
  const bottomRef = useRef(null);

  const detectedLanguageCodes = useMemo(() => {
    const seen = new Set();
    for (const seg of segments) {
      const code = normalizeSegLang(seg?.language);
      if (code) seen.add(code);
    }
    return Array.from(seen);
  }, [segments]);

  useEffect(() => {
    if (languageFilter !== 'all' && !detectedLanguageCodes.includes(languageFilter)) {
      setLanguageFilter('all');
    }
  }, [detectedLanguageCodes, languageFilter]);

  const visibleSegments = useMemo(() => {
    if (languageFilter === 'all') return segments;
    return segments.filter((seg) => normalizeSegLang(seg?.language) === languageFilter);
  }, [segments, languageFilter]);

  useEffect(() => {
    if (autoScroll && bottomRef.current) {
      bottomRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [segments.length, interimSegment?.text, autoScroll]);

  const filterOptions = useMemo(
    () => [
      { id: 'all', label: t('record.filterAll') },
      ...detectedLanguageCodes.map((code) => ({
        id: code,
        label: formatLanguageDisplay(code, code.toUpperCase()),
      })),
    ],
    [detectedLanguageCodes, t]
  );

  return (
    <div className="flex flex-col h-[460px] rounded-xl bg-[#0c111d] border border-white/[0.08] overflow-hidden">
      <div className="px-4 py-3 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2 bg-[#0e1422]">
        <div className="flex items-center gap-2">
          <MessageSquareText className="w-4 h-4 text-indigo-400" />
          <h3 className="text-sm font-medium text-white">{t('record.liveTranscription')}</h3>
          <span className="text-xs text-slate-400 font-mono">
            {t('record.segmentsCount', { count: segments.length })}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Language filter"
            className="inline-flex items-center rounded-lg bg-[#090d16] border border-white/[0.08] p-0.5"
          >
            {filterOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setLanguageFilter(opt.id)}
                className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                  languageFilter === opt.id
                    ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setAutoScroll((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
              autoScroll
                ? 'bg-indigo-500/15 text-indigo-200 border-indigo-500/30'
                : 'bg-white/[0.04] text-slate-400 border-white/[0.08] hover:text-white'
            }`}
          >
            {autoScroll ? (
              <>
                <Pause className="w-3 h-3" />
                {t('record.autoScrollOn')}
              </>
            ) : (
              <>
                <Play className="w-3 h-3" />
                {t('record.autoScrollPaused')}
              </>
            )}
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {segments.length === 0 && !interimSegment ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6">
            <div className="w-10 h-10 rounded-full bg-white/[0.04] border border-white/[0.07] flex items-center justify-center mb-3">
              <ArrowDownCircle className="w-5 h-5 text-slate-500" />
            </div>
            <p className="text-sm font-medium text-slate-300">
              {noSpeechYet
                ? t('record.noSpeechTitle')
                : isRecording
                  ? t('record.listeningTitle')
                  : t('record.waitingTitle')}
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-sm">
              {noSpeechYet ? t('record.noSpeechDesc') : t('record.waitingDesc')}
            </p>
          </div>
        ) : visibleSegments.length === 0 && !interimSegment ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6">
            <p className="text-sm text-slate-400">{t('record.noFilterMatches')}</p>
          </div>
        ) : (
          <>
            {visibleSegments.map((seg) => {
              const palette = getSpeakerColor(seg.speaker);
              return (
                <div
                  key={seg.segmentId}
                  className="p-3.5 rounded-lg bg-[#111827]/80 border border-white/[0.05] hover:border-white/[0.09] transition-colors"
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-medium border ${palette.bg} ${palette.text} ${palette.border}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${palette.dot}`} />
                        {seg.speaker}
                      </span>
                      <span className="font-mono text-xs text-slate-400">
                        {seg.timestampLabel}
                      </span>
                      {seg.language && (
                        <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/25 text-[10px] font-mono uppercase text-indigo-300">
                          {seg.language}
                        </span>
                      )}
                    </div>

                    {typeof seg.confidence === 'number' && (
                      <span className="text-[11px] font-mono text-slate-500">
                        {Math.round(seg.confidence * 100)}% conf
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-slate-200 leading-relaxed">{seg.text}</p>
                </div>
              );
            })}

            {interimSegment && (
              <div className="p-3.5 rounded-lg bg-indigo-500/[0.06] border border-dashed border-indigo-500/30">
                <div className="flex items-center gap-2 mb-1.5">
                  <span className="font-mono text-xs text-indigo-300/80">
                    [{interimSegment.timestampLabel}]
                  </span>
                  <span className="text-xs font-medium text-indigo-300">
                    {interimSegment.speaker} ({t('record.listeningTag')})
                  </span>
                  {interimSegment.language && (
                    <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 border border-indigo-500/30 text-[10px] font-mono uppercase text-indigo-200">
                      {interimSegment.language}
                    </span>
                  )}
                </div>
                <p className="text-sm text-indigo-100/80 italic leading-relaxed">
                  {interimSegment.text}
                </p>
              </div>
            )}
          </>
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
