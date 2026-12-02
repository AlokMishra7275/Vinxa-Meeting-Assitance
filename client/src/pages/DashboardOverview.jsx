import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Mic,
  Clock,
  FolderKanban,
  Users,
  Calendar,
  ArrowRight,
  FileText,
  Activity,
  ListTodo,
  Bookmark,
  MessageSquareText,
} from 'lucide-react';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useI18n } from '../context/I18nContext.jsx';
import { formatDurationHuman, formatMeetingDate } from '../utils/formatters.js';
import { StatusBadge } from '../components/ui/StatusBadge.jsx';

export function DashboardOverview() {
  const { user } = useAuth();
  const { t } = useI18n();
  const [meetings, setMeetings] = useState([]);
  const [stats, setStats] = useState({ totalMeetings: 0, totalDurationSeconds: 0, completedCount: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;
    async function load() {
      try {
        const { data } = await api.get('/meetings');
        if (mounted) {
          setMeetings(data.meetings || []);
          setStats(data.stats || { totalMeetings: 0, totalDurationSeconds: 0, completedCount: 0 });
        }
      } catch (err) {
        if (mounted) setError(err.response?.data?.error || t('dashboard.loadError'));
      } finally {
        if (mounted) setLoading(false);
      }
    }
    load();
    return () => {
      mounted = false;
    };
  }, []);

  const recentMeetings = meetings.slice(0, 6);

  return (
    <div className="space-y-8">
      {/* Welcome Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
            {t('dashboard.welcome', { name: user?.name?.split(' ')[0] || 'there' })}
          </h1>
          <p className="text-sm text-slate-400 mt-1">{t('dashboard.subtitle')}</p>
        </div>

        <Link
          to="/app/record"
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors shadow-sm shadow-indigo-500/25 shrink-0"
        >
          <Mic className="w-4 h-4" />
          {t('dashboard.startNewRecording')}
        </Link>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/25 text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* Metrics Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08]">
          <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
            <span>{t('dashboard.totalMeetings')}</span>
            <FolderKanban className="w-4 h-4 text-indigo-400" />
          </div>
          <p className="mt-3 text-3xl font-semibold text-white">
            {loading ? '—' : stats.totalMeetings}
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08]">
          <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
            <span>{t('dashboard.totalRecordingTime')}</span>
            <Clock className="w-4 h-4 text-sky-400" />
          </div>
          <p className="mt-3 text-3xl font-semibold text-white">
            {loading ? '—' : formatDurationHuman(stats.totalDurationSeconds)}
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08]">
          <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
            <span>{t('dashboard.processedNotes')}</span>
            <FileText className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="mt-3 text-3xl font-semibold text-white">
            {loading ? '—' : stats.completedCount}
          </p>
        </div>
      </div>

      {/* Real MongoDB Analytics Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Transcript &amp; Highlights</span>
            <MessageSquareText className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="grid grid-cols-2 gap-3 pt-1">
            <div className="p-3 rounded-xl bg-[#090d16] border border-white/[0.06]">
              <p className="text-[11px] text-slate-400">Transcript Segments</p>
              <p className="text-xl font-semibold text-white mt-0.5">
                {loading ? '—' : stats.totalTranscriptSegments || 0}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-[#090d16] border border-white/[0.06]">
              <p className="text-[11px] text-slate-400 flex items-center gap-1">
                <Bookmark className="w-3 h-3 text-amber-400" /> Highlights
              </p>
              <p className="text-xl font-semibold text-white mt-0.5">
                {loading ? '—' : stats.totalHighlights || 0}
              </p>
            </div>
          </div>
        </div>

        <Link
          to="/app/tasks"
          className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] hover:border-indigo-500/35 transition-colors space-y-3 block"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Action Items Progress ({stats.totalActionItems || 0})</span>
            <ListTodo className="w-4 h-4 text-emerald-400" />
          </div>
          {stats.totalActionItems > 0 ? (
            <>
              <div className="h-2.5 rounded-full bg-white/[0.06] overflow-hidden flex">
                <div
                  className="bg-emerald-400 h-full"
                  style={{
                    width: `${Math.round(((stats.completedActionItems || 0) / stats.totalActionItems) * 100)}%`,
                  }}
                />
                <div
                  className="bg-sky-400 h-full"
                  style={{
                    width: `${Math.round(((stats.inProgressActionItems || 0) / stats.totalActionItems) * 100)}%`,
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                <span className="text-amber-300">{stats.pendingActionItems || 0} Pending</span>
                <span className="text-sky-300">{stats.inProgressActionItems || 0} In Progress</span>
                <span className="text-emerald-300">{stats.completedActionItems || 0} Completed</span>
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500 pt-2">No action items recorded yet.</p>
          )}
        </Link>

        <div className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Meetings Over Time</span>
            <Calendar className="w-4 h-4 text-sky-400" />
          </div>
          {stats.meetingsOverTime?.length > 0 ? (
            <div className="flex items-end gap-1.5 h-16 pt-2">
              {stats.meetingsOverTime.map((day) => {
                const maxCount = Math.max(...stats.meetingsOverTime.map((d) => d.count), 1);
                const heightPct = Math.max(18, Math.round((day.count / maxCount) * 100));
                return (
                  <div
                    key={day.date}
                    title={`${day.date}: ${day.count} meeting(s)`}
                    className="flex-1 flex flex-col items-center justify-end h-full group"
                  >
                    <div
                      className="w-full rounded-t bg-indigo-500/60 group-hover:bg-indigo-400 transition-colors"
                      style={{ height: `${heightPct}%` }}
                    />
                    <span className="text-[9px] font-mono text-slate-500 mt-1">
                      {day.date.slice(5)}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-slate-500 pt-2">No meeting trend data yet.</p>
          )}
        </div>
      </div>

      {/* Recent Meetings & Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">{t('dashboard.recentMeetings')}</h2>
            <Link
              to="/app/meetings"
              className="text-xs font-medium text-indigo-300 hover:text-indigo-200 inline-flex items-center gap-1"
            >
              {t('dashboard.viewAll')}
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="h-36 rounded-2xl bg-[#0e1422] border border-white/[0.06] animate-pulse"
                />
              ))}
            </div>
          ) : recentMeetings.length === 0 ? (
            <div className="p-10 rounded-2xl bg-[#0e1422] border border-dashed border-white/[0.1] text-center space-y-3">
              <div className="w-11 h-11 rounded-full bg-indigo-500/15 text-indigo-300 flex items-center justify-center mx-auto">
                <Mic className="w-5 h-5" />
              </div>
              <h3 className="text-base font-medium text-white">{t('dashboard.noMeetingsYet')}</h3>
              <p className="text-sm text-slate-400 max-w-sm mx-auto">{t('dashboard.noMeetingsDesc')}</p>
              <Link
                to="/app/record"
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium mt-2"
              >
                {t('dashboard.startFirstRecording')}
              </Link>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {recentMeetings.map((m) => (
                <div
                  key={m._id}
                  className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] hover:border-indigo-500/35 transition-colors flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold text-white line-clamp-1">{m.title}</h3>
                      <StatusBadge status={m.status} />
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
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
                    </div>
                  </div>

                  <Link
                    to={`/app/meetings/${m._id}`}
                    className="inline-flex items-center justify-between px-3 py-2 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-slate-200 transition-colors"
                  >
                    <span>{t('dashboard.viewNotes')}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Activity & Quick Access */}
        <div className="space-y-4">
          <h2 className="text-base font-semibold text-white">{t('dashboard.recentActivity')}</h2>
          <div className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-4">
            {loading ? (
              <div className="h-40 animate-pulse bg-white/[0.03] rounded-xl" />
            ) : recentMeetings.length === 0 ? (
              <p className="text-xs text-slate-500">{t('dashboard.noActivityDesc')}</p>
            ) : (
              <div className="space-y-3.5">
                {recentMeetings.slice(0, 5).map((m) => (
                  <Link
                    key={m._id}
                    to={`/app/meetings/${m._id}`}
                    className="flex items-start gap-3 group"
                  >
                    <div className="p-1.5 rounded-lg bg-indigo-500/12 text-indigo-300 mt-0.5">
                      <Activity className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-200 group-hover:text-indigo-300 truncate">
                        {m.title}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {t('dashboard.actionItemsCount', { count: m.notes?.actionItems?.length || 0 })} ·{' '}
                        {formatMeetingDate(m.startedAt)}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
