import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Trash2, Calendar, Clock, Users, ArrowRight, Mic, Filter } from 'lucide-react';
import { api } from '../services/api.js';
import { useI18n } from '../context/I18nContext.jsx';
import { MEETING_TEMPLATES, getTemplateLabel } from '../utils/templates.js';
import { formatDurationHuman, formatMeetingDate } from '../utils/formatters.js';
import { StatusBadge } from '../components/ui/StatusBadge.jsx';

export function MeetingsListPage() {
  const { t } = useI18n();
  const [meetings, setMeetings] = useState([]);
  const [query, setQuery] = useState('');
  const [participant, setParticipant] = useState('');
  const [template, setTemplate] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams();
        if (query.trim()) params.set('q', query.trim());
        if (participant.trim()) params.set('participant', participant.trim());
        if (template) params.set('template', template);
        if (fromDate) params.set('from', fromDate);
        if (toDate) params.set('to', toDate);

        const qs = params.toString();
        const { data } = await api.get(`/meetings${qs ? `?${qs}` : ''}`);
        if (active) setMeetings(data.meetings || []);
      } finally {
        if (active) setLoading(false);
      }
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, participant, template, fromDate, toDate]);

  const handleDelete = async (id) => {
    if (!window.confirm(t('meetings.confirmDelete'))) return;
    await api.delete(`/meetings/${id}`);
    setMeetings((prev) => prev.filter((m) => m._id !== id));
  };

  const hasFilters = Boolean(query || participant || template || fromDate || toDate);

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

      {/* Multi-field Search Bar */}
      <div className="p-4 rounded-2xl bg-[#0e1422] border border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search titles, summaries, or transcript keywords..."
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500/50"
          />
        </div>
        <div className="relative">
          <Filter className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={participant}
            onChange={(e) => setParticipant(e.target.value)}
            placeholder="Participant / Speaker..."
            className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white placeholder-slate-500"
          />
        </div>
        <select
          value={template}
          onChange={(e) => setTemplate(e.target.value)}
          className="px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-slate-200"
        >
          <option value="">All Templates</option>
          {MEETING_TEMPLATES.map((tpl) => (
            <option key={tpl.id} value={tpl.id}>{tpl.label}</option>
          ))}
        </select>
        <div className="flex items-center gap-1.5">
          <input
            type="date"
            aria-label="From date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="w-1/2 px-2 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-[11px] text-slate-200"
          />
          <input
            type="date"
            aria-label="To date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="w-1/2 px-2 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-[11px] text-slate-200"
          />
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-20 rounded-xl bg-[#0e1422] animate-pulse" />
          ))}
        </div>
      ) : meetings.length === 0 ? (
        <div className="p-10 rounded-2xl bg-[#0e1422] border border-dashed border-white/[0.1] text-center text-sm text-slate-400">
          {hasFilters ? t('meetings.noMatches') : t('meetings.noMeetings')}
        </div>
      ) : (
        <div className="space-y-3">
          {meetings.map((m) => (
            <div
              key={m._id}
              className="p-4 sm:p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] hover:border-white/[0.15] transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3 className="text-base font-medium text-white truncate">{m.title}</h3>
                  <StatusBadge status={m.status} />
                  {m.template && m.template !== 'general' && (
                    <span className="px-2 py-0.5 rounded bg-white/[0.05] text-[11px] text-slate-300 border border-white/[0.08]">
                      {getTemplateLabel(m.template)}
                    </span>
                  )}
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
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleDelete(m._id)}
                  title={t('meetings.deleteTitle')}
                  className="p-2 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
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
