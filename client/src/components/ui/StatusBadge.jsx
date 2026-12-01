import { useI18n } from '../../context/I18nContext.jsx';

const STATUS_MAP = {
  IDLE: {
    classes: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
    dot: 'bg-slate-400',
  },
  REQUESTING_PERMISSION: {
    classes: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    dot: 'bg-sky-400 animate-pulse',
  },
  RECORDING: {
    classes: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    dot: 'bg-rose-400 animate-rec-dot',
  },
  PAUSED: {
    classes: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    dot: 'bg-amber-400',
  },
  STOPPING: {
    classes: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    dot: 'bg-amber-400 animate-pulse',
  },
  PROCESSING: {
    classes: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    dot: 'bg-indigo-400 animate-pulse',
  },
  COMPLETED: {
    classes: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    dot: 'bg-emerald-400',
  },
  ERROR: {
    classes: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    dot: 'bg-rose-400',
  },
};

const ALIAS_MAP = {
  idle: 'IDLE',
  recording: 'RECORDING',
  paused: 'PAUSED',
  processing: 'PROCESSING',
  completed: 'COMPLETED',
  failed: 'ERROR',
};

export function StatusBadge({ status }) {
  const { t } = useI18n();
  const normalizedKey = STATUS_MAP[status] ? status : ALIAS_MAP[status] || 'IDLE';
  const cfg = STATUS_MAP[normalizedKey];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${cfg.classes}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
      {t(`status.${normalizedKey}`)}
    </span>
  );
}
