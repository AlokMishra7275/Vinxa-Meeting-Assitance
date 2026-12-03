import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Search,
  Sparkles,
  Loader2,
  ArrowRight,
  Send,
  MessageSquare,
  Trash2,
  Bot,
  User as UserIcon,
  AlertCircle,
  Calendar,
  Layers,
} from 'lucide-react';
import { api } from '../services/api.js';
import { useI18n } from '../context/I18nContext.jsx';
import { formatMeetingDate } from '../utils/formatters.js';

const STARTER_PROMPTS = [
  'What decisions did we make in our last meeting?',
  'Who is responsible for completing the pending tasks?',
  'What deadlines were discussed across our meetings?',
  'Compare the decisions from our last two meetings.',
  'What blockers or risks were mentioned?',
];

function renderInlineBold(text) {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function FormattedChatText({ content }) {
  const lines = String(content || '').split('\n');
  const elements = [];
  let bulletBuffer = [];

  const flushBullets = (keyPrefix) => {
    if (bulletBuffer.length === 0) return;
    elements.push(
      <ul key={`ul-${keyPrefix}`} className="list-disc pl-5 space-y-1 my-1.5 text-slate-200">
        {bulletBuffer.map((item, i) => (
          <li key={i} className="leading-relaxed">
            {renderInlineBold(item)}
          </li>
        ))}
      </ul>
    );
    bulletBuffer = [];
  };

  lines.forEach((rawLine, idx) => {
    const trimmed = rawLine.trim();
    const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      bulletBuffer.push(bulletMatch[1]);
      return;
    }
    flushBullets(idx);
    if (!trimmed) {
      elements.push(<div key={`sp-${idx}`} className="h-2" />);
    } else {
      elements.push(
        <p key={`p-${idx}`} className="leading-relaxed">
          {renderInlineBold(rawLine)}
        </p>
      );
    }
  });
  flushBullets('end');

  return <div className="space-y-1 text-sm text-slate-100">{elements}</div>;
}

