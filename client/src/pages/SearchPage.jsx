import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Sparkles, Loader2, ArrowRight } from 'lucide-react';
import { api } from '../services/api.js';
import { useI18n } from '../context/I18nContext.jsx';
import { formatMeetingDate } from '../utils/formatters.js';

export function SearchPage() {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');

  const runSearch = async (targetPage = 1) => {
    if (!query.trim()) return;
    setLoading(true);
    setError('');
    try {
      const { data } = await api.post('/meetings/search', {
        query: query.trim(),
        page: targetPage,
        pageSize: 6,
      });
      setResult(data);
      setPage(data?.pagination?.page || targetPage);
    } catch (err) {
      setError(err.response?.data?.error || t('search.searchFailed'));
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = async (e) => {
    e.preventDefault();
    await runSearch(1);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">{t('search.title')}</h1>
        <p className="text-sm text-slate-400 mt-1">{t('search.subtitle')}</p>
      </div>

      <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('search.placeholder')}
            className="w-full pl-10 pr-4 py-3 rounded-xl bg-[#0e1422] border border-white/[0.1] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500/60"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors shrink-0 cursor-pointer disabled:opacity-60"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {t('search.askBtn')}
        </button>
      </form>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/25 text-sm text-rose-200">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-5">
          <div className="p-5 rounded-2xl bg-indigo-500/[0.07] border border-indigo-500/25 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-300">
              <Sparkles className="w-3.5 h-3.5" />
              {t('search.answerLabel')}
            </div>
            <p className="text-sm text-slate-100 leading-relaxed whitespace-pre-line">
              {result.answer}
            </p>
          </div>

          {result.matches?.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-300">{t('search.referencedMeetings')}</h2>
                {result.pagination && (
                  <span className="text-xs text-slate-400">
                    Scanned {result.pagination.totalMeetingsScanned} meetings · Showing{' '}
                    {result.matches.length} of {result.pagination.totalMatches} match
                    {result.pagination.totalMatches === 1 ? '' : 'es'}
                  </span>
                )}
              </div>
              {result.matches.map((m) => (
                <div
                  key={m.meetingId}
                  className="p-4 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-white">{m.title}</h3>
                      <p className="text-xs text-slate-400">{formatMeetingDate(m.startedAt)}</p>
                    </div>
                    <Link
                      to={`/app/meetings/${m.meetingId}`}
                      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-300 hover:text-indigo-200"
                    >
                      {t('search.openNotes')}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                  {m.matchingSegments?.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      {m.matchingSegments.map((seg, idx) => (
                        <Link
                          key={idx}
                          to={`/app/meetings/${m.meetingId}?ts=${encodeURIComponent(seg.timestampLabel || '')}${
                            seg.segmentId ? `&segment=${encodeURIComponent(seg.segmentId)}` : ''
                          }`}
                          className="block text-xs text-slate-300 bg-[#090d16] hover:border-indigo-500/40 border border-transparent p-2.5 rounded-lg transition-colors"
                        >
                          <span className="font-mono text-indigo-300">[{seg.timestampLabel}]</span>{' '}
                          <strong className="text-indigo-300">{seg.speaker}:</strong> {seg.text}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
              ))}

              {result.pagination && result.pagination.totalPages > 1 && (
                <div className="flex items-center justify-between pt-2">
                  <button
                    type="button"
                    disabled={loading || page <= 1}
                    onClick={() => runSearch(page - 1)}
                    className="px-3 py-1.5 rounded-lg bg-[#0e1422] border border-white/[0.1] text-xs text-slate-200 hover:text-white disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <span className="text-xs text-slate-400">
                    Page {result.pagination.page} of {result.pagination.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={loading || !result.pagination.hasMore}
                    onClick={() => runSearch(page + 1)}
                    className="px-3 py-1.5 rounded-lg bg-[#0e1422] border border-white/[0.1] text-xs text-slate-200 hover:text-white disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
          )}

          {result.citations?.length > 0 && (
            <div className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Grounded Citations ({result.citations.length})
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {result.citations.slice(0, 8).map((c, idx) => (
                  <Link
                    key={`${c.meetingId}-${idx}`}
                    to={`/app/meetings/${c.meetingId}?ts=${encodeURIComponent(c.timestampLabel || '')}${
                      c.segmentId ? `&segment=${encodeURIComponent(c.segmentId)}` : ''
                    }`}
                    className="p-3 rounded-xl bg-[#0e1422] hover:border-indigo-500/40 border border-white/[0.08] text-xs space-y-1 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-white truncate">{c.title}</span>
                      <span className="font-mono text-indigo-300 shrink-0">[{c.timestampLabel}]</span>
                    </div>
                    <p className="text-slate-300 line-clamp-2">
                      <span className="text-indigo-300">{c.speaker}:</span> {c.excerpt}
                    </p>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
