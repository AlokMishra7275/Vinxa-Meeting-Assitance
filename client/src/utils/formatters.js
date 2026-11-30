export function formatDuration(totalSeconds) {
  const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatDurationHuman(totalSeconds) {
  const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  if (secs < 60) return `${secs}s`;
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function formatMeetingDate(dateString) {
  if (!dateString) return '—';
  const date = new Date(dateString);
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatMeetingDateTime(dateString) {
  if (!dateString) return '—';
  const date = new Date(dateString);
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

const SPEAKER_PALETTES = [
  {
    text: 'text-indigo-300',
    bg: 'bg-indigo-500/12',
    border: 'border-indigo-500/25',
    dot: 'bg-indigo-400',
  },
  {
    text: 'text-sky-300',
    bg: 'bg-sky-500/12',
    border: 'border-sky-500/25',
    dot: 'bg-sky-400',
  },
  {
    text: 'text-violet-300',
    bg: 'bg-violet-500/12',
    border: 'border-violet-500/25',
    dot: 'bg-violet-400',
  },
  {
    text: 'text-emerald-300',
    bg: 'bg-emerald-500/12',
    border: 'border-emerald-500/25',
    dot: 'bg-emerald-400',
  },
  {
    text: 'text-amber-300',
    bg: 'bg-amber-500/12',
    border: 'border-amber-500/25',
    dot: 'bg-amber-400',
  },
  {
    text: 'text-rose-300',
    bg: 'bg-rose-500/12',
    border: 'border-rose-500/25',
    dot: 'bg-rose-400',
  },
];

export function getSpeakerColor(speakerName = 'Speaker 1') {
  let hash = 0;
  for (let i = 0; i < speakerName.length; i += 1) {
    hash = (hash * 31 + speakerName.charCodeAt(i)) >>> 0;
  }
  // If formatted as "Speaker N", map sequentially so Speaker 1..6 always get distinct colors
  const match = /^Speaker\s+(\d+)$/i.exec(speakerName.trim());
  const index = match ? Math.max(0, Number(match[1]) - 1) : hash;
  return SPEAKER_PALETTES[index % SPEAKER_PALETTES.length];
}
