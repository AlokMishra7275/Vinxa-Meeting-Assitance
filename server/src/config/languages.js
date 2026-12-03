/**
 * Supported Vinxa transcription, AI output, and UI languages.
 * All listed transcription codes are verified against Deepgram Nova-3 live streaming.
 * Auto-Detect uses Deepgram Nova-3 live multilingual mode (`multi`), because
 * `detect_language=true` is batch-only in Deepgram and rejected on live WebSocket streams.
 */

export const TRANSCRIPT_LANGUAGES = [
  {
    code: 'auto',
    label: 'Auto-Detect',
    nativeLabel: 'Multilingual',
    recordingMode: 'auto',
    deepgramLanguage: 'multi',
    deepgramModel: 'nova-3',
    multilingual: true,
    supported: true,
    note: 'Auto-Detect Active: Uses Deepgram Nova-3 multilingual streaming (multi) to automatically recognize and transcribe spoken languages in real time.',
    aiLanguageInstruction: 'the primary language used in the transcript',
  },
  {
    code: 'en',
    label: 'English',
    nativeLabel: 'English',
    recordingMode: 'single',
    deepgramLanguage: 'en',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'English',
  },
  {
    code: 'hi',
    label: 'Hindi',
    nativeLabel: 'हिन्दी',
    recordingMode: 'single',
    deepgramLanguage: 'hi',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Hindi (in Devanagari script, preserving technical terms and product names)',
  },
  {
    code: 'hinglish',
    label: 'Hinglish (Hindi + English)',
    nativeLabel: 'हिंग्लिश / Hinglish',
    recordingMode: 'mixed',
    deepgramLanguage: 'multi',
    deepgramModel: 'nova-3',
    multilingual: true,
    supported: true,
    note: 'Mixed-Language Mode: Uses Deepgram Nova-3 multilingual code-switching (multi) for mixed Hindi-English speech without auto-translation.',
    aiLanguageInstruction:
      'Hinglish (natural Hindi-English mix as spoken in Indian workplace conversations, preserving technical terms)',
  },
  {
    code: 'es',
    label: 'Spanish',
    nativeLabel: 'Español',
    recordingMode: 'single',
    deepgramLanguage: 'es',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Spanish',
  },
  {
    code: 'fr',
    label: 'French',
    nativeLabel: 'Français',
    recordingMode: 'single',
    deepgramLanguage: 'fr',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'French',
  },
  {
    code: 'de',
    label: 'German',
    nativeLabel: 'Deutsch',
    recordingMode: 'single',
    deepgramLanguage: 'de',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'German',
  },
  {
    code: 'pt',
    label: 'Portuguese',
    nativeLabel: 'Português',
    recordingMode: 'single',
    deepgramLanguage: 'pt',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Portuguese',
  },
  {
    code: 'ar',
    label: 'Arabic',
    nativeLabel: 'العربية',
    recordingMode: 'single',
    deepgramLanguage: 'ar',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Arabic (in Arabic script, preserving technical terms and names)',
  },
  {
    code: 'zh',
    label: 'Chinese',
    nativeLabel: '中文',
    recordingMode: 'single',
    deepgramLanguage: 'zh',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Chinese (Simplified Chinese, preserving technical terms and names)',
  },
  {
    code: 'ja',
    label: 'Japanese',
    nativeLabel: '日本語',
    recordingMode: 'single',
    deepgramLanguage: 'ja',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Japanese (preserving technical terms and names)',
  },
  {
    code: 'ko',
    label: 'Korean',
    nativeLabel: '한국어',
    recordingMode: 'single',
    deepgramLanguage: 'ko',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Korean (preserving technical terms and names)',
  },
  {
    code: 'bn',
    label: 'Bengali',
    nativeLabel: 'বাংলা',
    recordingMode: 'single',
    deepgramLanguage: 'bn',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Bengali (in Bengali script, preserving technical terms and names)',
  },
  {
    code: 'ta',
    label: 'Tamil',
    nativeLabel: 'தமிழ்',
    recordingMode: 'single',
    deepgramLanguage: 'ta',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Tamil (in Tamil script, preserving technical terms and names)',
  },
  {
    code: 'te',
    label: 'Telugu',
    nativeLabel: 'తెలుగు',
    recordingMode: 'single',
    deepgramLanguage: 'te',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Telugu (in Telugu script, preserving technical terms and names)',
  },
  {
    code: 'mr',
    label: 'Marathi',
    nativeLabel: 'मराठी',
    recordingMode: 'single',
    deepgramLanguage: 'mr',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Marathi (in Devanagari script, preserving technical terms and names)',
  },
  {
    code: 'ur',
    label: 'Urdu',
    nativeLabel: 'اردو',
    recordingMode: 'single',
    deepgramLanguage: 'ur',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Urdu (in Urdu script, preserving technical terms and names)',
  },
  {
    code: 'gu',
    label: 'Gujarati',
    nativeLabel: 'ગુજરાતી',
    recordingMode: 'single',
    deepgramLanguage: 'gu',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Gujarati (in Gujarati script, preserving technical terms and names)',
  },
  {
    code: 'pa',
    label: 'Punjabi',
    nativeLabel: 'ਪੰਜਾਬੀ',
    recordingMode: 'single',
    deepgramLanguage: 'pa',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Punjabi (in Gurmukhi script, preserving technical terms and names)',
  },
  {
    code: 'kn',
    label: 'Kannada',
    nativeLabel: 'ಕನ್ನಡ',
    recordingMode: 'single',
    deepgramLanguage: 'kn',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Kannada (in Kannada script, preserving technical terms and names)',
  },
  {
    code: 'ml',
    label: 'Malayalam',
    nativeLabel: 'മലയാളം',
    recordingMode: 'single',
    deepgramLanguage: 'ml',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Malayalam (in Malayalam script, preserving technical terms and names)',
  },
  {
    code: 'it',
    label: 'Italian',
    nativeLabel: 'Italiano',
    recordingMode: 'single',
    deepgramLanguage: 'it',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Italian',
  },
  {
    code: 'nl',
    label: 'Dutch',
    nativeLabel: 'Nederlands',
    recordingMode: 'single',
    deepgramLanguage: 'nl',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Dutch',
  },
  {
    code: 'ru',
    label: 'Russian',
    nativeLabel: 'Русский',
    recordingMode: 'single',
    deepgramLanguage: 'ru',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Russian (in Cyrillic script, preserving technical terms and names)',
  },
  {
    code: 'tr',
    label: 'Turkish',
    nativeLabel: 'Türkçe',
    recordingMode: 'single',
    deepgramLanguage: 'tr',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Turkish',
  },
  {
    code: 'vi',
    label: 'Vietnamese',
    nativeLabel: 'Tiếng Việt',
    recordingMode: 'single',
    deepgramLanguage: 'vi',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Vietnamese',
  },
  {
    code: 'id',
    label: 'Indonesian',
    nativeLabel: 'Bahasa Indonesia',
    recordingMode: 'single',
    deepgramLanguage: 'id',
    deepgramModel: 'nova-3',
    multilingual: false,
    supported: true,
    aiLanguageInstruction: 'Indonesian',
  },
];

