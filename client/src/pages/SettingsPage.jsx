import { useEffect, useState } from 'react';
import { Save, Loader2, CheckCircle2, Server } from 'lucide-react';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useI18n } from '../context/I18nContext.jsx';
import {
  INTERFACE_LANGUAGES,
  OUTPUT_LANGUAGES,
  TRANSCRIPT_LANGUAGES,
} from '../utils/languages.js';

export function SettingsPage() {
  const { user, setUser } = useAuth();
  const { interfaceLanguage, setInterfaceLanguage, t } = useI18n();
  const [name, setName] = useState(user?.name || '');
  const [selectedUiLang, setSelectedUiLang] = useState(
    user?.preferences?.interfaceLanguage || interfaceLanguage || 'en'
  );
  const [defaultAudioSource, setDefaultAudioSource] = useState(
    user?.preferences?.defaultAudioSource || 'microphone'
  );
  const [defaultTranscriptLanguage, setDefaultTranscriptLanguage] = useState(
    user?.preferences?.defaultTranscriptLanguage || 'en'
  );
  const [defaultOutputLanguage, setDefaultOutputLanguage] = useState(
    user?.preferences?.defaultOutputLanguage || 'same'
  );
  const [autoScrollTranscript, setAutoScrollTranscript] = useState(
    user?.preferences?.autoScrollTranscript ?? true
  );
  const [autoGenerateNotes, setAutoGenerateNotes] = useState(
    user?.preferences?.autoGenerateNotes ?? true
  );
  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [errorBanner, setErrorBanner] = useState('');
  const [health, setHealth] = useState(null);

  useEffect(() => {
    api
      .get('/health')
      .then(({ data }) => setHealth(data))
      .catch(() => setHealth(null));
  }, []);

  const handleUiLangChange = (val) => {
    setSelectedUiLang(val);
    setInterfaceLanguage(val);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setSavedBanner(false);
    setErrorBanner('');
    try {
      const { data } = await api.patch('/auth/preferences', {
        name,
        defaultAudioSource,
        autoScrollTranscript,
        autoGenerateNotes,
        interfaceLanguage: selectedUiLang,
        defaultTranscriptLanguage,
        defaultOutputLanguage,
      });
      setUser(data.user);
      setInterfaceLanguage(data.user?.preferences?.interfaceLanguage || selectedUiLang);
      setSavedBanner(true);
      setTimeout(() => setSavedBanner(false), 3000);
    } catch (err) {
      setErrorBanner(err.response?.data?.error || t('settings.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">{t('settings.title')}</h1>
        <p className="text-sm text-slate-400 mt-1">{t('settings.subtitle')}</p>
      </div>

      <form
        onSubmit={handleSave}
        className="p-6 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-5"
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              {t('settings.displayName')}
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-indigo-500/60"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {t('settings.interfaceLanguage')}
              </label>
              <select
                value={selectedUiLang}
                onChange={(e) => handleUiLangChange(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-indigo-500/60"
              >
                {INTERFACE_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {t('settings.defaultAudioSource')}
              </label>
              <select
                value={defaultAudioSource}
                onChange={(e) => setDefaultAudioSource(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-indigo-500/60"
              >
                <option value="microphone">{t('sources.microphoneTitle')}</option>
                <option value="tab">{t('sources.tabTitle')}</option>
                <option value="combined">{t('sources.combinedTitle')}</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {t('settings.defaultTranscriptLanguage')}
              </label>
              <select
                value={defaultTranscriptLanguage}
                onChange={(e) => setDefaultTranscriptLanguage(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-indigo-500/60"
              >
                {TRANSCRIPT_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                    {lang.nativeLabel !== lang.label && lang.code !== 'auto'
                      ? ` (${lang.nativeLabel})`
                      : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                {t('settings.defaultOutputLanguage')}
              </label>
              <select
                value={defaultOutputLanguage}
                onChange={(e) => setDefaultOutputLanguage(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#090d16] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-indigo-500/60"
              >
                {OUTPUT_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-[#090d16] border border-white/[0.06] cursor-pointer">
            <div>
              <p className="text-sm font-medium text-slate-200">{t('settings.autoScrollTitle')}</p>
              <p className="text-xs text-slate-400">{t('settings.autoScrollDesc')}</p>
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
              <p className="text-sm font-medium text-slate-200">{t('settings.autoGenerateTitle')}</p>
              <p className="text-xs text-slate-400">{t('settings.autoGenerateDesc')}</p>
            </div>
            <input
              type="checkbox"
              checked={autoGenerateNotes}
              onChange={(e) => setAutoGenerateNotes(e.target.checked)}
              className="w-4 h-4 accent-indigo-500"
            />
          </label>
        </div>

        {errorBanner && (
          <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
            {errorBanner}
          </div>
        )}

        <div className="flex items-center justify-between pt-2">
          {savedBanner ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
              <CheckCircle2 className="w-4 h-4" />
              {t('settings.saved')}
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
            {t('settings.savePreferences')}
          </button>
        </div>
      </form>

      {/* Backend Provider Diagnostics */}
      <div className="p-6 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Server className="w-4 h-4 text-indigo-400" />
          {t('settings.backendStatus')}
        </div>
        {health ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#090d16] border border-white/[0.06]">
              <p className="text-slate-400">{t('settings.mongoLabel')}</p>
              <p
                className={`mt-1 font-medium ${
                  health.databaseConnected ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {health.databaseConnected ? t('settings.connected') : t('settings.disconnected')}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-[#090d16] border border-white/[0.06]">
              <p className="text-slate-400">{t('settings.sttLabel')}</p>
              <p
                className={`mt-1 font-medium ${
                  health.providers?.sttConfigured ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {health.providers?.sttConfigured
                  ? t('settings.ready', { provider: health.providers.sttProvider })
                  : t('settings.missingDeepgram')}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-[#090d16] border border-white/[0.06]">
              <p className="text-slate-400">{t('settings.aiLabel')}</p>
              <p
                className={`mt-1 font-medium ${
                  health.providers?.aiConfigured ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {health.providers?.aiConfigured
                  ? t('settings.ready', { provider: health.providers.aiProvider })
                  : t('settings.missingAiKey')}
              </p>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500">{t('settings.checkingHealth')}</p>
        )}
      </div>
    </div>
  );
}
