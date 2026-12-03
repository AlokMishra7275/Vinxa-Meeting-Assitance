import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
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
  Bookmark,
  Send,
  RefreshCw,
  Activity,
  FileText,
  FileCode2,
  Search,
  X,
} from 'lucide-react';
import { api } from '../services/api.js';
import { useI18n } from '../context/I18nContext.jsx';
import { OUTPUT_LANGUAGES, TRANSCRIPT_LANGUAGES, formatLanguageDisplay } from '../utils/languages.js';
import { MEETING_TEMPLATES, getTemplateLabel } from '../utils/templates.js';
import {
  formatDurationHuman,
  formatMeetingDateTime,
  getSpeakerColor,
} from '../utils/formatters.js';
import { StatusBadge } from '../components/ui/StatusBadge.jsx';
import { ShareModal } from '../components/notes/ShareModal.jsx';
import {
  exportMeetingToMarkdown,
  exportMeetingToPdf,
  exportTranscriptToTxt,
} from '../components/notes/pdfExport.js';

export function MeetingNotesPage() {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const { t } = useI18n();
  const [meeting, setMeeting] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [notesSuccess, setNotesSuccess] = useState('');
  const [summarizing, setSummarizing] = useState(false);
  const [summaryError, setSummaryError] = useState('');
  const [summarySuccess, setSummarySuccess] = useState('');
  const [selectedOutputLanguage, setSelectedOutputLanguage] = useState('same');
  const [selectedTemplate, setSelectedTemplate] = useState('general');
  const [copied, setCopied] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  // Highlights jump & bookmark state
  const [highlightedSegmentId, setHighlightedSegmentId] = useState(null);
  const segmentRefs = useRef(new Map());
  const audioRef = useRef(null);
  const [newHighlightNote, setNewHighlightNote] = useState('');
  const [newHighlightCategory, setNewHighlightCategory] = useState('key_point');
  const [addingHighlight, setAddingHighlight] = useState(false);
  const [deletingHighlightId, setDeletingHighlightId] = useState(null);

  // Action item create / filter / webhook state
  const [taskStatusFilter, setTaskStatusFilter] = useState('all');
  const [taskPriorityFilter, setTaskPriorityFilter] = useState('all');
  const [newTaskOpen, setNewTaskOpen] = useState(false);
  const [newTaskDraft, setNewTaskDraft] = useState({
    task: '',
    description: '',
    assignee: 'Unassigned',
    deadline: 'Unspecified',
    priority: 'medium',
  });
  const [webhooks, setWebhooks] = useState([]);
  const [selectedWebhookId, setSelectedWebhookId] = useState('');
  const [sendingItemId, setSendingItemId] = useState(null);

  // Non-destructive transcript translation & search state
  const [translateTarget, setTranslateTarget] = useState('en');
  const [translating, setTranslating] = useState(false);
  const [translatingSegmentId, setTranslatingSegmentId] = useState(null);
  const [activeTranslationLang, setActiveTranslationLang] = useState('original');
  const [translationViewMode, setTranslationViewMode] = useState('side_by_side');
  const [transcriptSearch, setTranscriptSearch] = useState('');
  const [transcriptSpeakerFilter, setTranscriptSpeakerFilter] = useState('all');

  const fetchMeeting = useCallback(async () => {
    try {
      const { data } = await api.get(`/meetings/${id}`);
      setMeeting(data.meeting);
      if (data.meeting?.outputLanguage) {
        setSelectedOutputLanguage(data.meeting.outputLanguage);
      }
      if (data.meeting?.template) {
        setSelectedTemplate(data.meeting.template);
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
    api
      .get('/webhooks')
      .then(({ data }) => {
        const enabled = (data.webhooks || []).filter((w) => w.enabled);
        setWebhooks(enabled);
        if (enabled.length > 0) setSelectedWebhookId(enabled[0].id);
      })
      .catch(() => setWebhooks([]));
  }, [fetchMeeting]);

  const jumpToTranscript = useCallback(
    (timestampLabel, segmentId, startSeconds = null) => {
      const segments = meeting?.transcript || [];
      let match = segmentId ? segments.find((s) => s.segmentId === segmentId) : null;
      if (!match && timestampLabel) {
        match =
          segments.find((s) => s.timestampLabel === timestampLabel) ||
          segments.find((s) => s.timestampLabel >= timestampLabel) ||
          segments[segments.length - 1];
      }
      if (audioRef.current) {
        const seekTo =
          startSeconds !== null && startSeconds !== undefined
            ? Number(startSeconds)
            : Number(match?.startSeconds);
        if (Number.isFinite(seekTo) && seekTo >= 0) {
          try {
            audioRef.current.currentTime = seekTo;
          } catch {
            // Ignore seek failure if media metadata isn't loaded
          }
        }
      }
      if (!match?.segmentId) return;
      setHighlightedSegmentId(match.segmentId);
      const node = segmentRefs.current.get(match.segmentId);
      if (node && typeof node.scrollIntoView === 'function') {
        node.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      setTimeout(() => {
        setHighlightedSegmentId((cur) => (cur === match.segmentId ? null : cur));
      }, 4500);
    },
    [meeting?.transcript]
  );

  // Handle ?ts=... or ?segment=... deep links once meeting loads
  useEffect(() => {
    if (!meeting?.transcript?.length) return;
    const ts = searchParams.get('ts');
    const seg = searchParams.get('segment');
    if (ts || seg) {
      const timer = setTimeout(() => jumpToTranscript(ts, seg), 180);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [meeting?._id, meeting?.transcript?.length, searchParams, jumpToTranscript]);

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

  const handleToggleActionStatus = async (item) => {
    const order = ['pending', 'in_progress', 'completed'];
    const nextStatus = order[(order.indexOf(item.status || 'pending') + 1) % order.length];
    try {
      const { data } = await api.patch(`/meetings/${id}/action-items/${item._id}`, {
        status: nextStatus,
      });
      setMeeting(data.meeting);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to update task status.');
    }
  };

  const handleCreateActionItem = async (e) => {
    e.preventDefault();
    if (!newTaskDraft.task.trim()) return;
    try {
      const { data } = await api.post(`/meetings/${id}/action-items`, newTaskDraft);
      setMeeting(data.meeting);
      setNewTaskDraft({
        task: '',
        description: '',
        assignee: 'Unassigned',
        deadline: 'Unspecified',
        priority: 'medium',
      });
      setNewTaskOpen(false);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not create action item.');
    }
  };

  const handleDispatchWebhook = async (itemId) => {
    if (!selectedWebhookId) {
      setError('Configure an enabled webhook integration in Settings first.');
      return;
    }
    setSendingItemId(itemId);
    setError('');
    try {
      const { data } = await api.post(`/meetings/${id}/action-items/${itemId}/webhook`, {
        integrationId: selectedWebhookId,
        approved: true,
      });
      if (data?.meeting) setMeeting(data.meeting);
    } catch (err) {
      setError(err.response?.data?.error || 'Webhook delivery failed.');
      await fetchMeeting();
    } finally {
      setSendingItemId(null);
    }
  };

  const handleAddHighlight = async (e) => {
    e.preventDefault();
    if (!newHighlightNote.trim()) return;
    setAddingHighlight(true);
    try {
      const lastSeg = meeting?.transcript?.[meeting.transcript.length - 1] || null;
      const { data } = await api.post(`/meetings/${id}/highlights`, {
        speaker: lastSeg?.speaker || 'Speaker 1',
        text: newHighlightNote.trim(),
        note: newHighlightNote.trim(),
        segmentId: lastSeg?.segmentId || null,
        startSeconds: lastSeg?.startSeconds || 0,
        timestampLabel: lastSeg?.timestampLabel || '00:00:00',
        category: newHighlightCategory,
      });
      setMeeting(data.meeting);
      setNewHighlightNote('');
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to add highlight.');
    } finally {
      setAddingHighlight(false);
    }
  };

  const handleBookmarkSegment = async (seg) => {
    if (!seg?.text) return;
    setAddingHighlight(true);
    setError('');
    try {
      const { data } = await api.post(`/meetings/${id}/highlights`, {
        speaker: seg.speaker || 'Speaker 1',
        text: seg.text,
        note: '',
        segmentId: seg.segmentId || null,
        startSeconds: seg.startSeconds || 0,
        timestampLabel: seg.timestampLabel || '00:00:00',
        category: 'key_point',
      });
      setMeeting(data.meeting);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to bookmark segment.');
    } finally {
      setAddingHighlight(false);
    }
  };

  const handleDeleteHighlight = async (highlightId) => {
    if (!highlightId) return;
    setDeletingHighlightId(highlightId);
    setError('');
    try {
      const { data } = await api.delete(`/meetings/${id}/highlights/${highlightId}`);
      if (data?.meeting) setMeeting(data.meeting);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to delete highlight.');
    } finally {
      setDeletingHighlightId(null);
    }
  };

  const handleTranslateTranscript = async (overrideSegmentId = null) => {
    const targetSegId = typeof overrideSegmentId === 'string' ? overrideSegmentId : null;
    if (targetSegId) {
      setTranslatingSegmentId(targetSegId);
    } else {
      setTranslating(true);
    }
    setError('');
    try {
      const { data } = await api.post(`/meetings/${id}/translate`, {
        targetLanguage: translateTarget,
        ...(targetSegId ? { segmentId: targetSegId } : {}),
      });
      setMeeting(data.meeting);
      if (data.translation?.targetLanguage) {
        setActiveTranslationLang(data.translation.targetLanguage);
        setTranslationViewMode((mode) => (mode === 'original' ? 'side_by_side' : mode));
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Transcript translation failed.');
    } finally {
      setTranslating(false);
      setTranslatingSegmentId(null);
    }
  };

  const handleRegenerate = async (overrideLanguage) => {
    if (regenerating) return;
    const targetLang =
      typeof overrideLanguage === 'string' ? overrideLanguage : selectedOutputLanguage;
    setRegenerating(true);
    setError('');
    setNotesSuccess('');
    try {
      const { data } = await api.post(`/meetings/${id}/notes/generate`, {
        outputLanguage: targetLang,
        template: selectedTemplate,
      });
      setMeeting(data.meeting);
      if (data.meeting?.outputLanguage) {
        setSelectedOutputLanguage(data.meeting.outputLanguage);
      }
      setNotesSuccess('Meeting notes generated successfully.');
    } catch (err) {
      setError(err.response?.data?.error || t('notes.regenerateFailed'));
    } finally {
      setRegenerating(false);
    }
  };

  const handleGenerateSummaryOnly = async () => {
    if (summarizing) return;
    setSummarizing(true);
    setSummaryError('');
    setSummarySuccess('');
    try {
      const { data } = await api.post(`/meetings/${id}/summary/generate`, {
        outputLanguage: selectedOutputLanguage,
      });
      if (data?.meeting) {
        setMeeting(data.meeting);
      }
      setSummarySuccess('AI Summary generated independently.');
    } catch (err) {
      setSummaryError(err.response?.data?.error || 'Failed to generate AI Summary.');
    } finally {
      setSummarizing(false);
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

  const notes = meeting?.notes || {};
  const activeTranslation = useMemo(
    () =>
      activeTranslationLang === 'original'
        ? null
        : (meeting?.translations || []).find((tr) => tr.targetLanguage === activeTranslationLang) ||
          null,
    [meeting?.translations, activeTranslationLang]
  );

  const filteredActionItems = useMemo(() => {
    return (notes.actionItems || []).filter((item) => {
      if (taskStatusFilter !== 'all' && item.status !== taskStatusFilter) return false;
      if (taskPriorityFilter !== 'all' && (item.priority || 'medium') !== taskPriorityFilter) {
        return false;
      }
      return true;
    });
  }, [notes.actionItems, taskStatusFilter, taskPriorityFilter]);

  const manualHighlights = useMemo(
    () => (notes.highlights || []).filter((h) => Boolean(h?.isManual)),
    [notes.highlights]
  );

  const aiHighlights = useMemo(
    () => (notes.highlights || []).filter((h) => !h?.isManual),
    [notes.highlights]
  );

  const hasExistingTranslationForSelectedTarget = useMemo(
    () => (meeting?.translations || []).some((tr) => tr.targetLanguage === translateTarget),
    [meeting?.translations, translateTarget]
  );

  const transcriptSpeakers = useMemo(() => {
    const list = (meeting?.transcript || []).map((s) => s.speaker).filter(Boolean);
    return [...new Set(list)];
  }, [meeting?.transcript]);

  const filteredTranscript = useMemo(() => {
    const q = transcriptSearch.trim().toLowerCase();
    return (meeting?.transcript || []).filter((seg) => {
      if (transcriptSpeakerFilter !== 'all' && seg.speaker !== transcriptSpeakerFilter) {
        return false;
      }
      if (q) {
        const translatedRow = activeTranslation?.segments?.find(
          (ts) => ts.segmentId === seg.segmentId
        );
        const hay = `${seg.speaker || ''} ${seg.timestampLabel || ''} ${seg.text || ''} ${translatedRow?.translatedText || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [meeting?.transcript, transcriptSpeakerFilter, transcriptSearch, activeTranslation]);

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

  if (!meeting) {
    return null;
  }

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
                lang: formatLanguageDisplay(meeting.transcriptLanguage || 'auto'),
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
                        ? meeting.transcriptLanguage || 'auto'
                        : meeting.outputLanguage
                  ),
                })}
              </span>
            )}
            {meeting.template && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.08] text-slate-300">
                {getTemplateLabel(meeting.template)}
              </span>
            )}
            {typeof meeting.latencyMetrics?.avgEndToEndMs === 'number' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 font-mono text-[11px]">
                <Activity className="w-3 h-3" />
                Avg lag: {meeting.latencyMetrics.avgEndToEndMs}ms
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
                disabled={exportingPdf}
                onClick={async () => {
                  setExportingPdf(true);
                  try {
                    await exportMeetingToPdf(meeting);
                  } catch (err) {
                    setError(err?.message || 'Failed to export PDF.');
                  } finally {
                    setExportingPdf(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
              >
                {exportingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {exportingPdf ? 'Exporting...' : t('notes.downloadPdf')}
              </button>
              <button
                type="button"
                onClick={() => exportMeetingToMarkdown(meeting)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 text-xs font-medium transition-colors cursor-pointer"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                {t('notes.downloadMd')}
              </button>
              <button
                type="button"
                onClick={() => exportTranscriptToTxt(meeting)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 text-xs font-medium transition-colors cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                {t('notes.downloadTxt')}
              </button>
              <div className="inline-flex items-center rounded-lg bg-white/[0.05] border border-white/[0.08] overflow-hidden">
                <select
                  aria-label="Meeting Template"
                  value={selectedTemplate}
                  disabled={regenerating}
                  onChange={(e) => setSelectedTemplate(e.target.value)}
                  className="bg-transparent px-2 py-2 text-xs text-slate-300 focus:outline-none border-r border-white/[0.08]"
                >
                  {MEETING_TEMPLATES.map((tpl) => (
                    <option key={tpl.id} value={tpl.id} className="bg-[#0e1422] text-white">
                      {tpl.label}
                    </option>
                  ))}
                </select>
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

      {notesSuccess && !regenerating && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{notesSuccess}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Columns: Structured Notes */}
        <div className="lg:col-span-2 space-y-5">
          {/* 1. Meeting Summary (independent AI Summary controls) */}
          <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                {t('notes.sectionSummary')}
              </h2>
              {!isEditing && (
                <button
                  type="button"
                  disabled={summarizing}
                  onClick={handleGenerateSummaryOnly}
                  data-testid="notes-page-summary-btn"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-200 text-xs font-medium cursor-pointer disabled:opacity-60"
                >
                  {summarizing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  {summarizing
                    ? 'Summarizing...'
                    : notes.summary
                      ? 'Regenerate AI Summary'
                      : 'Generate AI Summary'}
                </button>
              )}
            </div>
            {summaryError && (
              <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
                {summaryError}
              </div>
            )}
            {summarySuccess && !summarizing && (
              <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200">
                {summarySuccess}
              </div>
            )}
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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                {t('notes.sectionActionItems')}
              </h2>
              {isEditing ? (
                <button
                  type="button"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      actionItems: [
                        ...d.actionItems,
                        { task: '', description: '', assignee: 'Unassigned', deadline: 'Unspecified', priority: 'medium', status: 'pending' },
                      ],
                    }))
                  }
                  className="inline-flex items-center gap-1 text-xs text-indigo-300 hover:text-indigo-200"
                >
                  <Plus className="w-3.5 h-3.5" /> {t('notes.addActionItem')}
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={taskStatusFilter}
                    onChange={(e) => setTaskStatusFilter(e.target.value)}
                    className="px-2 py-1 rounded bg-[#090d16] border border-white/[0.1] text-[11px] text-slate-300"
                  >
                    <option value="all">All Status</option>
                    <option value="pending">Pending</option>
                    <option value="in_progress">In Progress</option>
                    <option value="completed">Completed</option>
                  </select>
                  <select
                    value={taskPriorityFilter}
                    onChange={(e) => setTaskPriorityFilter(e.target.value)}
                    className="px-2 py-1 rounded bg-[#090d16] border border-white/[0.1] text-[11px] text-slate-300"
                  >
                    <option value="all">All Priority</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setNewTaskOpen((prev) => !prev)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-300 border border-indigo-500/30 text-[11px] font-medium cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Add Task
                  </button>
                </div>
              )}
            </div>

            {!isEditing && newTaskOpen && (
              <form
                onSubmit={handleCreateActionItem}
                className="p-3 rounded-xl bg-[#090d16] border border-indigo-500/30 grid grid-cols-1 sm:grid-cols-12 gap-2"
              >
                <input
                  type="text"
                  required
                  placeholder="Task title"
                  value={newTaskDraft.task}
                  onChange={(e) => setNewTaskDraft((d) => ({ ...d, task: e.target.value }))}
                  className="sm:col-span-5 px-2.5 py-1.5 rounded bg-[#0e1422] border border-white/[0.1] text-xs text-white"
                />
                <input
                  type="text"
                  placeholder="Assignee"
                  value={newTaskDraft.assignee}
                  onChange={(e) => setNewTaskDraft((d) => ({ ...d, assignee: e.target.value }))}
                  className="sm:col-span-3 px-2.5 py-1.5 rounded bg-[#0e1422] border border-white/[0.1] text-xs text-white"
                />
                <input
                  type="text"
                  placeholder="Deadline"
                  value={newTaskDraft.deadline}
                  onChange={(e) => setNewTaskDraft((d) => ({ ...d, deadline: e.target.value }))}
                  className="sm:col-span-2 px-2.5 py-1.5 rounded bg-[#0e1422] border border-white/[0.1] text-xs text-white"
                />
                <select
                  value={newTaskDraft.priority}
                  onChange={(e) => setNewTaskDraft((d) => ({ ...d, priority: e.target.value }))}
                  className="sm:col-span-2 px-2 py-1.5 rounded bg-[#0e1422] border border-white/[0.1] text-xs text-white"
                >
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
                <div className="sm:col-span-12 flex justify-end gap-2">
                  <button
                    type="submit"
                    className="px-3 py-1 rounded bg-indigo-600 text-white text-xs font-medium cursor-pointer"
                  >
                    Create Task
                  </button>
                </div>
              </form>
            )}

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
                      className="sm:col-span-4 px-2.5 py-1.5 rounded bg-[#0e1422] border border-white/[0.08] text-xs text-white"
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
                      className="sm:col-span-2 px-2.5 py-1.5 rounded bg-[#0e1422] border border-white/[0.08] text-xs text-white"
                    />
                    <select
                      value={item.priority || 'medium'}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          actionItems: d.actionItems.map((a, i) =>
                            i === idx ? { ...a, priority: e.target.value } : a
                          ),
                        }))
                      }
                      className="sm:col-span-2 px-2 py-1.5 rounded bg-[#0e1422] border border-white/[0.08] text-xs text-white"
                    >
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                    </select>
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
            ) : filteredActionItems.length > 0 ? (
              <div className="space-y-2.5">
                {webhooks.length > 0 && (
                  <div className="flex items-center justify-end gap-2 text-[11px] text-slate-400">
                    <span>Webhook Target:</span>
                    <select
                      value={selectedWebhookId}
                      onChange={(e) => setSelectedWebhookId(e.target.value)}
                      className="px-2 py-1 rounded bg-[#090d16] border border-white/[0.1] text-slate-200"
                    >
                      {webhooks.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.type})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {filteredActionItems.map((item, idx) => {
                  const latestDelivery =
                    item.webhookDeliveries?.[item.webhookDeliveries.length - 1] || null;
                  const succeededForSelected = item.webhookDeliveries?.find(
                    (d) => d.integrationId === selectedWebhookId && d.status === 'success'
                  );
                  return (
                    <div
                      key={item._id || idx}
                      className="p-3.5 rounded-xl bg-[#090d16] border border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase border ${
                              item.priority === 'high'
                                ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                                : item.priority === 'low'
                                  ? 'bg-slate-500/15 text-slate-300 border-slate-500/30'
                                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            }`}
                          >
                            {item.priority || 'medium'}
                          </span>
                          <p
                            className={`text-sm font-medium ${
                              item.status === 'completed'
                                ? 'line-through text-slate-500'
                                : 'text-slate-100'
                            }`}
                          >
                            {item.task}
                          </p>
                        </div>
                        {item.description && (
                          <p className="text-xs text-slate-400">{item.description}</p>
                        )}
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
                          {item.sourceTimestamp && (
                            <button
                              type="button"
                              onClick={() => jumpToTranscript(item.sourceTimestamp)}
                              className="font-mono text-[11px] text-indigo-300 hover:underline cursor-pointer"
                            >
                              @{item.sourceTimestamp}
                            </button>
                          )}
                        </div>
                        {latestDelivery && (
                          <p
                            className={`text-[11px] ${
                              latestDelivery.status === 'success' ? 'text-emerald-300' : 'text-rose-300'
                            }`}
                          >
                            {latestDelivery.status === 'success'
                              ? `Sent to ${latestDelivery.integrationName}${latestDelivery.externalId ? ` (${latestDelivery.externalId})` : ''}`
                              : `Webhook failed: ${latestDelivery.errorMessage}`}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggleActionStatus(item)}
                          className={`px-2.5 py-1 rounded-md text-xs font-medium border capitalize cursor-pointer ${
                            item.status === 'completed'
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                              : item.status === 'in_progress'
                                ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                                : 'bg-white/[0.04] text-slate-300 border-white/[0.1]'
                          }`}
                        >
                          {(item.status || 'pending').replace('_', ' ')}
                        </button>

                        {webhooks.length > 0 && item._id && (
                          <button
                            type="button"
                            disabled={sendingItemId === item._id || Boolean(succeededForSelected)}
                            onClick={() => handleDispatchWebhook(item._id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 border border-indigo-500/30 text-xs font-medium disabled:opacity-50 cursor-pointer"
                          >
                            {sendingItemId === item._id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : latestDelivery?.status === 'failed' ? (
                              <RefreshCw className="w-3 h-3" />
                            ) : (
                              <Send className="w-3 h-3" />
                            )}
                            {succeededForSelected
                              ? 'Sent'
                              : latestDelivery?.status === 'failed'
                                ? 'Retry'
                                : 'Send'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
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

          {/* Highlights & Bookmarks (Separated Manual Bookmarks & AI Highlights, Click to jump) */}
          <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white uppercase tracking-wider flex items-center gap-2">
                <Bookmark className="w-4 h-4 text-amber-400" />
                Highlights ({notes.highlights?.length || 0})
              </h2>
              <span className="text-[11px] text-slate-400">Select any highlight to jump in transcript</span>
            </div>

            <form onSubmit={handleAddHighlight} className="flex flex-col sm:flex-row gap-2">
              <select
                value={newHighlightCategory}
                onChange={(e) => setNewHighlightCategory(e.target.value)}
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
                value={newHighlightNote}
                onChange={(e) => setNewHighlightNote(e.target.value)}
                placeholder="Bookmark a moment or note..."
                className="flex-1 px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white placeholder-slate-500"
              />
              <button
                type="submit"
                disabled={addingHighlight || !newHighlightNote.trim()}
                className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
              >
                Add Highlight
              </button>
            </form>

            {notes.highlights?.length ? (
              <div className="space-y-4">
                {[
                  {
                    key: 'manual',
                    title: `Your Bookmarked Moments (${manualHighlights.length})`,
                    list: manualHighlights,
                  },
                  {
                    key: 'ai',
                    title: `AI-Detected Highlights (${aiHighlights.length})`,
                    list: aiHighlights,
                  },
                ]
                  .filter((group) => group.list.length > 0)
                  .map((group) => (
                    <div key={group.key} className="space-y-2">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        {group.title}
                      </h3>
                      <div className="space-y-2">
                        {group.list.map((h, idx) => (
                          <div
                            key={h._id || `${group.key}-${idx}`}
                            className="p-3 rounded-xl bg-[#090d16] hover:border-indigo-500/40 border border-white/[0.06] transition-colors space-y-1 flex items-start justify-between gap-2"
                          >
                            <button
                              type="button"
                              onClick={() => jumpToTranscript(h.timestampLabel, h.segmentId, h.startSeconds)}
                              className="flex-1 text-left space-y-1 cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-medium text-indigo-300">{h.speaker}</span>
                                  <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] capitalize text-slate-300">
                                    {(h.category || 'key_point').replace('_', ' ')}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] ${
                                      h.isManual
                                        ? 'bg-amber-500/15 text-amber-300'
                                        : 'bg-indigo-500/15 text-indigo-300'
                                    }`}
                                  >
                                    {h.isManual ? 'Bookmarked' : 'AI Highlight'}
                                  </span>
                                </div>
                                <span className="font-mono text-indigo-300 shrink-0">[{h.timestampLabel}] →</span>
                              </div>
                              <p className="text-xs sm:text-sm text-slate-200">{h.text}</p>
                              {h.note && h.note !== h.text && (
                                <p className="text-xs text-amber-300/90">Note: {h.note}</p>
                              )}
                            </button>
                            {h._id && (
                              <button
                                type="button"
                                aria-label="Delete highlight"
                                disabled={deletingHighlightId === h._id}
                                onClick={() => handleDeleteHighlight(h._id)}
                                className="p-1.5 rounded-lg text-slate-500 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer disabled:opacity-50 shrink-0"
                              >
                                {deletingHighlightId === h._id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
              </div>
            ) : (
              <p className="text-sm text-slate-500">No highlights recorded yet.</p>
            )}
          </section>
        </div>

        {/* Right Column: 7. Full Transcript + Non-Destructive Translation */}
        <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] flex flex-col max-h-[880px]">
          <div className="flex flex-col gap-2.5 mb-3 pb-3 border-b border-white/[0.07]">
            <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
              {t('notes.sectionTranscript', { count: meeting.transcript?.length || 0 })}
            </h2>

            {meeting.audioUrl && (
              <audio ref={audioRef} controls src={meeting.audioUrl} className="w-full h-9" />
            )}

            {meeting.transcript?.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Translate transcript language"
                  value={translateTarget}
                  onChange={(e) => setTranslateTarget(e.target.value)}
                  className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-slate-200"
                >
                  {TRANSCRIPT_LANGUAGES.filter((l) => l.code !== 'auto').map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={translating}
                  onClick={() => handleTranslateTranscript(null)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 border border-indigo-500/30 text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  {translating ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : hasExistingTranslationForSelectedTarget ? (
                    <RefreshCw className="w-3 h-3" />
                  ) : (
                    <Languages className="w-3 h-3" />
                  )}
                  {translating
                    ? 'Translating...'
                    : hasExistingTranslationForSelectedTarget
                      ? 'Regenerate Translation'
                      : 'Translate (Keep Original)'}
                </button>
              </div>
            )}

            {(meeting.transcript?.length || 0) > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[140px]">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    aria-label="Search transcript"
                    value={transcriptSearch}
                    onChange={(e) => setTranscriptSearch(e.target.value)}
                    placeholder="Search transcript lines..."
                    className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500/50"
                  />
                  {transcriptSearch && (
                    <button
                      type="button"
                      aria-label="Clear transcript search"
                      onClick={() => setTranscriptSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
                {transcriptSpeakers.length > 1 && (
                  <select
                    aria-label="Filter transcript by speaker"
                    value={transcriptSpeakerFilter}
                    onChange={(e) => setTranscriptSpeakerFilter(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-slate-200"
                  >
                    <option value="all">All Speakers</option>
                    {transcriptSpeakers.map((sp) => (
                      <option key={sp} value={sp}>
                        {sp}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {(meeting.translations || []).length > 0 && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTranslationLang('original');
                      setTranslationViewMode('original');
                    }}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer ${
                      activeTranslationLang === 'original' || translationViewMode === 'original'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-white/[0.05] text-slate-400 hover:text-white'
                    }`}
                  >
                    Original Only
                  </button>
                  {meeting.translations.map((tr) => (
                    <button
                      key={tr.targetLanguage}
                      type="button"
                      onClick={() => {
                        setActiveTranslationLang(tr.targetLanguage);
                        setTranslationViewMode((cur) => (cur === 'original' ? 'side_by_side' : cur));
                      }}
                      className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer ${
                        activeTranslationLang === tr.targetLanguage && translationViewMode !== 'original'
                          ? 'bg-indigo-600 text-white'
                          : 'bg-white/[0.05] text-slate-400 hover:text-white'
                      }`}
                    >
                      {tr.targetLabel || tr.targetLanguage.toUpperCase()}
                    </button>
                  ))}
                </div>

                {activeTranslation && (
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span className="text-slate-500">View:</span>
                    {[
                      { id: 'side_by_side', label: 'Side-by-Side' },
                      { id: 'translated_only', label: 'Translated Only' },
                      { id: 'original', label: 'Original' },
                    ].map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => setTranslationViewMode(mode.id)}
                        className={`px-2 py-0.5 rounded border cursor-pointer ${
                          translationViewMode === mode.id
                            ? 'bg-indigo-500/20 text-indigo-200 border-indigo-500/40'
                            : 'bg-white/[0.03] text-slate-400 border-white/[0.06] hover:text-white'
                        }`}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto space-y-3 pr-1">
            {meeting.transcript?.length ? (
              filteredTranscript.length === 0 ? (
                <div className="p-6 text-center space-y-2">
                  <p className="text-xs text-slate-400">No transcript segments match your search or speaker filter.</p>
                  <button
                    type="button"
                    onClick={() => {
                      setTranscriptSearch('');
                      setTranscriptSpeakerFilter('all');
                    }}
                    className="px-3 py-1 rounded-lg bg-white/[0.06] text-xs text-slate-200 cursor-pointer"
                  >
                    Clear Transcript Filter
                  </button>
                </div>
              ) : (
              filteredTranscript.map((seg) => {
                const palette = getSpeakerColor(seg.speaker);
                const isHighlighted = highlightedSegmentId === seg.segmentId;
                const translatedRow = activeTranslation?.segments?.find(
                  (ts) => ts.segmentId === seg.segmentId
                );
                const showOriginal =
                  translationViewMode !== 'translated_only' || !translatedRow?.translatedText;
                const showTranslated =
                  translationViewMode !== 'original' && Boolean(translatedRow?.translatedText);

                return (
                  <div
                    key={seg.segmentId}
                    ref={(el) => {
                      if (el) segmentRefs.current.set(seg.segmentId, el);
                    }}
                    className={`p-3 rounded-lg border space-y-1 transition-all ${
                      isHighlighted
                        ? 'bg-indigo-500/15 border-amber-400 ring-1 ring-amber-400/50'
                        : 'bg-[#090d16] border-white/[0.05]'
                    }`}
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
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          title="Translate this segment"
                          disabled={translatingSegmentId === seg.segmentId}
                          onClick={() => handleTranslateTranscript(seg.segmentId)}
                          className="p-1 rounded text-slate-500 hover:text-indigo-300 hover:bg-indigo-500/10 cursor-pointer disabled:opacity-40"
                        >
                          {translatingSegmentId === seg.segmentId ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Languages className="w-3 h-3" />
                          )}
                        </button>
                        <button
                          type="button"
                          title="Bookmark this segment"
                          onClick={() => handleBookmarkSegment(seg)}
                          className="p-1 rounded text-slate-500 hover:text-amber-300 hover:bg-amber-500/10 cursor-pointer"
                        >
                          <Bookmark className="w-3 h-3" />
                        </button>
                        <span className="text-[11px] font-mono text-slate-500">
                          [{seg.timestampLabel}]
                        </span>
                      </div>
                    </div>
                    {showOriginal && (
                      <p dir="auto" className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                        {seg.text}
                      </p>
                    )}
                    {showTranslated && (
                      <p dir="auto" className="text-xs sm:text-sm text-indigo-200/95 bg-indigo-500/[0.08] border-l-2 border-indigo-400 pl-2.5 py-1 mt-1 rounded-r">
                        {translatedRow.translatedText}
                      </p>
                    )}
                  </div>
                );
              })
              )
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
