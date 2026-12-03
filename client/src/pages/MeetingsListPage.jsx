import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Search,
  Trash2,
  Calendar,
  Clock,
  Users,
  ArrowRight,
  Mic,
  Filter,
  AlertCircle,
  RefreshCw,
  X,
} from 'lucide-react';
import { api } from '../services/api.js';
import { useI18n } from '../context/I18nContext.jsx';
import { MEETING_TEMPLATES, getTemplateLabel } from '../utils/templates.js';
import { formatLanguageDisplay } from '../utils/languages.js';
import { formatDurationHuman, formatMeetingDate } from '../utils/formatters.js';
import { StatusBadge } from '../components/ui/StatusBadge.jsx';

export function MeetingsListPage() {
  const { t } = useI18n();
  const [meetings, setMeetings] = useState([]);
  const [query, setQuery] = useState('');
  const [participant, setParticipant] = useState('');
  const [template, setTemplate] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sortBy, setSortBy] = useState('newest');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const loadMeetings = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set('q', query.trim());
      if (participant.trim()) params.set('participant', participant.trim());
      if (template) params.set('template', template);
      if (statusFilter) params.set('status', statusFilter);
      if (sortBy && sortBy !== 'newest') params.set('sort', sortBy);
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);

      const qs = params.toString();
      const { data } = await api.get(`/meetings${qs ? `?${qs}` : ''}`);
      setMeetings(data.meetings || []);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to load meetings history.');
    } finally {
      setLoading(false);
    }
  }, [query, participant, template, statusFilter, sortBy, fromDate, toDate]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadMeetings();
    }, 200);
    return () => clearTimeout(timer);
  }, [loadMeetings]);

  const handleDelete = async (id) => {
    setDeletingId(id);
    setError('');
    try {
      await api.delete(`/meetings/${id}`);
      setMeetings((prev) => prev.filter((m) => m._id !== id));
      setConfirmDeleteId(null);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to delete meeting.');
    } finally {
      setDeletingId(null);
    }
  };

  const clearFilters = () => {
    setQuery('');
    setParticipant('');
    setTemplate('');
    setStatusFilter('');
    setSortBy('newest');
    setFromDate('');
    setToDate('');
  };

  const hasFilters = Boolean(
    query || participant || template || statusFilter || fromDate || toDate || sortBy !== 'newest'
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">{t('meetings.title')}</h1>
          <p className="text-sm text-slate-400 mt-1">{t('meetings.subtitle')}</p>
        </div>

        <Link
          to="/app/record"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium shrink-0 self-start sm:self-center"
        >
          <Mic className="w-4 h-4" />
          {t('meetings.recordBtn')}
        </Link>
      </div>

      {/* Multi-field Search, Filter & Sort Bar */}
      <div className="p-4 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Search meetings"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search titles, summaries, or transcript..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500/50"
            />
          </div>
          <div className="relative">
            <Filter className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Filter by participant"
              value={participant}
              onChange={(e) => setParticipant(e.target.value)}
              placeholder="Participant / Speaker..."
              className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white placeholder-slate-500"
            />
          </div>
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-slate-200"
          >
            <option value="">All Statuses</option>
            <option value="completed">Completed</option>
            <option value="processing">Processing</option>
            <option value="paused">Paused</option>
            <option value="recording">Recording</option>
          </select>
          <select
            aria-label="Filter by template"
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
            className="px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-slate-200"
          >
            <option value="">All Templates</option>
            {MEETING_TEMPLATES.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>{tpl.label}</option>
            ))}
          </select>
          <select
            aria-label="Sort meetings"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-slate-200"
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
            <option value="longest">Longest Duration</option>
            <option value="most_segments">Most Segments</option>
            <option value="title_asc">Title (A–Z)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span>Date Range:</span>
            <input
              type="date"
              aria-label="From date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-[11px] text-slate-200"
            />
            <span>to</span>
            <input
              type="date"
              aria-label="To date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-[11px] text-slate-200"
            />
          </div>

          <div className="flex items-center gap-3 text-xs">
            <span className="text-slate-400">
              {loading ? 'Loading...' : `${meetings.length} meeting${meetings.length === 1 ? '' : 's'}`}
            </span>
            {hasFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 cursor-pointer"
              >
                <X className="w-3 h-3" />
                Clear Filters
              </button>
            )}
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <button
            type="button"
            onClick={loadMeetings}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 font-medium cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3 h-3" />
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-24 rounded-2xl bg-[#0e1422] border border-white/[0.06] animate-pulse" />
          ))}
        </div>
      ) : meetings.length === 0 ? (
        <div className="p-10 rounded-2xl bg-[#0e1422] border border-dashed border-white/[0.1] text-center space-y-3">
          <p className="text-sm text-slate-400">
            {hasFilters ? t('meetings.noMatches') : t('meetings.noMeetings')}
          </p>
          {hasFilters ? (
            <button
              type="button"
              onClick={clearFilters}
              className="px-4 py-2 rounded-lg bg-white/[0.08] hover:bg-white/[0.12] text-xs font-medium text-white cursor-pointer"
            >
              Reset Filters
            </button>
          ) : (
            <Link
              to="/app/record"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white"
            >
              <Mic className="w-3.5 h-3.5" />
              {t('meetings.recordBtn')}
            </Link>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {meetings.map((m) => (
            <div
              key={m._id}
              className="p-4 sm:p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] hover:border-white/[0.15] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-medium text-white truncate">{m.title}</h3>
                  <StatusBadge status={m.status} />
                  {m.template && m.template !== 'general' && (
                    <span className="px-2 py-0.5 rounded bg-white/[0.05] text-[11px] text-slate-300 border border-white/[0.08]">
                      {getTemplateLabel(m.template)}
                    </span>
                  )}
                  <span className="px-2 py-0.5 rounded bg-indigo-500/10 text-[11px] text-indigo-200 border border-indigo-500/20">
                    {formatLanguageDisplay(m.transcriptLanguage || 'auto')}
                  </span>
                </div>
                {m.notes?.summary && (
                  <p className="text-xs text-slate-400 line-clamp-1">{m.notes.summary}</p>
                )}
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    {formatMeetingDate(m.startedAt)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" />
                    {formatDurationHuman(m.durationSeconds)}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Users className="w-3.5 h-3.5" />
                    {t('dashboard.speakersCount', { count: m.speakerCount || 0 })}
                  </span>
                  {typeof m.segmentCount === 'number' && (
                    <span className="font-mono text-[11px] text-slate-500">
                      {m.segmentCount} segments
                    </span>
                  )}
                  {(m.highlightCount || 0) > 0 && (
                    <span className="text-[11px] text-amber-300">
                      {m.highlightCount} highlights
                    </span>
                  )}
                  {(m.actionItemCount || 0) > 0 && (
                    <span className="text-[11px] text-emerald-300">
                      {m.actionItemCount} tasks
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                {confirmDeleteId === m._id ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={deletingId === m._id}
                      onClick={() => handleDelete(m._id)}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white cursor-pointer disabled:opacity-50"
                    >
                      {deletingId === m._id ? 'Deleting...' : 'Confirm'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-2 py-1.5 rounded-lg bg-white/[0.06] text-xs text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-label={`Delete ${m.title}`}
                    onClick={() => setConfirmDeleteId(m._id)}
                    title={t('meetings.deleteTitle')}
                    className="p-2 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <Link
                  to={`/app/meetings/${m._id}`}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-white"
                >
                  {t('meetings.viewNotes')}
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
