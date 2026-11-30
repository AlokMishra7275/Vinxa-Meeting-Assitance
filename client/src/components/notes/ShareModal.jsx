import { useState } from 'react';
import { Copy, Check, Link2, ShieldOff, X, Loader2 } from 'lucide-react';
import { api } from '../../services/api.js';

export function ShareModal({ meeting, isOpen, onClose, onUpdated }) {
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const shareUrl =
    meeting?.share?.enabled && meeting?.share?.token
      ? `${window.location.origin}/share/${meeting.share.token}`
      : '';

  const handleEnableShare = async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.post(`/meetings/${meeting._id}/share`);
      onUpdated({ ...meeting, share: data.share });
    } catch (err) {
      setError(err.response?.data?.error || 'Could not enable share link.');
    } finally {
      setLoading(false);
    }
  };

  const handleRevokeShare = async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await api.delete(`/meetings/${meeting._id}/share`);
      onUpdated({ ...meeting, share: data.share });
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl bg-[#0e1422] border border-white/[0.1] p-6 shadow-2xl space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-indigo-500/15 text-indigo-300">
              <Link2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">Share Read-Only Notes</h3>
              <p className="text-xs text-slate-400">
                Anyone with this cryptographically secure link can view notes without signing in.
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

        {shareUrl ? (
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
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy Link'}
              </button>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-white/[0.07]">
              <p className="text-xs text-slate-400">
                Read-only access. Private IDs and editing controls are never exposed.
              </p>
              <button
                type="button"
                disabled={loading}
                onClick={handleRevokeShare}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/25 text-xs font-medium transition-colors"
              >
                {loading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldOff className="w-3.5 h-3.5" />
                )}
                Revoke Link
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
              onClick={handleEnableShare}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors"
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
