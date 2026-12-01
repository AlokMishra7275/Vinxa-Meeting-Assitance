/**
 * Supported Vinxa transcription, AI output, and UI languages.
 * Deepgram streaming capabilities are mapped explicitly to Nova-3 so
 * regional Indian languages (bn, ta, te, mr, gu, kn, ml, pa, ur) and
 * Nova-3 multilingual code-switching (multi) work reliably.
 */

export const TRANSCRIPT_LANGUAGES = [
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
    note: 'Mixed-Language Mode: Uses Deepgram Nova-3 multilingual code-switching (multi) for Hindi-English speech without auto-translation.',
    aiLanguageInstruction:
      'Hinglish (natural Hindi-English mix as spoken in Indian workplace conversations, preserving technical terms)',
  },
  {
    code: 'auto',
    label: 'Auto Detect (Multilingual)',
    nativeLabel: 'Auto Detect',
    recordingMode: 'auto',
    deepgramLanguage: 'multi',
    deepgramModel: 'nova-3',
    multilingual: true,
    supported: true,
    note: 'Automatic Multilingual Mode: Deepgram does not support detect_language=true for live streaming (batch-only). Uses Nova-3 live multilingual mode (multi), which works best for English, Hindi & supported multilingual pairs; choose regional Indian languages in Single Language mode for highest accuracy.',
    aiLanguageInstruction: 'the primary language used in the transcript',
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
  return 'en';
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
  return resolveDeepgramLanguageConfig(code)?.recordingMode || 'single';
}

export function resolveAiOutputInstruction(outputLanguage = 'same', transcriptLanguage = 'en') {
  const normOut = normalizeOutputLanguage(outputLanguage);
  const normTx = normalizeTranscriptLanguage(transcriptLanguage);

  if (normOut === 'same') {
    if (normTx === 'auto') {
      return {
        targetCode: 'auto',
        instruction:
          'the primary language used in the transcript (if the transcript mixes Hindi and English, use natural Hinglish matching the transcript)',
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
