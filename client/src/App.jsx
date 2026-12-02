import { Component, Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { I18nProvider } from './context/I18nContext.jsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { LandingPage } from './pages/LandingPage.jsx';
import { AuthPage } from './pages/AuthPage.jsx';

const AppShell = lazy(() =>
  import('./components/layout/AppShell.jsx').then((m) => ({ default: m.AppShell }))
);
const DashboardOverview = lazy(() =>
  import('./pages/DashboardOverview.jsx').then((m) => ({ default: m.DashboardOverview }))
);
const MeetingsListPage = lazy(() =>
  import('./pages/MeetingsListPage.jsx').then((m) => ({ default: m.MeetingsListPage }))
);
const RecordWorkspacePage = lazy(() =>
  import('./pages/RecordWorkspacePage.jsx').then((m) => ({ default: m.RecordWorkspacePage }))
);
const MeetingNotesPage = lazy(() =>
  import('./pages/MeetingNotesPage.jsx').then((m) => ({ default: m.MeetingNotesPage }))
);
const ActionItemsPage = lazy(() =>
  import('./pages/ActionItemsPage.jsx').then((m) => ({ default: m.ActionItemsPage }))
);
const HighlightsPage = lazy(() =>
  import('./pages/HighlightsPage.jsx').then((m) => ({ default: m.HighlightsPage }))
);
const SearchPage = lazy(() =>
  import('./pages/SearchPage.jsx').then((m) => ({ default: m.SearchPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage.jsx').then((m) => ({ default: m.SettingsPage }))
);
const ShareNotesPage = lazy(() =>
  import('./pages/ShareNotesPage.jsx').then((m) => ({ default: m.ShareNotesPage }))
);

function RouteLoadingFallback() {
  return (
    <div className="min-h-[60vh] bg-[#090d16] flex flex-col items-center justify-center gap-3 text-slate-400">
      <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
      <span className="text-xs font-medium tracking-wide">Loading workspace...</span>
    </div>
  );
}

class RouteErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error?.message || 'Unable to load this view.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#090d16] text-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full p-6 rounded-2xl bg-[#0e1422] border border-white/[0.08] text-center space-y-3">
            <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
            <h1 className="text-base font-semibold text-white">Failed to load page</h1>
            <p className="text-xs text-slate-400">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function ProtectedRoute({ children }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-[#090d16] flex items-center justify-center">
        <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/auth?mode=login" replace />;
  }
  return children;
}

export default function App() {
  return (
    <AuthProvider>
      <ThemeProvider>
        <I18nProvider>
          <BrowserRouter>
            <RouteErrorBoundary>
              <Suspense fallback={<RouteLoadingFallback />}>
                <Routes>
                  <Route path="/" element={<LandingPage />} />
                  <Route path="/auth" element={<AuthPage />} />
                  <Route path="/share/:shareToken" element={<ShareNotesPage />} />

                  <Route
                    path="/app"
                    element={
                      <ProtectedRoute>
                        <AppShell />
                      </ProtectedRoute>
                    }
                  >
                    <Route index element={<DashboardOverview />} />
                    <Route path="meetings" element={<MeetingsListPage />} />
                    <Route path="meetings/:id" element={<MeetingNotesPage />} />
                    <Route path="record" element={<RecordWorkspacePage />} />
                    <Route path="tasks" element={<ActionItemsPage />} />
                    <Route path="highlights" element={<HighlightsPage />} />
                    <Route path="search" element={<SearchPage />} />
                    <Route path="settings" element={<SettingsPage />} />
                  </Route>

                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </Suspense>
            </RouteErrorBoundary>
          </BrowserRouter>
        </I18nProvider>
      </ThemeProvider>
    </AuthProvider>
  );
}
