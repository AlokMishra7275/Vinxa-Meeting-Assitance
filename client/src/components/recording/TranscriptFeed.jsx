import { useEffect, useRef, useState } from 'react';
import { ArrowDownCircle, Pause, Play, MessageSquareText } from 'lucide-react';
import { getSpeakerColor } from '../../utils/formatters.js';

export function TranscriptFeed({
  segments = [],
  interimSegment = null,
  defaultAutoScroll = true,
  isRecording = false,
  noSpeechYet = false,
}) {
  const [autoScroll, setAutoScroll] = useState(defaultAutoScroll);
  const bottomRef = useRef(null);

  useEffect(() => {
    if (autoScroll && bottomRef.current) {
      bottomRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [segments.length, interimSegment?.text, autoScroll]);

  return (
    <div className="flex flex-col h-[460px] rounded-xl bg-[#0c111d] border border-white/[0.08] overflow-hidden">
      <div className="px-4 py-3 border-b border-white/[0.07] flex items-center justify-between bg-[#0e1422]">
        <div className="flex items-center gap-2">
          <MessageSquareText className="w-4 h-4 text-indigo-400" />
          <h3 className="text-sm font-medium text-white">Live Transcription</h3>
          <span className="text-xs text-slate-400 font-mono">({segments.length} segments)</span>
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
              Auto-scroll On
            </>
          ) : (
            <>
              <Play className="w-3 h-3" />
              Auto-scroll Paused
            </>
          )}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {segments.length === 0 && !interimSegment ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6">
            <div className="w-10 h-10 rounded-full bg-white/[0.04] border border-white/[0.07] flex items-center justify-center mb-3">
              <ArrowDownCircle className="w-5 h-5 text-slate-500" />
            </div>
            <p className="text-sm font-medium text-slate-300">
              {noSpeechYet
                ? 'No speech detected yet'
                : isRecording
                  ? 'Listening for speech...'
                  : 'Waiting for speech'}
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-sm">
              {noSpeechYet
                ? 'Audio stream is active, but no words have been recognized yet. Make sure your microphone or shared tab is unmuted and speak clearly.'
                : 'Start recording and speak into your microphone or shared browser tab. Speaker-labeled transcript entries will appear here in real time.'}
            </p>
          </div>
        ) : (
          <>
            {segments.map((seg) => {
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
                    {interimSegment.speaker} (listening...)
                  </span>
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
