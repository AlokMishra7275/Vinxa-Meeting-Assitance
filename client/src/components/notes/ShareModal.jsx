import { useEffect, useState } from 'react';
import {
  Copy,
  Check,
  Link2,
  ShieldOff,
  X,
  Loader2,
  RefreshCw,
  PauseCircle,
  PlayCircle,
  AlertTriangle,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { formatMeetingDateTime } from '../../utils/formatters.js';

const PRIVACY_OPTIONS = [
  { key: 'includeSummary', label: 'Meeting summary' },
  { key: 'includeKeyPoints', label: 'Key discussion points' },
  { key: 'includeDecisions', label: 'Decisions made' },
  { key: 'includeActionItems', label: 'Action items & owners' },
  { key: 'includeDeadlines', label: 'Deadlines & due dates' },
  { key: 'includeParticipants', label: 'Participants & speaker count' },
  { key: 'includeHighlights', label: 'Highlights & bookmarks' },
  { key: 'includeTranscript', label: 'Full speech transcript' },
];

export function ShareModal({ meeting, isOpen, onClose, onUpdated }) {
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [confirmAction, setConfirmAction] = useState(null); // 'regenerate' | 'revoke' | null

  const [policy, setPolicy] = useState({
    includeSummary: true,
    includeKeyPoints: true,
    includeDecisions: true,
    includeActionItems: true,
    includeDeadlines: false,
    includeParticipants: false,
    includeHighlights: false,
    includeTranscript: false,
  });
  const [expiryMode, setExpiryMode] = useState(''); // '' | 'never' | '1' | '24' | '168' | '720' | 'custom'
  const [customExpiresAt, setCustomExpiresAt] = useState('');

  useEffect(() => {
    if (meeting?.share) {
      setPolicy({
        includeSummary: meeting.share.includeSummary !== false,
        includeKeyPoints: meeting.share.includeKeyPoints !== false,
        includeDecisions: meeting.share.includeDecisions !== false,
        includeActionItems: meeting.share.includeActionItems !== false,
        includeDeadlines: Boolean(meeting.share.includeDeadlines),
        includeParticipants: Boolean(meeting.share.includeParticipants),
        includeHighlights: Boolean(meeting.share.includeHighlights),
        includeTranscript: Boolean(meeting.share.includeTranscript),
      });
      setExpiryMode('');
      setCustomExpiresAt('');
      setConfirmAction(null);
      setStatusMsg('');
      setError('');
    }
  }, [meeting?._id, isOpen]);

  if (!isOpen) return null;

  const hasToken = Boolean(meeting?.share?.token);
  const isEnabled = Boolean(meeting?.share?.enabled && hasToken);
  const isExpired =
    Boolean(meeting?.share?.expiresAt) &&
    new Date(meeting.share.expiresAt).getTime() <= Date.now();

  const shareUrl = hasToken ? `${window.location.origin}/share/${meeting.share.token}` : '';

  const buildPayload = () => {
    const payload = { ...policy };
    if (expiryMode === 'never') {
      payload.expiresAt = null;
    } else if (expiryMode === 'custom') {
      if (!customExpiresAt) {
        throw new Error('Select a custom expiration date and time.');
      }
      payload.expiresAt = new Date(customExpiresAt).toISOString();
    } else if (expiryMode) {
      payload.expiresInHours = Number(expiryMode);
    }
    return payload;
  };

  const handleEnableOrSave = async (overrideEnabled) => {
    setLoading(true);
    setError('');
    setStatusMsg('');
    try {
      const payload = buildPayload();
      if (typeof overrideEnabled === 'boolean') {
        payload.enabled = overrideEnabled;
      }
      const { data } = hasToken
        ? await api.patch(`/meetings/${meeting._id}/share`, payload)
        : await api.post(`/meetings/${meeting._id}/share`, payload);
      onUpdated({ ...meeting, share: data.share });
      setExpiryMode('');
      setStatusMsg(
        typeof overrideEnabled === 'boolean'
          ? overrideEnabled
            ? 'Share link enabled.'
            : 'Share link paused (temporarily disabled).'
          : 'Privacy & expiration settings saved.'
      );
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not update share settings.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegenerateConfirmed = async () => {
    setLoading(true);
    setError('');
    setStatusMsg('');
    try {
      const payload = buildPayload();
      const { data } = await api.post(`/meetings/${meeting._id}/share/regenerate`, payload);
      onUpdated({ ...meeting, share: data.share });
      setConfirmAction(null);
      setCopied(false);
      setStatusMsg('New share token generated. Previous link has been invalidated.');
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not regenerate token.');
    } finally {
      setLoading(false);
    }
  };

  const handleRevokeConfirmed = async () => {
    setLoading(true);
    setError('');
    setStatusMsg('');
    try {
      const { data } = await api.delete(`/meetings/${meeting._id}/share`);
      onUpdated({ ...meeting, share: data.share });
      setConfirmAction(null);
      setStatusMsg('Share link revoked permanently.');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not revoke share link.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const shareStatusLabel = !hasToken
    ? 'Revoked / Off'
    : isExpired
      ? 'Expired'
      : isEnabled
        ? 'Active'
        : 'Paused';

  const shareStatusClass =
    shareStatusLabel === 'Active'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : shareStatusLabel === 'Paused'
        ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
        : 'bg-rose-500/15 text-rose-300 border-rose-500/30';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div className="w-full max-w-xl rounded-2xl bg-[#0e1422] border border-white/[0.1] p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-indigo-500/15 text-indigo-300">
              <Link2 className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold text-white">Share Read-Only Notes</h3>
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${shareStatusClass}`}>
                  {shareStatusLabel}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Cryptographically random public token. Choose which sections guests may view.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
            {error}
          </div>
        )}
        {statusMsg && (
          <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200">
            {statusMsg}
          </div>
        )}

        {/* Privacy Controls */}
        <div className="p-3.5 rounded-xl bg-[#090d16] border border-white/[0.07] space-y-3">
          <p className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
            Owner Privacy Controls
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs text-slate-300">
            {PRIVACY_OPTIONS.map((opt) => (
              <label key={opt.key} className="flex items-center justify-between gap-2 cursor-pointer p-1.5 rounded hover:bg-white/[0.03]">
                <span>{opt.label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(policy[opt.key])}
                  onChange={(e) => setPolicy((p) => ({ ...p, [opt.key]: e.target.checked }))}
                  className="accent-indigo-500"
                />
              </label>
            ))}
          </div>

          <div className="pt-2.5 border-t border-white/[0.06] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-slate-400">Link Expiration</span>
              <select
                value={expiryMode}
                onChange={(e) => setExpiryMode(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-[#0e1422] border border-white/[0.1] text-xs text-slate-200"
              >
                <option value="">
                  Keep current ({meeting?.share?.expiresAt ? formatMeetingDateTime(meeting.share.expiresAt) : 'No expiration'})
                </option>
                <option value="never">No expiration</option>
                <option value="1">Expires in 1 hour</option>
                <option value="24">Expires in 24 hours</option>
                <option value="168">Expires in 7 days</option>
                <option value="720">Expires in 30 days</option>
                <option value="custom">Custom date &amp; time...</option>
              </select>
            </div>
            {expiryMode === 'custom' && (
              <input
                type="datetime-local"
                value={customExpiresAt}
                onChange={(e) => setCustomExpiresAt(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg bg-[#0e1422] border border-white/[0.1] text-xs text-white"
              />
            )}
          </div>
        </div>

        {hasToken ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={shareUrl}
                className="flex-1 px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs font-mono text-slate-200 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleCopy}
                disabled={!isEnabled || isExpired}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy Link'}
              </button>
            </div>

            {confirmAction && (
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2.5 text-xs">
                <div className="flex items-start gap-2 text-amber-200">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    {confirmAction === 'regenerate'
                      ? 'Regenerating creates a brand new share token and immediately breaks the previous link for anyone using it.'
                      : 'Revoking permanently deletes this token. Any existing recipients will immediately lose access.'}
                  </span>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmAction(null)}
                    className="px-3 py-1.5 rounded-lg bg-white/[0.06] text-slate-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={
                      confirmAction === 'regenerate'
                        ? handleRegenerateConfirmed
                        : handleRevokeConfirmed
                    }
                    className={`px-3 py-1.5 rounded-lg text-white font-medium cursor-pointer ${
                      confirmAction === 'revoke'
                        ? 'bg-rose-600 hover:bg-rose-500'
                        : 'bg-indigo-600 hover:bg-indigo-500'
                    }`}
                  >
                    {loading
                      ? 'Processing...'
                      : confirmAction === 'regenerate'
                        ? 'Confirm Regenerate'
                        : 'Confirm Revoke'}
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.07]">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleEnableOrSave()}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white cursor-pointer"
                >
                  Save Settings
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => handleEnableOrSave(!isEnabled)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-slate-200 cursor-pointer"
                >
                  {isEnabled ? (
                    <>
                      <PauseCircle className="w-3.5 h-3.5 text-amber-300" />
                      Disable Link
                    </>
                  ) : (
                    <>
                      <PlayCircle className="w-3.5 h-3.5 text-emerald-300" />
                      Enable Link
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => setConfirmAction('regenerate')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs font-medium text-indigo-300 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Regenerate
                </button>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => setConfirmAction('revoke')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/25 text-xs font-medium transition-colors cursor-pointer"
              >
                {loading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldOff className="w-3.5 h-3.5" />
                )}
                Revoke
              </button>
            </div>
          </div>
        ) : (
          <div className="p-4 rounded-xl bg-[#090d16] border border-white/[0.07] text-center space-y-3">
            <p className="text-sm text-slate-300">
              Sharing is currently disabled for this meeting.
            </p>
            <button
              type="button"
              disabled={loading}
              onClick={() => handleEnableOrSave(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Link2 className="w-4 h-4" />
              )}
              Generate Public Share Link
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
