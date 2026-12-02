import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles, ArrowUpRight, Search, AlertCircle, RefreshCw, X } from 'lucide-react';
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

const CATEGORY_OPTIONS = [
  { id: 'all', label: 'All Categories' },
  { id: 'decision', label: 'Decision' },
  { id: 'action', label: 'Action' },
  { id: 'commitment', label: 'Commitment' },
  { id: 'discussion', label: 'Discussion' },
  { id: 'risk', label: 'Risk' },
  { id: 'blocker', label: 'Blocker' },
  { id: 'question', label: 'Question' },
  { id: 'key_point', label: 'Key Point' },
];

export function HighlightsPage() {
  const { t } = useI18n();
  const [highlights, setHighlights] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all'); // all | manual | ai

  const loadHighlights = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/meetings/highlights');
      setHighlights(data.highlights || []);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load highlights.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadHighlights();
  }, [loadHighlights]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return highlights.filter((h) => {
      if (categoryFilter !== 'all' && (h.category || 'key_point') !== categoryFilter) return false;
      if (sourceFilter === 'manual' && !h.isManual) return false;
      if (sourceFilter === 'ai' && h.isManual) return false;
      if (
        q &&
        !`${h.text || ''} ${h.note || ''} ${h.speaker || ''} ${h.meetingTitle || ''}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [highlights, query, categoryFilter, sourceFilter]);

  const hasFilters = Boolean(query.trim() || categoryFilter !== 'all' || sourceFilter !== 'all');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">{t('highlights.title')}</h1>
          <p className="text-sm text-slate-400 mt-1">{t('highlights.subtitle')}</p>
        </div>
        {!loading && highlights.length > 0 && (
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span className="px-2.5 py-1 rounded-lg bg-[#0e1422] border border-white/[0.08]">
              {highlights.filter((h) => h.isManual).length} Manual
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-[#0e1422] border border-white/[0.08]">
              {highlights.filter((h) => !h.isManual).length} AI
            </span>
          </div>
        )}
      </div>

      {!loading && highlights.length > 0 && (
        <div className="p-4 rounded-2xl bg-[#0e1422] border border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Search highlights and bookmarks"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search quotes, notes, speakers, or meetings..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500/50"
            />
          </div>
          <select
            aria-label="Filter by source"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-slate-200"
          >
            <option value="all">All Sources</option>
            <option value="manual">Manual Bookmarks</option>
            <option value="ai">AI Highlights</option>
          </select>
          <div className="flex items-center gap-2">
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-slate-200"
            >
              {CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
            {hasFilters && (
              <button
                type="button"
                aria-label="Clear highlight filters"
                onClick={() => {
                  setQuery('');
                  setCategoryFilter('all');
                  setSourceFilter('all');
                }}
                className="p-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-slate-300 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <button
            type="button"
            onClick={loadHighlights}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 font-medium cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3 h-3" />
            Retry
          </button>
        </div>
      )}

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
      ) : filtered.length === 0 ? (
        <div className="p-10 rounded-2xl bg-[#0e1422] border border-dashed border-white/[0.1] text-center space-y-3">
          <p className="text-sm text-slate-400">No highlights match your selected filters.</p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setCategoryFilter('all');
              setSourceFilter('all');
            }}
            className="px-4 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.12] text-xs font-medium text-white cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((h, idx) => {
            const speakerColor = getSpeakerColor(h.speaker);
            const catClass = CATEGORY_BADGES[h.category] || CATEGORY_BADGES.key_point;
            return (
              <div
                key={h._id || idx}
                className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] hover:border-white/[0.14] transition-colors flex flex-col justify-between gap-4"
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

                  <p dir="auto" className="text-sm text-slate-200 leading-relaxed">
                    &ldquo;{h.text}&rdquo;
                  </p>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-white/[0.06] text-xs gap-2">
                  <span className={`font-medium shrink-0 ${speakerColor.text}`}>{h.speaker}</span>
                  <Link
                    to={`/app/meetings/${h.meetingId}?ts=${encodeURIComponent(h.timestampLabel || '')}${
                      h.segmentId ? `&segment=${encodeURIComponent(h.segmentId)}` : ''
                    }`}
                    className="inline-flex items-center gap-1 text-slate-400 hover:text-indigo-300 min-w-0"
                  >
                    <span className="truncate max-w-[160px]">{h.meetingTitle}</span>
                    <span className="text-slate-600 shrink-0">· {formatMeetingDate(h.startedAt)}</span>
                    <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                  </Link>
                </div>
                {h.note && h.note !== h.text && (
                  <p dir="auto" className="text-xs text-amber-300/90 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2.5 py-1.5">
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
