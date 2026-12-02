import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, ArrowUpRight } from 'lucide-react';
import { api } from '../services/api.js';
import { useI18n } from '../context/I18nContext.jsx';
import { formatMeetingDate, getSpeakerColor } from '../utils/formatters.js';

const CATEGORY_BADGES = {
  decision: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  action: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  commitment: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  key_point: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  discussion: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  risk: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  blocker: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  question: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
};

export function HighlightsPage() {
  const { t } = useI18n();
  const [highlights, setHighlights] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      try {
        const { data } = await api.get('/meetings/highlights');
        setHighlights(data.highlights || []);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">{t('highlights.title')}</h1>
        <p className="text-sm text-slate-400 mt-1">{t('highlights.subtitle')}</p>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-32 rounded-2xl bg-[#0e1422] animate-pulse" />
          ))}
        </div>
      ) : highlights.length === 0 ? (
        <div className="p-10 rounded-2xl bg-[#0e1422] border border-dashed border-white/[0.1] text-center space-y-2">
          <Sparkles className="w-7 h-7 text-indigo-400 mx-auto" />
          <p className="text-sm font-medium text-white">{t('highlights.emptyTitle')}</p>
          <p className="text-xs text-slate-400">{t('highlights.emptyDesc')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {highlights.map((h, idx) => {
            const speakerColor = getSpeakerColor(h.speaker);
            const catClass = CATEGORY_BADGES[h.category] || CATEGORY_BADGES.key_point;
            return (
              <div
                key={h._id || idx}
                className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-medium border capitalize ${catClass}`}
                      >
                        {(h.category || 'key_point').replace('_', ' ')}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-medium border ${
                          h.isManual
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            : 'bg-white/[0.04] text-slate-400 border-white/[0.08]'
                        }`}
                      >
                        {h.isManual ? 'Manual Bookmark' : 'AI Highlight'}
                      </span>
                    </div>
                    <span className="font-mono text-xs text-slate-500">[{h.timestampLabel}]</span>
                  </div>

                  <p className="text-sm text-slate-200 leading-relaxed">&ldquo;{h.text}&rdquo;</p>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-white/[0.06] text-xs">
                  <span className={`font-medium ${speakerColor.text}`}>{h.speaker}</span>
                  <Link
                    to={`/app/meetings/${h.meetingId}?ts=${encodeURIComponent(h.timestampLabel || '')}${
                      h.segmentId ? `&segment=${encodeURIComponent(h.segmentId)}` : ''
                    }`}
                    className="inline-flex items-center gap-1 text-slate-400 hover:text-indigo-300"
                  >
                    <span className="truncate max-w-[160px]">{h.meetingTitle}</span>
                    <span className="text-slate-600">· {formatMeetingDate(h.startedAt)}</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
                {h.note && (
                  <p className="text-xs text-amber-300/90 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2.5 py-1.5">
                    Note: {h.note}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
