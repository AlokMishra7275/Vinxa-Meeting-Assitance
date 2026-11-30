import { Mic, MonitorSpeaker, Layers, Info } from 'lucide-react';

const SOURCES = [
  {
    id: 'microphone',
    title: 'Microphone',
    description: 'Capture speech from your local microphone for in-person or solo voice notes.',
    icon: Mic,
  },
  {
    id: 'tab',
    title: 'Browser Tab',
    description: 'Record audio from a Google Meet, Zoom Web, or YouTube browser tab via getDisplayMedia.',
    icon: MonitorSpeaker,
  },
  {
    id: 'combined',
    title: 'Mic + Browser Tab',
    description: 'Mix your microphone and a shared browser tab simultaneously using Web Audio API.',
    icon: Layers,
  },
];

export function AudioSourceSelector({ value, onChange, disabled }) {
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {SOURCES.map((src) => {
          const Icon = src.icon;
          const selected = value === src.id;
          return (
            <button
              key={src.id}
              type="button"
              disabled={disabled}
              onClick={() => onChange(src.id)}
              className={`text-left p-4 rounded-xl border transition-all ${
                selected
                  ? 'bg-indigo-500/12 border-indigo-500/50 shadow-sm shadow-indigo-500/10'
                  : 'bg-[#0e1422] border-white/[0.07] hover:border-white/15'
              } ${disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
            >
              <div className="flex items-center justify-between mb-2">
                <div
                  className={`p-2 rounded-lg ${
                    selected ? 'bg-indigo-500/20 text-indigo-300' : 'bg-white/[0.05] text-slate-400'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </div>
                <span
                  className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center ${
                    selected ? 'border-indigo-400' : 'border-slate-600'
                  }`}
                >
                  {selected && <span className="w-2 h-2 rounded-full bg-indigo-400" />}
                </span>
              </div>
              <p className="text-sm font-medium text-white">{src.title}</p>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">{src.description}</p>
            </button>
          );
        })}
      </div>

      {(value === 'tab' || value === 'combined') && (
        <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg bg-sky-500/10 border border-sky-500/20 text-xs text-sky-200">
          <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong>How to share tab audio in Chrome &amp; Edge:</strong> When the browser picker opens,
            select the <strong>Chrome Tab</strong> / <strong>Edge Tab</strong> option and verify the{' '}
            <strong>&ldquo;Also share tab audio&rdquo;</strong> toggle at the bottom is switched ON.
          </p>
        </div>
      )}
    </div>
  );
}