export const TRANSCRIPT_LANGUAGE_MAP = new Map(
  TRANSCRIPT_LANGUAGES.map((entry) => [entry.code, entry])
);

export const OUTPUT_LANGUAGES = [
  { code: 'same', label: 'Same as transcript', nativeLabel: 'Same as transcript' },
  ...TRANSCRIPT_LANGUAGES.filter((l) => l.code !== 'auto').map(
    ({ code, label, nativeLabel, aiLanguageInstruction }) => ({
      code,
      label,
      nativeLabel,
      aiLanguageInstruction,
    })
  ),
];

export const OUTPUT_LANGUAGE_MAP = new Map(
  OUTPUT_LANGUAGES.map((entry) => [entry.code, entry])
);

export const INTERFACE_LANGUAGES = ['en', 'hi'];

export function normalizeTranscriptLanguage(code) {
  const clean = String(code || '').trim().toLowerCase();
  if (TRANSCRIPT_LANGUAGE_MAP.has(clean)) {
    return clean;
  }
  return 'auto';
}

export function normalizeOutputLanguage(code) {
  const clean = String(code || '').trim().toLowerCase();
  if (OUTPUT_LANGUAGE_MAP.has(clean)) {
    return clean;
  }
  return 'same';
}

export function resolveDeepgramLanguageConfig(code) {
  const normalized = normalizeTranscriptLanguage(code);
  return TRANSCRIPT_LANGUAGE_MAP.get(normalized);
}

export function resolveRecordingLanguageMode(code) {
  return resolveDeepgramLanguageConfig(code)?.recordingMode || 'auto';
}

export function resolveEffectiveUserPreferences(preferences = {}) {
  const effectiveTxLang = preferences?.explicitTranscriptLanguage
    ? normalizeTranscriptLanguage(preferences.defaultTranscriptLanguage)
    : 'auto';
  return {
    ...preferences,
    defaultTranscriptLanguage: effectiveTxLang,
  };
}

export function resolveAiOutputInstruction(outputLanguage = 'same', transcriptLanguage = 'auto') {
  const normOut = normalizeOutputLanguage(outputLanguage);
  const normTx = normalizeTranscriptLanguage(transcriptLanguage);

  if (normOut === 'same') {
    if (normTx === 'auto') {
      return {
        targetCode: 'auto',
        instruction:
          'the primary language used in the transcript (if the transcript mixes languages, match the natural phrasing of the transcript)',
      };
    }
    const txMeta = TRANSCRIPT_LANGUAGE_MAP.get(normTx);
    return {
      targetCode: normTx,
      instruction: txMeta?.aiLanguageInstruction || 'English',
    };
  }

  const outMeta = OUTPUT_LANGUAGE_MAP.get(normOut);
  return {
    targetCode: normOut,
    instruction: outMeta?.aiLanguageInstruction || 'English',
  };
}
