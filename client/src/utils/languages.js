export const TRANSCRIPT_LANGUAGES = [
  {
    code: 'auto',
    label: 'Auto-Detect',
    nativeLabel: 'Multilingual',
    model: 'nova-3',
    recordingMode: 'auto',
    note: 'Auto-Detect Active: Deepgram Nova-3 multilingual streaming (multi) automatically detects spoken languages in real time.',
  },
  { code: 'en', label: 'English', nativeLabel: 'English', model: 'nova-3', recordingMode: 'single' },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी', model: 'nova-3', recordingMode: 'single' },
  {
    code: 'hinglish',
    label: 'Hinglish (Hindi + English)',
    nativeLabel: 'हिंग्लिश / Hinglish',
    model: 'nova-3',
    recordingMode: 'mixed',
    note: 'Uses Deepgram Nova-3 multilingual code-switching (multi) for mixed Hindi-English speech.',
  },
  { code: 'es', label: 'Spanish', nativeLabel: 'Español', model: 'nova-3', recordingMode: 'single' },
  { code: 'fr', label: 'French', nativeLabel: 'Français', model: 'nova-3', recordingMode: 'single' },
  { code: 'de', label: 'German', nativeLabel: 'Deutsch', model: 'nova-3', recordingMode: 'single' },
  { code: 'pt', label: 'Portuguese', nativeLabel: 'Português', model: 'nova-3', recordingMode: 'single' },
  { code: 'ar', label: 'Arabic', nativeLabel: 'العربية', model: 'nova-3', recordingMode: 'single' },
  { code: 'zh', label: 'Chinese', nativeLabel: '中文', model: 'nova-3', recordingMode: 'single' },
  { code: 'ja', label: 'Japanese', nativeLabel: '日本語', model: 'nova-3', recordingMode: 'single' },
  { code: 'ko', label: 'Korean', nativeLabel: '한국어', model: 'nova-3', recordingMode: 'single' },
  { code: 'bn', label: 'Bengali', nativeLabel: 'বাংলা', model: 'nova-3', recordingMode: 'single' },
  { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', model: 'nova-3', recordingMode: 'single' },
  { code: 'te', label: 'Telugu', nativeLabel: 'తెలుగు', model: 'nova-3', recordingMode: 'single' },
  { code: 'mr', label: 'Marathi', nativeLabel: 'मराठी', model: 'nova-3', recordingMode: 'single' },
  { code: 'ur', label: 'Urdu', nativeLabel: 'اردو', model: 'nova-3', recordingMode: 'single' },
  { code: 'gu', label: 'Gujarati', nativeLabel: 'ગુજરાતી', model: 'nova-3', recordingMode: 'single' },
  { code: 'pa', label: 'Punjabi', nativeLabel: 'ਪੰਜਾਬੀ', model: 'nova-3', recordingMode: 'single' },
  { code: 'kn', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ', model: 'nova-3', recordingMode: 'single' },
  { code: 'ml', label: 'Malayalam', nativeLabel: 'മലയാളം', model: 'nova-3', recordingMode: 'single' },
  { code: 'it', label: 'Italian', nativeLabel: 'Italiano', model: 'nova-3', recordingMode: 'single' },
  { code: 'nl', label: 'Dutch', nativeLabel: 'Nederlands', model: 'nova-3', recordingMode: 'single' },
  { code: 'ru', label: 'Russian', nativeLabel: 'Русский', model: 'nova-3', recordingMode: 'single' },
  { code: 'tr', label: 'Turkish', nativeLabel: 'Türkçe', model: 'nova-3', recordingMode: 'single' },
  { code: 'vi', label: 'Vietnamese', nativeLabel: 'Tiếng Việt', model: 'nova-3', recordingMode: 'single' },
  { code: 'id', label: 'Indonesian', nativeLabel: 'Bahasa Indonesia', model: 'nova-3', recordingMode: 'single' },
];

export const OUTPUT_LANGUAGES = [
  { code: 'same', label: 'Same as transcript', nativeLabel: 'Same as transcript' },
  ...TRANSCRIPT_LANGUAGES.filter((l) => l.code !== 'auto').map(({ code, label, nativeLabel }) => ({
    code,
    label,
    nativeLabel,
  })),
];

export const INTERFACE_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी (Hindi)' },
];

export function getTranscriptLanguageMeta(code) {
  return TRANSCRIPT_LANGUAGES.find((l) => l.code === code) || TRANSCRIPT_LANGUAGES[0];
}

export function getOutputLanguageMeta(code) {
  return OUTPUT_LANGUAGES.find((l) => l.code === code) || OUTPUT_LANGUAGES[0];
}

export function formatLanguageDisplay(code, fallback = 'Auto-Detect') {
  if (!code) return fallback;
  const clean = String(code).trim().toLowerCase();
  const base = clean.split('-')[0];
  const found =
    OUTPUT_LANGUAGES.find((l) => l.code === clean || l.code === base) ||
    TRANSCRIPT_LANGUAGES.find((l) => l.code === clean || l.code === base);
  return found ? found.label : String(code).toUpperCase();
}
