import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Calendar,
  Clock,
  Users,
  Copy,
  Check,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  Search,
  Printer,
  X,
} from 'lucide-react';
import { api } from '../services/api.js';
import { BrandLogo } from '../components/ui/BrandLogo.jsx';
import {
  formatDurationHuman,
  formatMeetingDateTime,
  getSpeakerColor,
} from '../utils/formatters.js';

export function ShareNotesPage() {
  const { shareToken } = useParams();
  const [meeting, setMeeting] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [errorStatus, setErrorStatus] = useState(null);
  const [copied, setCopied] = useState(false);
  const [txQuery, setTxQuery] = useState('');
  const [highlightedSegId, setHighlightedSegId] = useState(null);
  const segRefs = useRef(new Map());

  useEffect(() => {
    let mounted = true;
    async function loadShared() {
      try {
        const { data } = await api.get(`/share/${shareToken}`);
        if (mounted) {
          setMeeting(data.meeting);
        }
      } catch (err) {
        if (mounted) {
          setErrorStatus(err.response?.status || null);
          setError(
            err.response?.data?.error || 'This shared meeting link is invalid or has been revoked.'
          );
        }
      } finally {
        if (mounted) setLoading(false);
      }
    }
    loadShared();
    return () => {
      mounted = false;
    };
  }, [shareToken]);

  const handleCopyLink = async () => {
    await navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const policy = meeting?.sharePolicy || {};
  const showTranscript = Boolean(policy.includeTranscript);
  const filteredSharedTranscript = useMemo(() => {
    const q = txQuery.trim().toLowerCase();
    const list = meeting?.transcript || [];
    if (!q) return list;
    return list.filter((seg) =>
      `${seg.speaker || ''} ${seg.timestampLabel || ''} ${seg.text || ''}`.toLowerCase().includes(q)
    );
  }, [meeting?.transcript, txQuery]);

  const jumpToSharedSegment = (timestampLabel, segmentId) => {
    if (!showTranscript || !meeting?.transcript?.length) return;
    setTxQuery('');
    const match =
      (segmentId && meeting.transcript.find((s) => s.segmentId === segmentId)) ||
      meeting.transcript.find((s) => s.timestampLabel === timestampLabel) ||
      meeting.transcript.find((s) => s.timestampLabel >= timestampLabel);
    const key = match?.segmentId || match?.timestampLabel;
    if (!key) return;
    setHighlightedSegId(key);
    const node = segRefs.current.get(key);
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    setTimeout(() => {
      setHighlightedSegId((cur) => (cur === key ? null : cur));
    }, 4000);
  };

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      <header className="border-b border-white/[0.07] bg-[#0c111d]/90 backdrop-blur sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link to="/">
            <BrandLogo />
          </Link>
          <div className="flex items-center gap-3">
            <span className="hidden sm:inline-block px-2.5 py-1 rounded-full text-xs font-medium bg-white/[0.05] text-slate-300 border border-white/[0.08]">
              Read-only Shared Notes
            </span>
            {!error && meeting && (
              <>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-slate-200 text-xs font-medium transition-colors cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition-colors cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy Link'}
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8">
        {loading ? (
          <div className="flex items-center justify-center py-24">
            <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
          </div>
        ) : error ? (
          <div className="p-8 rounded-2xl bg-[#0e1422] border border-white/[0.08] text-center space-y-3 max-w-md mx-auto mt-12">
            <ShieldAlert className="w-10 h-10 text-rose-400 mx-auto" />
            <h1 className="text-lg font-semibold text-white">
              {errorStatus === 410 ? 'Shared Link Expired' : 'Link Unavailable'}
            </h1>
            <p className="text-sm text-slate-400">{error}</p>
            <Link
              to="/"
              className="inline-block mt-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium"
            >
              Go to Vinxa
            </Link>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="p-6 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
              <h1 dir="auto" className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
                {meeting.title}
              </h1>
              <div className="flex flex-wrap items-center gap-5 text-xs sm:text-sm text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-slate-500" />
                  {formatMeetingDateTime(meeting.startedAt)}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-slate-500" />
                  {formatDurationHuman(meeting.durationSeconds)}
                </span>
                {policy.includeParticipants && typeof meeting.speakerCount === 'number' && (
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-slate-500" />
                    {meeting.speakerCount} speakers
                  </span>
                )}
                {policy.expiresAt && (
                  <span className="text-xs text-amber-300/90">
                    Expires: {formatMeetingDateTime(policy.expiresAt)}
                  </span>
                )}
              </div>
            </div>

            <div className={`grid grid-cols-1 ${showTranscript ? 'lg:grid-cols-3' : ''} gap-6`}>
              <div className={`${showTranscript ? 'lg:col-span-2' : ''} space-y-5`}>
                {policy.includeSummary !== false && meeting.notes?.summary !== undefined && (
                  <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-2">
                    <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                      Meeting Summary
                    </h2>
                    <p dir="auto" className="text-sm text-slate-300 leading-relaxed">
                      {meeting.notes.summary || 'No summary provided.'}
                    </p>
                  </section>
                )}

                {policy.includeKeyPoints !== false && meeting.notes?.keyPoints !== undefined && (
                  <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
                    <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                      Key Discussion Points
                    </h2>
                    {meeting.notes.keyPoints.length > 0 ? (
                      <ul className="space-y-2 text-sm text-slate-300 list-disc pl-5">
                        {meeting.notes.keyPoints.map((pt, idx) => (
                          <li key={idx} dir="auto" className="leading-relaxed">
                            {pt}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm text-slate-500">No key discussion points recorded.</p>
                    )}
                  </section>
                )}

                {policy.includeDecisions !== false && meeting.notes?.decisions !== undefined && (
                  <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
                    <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                      Decisions Made
                    </h2>
                    {meeting.notes.decisions.length > 0 ? (
                      <ul className="space-y-2">
                        {meeting.notes.decisions.map((d, idx) => (
                          <li
                            key={idx}
                            dir="auto"
                            className="flex items-start gap-2.5 text-sm text-emerald-200 bg-emerald-500/[0.06] border border-emerald-500/20 rounded-lg px-3.5 py-2.5"
                          >
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                            <span>{d}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm text-slate-500">No decisions recorded.</p>
                    )}
                  </section>
                )}

                {policy.includeActionItems !== false && meeting.notes?.actionItems !== undefined && (
                  <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
                    <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                      Action Items
                    </h2>
                    {meeting.notes.actionItems.length > 0 ? (
                      <div className="space-y-2.5">
                        {meeting.notes.actionItems.map((item, idx) => (
                          <div
                            key={idx}
                            className="p-3.5 rounded-xl bg-[#090d16] border border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <div>
                              <p dir="auto" className="text-sm font-medium text-slate-100">{item.task}</p>
                              {item.description && (
                                <p dir="auto" className="text-xs text-slate-400 mt-0.5">{item.description}</p>
                              )}
                              <p className="text-xs text-slate-400 mt-1">
                                Owner: <strong className="text-slate-200">{item.assignee}</strong> ·
                                Due: <strong className="text-slate-200">{item.deadline}</strong>
                                {item.priority ? ` · Priority: ${item.priority}` : ''}
                              </p>
                            </div>
                            <span className="px-2.5 py-1 rounded-md text-xs font-medium bg-white/[0.05] text-slate-300 capitalize self-start sm:self-center">
                              {(item.status || 'pending').replace('_', ' ')}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-slate-500">No action items recorded.</p>
                    )}
                  </section>
                )}

                {policy.includeDeadlines && meeting.notes?.deadlines !== undefined && (
                  <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
                    <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                      Deadlines
                    </h2>
                    {meeting.notes.deadlines.length > 0 ? (
                      <ul className="space-y-2 text-sm">
                        {meeting.notes.deadlines.map((d, idx) => (
                          <li
                            key={idx}
                            className="p-2.5 rounded-lg bg-[#090d16] border border-white/[0.05] flex justify-between gap-2"
                          >
                            <span dir="auto" className="text-slate-200">{d.item}</span>
                            <span className="text-xs font-mono text-amber-300 shrink-0">
                              {d.date || 'Unspecified'}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm text-slate-500">No deadlines specified.</p>
                    )}
                  </section>
                )}

                {policy.includeParticipants && meeting.notes?.participants !== undefined && (
                  <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
                    <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                      Participants
                    </h2>
                    {meeting.notes.participants.length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {meeting.notes.participants.map((p, idx) => {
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
                      <p className="text-sm text-slate-500">No participants listed.</p>
                    )}
                  </section>
                )}

                {policy.includeHighlights && meeting.notes?.highlights !== undefined && (
                  <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
                    <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                      Highlights
                    </h2>
                    {meeting.notes.highlights.length > 0 ? (
                      <div className="space-y-2">
                        {meeting.notes.highlights.map((h, idx) => (
                          <div
                            key={idx}
                            onClick={() => showTranscript && jumpToSharedSegment(h.timestampLabel, h.segmentId)}
                            className={`p-3 rounded-xl bg-[#090d16] border border-white/[0.06] space-y-1 ${
                              showTranscript ? 'hover:border-indigo-500/40 cursor-pointer transition-colors' : ''
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-medium text-indigo-300">{h.speaker}</span>
                                <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] capitalize text-slate-300">
                                  {(h.category || 'key_point').replace('_', ' ')}
                                </span>
                              </div>
                              <span className="font-mono text-slate-500">
                                [{h.timestampLabel}]{showTranscript ? ' →' : ''}
                              </span>
                            </div>
                            <p dir="auto" className="text-sm text-slate-200">{h.text}</p>
                            {h.note && <p dir="auto" className="text-xs text-amber-300/90">Note: {h.note}</p>}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-sm text-slate-500">No highlights recorded.</p>
                    )}
                  </section>
                )}
              </div>

              {showTranscript && (
                <section className="p-5 rounded-2xl bg-[#0e1422] border border-white/[0.08] flex flex-col max-h-[720px]">
                  <div className="flex flex-col gap-2.5 mb-3">
                    <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                      Transcript ({meeting.transcript?.length || 0})
                    </h2>
                    {(meeting.transcript?.length || 0) > 0 && (
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          aria-label="Search shared transcript"
                          value={txQuery}
                          onChange={(e) => setTxQuery(e.target.value)}
                          placeholder="Search transcript..."
                          className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500/50"
                        />
                        {txQuery && (
                          <button
                            type="button"
                            aria-label="Clear shared transcript search"
                            onClick={() => setTxQuery('')}
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex-1 overflow-y-auto space-y-3 pr-1">
                    {meeting.transcript?.length ? (
                      filteredSharedTranscript.length === 0 ? (
                        <p className="text-xs text-slate-400 py-4 text-center">
                          No transcript lines match &ldquo;{txQuery}&rdquo;.
                        </p>
                      ) : (
                        filteredSharedTranscript.map((seg, idx) => {
                          const palette = getSpeakerColor(seg.speaker);
                          const refKey = seg.segmentId || seg.timestampLabel || String(idx);
                          const isTarget = highlightedSegId === refKey;
                          return (
                            <div
                              key={idx}
                              ref={(el) => {
                                if (el) segRefs.current.set(refKey, el);
                              }}
                              className={`p-3 rounded-lg border space-y-1 transition-all ${
                                isTarget
                                  ? 'bg-indigo-500/15 border-amber-400 ring-1 ring-amber-400/50'
                                  : 'bg-[#090d16] border-white/[0.05]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <span className={`text-xs font-medium ${palette.text}`}>
                                    {seg.speaker}
                                  </span>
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
                              <p dir="auto" className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                                {seg.text}
                              </p>
                            </div>
                          );
                        })
                      )
                    ) : (
                      <p className="text-sm text-slate-500">No transcript available.</p>
                    )}
                  </div>
                </section>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
