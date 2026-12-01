export const TRANSCRIPT_LANGUAGES = [
  { code: 'en', label: 'English', nativeLabel: 'English', model: 'nova-3' },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी', model: 'nova-3' },
  {
    code: 'hinglish',
    label: 'Hinglish (Hindi + English)',
    nativeLabel: 'हिंग्लिश / Hinglish',
    model: 'nova-3',
    note: 'Uses Deepgram Nova-3 multilingual code-switching (multi) for mixed Hindi-English speech.',
  },
  {
    code: 'auto',
    label: 'Auto Detect (Multilingual)',
    nativeLabel: 'Auto Detect',
    model: 'nova-3',
    note: 'Uses Deepgram Nova-3 multilingual mode (multi). Works best for English, Hindi & Nova-3 multilingual pairs; choose regional Indian languages explicitly for best accuracy.',
  },
  { code: 'bn', label: 'Bengali', nativeLabel: 'বাংলা', model: 'nova-3' },
  { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', model: 'nova-3' },
  { code: 'te', label: 'Telugu', nativeLabel: 'తెలుగు', model: 'nova-3' },
  { code: 'mr', label: 'Marathi', nativeLabel: 'मराठी', model: 'nova-3' },
  { code: 'gu', label: 'Gujarati', nativeLabel: 'ગુજરાતી', model: 'nova-3' },
  { code: 'kn', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ', model: 'nova-3' },
  { code: 'ml', label: 'Malayalam', nativeLabel: 'മലയാളം', model: 'nova-3' },
  { code: 'pa', label: 'Punjabi', nativeLabel: 'ਪੰਜਾਬੀ', model: 'nova-3' },
  { code: 'ur', label: 'Urdu', nativeLabel: 'اردو', model: 'nova-3' },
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

export function formatLanguageDisplay(code, fallback = 'English') {
  if (!code) return fallback;
  const found =
    OUTPUT_LANGUAGES.find((l) => l.code === code) ||
    TRANSCRIPT_LANGUAGES.find((l) => l.code === code);
  return found ? found.label : code;
}
