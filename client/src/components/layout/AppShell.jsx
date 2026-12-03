import { Suspense, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  FolderKanban,
  Mic,
  ListTodo,
  Sparkles,
  Search,
  Settings,
  LogOut,
  Menu,
  X,
  Sun,
  Moon,
  Pause,
  Play,
  Square,
  ArrowUpRight,
  Loader2,
} from 'lucide-react';
import { BrandLogo } from '../ui/BrandLogo.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useI18n } from '../../context/I18nContext.jsx';
import { useTheme } from '../../context/ThemeContext.jsx';
import { RecordingProvider, useRecording } from '../../context/RecordingContext.jsx';
import { RECORDING_STATES } from '../../services/recordingStateMachine.js';
import { formatDuration } from '../../utils/formatters.js';

const NAV_ITEMS = [
  { to: '/app', labelKey: 'nav.overview', icon: LayoutDashboard, end: true },
  { to: '/app/meetings', labelKey: 'nav.meetings', icon: FolderKanban },
  { to: '/app/record', labelKey: 'nav.record', icon: Mic, accent: true },
  { to: '/app/tasks', labelKey: 'nav.tasks', icon: ListTodo },
  { to: '/app/highlights', labelKey: 'nav.highlights', icon: Sparkles },
  { to: '/app/search', labelKey: 'nav.search', icon: Search },
  { to: '/app/settings', labelKey: 'nav.settings', icon: Settings },
];

export function AppShell() {
  return (
    <RecordingProvider>
      <AppShellLayout />
    </RecordingProvider>
  );
}

function AppShellLayout() {
  const { user, logout } = useAuth();
  const { t } = useI18n();
  const { theme, toggleTheme } = useTheme();
  const {
    status,
    title,
    elapsedSeconds,
    segments,
    pauseRecording,
    resumeRecording,
    stopRecording,
    abortOnLogout,
  } = useRecording();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);

  const isLiveOrFinalizing =
    status === RECORDING_STATES.RECORDING ||
    status === RECORDING_STATES.PAUSED ||
    status === RECORDING_STATES.STOPPING ||
    status === RECORDING_STATES.PROCESSING;
  const isOnRecordRoute = location.pathname === '/app/record';

  const handleLogout = () => {
    abortOnLogout();
    logout();
    navigate('/');
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0c111d] border-r border-white/[0.07]">
      <div className="h-16 px-5 flex items-center justify-between border-b border-white/[0.07]">
        <NavLink to="/app" onClick={() => setMobileOpen(false)}>
          <BrandLogo showTagline />
        </NavLink>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all ${
                  isActive
                    ? 'bg-indigo-500/15 text-indigo-200 border border-indigo-500/25 shadow-sm'
                    : item.accent
                      ? 'text-slate-200 hover:bg-indigo-500/10 hover:text-white border border-transparent'
                      : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200 border border-transparent'
                }`
              }
            >
              <Icon className={`w-4 h-4 shrink-0 ${item.accent ? 'text-indigo-400' : ''}`} />
              <span className="flex-1 truncate">{t(item.labelKey)}</span>
              {item.to === '/app/record' && isLiveOrFinalizing && (
                <span
                  className={`inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-full text-[10px] font-mono font-semibold border ${
                    status === RECORDING_STATES.RECORDING
                      ? 'bg-rose-500/20 text-rose-200 border-rose-500/35'
                      : status === RECORDING_STATES.PAUSED
                        ? 'bg-amber-500/20 text-amber-200 border-amber-500/35'
                        : 'bg-indigo-500/20 text-indigo-200 border-indigo-500/35'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      status === RECORDING_STATES.RECORDING
                        ? 'bg-rose-400 animate-pulse'
                        : status === RECORDING_STATES.PAUSED
                          ? 'bg-amber-400'
                          : 'bg-indigo-400 animate-pulse'
                    }`}
                  />
                  {formatDuration(elapsedSeconds)}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      <div className="p-3 border-t border-white/[0.07] space-y-2">
        <button
          type="button"
          onClick={toggleTheme}
          className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.05] text-xs font-medium text-slate-300 transition-colors cursor-pointer"
        >
          <span>{theme === 'light' ? t('nav.themeDark') : t('nav.themeLight')}</span>
          {theme === 'light' ? (
            <Moon className="w-3.5 h-3.5 text-indigo-400" />
          ) : (
            <Sun className="w-3.5 h-3.5 text-amber-400" />
          )}
        </button>

        <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-white/[0.03] border border-white/[0.05]">
          <div className="flex items-center gap-2.5 min-w-0">
            {user?.avatarUrl && !avatarFailed ? (
              <img
                src={user.avatarUrl}
                alt={user.name || 'User avatar'}
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(true)}
                className="w-8 h-8 rounded-full object-cover border border-white/15 shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-xs font-semibold text-indigo-200 shrink-0">
                {(user?.name || user?.email || 'V').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-200 truncate">{user?.name}</p>
              <p className="text-xs text-slate-400 truncate">{user?.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            title={t('nav.signOut')}
            className="p-1.5 rounded-md text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 transition-colors shrink-0 cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative w-64 max-w-[80vw] h-full z-10">{sidebarContent}</div>
        </div>
      )}

      {/* Main area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="lg:hidden h-14 px-4 border-b border-white/[0.07] bg-[#0c111d]/90 backdrop-blur flex items-center justify-between sticky top-0 z-30">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="p-2 -ml-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/5"
          >
            <Menu className="w-5 h-5" />
          </button>
          <BrandLogo size="sm" />
          <div className="w-7" />
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {isLiveOrFinalizing && !isOnRecordRoute && (
            <div
              data-testid="persistent-recording-bar"
              className="mb-5 px-3.5 py-2.5 rounded-xl bg-[#111829] border border-rose-500/30 flex flex-wrap items-center justify-between gap-2.5 shadow-sm"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {status === RECORDING_STATES.STOPPING || status === RECORDING_STATES.PROCESSING ? (
                  <Loader2 className="w-4 h-4 text-indigo-400 animate-spin shrink-0" />
                ) : (
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      status === RECORDING_STATES.RECORDING
                        ? 'bg-rose-500 animate-pulse'
                        : 'bg-amber-400'
                    }`}
                  />
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs sm:text-sm font-medium text-white truncate">
                    <span className="truncate">{title || 'Active Recording'}</span>
                    <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-200 shrink-0">
                      {formatDuration(elapsedSeconds)}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 truncate">
                    {status === RECORDING_STATES.RECORDING
                      ? `Recording in background (${segments.length} transcript segments)`
                      : status === RECORDING_STATES.PAUSED
                        ? `Recording paused (${segments.length} transcript segments)`
                        : 'Finalizing recording and saving meeting...'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {status === RECORDING_STATES.RECORDING && (
                  <button
                    type="button"
                    onClick={pauseRecording}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-500/30 text-xs font-medium cursor-pointer"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    {t('record.pause')}
                  </button>
                )}
                {status === RECORDING_STATES.PAUSED && (
                  <button
                    type="button"
                    onClick={resumeRecording}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {t('record.resume')}
                  </button>
                )}
                {(status === RECORDING_STATES.RECORDING || status === RECORDING_STATES.PAUSED) && (
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium cursor-pointer"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    Stop
                  </button>
                )}
                <NavLink
                  to="/app/record"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-slate-100 border border-white/[0.1] text-xs font-medium"
                >
                  Workspace
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </NavLink>
              </div>
            </div>
          )}
          <Suspense
            fallback={
              <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3 text-slate-400">
                <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
                <span className="text-xs font-medium tracking-wide">Loading view...</span>
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
}
