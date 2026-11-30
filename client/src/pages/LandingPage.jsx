import { Link } from 'react-router-dom';
import {
  Mic,
  MonitorSpeaker,
  Sparkles,
  ShieldCheck,
  Clock,
  Share2,
  ArrowRight,
  CheckCircle2,
  FileText,
  Lock,
} from 'lucide-react';
import { Navbar } from '../components/layout/Navbar.jsx';
import { BrandLogo } from '../components/ui/BrandLogo.jsx';
import { useAuth } from '../context/AuthContext.jsx';

const FEATURES = [
  {
    icon: Mic,
    title: 'Mic & Browser Tab Capture',
    description:
      'Record directly from your microphone, a shared Google Meet or Zoom browser tab, or both mixed seamlessly via Web Audio API.',
  },
  {
    icon: Clock,
    title: 'Sub-2s Streaming Transcription',
    description:
      'Live speaker-diarized transcription with timestamps and confidence scores streamed over WebSockets as people speak.',
  },
  {
    icon: Sparkles,
    title: 'Grounded AI Extraction',
    description:
      'Automatically extracts summaries, decisions, action items, deadlines, and participants strictly from what was actually said.',
  },
  {
    icon: Share2,
    title: 'Secure Shareable Notes',
    description:
      'Generate cryptographically random read-only links for teammates, export clean PDFs, or revoke public access with one click.',
  },
];

const STEPS = [
  {
    step: '01',
    title: 'Open a tab & choose audio',
    description:
      'Select your microphone, any Chrome/Edge browser tab with audio sharing, or combine both streams.',
  },
  {
    step: '02',
    title: 'Follow live speaker labels',
    description:
      'Watch real-time transcription with automatic speaker diarization, timestamps, and live audio waveform.',
  },
  {
    step: '03',
    title: 'Stop & get structured notes',
    description:
      'The moment you stop, Vinxa compiles your summary, decisions, action items, and shareable link.',
  },
];

