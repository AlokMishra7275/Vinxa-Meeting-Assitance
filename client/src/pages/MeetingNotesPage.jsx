import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Copy,
  Check,
  Download,
  Share2,
  Edit3,
  Save,
  Sparkles,
  Plus,
  Trash2,
  Calendar,
  Clock,
  Users,
  CheckCircle2,
  Loader2,
  AlertCircle,
  Languages,
} from 'lucide-react';
import { api } from '../services/api.js';
import { useI18n } from '../context/I18nContext.jsx';
import { OUTPUT_LANGUAGES, formatLanguageDisplay } from '../utils/languages.js';
import {
  formatDurationHuman,
  formatMeetingDateTime,
  getSpeakerColor,
} from '../utils/formatters.js';
import { StatusBadge } from '../components/ui/StatusBadge.jsx';
import { ShareModal } from '../components/notes/ShareModal.jsx';
import { exportMeetingToPdf } from '../components/notes/pdfExport.js';

export function MeetingNotesPage() {
  const { id } = useParams();
  const { t } = useI18n();
  const [meeting, setMeeting] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [selectedOutputLanguage, setSelectedOutputLanguage] = useState('same');
  const [copied, setCopied] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const fetchMeeting = useCallback(async () => {
    try {
      const { data } = await api.get(`/meetings/${id}`);
      setMeeting(data.meeting);
      if (data.meeting?.outputLanguage) {
        setSelectedOutputLanguage(data.meeting.outputLanguage);
      }
      setError('');
    } catch (err) {
      setError(err.response?.data?.error || t('notes.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    fetchMeeting();
  }, [fetchMeeting]);

  // Poll gently while meeting is still in 'processing' state
  useEffect(() => {
    if (meeting?.status !== 'processing') return undefined;
    const timer = setInterval(fetchMeeting, 2500);
    return () => clearInterval(timer);
  }, [meeting?.status, fetchMeeting]);

  const startEditing = () => {
    setDraft({
      title: meeting.title || '',
      summary: meeting.notes?.summary || '',
      keyPoints: [...(meeting.notes?.keyPoints || [])],
      decisions: [...(meeting.notes?.decisions || [])],
      actionItems: (meeting.notes?.actionItems || []).map((a) => ({ ...a })),
      deadlines: (meeting.notes?.deadlines || []).map((d) => ({ ...d })),
      participants: [...(meeting.notes?.participants || [])],
    });
    setIsEditing(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const { data } = await api.patch(`/meetings/${id}`, {
        title: draft.title,
        notes: {
          summary: draft.summary,
          keyPoints: draft.keyPoints,
          decisions: draft.decisions,
          actionItems: draft.actionItems,
          deadlines: draft.deadlines,
          participants: draft.participants,
        },
      });
      setMeeting(data.meeting);
      setIsEditing(false);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActionStatus = async (index) => {
    const order = ['pending', 'in_progress', 'completed'];
    const current = meeting.notes?.actionItems?.[index];
    if (!current) return;
    const nextStatus = order[(order.indexOf(current.status || 'pending') + 1) % order.length];
    const updatedItems = (meeting.notes?.actionItems || []).map((item, idx) =>
      idx === index ? { ...item, status: nextStatus } : item
    );
    try {
      const { data } = await api.patch(`/meetings/${id}`, {
        notes: { actionItems: updatedItems },
      });
      setMeeting(data.meeting);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to update task status.');
    }
  };

  const handleRegenerate = async (overrideLanguage) => {
    const targetLang =
      typeof overrideLanguage === 'string' ? overrideLanguage : selectedOutputLanguage;
    setRegenerating(true);
    setError('');
    try {
      const { data } = await api.post(`/meetings/${id}/regenerate`, {
        outputLanguage: targetLang,
      });
      setMeeting(data.meeting);
      if (data.meeting?.outputLanguage) {
        setSelectedOutputLanguage(data.meeting.outputLanguage);
      }
    } catch (err) {
      setError(err.response?.data?.error || t('notes.regenerateFailed'));
    } finally {
      setRegenerating(false);
    }
  };

  const handleCopyNotes = async () => {
    if (!meeting) return;
    const notes = meeting.notes || {};
    const lines = [
      `# ${meeting.title}`,
      `Date: ${formatMeetingDateTime(meeting.startedAt)} | Duration: ${formatDurationHuman(meeting.durationSeconds)}`,
      '',
      '## Meeting Summary',
      notes.summary || 'None',
      '',
      '## Key Discussion Points',
      ...(notes.keyPoints?.length ? notes.keyPoints.map((p) => `- ${p}`) : ['- None']),
      '',
      '## Decisions Made',
      ...(notes.decisions?.length ? notes.decisions.map((d) => `- ${d}`) : ['- None']),
      '',
      '## Action Items',
      ...(notes.actionItems?.length
        ? notes.actionItems.map(
            (a) => `- [${a.status}] ${a.task} (Owner: ${a.assignee}, Due: ${a.deadline})`
          )
        : ['- None']),
      '',
      '## Deadlines',
      ...(notes.deadlines?.length
        ? notes.deadlines.map((d) => `- ${d.item}: ${d.date} (${d.owner})`)
        : ['- None']),
      '',
      '## Participants',
      notes.participants?.length ? notes.participants.join(', ') : 'Unspecified',
      '',
      '## Transcript',
      ...(meeting.transcript?.map((s) => `[${s.timestampLabel}] ${s.speaker}: ${s.text}`) || []),
    ];
    await navigator.clipboard.writeText(lines.join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
      </div>
    );
  }

  if (error && !meeting) {
    return (
      <div className="p-6 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-center space-y-3">
        <AlertCircle className="w-8 h-8 text-rose-400 mx-auto" />
        <p className="text-sm text-rose-200">{error}</p>
        <Link
          to="/app"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-sm text-white"
        >
          <ArrowLeft className="w-4 h-4" />
          Return to Dashboard
        </Link>
      </div>
    );
  }

  const notes = meeting.notes || {};

  return (
    <div className="space-y-6">
      {/* Top Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <Link
            to="/app"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {t('notes.returnToDashboard')}
          </Link>

          {isEditing ? (
            <input
              type="text"
              value={draft.title}
              onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
              className="block w-full px-3 py-1.5 rounded-lg bg-[#0e1422] border border-indigo-500/40 text-xl font-semibold text-white focus:outline-none"
            />
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight text-white">{meeting.title}</h1>
              <StatusBadge status={meeting.status} />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400 pt-0.5">
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" />
              {formatMeetingDateTime(meeting.startedAt)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" />
              {formatDurationHuman(meeting.durationSeconds)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" />
              {t('dashboard.speakersCount', {
                count: meeting.speakerCount || notes.participants?.length || 0,
              })}
            </span>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.08] text-slate-300">
              <Languages className="w-3 h-3 text-indigo-400" />
              {t('notes.transcriptLanguageBadge', {
                lang: formatLanguageDisplay(meeting.transcriptLanguage || 'en'),
              })}
            </span>
            {meeting.recordingLanguageMode && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.08] text-slate-300 capitalize">
                {t('notes.modeBadge', { mode: meeting.recordingLanguageMode })}
              </span>
            )}
            {Array.isArray(meeting.detectedLanguages) && meeting.detectedLanguages.length > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-500/10 border border-indigo-500/20 text-indigo-200 font-mono text-[11px]">
                {t('notes.detectedLanguagesBadge', {
                  langs: meeting.detectedLanguages.map((l) => l.toUpperCase()).join(', '),
                })}
              </span>
            )}
            {(notes.outputLanguage || meeting.outputLanguage) && (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.08] text-slate-300">
                {t('notes.outputLanguageBadge', {
                  lang: formatLanguageDisplay(
                    notes.outputLanguage && notes.outputLanguage !== 'same'
                      ? notes.outputLanguage
                      : meeting.outputLanguage === 'same'
                        ? meeting.transcriptLanguage || 'en'
                        : meeting.outputLanguage
                  ),
                })}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isEditing ? (
            <>
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="px-3.5 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-300 text-xs font-medium"
              >
                {t('notes.cancel')}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                {t('notes.saveChanges')}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={startEditing}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 text-xs font-medium transition-colors"
              >
                <Edit3 className="w-3.5 h-3.5" />
                {t('notes.editNotes')}
              </button>
              <button
                type="button"
                onClick={handleCopyNotes}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 text-xs font-medium transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? t('notes.copied') : t('notes.copyNotes')}
              </button>
              <button
                type="button"
                onClick={() => exportMeetingToPdf(meeting)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 text-xs font-medium transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                {t('notes.downloadPdf')}
              </button>
              <div className="inline-flex items-center rounded-lg bg-white/[0.05] border border-white/[0.08] overflow-hidden">
                <select
                  aria-label={t('notes.outputLanguageLabel')}
                  value={selectedOutputLanguage}
                  disabled={regenerating}
                  onChange={(e) => setSelectedOutputLanguage(e.target.value)}
                  className="bg-transparent px-2.5 py-2 text-xs text-slate-200 focus:outline-none border-r border-white/[0.08]"
                >
                  {OUTPUT_LANGUAGES.map((lang) => (
                    <option key={lang.code} value={lang.code} className="bg-[#0e1422] text-white">
                      {lang.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={regenerating}
                  onClick={() => handleRegenerate(selectedOutputLanguage)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 hover:bg-white/[0.08] text-slate-200 text-xs font-medium transition-colors cursor-pointer disabled:opacity-60"
                >
                  {regenerating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
                  )}
                  {regenerating ? t('notes.regenerating') : t('notes.regenerateAi')}
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition-colors"
              >
                <Share2 className="w-3.5 h-3.5" />
                {t('notes.shareNotes')}
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            disabled={regenerating}
            onClick={() => handleRegenerate(selectedOutputLanguage)}
            className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 font-medium shrink-0 cursor-pointer disabled:opacity-50"
          >
            {regenerating ? t('notes.regenerating') : t('notes.retryAi')}
          </button>
        </div>
      )}

      {!error && (meeting.errorMessage || notes.providerUsed === 'error') && (
        <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-200 flex items-center justify-between gap-3">
          <span>
            {meeting.errorMessage || 'AI summary generation failed previously. You can retry now.'}
          </span>
          <button
            type="button"
            disabled={regenerating}
            onClick={() => handleRegenerate(selectedOutputLanguage)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 font-medium shrink-0 cursor-pointer disabled:opacity-50"
          >
            {regenerating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            {regenerating ? t('notes.regenerating') : t('notes.regenerateAiNotes')}
          </button>
        </div>
      )}

      {(meeting.status === 'processing' || regenerating) && (
        <div className="p-4 rounded-xl bg-indigo-500/10 border border-indigo-500/25 flex items-center gap-3 text-sm text-indigo-200">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
          {t('notes.generatingBanner')}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Columns: Structured Notes */}
        <div className="lg:col-span-2 space-y-5">
          {/* 1. Meeting Summary */}
          <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-2.5">
            <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
              {t('notes.sectionSummary')}
            </h2>
            {isEditing ? (
              <textarea
                rows={4}
                value={draft.summary}
                onChange={(e) => setDraft((d) => ({ ...d, summary: e.target.value }))}
                className="w-full p-3 rounded-lg bg-[#090d16] border border-white/[0.1] text-sm text-slate-200 focus:outline-none focus:border-indigo-500/50"
              />
            ) : (
              <p className="text-sm text-slate-300 leading-relaxed">
                {notes.summary || t('notes.noSummary')}
              </p>
            )}
          </section>

          {/* 2. Key Discussion Points */}
          <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                {t('notes.sectionKeyPoints')}
              </h2>
              {isEditing && (
                <button
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, keyPoints: [...d.keyPoints, ''] }))}
                  className="inline-flex items-center gap-1 text-xs text-indigo-300 hover:text-indigo-200"
                >
                  <Plus className="w-3.5 h-3.5" /> {t('notes.addPoint')}
                </button>
              )}
            </div>
            {isEditing ? (
              <div className="space-y-2">
                {draft.keyPoints.map((pt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={pt}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          keyPoints: d.keyPoints.map((v, i) => (i === idx ? e.target.value : v)),
                        }))
                      }
                      className="flex-1 px-3 py-1.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-sm text-slate-200"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          keyPoints: d.keyPoints.filter((_, i) => i !== idx),
                        }))
                      }
                      className="p-1.5 text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            ) : notes.keyPoints?.length ? (
              <ul className="space-y-2 text-sm text-slate-300 list-disc pl-5">
                {notes.keyPoints.map((pt, idx) => (
                  <li key={idx} className="leading-relaxed">
                    {pt}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">{t('notes.noKeyPoints')}</p>
            )}
          </section>

          {/* 3. Decisions Made */}
          <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                {t('notes.sectionDecisions')}
              </h2>
              {isEditing && (
                <button
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, decisions: [...d.decisions, ''] }))}
                  className="inline-flex items-center gap-1 text-xs text-indigo-300 hover:text-indigo-200"
                >
                  <Plus className="w-3.5 h-3.5" /> {t('notes.addDecision')}
                </button>
              )}
            </div>
            {isEditing ? (
              <div className="space-y-2">
                {draft.decisions.map((dec, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={dec}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          decisions: d.decisions.map((v, i) => (i === idx ? e.target.value : v)),
                        }))
                      }
                      className="flex-1 px-3 py-1.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-sm text-slate-200"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          decisions: d.decisions.filter((_, i) => i !== idx),
                        }))
                      }
                      className="p-1.5 text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            ) : notes.decisions?.length ? (
              <ul className="space-y-2">
                {notes.decisions.map((dec, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2.5 text-sm text-emerald-200 bg-emerald-500/[0.06] border border-emerald-500/20 rounded-lg px-3.5 py-2.5"
                  >
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{dec}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">{t('notes.noDecisions')}</p>
            )}
          </section>

          {/* 4. Action Items */}
          <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                {t('notes.sectionActionItems')}
              </h2>
              {isEditing && (
                <button
                  type="button"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      actionItems: [
                        ...d.actionItems,
                        { task: '', assignee: 'Unassigned', deadline: 'Unspecified', status: 'pending' },
                      ],
                    }))
                  }
                  className="inline-flex items-center gap-1 text-xs text-indigo-300 hover:text-indigo-200"
                >
                  <Plus className="w-3.5 h-3.5" /> {t('notes.addActionItem')}
                </button>
              )}
            </div>

            {isEditing ? (
              <div className="space-y-3">
                {draft.actionItems.map((item, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl bg-[#090d16] border border-white/[0.08] grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                  >
                    <input
                      type="text"
                      placeholder="Task description"
                      value={item.task}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          actionItems: d.actionItems.map((a, i) =>
                            i === idx ? { ...a, task: e.target.value } : a
                          ),
                        }))
                      }
                      className="sm:col-span-5 px-2.5 py-1.5 rounded bg-[#0e1422] border border-white/[0.08] text-xs text-white"
                    />
                    <input
                      type="text"
                      placeholder="Assignee"
                      value={item.assignee}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          actionItems: d.actionItems.map((a, i) =>
                            i === idx ? { ...a, assignee: e.target.value } : a
                          ),
                        }))
                      }
                      className="sm:col-span-3 px-2.5 py-1.5 rounded bg-[#0e1422] border border-white/[0.08] text-xs text-white"
                    />
                    <input
                      type="text"
                      placeholder="Deadline"
                      value={item.deadline}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          actionItems: d.actionItems.map((a, i) =>
                            i === idx ? { ...a, deadline: e.target.value } : a
                          ),
                        }))
                      }
                      className="sm:col-span-3 px-2.5 py-1.5 rounded bg-[#0e1422] border border-white/[0.08] text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          actionItems: d.actionItems.filter((_, i) => i !== idx),
                        }))
                      }
                      className="sm:col-span-1 p-1.5 text-slate-500 hover:text-rose-400 justify-self-end"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            ) : notes.actionItems?.length ? (
              <div className="space-y-2.5">
                {notes.actionItems.map((item, idx) => (
                  <div
                    key={item._id || idx}
                    className="p-3.5 rounded-xl bg-[#090d16] border border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <p
                        className={`text-sm font-medium ${
                          item.status === 'completed'
                            ? 'line-through text-slate-500'
                            : 'text-slate-100'
                        }`}
                      >
                        {item.task}
                      </p>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                        <span>
                          {t('notes.ownerLabel')}{' '}
                          <strong className="text-slate-200">
                            {item.assignee || t('notes.unassigned')}
                          </strong>
                        </span>
                        <span>
                          {t('notes.deadlineLabel')}{' '}
                          <strong className="text-slate-200">
                            {item.deadline || t('notes.unspecified')}
                          </strong>
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleToggleActionStatus(idx)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium border capitalize shrink-0 cursor-pointer ${
                        item.status === 'completed'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : item.status === 'in_progress'
                            ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                            : 'bg-white/[0.04] text-slate-300 border-white/[0.1]'
                      }`}
                    >
                      {(item.status || 'pending').replace('_', ' ')}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-slate-500">{t('notes.noActionItems')}</p>
            )}
          </section>

          {/* 5. Deadlines & 6. Participants */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
              <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                {t('notes.sectionDeadlines')}
              </h2>
              {notes.deadlines?.length ? (
                <ul className="space-y-2 text-sm">
                  {notes.deadlines.map((d, idx) => (
                    <li
                      key={idx}
                      className="p-2.5 rounded-lg bg-[#090d16] border border-white/[0.05] flex justify-between gap-2"
                    >
                      <span className="text-slate-200">{d.item}</span>
                      <span className="text-xs font-mono text-amber-300 shrink-0">
                        {d.date || t('notes.unspecified')}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">{t('notes.noDeadlines')}</p>
              )}
            </section>

            <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
              <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                {t('notes.sectionParticipants')}
              </h2>
              {notes.participants?.length ? (
                <div className="flex flex-wrap gap-2">
                  {notes.participants.map((p, idx) => {
                    const color = getSpeakerColor(p);
                    return (
                      <span
                        key={idx}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border ${color.bg} ${color.text} ${color.border}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${color.dot}`} />
                        {p}
                      </span>
                    );
                  })}
                </div>
              ) : (
                <p className="text-sm text-slate-500">{t('notes.noParticipants')}</p>
              )}
            </section>
          </div>
        </div>

        {/* Right Column: 7. Full Transcript */}
        <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] flex flex-col max-h-[820px]">
          <h2 className="text-sm font-semibold text-white uppercase tracking-wider mb-3">
            {t('notes.sectionTranscript', { count: meeting.transcript?.length || 0 })}
          </h2>

          <div className="flex-1 overflow-y-auto space-y-3 pr-1">
            {meeting.transcript?.length ? (
              meeting.transcript.map((seg) => {
                const palette = getSpeakerColor(seg.speaker);
                return (
                  <div
                    key={seg.segmentId}
                    className="p-3 rounded-lg bg-[#090d16] border border-white/[0.05] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={`text-xs font-medium ${palette.text}`}>{seg.speaker}</span>
                        {seg.language && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/25 text-[10px] font-mono uppercase text-indigo-300">
                            {seg.language}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] font-mono text-slate-500">
                        [{seg.timestampLabel}]
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{seg.text}</p>
                  </div>
                );
              })
            ) : (
              <p className="text-sm text-slate-500">{t('notes.noTranscript')}</p>
            )}
          </div>
        </section>
      </div>

      <ShareModal
        meeting={meeting}
        isOpen={shareOpen}
        onClose={() => setShareOpen(false)}
        onUpdated={setMeeting}
      />
    </div>
  );
}
