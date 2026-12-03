import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Save,
  Loader2,
  CheckCircle2,
  Server,
  Webhook,
  Plus,
  Trash2,
  FlaskConical,
  Sun,
  Moon,
  Link2,
  Unlink,
  ExternalLink,
  AlertTriangle,
} from 'lucide-react';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useI18n } from '../context/I18nContext.jsx';
import { useTheme } from '../context/ThemeContext.jsx';
import {
  INTERFACE_LANGUAGES,
  OUTPUT_LANGUAGES,
  TRANSCRIPT_LANGUAGES,
} from '../utils/languages.js';

export function SettingsPage() {
  const { user, setUser } = useAuth();
  const { interfaceLanguage, setInterfaceLanguage, t } = useI18n();
  const { theme, setTheme } = useTheme();
  const [name, setName] = useState(user?.name || '');
  const [selectedUiLang, setSelectedUiLang] = useState(
    user?.preferences?.interfaceLanguage || interfaceLanguage || 'en'
  );
  const [selectedTheme, setSelectedTheme] = useState(user?.preferences?.theme || theme || 'dark');
  const [defaultAudioSource, setDefaultAudioSource] = useState(
    user?.preferences?.defaultAudioSource || 'microphone'
  );
  const [defaultTranscriptLanguage, setDefaultTranscriptLanguage] = useState(
    user?.preferences?.defaultTranscriptLanguage || 'auto'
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
  const [searchParams, setSearchParams] = useSearchParams();

  // Jira Cloud OAuth state (tokens never leave backend)
  const [jiraStatus, setJiraStatus] = useState(null);
  const [jiraLoading, setJiraLoading] = useState(true);
  const [jiraBusy, setJiraBusy] = useState(false);
  const [jiraNotice, setJiraNotice] = useState({ type: '', text: '' });

  // Webhook integrations state (secrets are never returned by backend)
  const [webhooks, setWebhooks] = useState([]);
  const [hookForm, setHookForm] = useState({
    name: '',
    type: 'generic',
    url: '',
    authScheme: 'none',
    authHeaderName: 'Authorization',
    secret: '',
    emailOrUser: '',
    projectKey: '',
    issueType: 'Task',
  });
  const [hookSaving, setHookSaving] = useState(false);
  const [hookMsg, setHookMsg] = useState('');
  const [testingHookId, setTestingHookId] = useState(null);

  const loadJiraStatus = () => {
    setJiraLoading(true);
    return api
      .get('/jira/status')
      .then(({ data }) => setJiraStatus(data))
      .catch(() => setJiraStatus(null))
      .finally(() => setJiraLoading(false));
  };

  useEffect(() => {
    api
      .get('/health')
      .then(({ data }) => setHealth(data))
      .catch(() => setHealth(null));
    api
      .get('/webhooks')
      .then(({ data }) => setWebhooks(data.webhooks || []))
      .catch(() => setWebhooks([]));
    loadJiraStatus();
  }, []);

  useEffect(() => {
    const jiraResult = searchParams.get('jira');
    if (!jiraResult) return;

    if (jiraResult === 'connected') {
      setJiraNotice({
        type: 'success',
        text: 'Jira Cloud connected securely. Tokens are encrypted on the server.',
      });
      loadJiraStatus();
    } else if (jiraResult === 'error') {
      setJiraNotice({
        type: 'error',
        text:
          searchParams.get('message') ||
          'Jira authorization could not be completed. Please try again.',
      });
    }

    const next = new URLSearchParams(searchParams);
    next.delete('jira');
    next.delete('message');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const handleConnectJira = async () => {
    setJiraBusy(true);
    setJiraNotice({ type: '', text: '' });
    try {
      const returnOrigin = encodeURIComponent(window.location.origin);
      const { data } = await api.get(`/jira/connect?returnOrigin=${returnOrigin}`);
      if (!data?.authorizeUrl) {
        throw new Error('Did not receive Atlassian authorization URL.');
      }
      window.location.assign(data.authorizeUrl);
    } catch (err) {
      setJiraNotice({
        type: 'error',
        text: err.response?.data?.error || err.message || 'Unable to start Jira Cloud OAuth.',
      });
      setJiraBusy(false);
    }
  };

  const handleDisconnectJira = async () => {
    setJiraBusy(true);
    setJiraNotice({ type: '', text: '' });
    try {
      await api.post('/jira/disconnect');
      setJiraStatus((prev) => ({
        ...(prev || {}),
        connected: false,
        needsReauth: false,
        cloudId: null,
        siteName: '',
        siteUrl: '',
        avatarUrl: '',
        sites: [],
        account: null,
        scopes: [],
        lastError: '',
      }));
      setJiraNotice({
        type: 'success',
        text: 'Jira Cloud disconnected and stored credentials removed.',
      });
    } catch (err) {
      setJiraNotice({
        type: 'error',
        text: err.response?.data?.error || 'Failed to disconnect Jira Cloud.',
      });
    } finally {
      setJiraBusy(false);
    }
  };

  const handleUiLangChange = (val) => {
    setSelectedUiLang(val);
    setInterfaceLanguage(val);
  };

  const handleThemeSelect = (val) => {
    setSelectedTheme(val);
    setTheme(val);
  };

  const handleAddWebhook = async (e) => {
    e.preventDefault();
    setHookSaving(true);
    setHookMsg('');
    try {
      const { data } = await api.post('/webhooks', hookForm);
      setWebhooks((prev) => [...prev, data.webhook]);
      setHookForm({
        name: '',
        type: 'generic',
        url: '',
        authScheme: 'none',
        authHeaderName: 'Authorization',
        secret: '',
        emailOrUser: '',
        projectKey: '',
        issueType: 'Task',
      });
      setHookMsg('Webhook integration saved securely (credentials encrypted on server).');
    } catch (err) {
      setHookMsg(err.response?.data?.error || 'Could not add webhook integration.');
    } finally {
      setHookSaving(false);
    }
  };

  const handleTestWebhook = async (hookId) => {
    setTestingHookId(hookId);
    setHookMsg('');
    try {
      const { data } = await api.post(`/webhooks/${hookId}/test`);
      setWebhooks((prev) => prev.map((w) => (w.id === hookId ? data.webhook : w)));
      setHookMsg(data.result?.message || 'Test completed.');
    } catch (err) {
      setHookMsg(err.response?.data?.error || 'Webhook connection test failed.');
    } finally {
      setTestingHookId(null);
    }
  };

  const handleDeleteWebhook = async (hookId) => {
    try {
      await api.delete(`/webhooks/${hookId}`);
      setWebhooks((prev) => prev.filter((w) => w.id !== hookId));
    } catch (err) {
      setHookMsg(err.response?.data?.error || 'Failed to delete integration.');
    }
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
        theme: selectedTheme,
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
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
                Theme Appearance
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleThemeSelect('dark')}
                  className={`flex items-center justify-center gap-1.5 py-2.5 rounded-lg border text-xs font-medium cursor-pointer ${
                    selectedTheme === 'dark'
                      ? 'bg-indigo-500/20 border-indigo-500/40 text-indigo-200'
                      : 'bg-[#090d16] border-white/[0.1] text-slate-400'
                  }`}
                >
                  <Moon className="w-3.5 h-3.5" /> Dark
                </button>
                <button
                  type="button"
                  onClick={() => handleThemeSelect('light')}
                  className={`flex items-center justify-center gap-1.5 py-2.5 rounded-lg border text-xs font-medium cursor-pointer ${
                    selectedTheme === 'light'
                      ? 'bg-indigo-500/20 border-indigo-500/40 text-indigo-200'
                      : 'bg-[#090d16] border-white/[0.1] text-slate-400'
                  }`}
                >
                  <Sun className="w-3.5 h-3.5" /> Light
                </button>
              </div>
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

      {/* Jira Cloud OAuth Integration (Phase 1) */}
      <div
        data-testid="jira-integration-card"
        className="p-6 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Link2 className="w-4 h-4 text-indigo-400" />
            Jira Cloud Integration
          </div>
          {jiraLoading ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Checking status...
            </span>
          ) : jiraStatus?.connected && !jiraStatus?.needsReauth ? (
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-medium text-emerald-300">
              Connected
            </span>
          ) : jiraStatus?.needsReauth ? (
            <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] font-medium text-amber-300">
              Reconnect Required
            </span>
          ) : jiraStatus?.configured === false ? (
            <span className="px-2.5 py-0.5 rounded-full bg-slate-500/15 border border-white/[0.1] text-[11px] font-medium text-slate-300">
              Not Configured on Server
            </span>
          ) : (
            <span className="px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.1] text-[11px] font-medium text-slate-300">
              Not Connected
            </span>
          )}
        </div>

        <p className="text-xs text-slate-400 leading-relaxed">
          Connect your Atlassian Jira Cloud workspace securely via OAuth 2.0 (3LO). Access and rotating refresh tokens remain AES-256-GCM encrypted on the server and are never exposed to the browser.
        </p>

        {jiraNotice.text && (
          <div
            role="status"
            className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
              jiraNotice.type === 'error'
                ? 'bg-rose-500/10 border-rose-500/25 text-rose-200'
                : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
            }`}
          >
            {jiraNotice.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            )}
            <span>{jiraNotice.text}</span>
          </div>
        )}

        {jiraStatus?.connected ? (
          <div className="p-4 rounded-xl bg-[#090d16] border border-white/[0.07] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold text-white truncate">
                    {jiraStatus.siteName || 'Jira Cloud Workspace'}
                  </span>
                  {jiraStatus.cloudId && (
                    <span className="px-2 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/25 text-[10px] font-mono text-indigo-300">
                      Cloud ID: {jiraStatus.cloudId}
                    </span>
                  )}
                </div>
                {jiraStatus.siteUrl && (
                  <a
                    href={jiraStatus.siteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-indigo-300 hover:text-indigo-200 break-all"
                  >
                    <span>{jiraStatus.siteUrl}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                )}
                {(jiraStatus.account?.name || jiraStatus.account?.email) && (
                  <p className="text-[11px] text-slate-400">
                    Authorized as{' '}
                    <span className="text-slate-200">
                      {jiraStatus.account.name || jiraStatus.account.email}
                    </span>
                    {jiraStatus.account.name && jiraStatus.account.email
                      ? ` (${jiraStatus.account.email})`
                      : ''}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {jiraStatus.needsReauth && (
                  <button
                    type="button"
                    disabled={jiraBusy || jiraStatus?.configured === false}
                    onClick={handleConnectJira}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                  >
                    {jiraBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
                    Reconnect
                  </button>
                )}
                <button
                  type="button"
                  disabled={jiraBusy}
                  onClick={handleDisconnectJira}
                  data-testid="jira-disconnect-btn"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-200 text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  {jiraBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Unlink className="w-3.5 h-3.5" />}
                  Disconnect
                </button>
              </div>
            </div>

            {jiraStatus.scopes?.length > 0 && (
              <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-400 mr-1">Scopes:</span>
                {jiraStatus.scopes.map((scope) => (
                  <span
                    key={scope}
                    className="px-2 py-0.5 rounded bg-white/[0.05] text-[10px] font-mono text-slate-300"
                  >
                    {scope}
                  </span>
                ))}
              </div>
            )}

            {jiraStatus.lastError && (
              <p className="text-[11px] text-amber-300">{jiraStatus.lastError}</p>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-xs text-slate-400">
              {jiraStatus?.configured === false
                ? 'Set JIRA_CLIENT_ID, JIRA_CLIENT_SECRET, JIRA_REDIRECT_URI, and JIRA_TOKEN_ENCRYPTION_KEY on the backend to enable Jira OAuth.'
                : 'Authorize Vinxa to view your Jira Cloud sites and prepare action-item sync.'}
            </span>
            <button
              type="button"
              disabled={jiraBusy || jiraLoading || jiraStatus?.configured === false}
              onClick={handleConnectJira}
              data-testid="jira-connect-btn"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {jiraBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
              Connect Jira Cloud
            </button>
          </div>
        )}
      </div>

      {/* Jira, Azure DevOps & Generic Webhook Integrations */}
      <div className="p-6 rounded-2xl bg-[#0e1422] border border-white/[0.08] space-y-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Webhook className="w-4 h-4 text-indigo-400" />
            Action Item Integrations (Webhook / Jira / Azure DevOps)
          </div>
          <span className="text-[11px] text-slate-400">Encrypted at rest · Manual approval required</span>
        </div>

        {hookMsg && (
          <div className="p-3 rounded-lg bg-indigo-500/10 border border-indigo-500/25 text-xs text-indigo-200">
            {hookMsg}
          </div>
        )}

        {webhooks.length > 0 && (
          <div className="space-y-2.5">
            {webhooks.map((hook) => (
              <div
                key={hook.id}
                className="p-3.5 rounded-xl bg-[#090d16] border border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-white">{hook.name}</span>
                    <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[10px] font-mono uppercase text-indigo-300">
                      {hook.type}
                    </span>
                    {hook.hasSecret && (
                      <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-[10px] text-emerald-300 border border-emerald-500/25">
                        Secret Encrypted
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-mono text-slate-400 truncate">{hook.url}</p>
                  {hook.lastTestMessage && (
                    <p className={`text-[11px] ${hook.lastTestOk ? 'text-emerald-300' : 'text-amber-300'}`}>
                      Last test: {hook.lastTestMessage}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={testingHookId === hook.id}
                    onClick={() => handleTestWebhook(hook.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-xs text-slate-200 cursor-pointer"
                  >
                    {testingHookId === hook.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FlaskConical className="w-3.5 h-3.5 text-indigo-400" />
                    )}
                    Test
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteWebhook(hook.id)}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={handleAddWebhook} className="space-y-3 pt-2 border-t border-white/[0.07]">
          <p className="text-xs font-medium text-slate-300">Add Integration Endpoint</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              placeholder="Name (e.g. Engineering Jira)"
              value={hookForm.name}
              onChange={(e) => setHookForm((f) => ({ ...f, name: e.target.value }))}
              className="px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white"
            />
            <select
              value={hookForm.type}
              onChange={(e) => setHookForm((f) => ({ ...f, type: e.target.value }))}
              className="px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white"
            >
              <option value="generic">Generic JSON Webhook</option>
              <option value="jira">Jira Cloud / Server REST</option>
              <option value="azure_devops">Azure DevOps Work Item</option>
            </select>
            <select
              value={hookForm.authScheme}
              onChange={(e) => setHookForm((f) => ({ ...f, authScheme: e.target.value }))}
              className="px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white"
            >
              <option value="none">No Auth Header</option>
              <option value="bearer">Bearer Token</option>
              <option value="basic">Basic Auth (Email + API Token)</option>
              <option value="api_key">Custom API Key Header</option>
            </select>
          </div>

          <input
            type="url"
            required
            placeholder="Endpoint URL (https://...)"
            value={hookForm.url}
            onChange={(e) => setHookForm((f) => ({ ...f, url: e.target.value }))}
            className="w-full px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white"
          />

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {hookForm.authScheme !== 'none' && (
              <input
                type="password"
                placeholder="API Token / Secret (never sent back to browser)"
                value={hookForm.secret}
                onChange={(e) => setHookForm((f) => ({ ...f, secret: e.target.value }))}
                className="px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white"
              />
            )}
            {hookForm.authScheme === 'basic' && (
              <input
                type="text"
                placeholder="Email / Username (for Basic Auth)"
                value={hookForm.emailOrUser}
                onChange={(e) => setHookForm((f) => ({ ...f, emailOrUser: e.target.value }))}
                className="px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white"
              />
            )}
            {hookForm.authScheme === 'api_key' && (
              <input
                type="text"
                placeholder="Header Name (e.g. X-API-Key)"
                value={hookForm.authHeaderName}
                onChange={(e) => setHookForm((f) => ({ ...f, authHeaderName: e.target.value }))}
                className="px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white"
              />
            )}
            {hookForm.type === 'jira' && (
              <input
                type="text"
                placeholder="Jira Project Key (e.g. ENG)"
                value={hookForm.projectKey}
                onChange={(e) => setHookForm((f) => ({ ...f, projectKey: e.target.value }))}
                className="px-3 py-2 rounded-lg bg-[#090d16] border border-white/[0.1] text-xs text-white"
              />
            )}
          </div>

          <button
            type="submit"
            disabled={hookSaving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
          >
            {hookSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            Save Integration
          </button>
        </form>
      </div>
    </div>
  );
}