export function LandingPage() {
  const { user } = useAuth();
  const startHref = user ? '/app/record' : '/auth?mode=register';

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex flex-col">
      <Navbar />

      {/* Hero Section */}
      <section className="relative overflow-hidden pt-16 pb-20 sm:pt-24 sm:pb-28">
        <div className="pointer-events-none absolute inset-x-0 -top-40 h-[420px] bg-gradient-to-b from-indigo-600/15 via-violet-600/5 to-transparent blur-3xl" />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/25 text-xs font-medium text-indigo-300 mb-6">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" />
            Open a tab. Start talking. — Works in Chrome &amp; Edge
          </div>

          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight text-white max-w-3xl mx-auto leading-[1.1]">
            Your meetings. Understood automatically.
          </h1>

          <p className="mt-5 text-base sm:text-lg text-slate-400 max-w-2xl mx-auto leading-relaxed">
            Record conversations, capture every important detail, and turn discussions into
            actionable meeting notes with AI.
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
            <Link
              to={startHref}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors shadow-lg shadow-indigo-600/20"
            >
              <Mic className="w-4 h-4" />
              Start Recording
            </Link>
            <a
              href="#features"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-slate-200 text-sm font-medium transition-colors"
            >
              Explore Features
              <ArrowRight className="w-4 h-4" />
            </a>
          </div>

          {/* Product Dashboard + Live Transcription Preview */}
          <div id="product" className="mt-16 max-w-5xl mx-auto text-left scroll-mt-24">
            <div className="rounded-2xl bg-[#0e1422] border border-white/[0.09] shadow-2xl overflow-hidden">
              {/* Window chrome */}
              <div className="px-4 py-3 border-b border-white/[0.07] bg-[#0b101b] flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-700" />
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-700" />
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-700" />
                  <span className="ml-2 text-xs text-slate-500 font-mono">
                    vinxa.app/app/record
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-rose-500/15 text-rose-300 border border-rose-500/25">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-rec-dot" />
                  Live Workspace Preview
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.07]">
                {/* Left: Live Transcription Preview */}
                <div className="lg:col-span-7 p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs text-slate-400">Active Session</p>
                      <h3 className="text-base font-semibold text-white">
                        Q4 Authentication &amp; Launch Sync
                      </h3>
                    </div>
                    <span className="font-mono text-sm text-indigo-300 bg-indigo-500/10 border border-indigo-500/20 px-2.5 py-1 rounded-md">
                      00:14:28
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    <div className="p-3 rounded-lg bg-[#090d16] border border-white/[0.05]">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="font-mono text-[11px] text-slate-500">[00:00:04]</span>
                        <span className="text-xs font-medium text-indigo-300">Speaker 1</span>
                      </div>
                      <p className="text-sm text-slate-200">
                        &ldquo;We need to complete the login page by Friday.&rdquo;
                      </p>
                    </div>

                    <div className="p-3 rounded-lg bg-[#090d16] border border-white/[0.05]">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="font-mono text-[11px] text-slate-500">[00:00:08]</span>
                        <span className="text-xs font-medium text-sky-300">Speaker 2</span>
                      </div>
                      <p className="text-sm text-slate-200">
                        &ldquo;I can handle the authentication API and JWT rotation.&rdquo;
                      </p>
                    </div>

                    <div className="p-3 rounded-lg bg-indigo-500/[0.05] border border-dashed border-indigo-500/25">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="font-mono text-[11px] text-indigo-300/70">[00:00:13]</span>
                        <span className="text-xs font-medium text-indigo-300">
                          Speaker 1 (streaming)
                        </span>
                      </div>
                      <p className="text-sm text-indigo-100/80 italic">
                        &ldquo;Great, let&rsquo;s review the staging deploy tomorrow at 10 AM...&rdquo;
                      </p>
                    </div>
                  </div>
                </div>

                {/* Right: Structured AI Output Preview */}
                <div className="lg:col-span-5 p-6 bg-[#0b101b]/70 space-y-4">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-300">
                    <FileText className="w-3.5 h-3.5" />
                    Structured AI Output
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-medium text-slate-400">Decision Made</p>
                    <div className="flex items-start gap-2 text-xs text-emerald-200 bg-emerald-500/10 border border-emerald-500/20 rounded-lg p-2.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <span>Login page target set for Friday; staging review tomorrow 10 AM.</span>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="text-xs font-medium text-slate-400">Extracted Action Item</p>
                    <div className="p-3 rounded-lg bg-[#0e1422] border border-white/[0.06] space-y-1">
                      <p className="text-xs font-medium text-white">
                        Implement authentication API &amp; JWT rotation
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Owner: <span className="text-slate-200">Speaker 2</span> · Due:{' '}
                        <span className="text-slate-200">Friday</span>
                      </p>
                    </div>
                  </div>

                  <div className="pt-2 flex items-center justify-between text-[11px] text-slate-500">
                    <span>Source: Browser Tab + Mic</span>
                    <span>Diarization Active</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section id="features" className="py-20 border-t border-white/[0.06] scroll-mt-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
              Capabilities
            </p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-white">
              Built for real conversations in the browser
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-400">
              No bot joining your call awkwardly. Open Vinxa in a tab, select your audio source,
              and get clear, grounded intelligence.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            {FEATURES.map((feat) => {
              const Icon = feat.icon;
              return (
                <div
                  key={feat.title}
                  className="p-6 rounded-2xl bg-[#0e1422] border border-white/[0.07] hover:border-indigo-500/30 transition-colors"
                >
                  <div className="w-10 h-10 rounded-xl bg-indigo-500/12 border border-indigo-500/20 flex items-center justify-center text-indigo-300 mb-4">
                    <Icon className="w-5 h-5" />
                  </div>
                  <h3 className="text-base font-semibold text-white">{feat.title}</h3>
                  <p className="mt-2 text-sm text-slate-400 leading-relaxed">{feat.description}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section
        id="how-it-works"
        className="py-20 border-t border-white/[0.06] bg-[#0b101b]/60 scroll-mt-16"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-indigo-400">
              How It Works
            </p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-white">
              Three steps from spoken words to shared clarity
            </h2>
          </div>

          <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-6">
            {STEPS.map((item) => (
              <div
                key={item.step}
                className="p-6 rounded-2xl bg-[#0e1422] border border-white/[0.07] space-y-3"
              >
                <span className="inline-block font-mono text-xs font-semibold text-indigo-300 px-2.5 py-1 rounded-md bg-indigo-500/10 border border-indigo-500/20">
                  Step {item.step}
                </span>
                <h3 className="text-lg font-semibold text-white">{item.title}</h3>
                <p className="text-sm text-slate-400 leading-relaxed">{item.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Privacy & Security */}
      <section className="py-20 border-t border-white/[0.06]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="p-8 sm:p-10 rounded-2xl bg-gradient-to-br from-[#0e1422] to-[#0b101c] border border-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-8">
            <div className="max-w-2xl space-y-3">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-300">
                <ShieldCheck className="w-4 h-4" />
                Privacy &amp; Security First
              </div>
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
                Transparent capture. Zero fabricated notes.
              </h2>
              <p className="text-sm sm:text-base text-slate-400 leading-relaxed">
                Vinxa displays an unmistakable live indicator whenever audio capture is active,
                releases browser media tracks immediately when stopped, and keeps all API keys
                strictly on the server. Shared links use cryptographically random tokens and can be
                revoked anytime.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row lg:flex-col gap-3 shrink-0">
              <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06] text-xs text-slate-300">
                <Lock className="w-4 h-4 text-indigo-400" />
                JWT-authenticated API &amp; Socket streams
              </div>
              <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06] text-xs text-slate-300">
                <MonitorSpeaker className="w-4 h-4 text-sky-400" />
                Browser-native permissions &amp; instant stop
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="mt-auto border-t border-white/[0.07] py-10 bg-[#070a12]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <BrandLogo size="sm" showTagline />
          <p className="text-xs text-slate-500">
            © {new Date().getFullYear()} Vinxa. AI Meeting Intelligence Platform.
          </p>
        </div>
      </footer>
    </div>
  );
}