export function SearchPage() {
  const { t } = useI18n();
  const [activeTab, setActiveTab] = useState('chat'); // 'chat' | 'search'

  // Chat state
  const [messages, setMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState('');
  const [contextMode, setContextMode] = useState('all'); // 'all' | 'recent' | 'specific'
  const [selectedMeetingId, setSelectedMeetingId] = useState('');
  const [userMeetings, setUserMeetings] = useState([]);
  const [meetingsLoaded, setMeetingsLoaded] = useState(false);
  const chatBottomRef = useRef(null);
  const textareaRef = useRef(null);

  // Classic AI Meeting Search state (preserved cleanly)
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    api
      .get('/meetings?sort=newest')
      .then(({ data }) => {
        if (cancelled) return;
        const list = Array.isArray(data?.meetings) ? data.meetings : [];
        setUserMeetings(list);
        if (list.length > 0) {
          setSelectedMeetingId((prev) => prev || list[0]._id);
        }
      })
      .catch(() => {
        if (!cancelled) setUserMeetings([]);
      })
      .finally(() => {
        if (!cancelled) setMeetingsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'chat') {
      chatBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, chatLoading, activeTab]);

  const sendChatMessage = async (
    overrideText = null,
    { modeOverride = null, meetingIdOverride = null } = {}
  ) => {
    const text = String(overrideText !== null ? overrideText : chatInput).trim();
    if (!text || chatLoading) return;

    const effectiveMode = modeOverride || contextMode;
    const effectiveMeetingId =
      effectiveMode === 'specific' ? meetingIdOverride || selectedMeetingId : null;

    if (effectiveMode === 'specific' && !effectiveMeetingId) {
      setChatError('Please select a specific meeting before sending your question.');
      return;
    }

    const userMsg = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      content: text,
    };

    const historyPayload = messages
      .filter((m) => !m.isError)
      .slice(-10)
      .map((m) => ({
        role: m.role,
        content: m.content,
        ...(m.role === 'assistant' && m.referencedMeetings?.length
          ? {
              referencedMeetings: m.referencedMeetings.map((rm) => ({
                meetingId: rm.meetingId,
                title: rm.title,
              })),
            }
          : {}),
      }));

    setMessages((prev) => [...prev, userMsg]);
    if (overrideText === null) setChatInput('');
    setChatError('');
    setChatLoading(true);

    try {
      const payload = {
        message: text,
        history: historyPayload,
        contextMode: effectiveMode,
        ...(effectiveMeetingId ? { meetingId: effectiveMeetingId } : {}),
      };
      const { data } = await api.post('/chat', payload);

      const assistantMsg = {
        id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        content: data.reply || 'No response received.',
        referencedMeetings: data.referencedMeetings || [],
        clarificationCandidates: data.clarificationCandidates || [],
        needsClarification: Boolean(data.needsClarification),
        originalQuestion: text,
        citations: data.citations || [],
        totalMeetingsScanned: data.totalMeetingsScanned ?? null,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      const errMsg =
        err.response?.data?.error ||
        'Unable to reach Vinxa AI right now. Please check your connection and try again.';
      setChatError(errMsg);
    } finally {
      setChatLoading(false);
      textareaRef.current?.focus();
    }
  };

  const handleSelectClarificationCandidate = (candidate, originalQuestion) => {
    setContextMode('specific');
    setSelectedMeetingId(candidate.meetingId);
    const followUpPrompt = originalQuestion || `Summarize key points from ${candidate.title}`;
    sendChatMessage(followUpPrompt, {
      modeOverride: 'specific',
      meetingIdOverride: candidate.meetingId,
    });
  };

  const handleChatKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendChatMessage();
    }
  };

  const handleClearChat = () => {
    setMessages([]);
    setChatError('');
    setChatInput('');
    textareaRef.current?.focus();
  };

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
    <div className="space-y-5">
      {/* Header + Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">{t('search.title')}</h1>
          <p className="text-sm text-slate-400 mt-1">{t('search.subtitle')}</p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <div
            role="tablist"
            aria-label="Search interface mode"
            className="inline-flex items-center p-1 rounded-xl bg-[#0e1422] border border-white/[0.08]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'chat'}
              onClick={() => setActiveTab('chat')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'chat'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              AI Chat
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'search'}
              onClick={() => setActiveTab('search')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'search'
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              Transcript Search
            </button>
          </div>

          {activeTab === 'chat' && messages.length > 0 && (
            <button
              type="button"
              onClick={handleClearChat}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0e1422] hover:bg-white/[0.06] border border-white/[0.08] text-xs font-medium text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear Chat
            </button>
          )}
        </div>
      </div>

      {/* ==================== TAB 1: CONVERSATIONAL AI MEETING CHAT ==================== */}
      {activeTab === 'chat' && (
        <div className="flex flex-col h-[calc(100vh-14.5rem)] min-h-[480px] max-h-[760px] rounded-2xl bg-[#0e1422] border border-white/[0.08] overflow-hidden">
          {/* Messages Scroll Area */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
            {messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-xl mx-auto space-y-5 py-6">
                <div className="w-12 h-12 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center">
                  <Sparkles className="w-6 h-6 text-indigo-400" />
                </div>
                <div className="space-y-1.5">
                  <h2 className="text-lg font-semibold text-white">{t('search.askBtn')}</h2>
                  <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                    Chat across all your recorded meetings. Ask about decisions, pending action items, deadlines, blockers, or compare discussions across sessions.
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {STARTER_PROMPTS.map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      disabled={chatLoading}
                      onClick={() => sendChatMessage(sample)}
                      className="text-left px-3 py-2 rounded-xl bg-[#090d16] hover:bg-indigo-500/10 border border-white/[0.08] hover:border-indigo-500/35 text-xs text-slate-300 hover:text-indigo-200 transition-colors cursor-pointer"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                {messages.map((msg) =>
                  msg.role === 'user' ? (
                    <div key={msg.id} className="flex justify-end gap-2.5">
                      <div className="max-w-[85%] sm:max-w-[75%] px-4 py-3 rounded-2xl rounded-br-sm bg-indigo-600 text-white text-sm leading-relaxed whitespace-pre-wrap break-words shadow-sm">
                        {msg.content}
                      </div>
                      <div className="w-7 h-7 rounded-lg bg-white/[0.08] border border-white/[0.1] flex items-center justify-center shrink-0 mt-1">
                        <UserIcon className="w-3.5 h-3.5 text-slate-300" />
                      </div>
                    </div>
                  ) : (
                    <div key={msg.id} className="flex justify-start gap-2.5">
                      <div className="w-7 h-7 rounded-lg bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center shrink-0 mt-1">
                        <Bot className="w-3.5 h-3.5 text-indigo-300" />
                      </div>
                      <div className="max-w-[88%] sm:max-w-[82%] p-4 rounded-2xl rounded-bl-sm bg-[#090d16] border border-white/[0.08] space-y-3 min-w-0">
                        <FormattedChatText content={msg.content} />

                        {msg.needsClarification && msg.clarificationCandidates?.length > 0 && (
                          <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-medium text-amber-300 mr-1">
                              Clarify scope:
                            </span>
                            {msg.clarificationCandidates.map((cand) => (
                              <button
                                key={`clarify-${cand.meetingId}`}
                                type="button"
                                disabled={chatLoading}
                                onClick={() =>
                                  handleSelectClarificationCandidate(cand, msg.originalQuestion)
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-[11px] text-amber-200 transition-colors cursor-pointer disabled:opacity-50"
                              >
                                <span className="truncate max-w-[180px]">{cand.title}</span>
                                <span className="text-amber-300/75">
                                  ({formatMeetingDate(cand.startedAt)})
                                </span>
                              </button>
                            ))}
                          </div>
                        )}

                        {msg.referencedMeetings?.length > 0 && (
                          <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-medium text-slate-400 mr-1">
                              Sources:
                            </span>
                            {msg.referencedMeetings.map((rm) => (
                              <Link
                                key={rm.meetingId}
                                to={`/app/meetings/${rm.meetingId}`}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-indigo-500/10 hover:bg-indigo-500/20 border border-indigo-500/25 text-[11px] text-indigo-200 transition-colors"
                              >
                                <span className="truncate max-w-[180px]">{rm.title}</span>
                                <span className="text-slate-400">
                                  ({formatMeetingDate(rm.startedAt)})
                                </span>
                                <ArrowRight className="w-3 h-3 shrink-0" />
                              </Link>
                            ))}
                          </div>
                        )}

                        {msg.citations?.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                            {msg.citations.slice(0, 4).map((c, cIdx) => (
                              <Link
                                key={`${c.meetingId}-${cIdx}`}
                                to={`/app/meetings/${c.meetingId}?ts=${encodeURIComponent(c.timestampLabel || '')}${
                                  c.segmentId ? `&segment=${encodeURIComponent(c.segmentId)}` : ''
                                }`}
                                className="p-2.5 rounded-xl bg-[#0e1422] hover:border-indigo-500/40 border border-white/[0.06] text-[11px] space-y-1 transition-colors"
                              >
                                <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                                  <span className="truncate">{c.title}</span>
                                  <span className="shrink-0">{formatMeetingDate(c.startedAt)}</span>
                                </div>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-medium text-slate-200 truncate">
                                    {c.speaker}
                                  </span>
                                  <span className="font-mono text-indigo-300 shrink-0">
                                    [{c.timestampLabel}]
                                  </span>
                                </div>
                                <p className="text-slate-400 line-clamp-2">{c.excerpt}</p>
                              </Link>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )
                )}

                {chatLoading && (
                  <div
                    data-testid="chat-typing-indicator"
                    className="flex justify-start gap-2.5"
                  >
                    <div className="w-7 h-7 rounded-lg bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center shrink-0 mt-1">
                      <Bot className="w-3.5 h-3.5 text-indigo-300" />
                    </div>
                    <div className="px-4 py-3 rounded-2xl rounded-bl-sm bg-[#090d16] border border-white/[0.08] inline-flex items-center gap-2 text-xs text-slate-300">
                      <Loader2 className="w-3.5 h-3.5 text-indigo-400 animate-spin" />
                      <span>Searching meetings and thinking...</span>
                    </div>
                  </div>
                )}
              </>
            )}
            <div ref={chatBottomRef} />
          </div>

          {/* Inline Chat Error Banner */}
          {chatError && (
            <div
              role="alert"
              className="mx-4 mb-2 px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-2 text-xs text-rose-200"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span className="truncate">{chatError}</span>
              </div>
              <button
                type="button"
                onClick={() => setChatError('')}
                className="text-rose-300 hover:text-white shrink-0 font-medium cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Optional Meeting Context Selector + Chat Composer */}
          <div className="p-3 sm:p-4 border-t border-white/[0.07] bg-[#0c111d] space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 mr-1">
                <Layers className="w-3.5 h-3.5 text-indigo-400" />
                <span>Context:</span>
              </div>
              <div
                role="group"
                aria-label="Meeting context scope"
                className="inline-flex flex-wrap items-center gap-1.5"
              >
                {[
                  { id: 'all', label: 'All Meetings' },
                  { id: 'recent', label: 'Recent Meetings' },
                  { id: 'specific', label: 'Specific Meeting' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`context-mode-${opt.id}`}
                    onClick={() => {
                      setContextMode(opt.id);
                      if (opt.id === 'specific' && !selectedMeetingId && userMeetings.length > 0) {
                        setSelectedMeetingId(userMeetings[0]._id);
                      }
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                      contextMode === opt.id
                        ? 'bg-indigo-600/25 border-indigo-500/50 text-indigo-200'
                        : 'bg-[#090d16] border-white/[0.08] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {contextMode === 'specific' && (
                <div className="flex items-center gap-1.5 w-full sm:w-auto sm:flex-1 sm:min-w-[220px] sm:max-w-xs">
                  <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <select
                    aria-label="Select specific meeting"
                    data-testid="specific-meeting-select"
                    value={selectedMeetingId}
                    onChange={(e) => setSelectedMeetingId(e.target.value)}
                    disabled={!meetingsLoaded || userMeetings.length === 0}
                    className="w-full px-2.5 py-1 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-slate-100 focus:outline-none focus:border-indigo-500/60"
                  >
                    {userMeetings.length === 0 ? (
                      <option value="">No recorded meetings available</option>
                    ) : (
                      userMeetings.map((m) => (
                        <option key={m._id} value={m._id}>
                          {m.title} ({formatMeetingDate(m.startedAt)})
                        </option>
                      ))
                    )}
                  </select>
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendChatMessage();
              }}
              className="flex items-end gap-2.5"
            >
              <textarea
                ref={textareaRef}
                rows={1}
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={handleChatKeyDown}
                aria-label="Ask a question about your meetings"
                placeholder="Ask a question about your meetings (Enter to send, Shift+Enter for new line)..."
                className="flex-1 min-h-[44px] max-h-36 px-3.5 py-2.5 rounded-xl bg-[#090d16] border border-white/[0.1] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500/60 resize-y"
              />
              <button
                type="submit"
                disabled={
                  chatLoading ||
                  !chatInput.trim() ||
                  (contextMode === 'specific' && !selectedMeetingId)
                }
                aria-label="Send message"
                className="inline-flex items-center justify-center gap-1.5 h-[44px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {chatLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">Send</span>
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: EXISTING AI MEETING SEARCH ==================== */}
      {activeTab === 'search' && (
        <div className="space-y-6">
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
      )}
    </div>
  );
}
