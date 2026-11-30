import { useEffect, useState } from 'react';
import { Save, Loader2, CheckCircle2, Server } from 'lucide-react';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';

export function SettingsPage() {
  const { user, setUser } = useAuth();
  const [name, setName] = useState(user?.name || '');
  const [defaultAudioSource, setDefaultAudioSource] = useState(
    user?.preferences?.defaultAudioSource || 'microphone'
  );
  const [autoScrollTranscript, setAutoScrollTranscript] = useState(
    user?.preferences?.autoScrollTranscript ?? true
  );
  const [autoGenerateNotes, setAutoGenerateNotes] = useState(
    user?.preferences?.autoGenerateNotes ?? true
  );
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [health, setHealth] = useState(null);

  useEffect(() => {
    api
      .get('/health')
      .then(({ data }) => setHealth(data))
      .catch(() => setHealth(null));
  }, []);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setSavedBanner(false);
    try {
      const { data } = await api.patch('/auth/preferences', {
        name,
        defaultAudioSource,
        autoScrollTranscript,
        autoGenerateNotes,
      });
      setUser(data.user);
      setSavedBanner(true);
      setTimeout(() => setSavedBanner(false), 3000);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">Settings</h1>
        <p className="text-sm text-slate-400 mt-1">
          Configure your default recording workspace behavior and inspect backend service health.
        </p>
      </div>

      <form
        onSubmit={handleSave}
        className="p-6 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-5"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Display Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-indigo-500/60"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Default Audio Source
            </label>
            <select
              value={defaultAudioSource}
              onChange={(e) => setDefaultAudioSource(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-indigo-500/60"
            >
              <option value="microphone">Microphone</option>
              <option value="tab">Browser Tab</option>
              <option value="combined">Mic + Browser Tab</option>
            </select>
          </div>

          <label className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-[#090d16] border border-white/[0.06] cursor-pointer">
            <div>
              <p className="text-sm font-medium text-slate-200">Auto-scroll live transcript</p>
              <p className="text-xs text-slate-400">
                Automatically keep the newest recognized speech in view.
              </p>
            </div>
            <input
              type="checkbox"
              checked={autoScrollTranscript}
              onChange={(e) => setAutoScrollTranscript(e.target.checked)}
              className="w-4 h-4 accent-indigo-500"
            />
          </label>

          <label className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-[#090d16] border border-white/[0.06] cursor-pointer">
            <div>
              <p className="text-sm font-medium text-slate-200">Auto-generate AI notes on stop</p>
              <p className="text-xs text-slate-400">
                Compile summary, decisions, and action items immediately when recording stops.
              </p>
            </div>
            <input
              type="checkbox"
              checked={autoGenerateNotes}
              onChange={(e) => setAutoGenerateNotes(e.target.checked)}
              className="w-4 h-4 accent-indigo-500"
            />
          </label>
        </div>

        <div className="flex items-center justify-between pt-2">
          {savedBanner ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
              <CheckCircle2 className="w-4 h-4" />
              Settings saved
            </span>
          ) : (
            <span />
          )}
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium cursor-pointer"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save Preferences
          </button>
        </div>
      </form>

      {/* Backend Provider Diagnostics */}
      <div className="p-6 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Server className="w-4 h-4 text-indigo-400" />
          Backend Service Status
        </div>
        {health ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#090d16] border border-white/[0.06]">
              <p className="text-slate-400">MongoDB Atlas</p>
              <p
                className={`mt-1 font-medium ${
                  health.databaseConnected ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {health.databaseConnected ? 'Connected' : 'Disconnected'}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-[#090d16] border border-white/[0.06]">
              <p className="text-slate-400">Streaming STT</p>
              <p
                className={`mt-1 font-medium ${
                  health.providers?.sttConfigured ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {health.providers?.sttConfigured
                  ? `Ready (${health.providers.sttProvider})`
                  : 'Missing DEEPGRAM_API_KEY'}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-[#090d16] border border-white/[0.06]">
              <p className="text-slate-400">AI Summarization</p>
              <p
                className={`mt-1 font-medium ${
                  health.providers?.aiConfigured ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {health.providers?.aiConfigured
                  ? `Ready (${health.providers.aiProvider})`
                  : 'Missing Gemini/OpenAI Key'}
              </p>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500">Checking backend health...</p>
        )}
      </div>
    </div>
  );
}
