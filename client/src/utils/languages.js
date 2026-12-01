export const TRANSCRIPT_LANGUAGES = [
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
  {
    code: 'auto',
    label: 'Auto Detect (Multilingual)',
    nativeLabel: 'Auto Detect',
    model: 'nova-3',
    recordingMode: 'auto',
    note: 'Uses Deepgram Nova-3 multilingual streaming (multi) because batch detect_language=true is unsupported in live streaming. Choose regional Indian languages explicitly for best accuracy.',
  },
  { code: 'bn', label: 'Bengali', nativeLabel: 'বাংলা', model: 'nova-3', recordingMode: 'single' },
  { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', model: 'nova-3', recordingMode: 'single' },
  { code: 'te', label: 'Telugu', nativeLabel: 'తెలుగు', model: 'nova-3', recordingMode: 'single' },
  { code: 'mr', label: 'Marathi', nativeLabel: 'मराठी', model: 'nova-3', recordingMode: 'single' },
  { code: 'gu', label: 'Gujarati', nativeLabel: 'ગુજરાતી', model: 'nova-3', recordingMode: 'single' },
  { code: 'kn', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ', model: 'nova-3', recordingMode: 'single' },
  { code: 'ml', label: 'Malayalam', nativeLabel: 'മലയാളം', model: 'nova-3', recordingMode: 'single' },
  { code: 'pa', label: 'Punjabi', nativeLabel: 'ਪੰਜਾਬੀ', model: 'nova-3', recordingMode: 'single' },
  { code: 'ur', label: 'Urdu', nativeLabel: 'اردو', model: 'nova-3', recordingMode: 'single' },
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
