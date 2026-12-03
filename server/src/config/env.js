import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Try multiple candidate paths so the server works regardless of CWD
const envCandidates = [
  path.resolve(__dirname, '../../.env'),          // src/config → server/.env
  path.resolve(process.cwd(), '.env'),             // CWD/.env
  path.resolve(process.cwd(), 'server/.env'),      // CWD/server/.env (monorepo root)
];

let loadedEnvPath = null;
for (const candidate of envCandidates) {
  if (fs.existsSync(candidate)) {
    dotenv.config({ path: candidate });
    loadedEnvPath = candidate;
    break;
  }
}

if (loadedEnvPath) {
  console.log('[ENV] Loaded environment from:', loadedEnvPath);
} else if (process.env.RENDER || process.env.MONGODB_URI || process.env.DEEPGRAM_API_KEY) {
  console.log('[ENV] Using platform environment variables (no .env file).');
} else {
  console.warn('[ENV] Warning: No .env file found and required variables are not set. Tried:', envCandidates);
}

const DEFAULT_ALLOWED_ORIGINS = [
  'https://client-three-flame-75.vercel.app',
  'http://localhost:5173',
];

function normalizeOrigin(value) {
  return String(value || '')
    .trim()
    .replace(/\/+$/, '');
}

const configuredOrigins = [
  ...(process.env.CLIENT_URL || '').split(','),
  ...(process.env.CORS_ORIGIN || '').split(','),
]
  .map(normalizeOrigin)
  .filter((origin) => origin && origin !== '*');

const rawOrigins = [...new Set([...DEFAULT_ALLOWED_ORIGINS, ...configuredOrigins])];

const DEFAULT_GEMINI_FALLBACK_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3-flash-preview',
  'gemini-3.8-flash',
  'gemini-3.7-flash',
  'gemini-3.5-flash',
];

const DEPRECATED_GEMINI_MODELS = new Set(['gemini-2.0-flash', 'models/gemini-2.0-flash']);

function parseGeminiFallbackModels(rawValue) {
  const parsed = String(rawValue || '')
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m && !DEPRECATED_GEMINI_MODELS.has(m.toLowerCase()));
  return parsed.length > 0 ? [...new Set(parsed)] : [...DEFAULT_GEMINI_FALLBACK_MODELS];
}

const rawGeminiModel = String(process.env.GEMINI_MODEL || '').trim();
if (DEPRECATED_GEMINI_MODELS.has(rawGeminiModel.toLowerCase())) {
  console.warn(
    `[ENV] Warning: GEMINI_MODEL is set to deprecated "${rawGeminiModel}". Fallback models will be used if it returns 404.`
  );
}

function cleanEnvString(value) {
  return String(value || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  clientOrigins: rawOrigins,
  clientPrimaryUrl: configuredOrigins[0] || DEFAULT_ALLOWED_ORIGINS[0],
  mongoUri: process.env.MONGODB_URI || '',
  jwtSecret: process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'vinxa-dev-only-insecure-secret-change-me'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  webhookEncryptionKey: process.env.WEBHOOK_ENCRYPTION_KEY || '',
  jiraClientId: cleanEnvString(process.env.JIRA_CLIENT_ID),
  jiraClientSecret: cleanEnvString(process.env.JIRA_CLIENT_SECRET),
  jiraRedirectUri: cleanEnvString(process.env.JIRA_REDIRECT_URI),
  jiraTokenEncryptionKey: cleanEnvString(process.env.JIRA_TOKEN_ENCRYPTION_KEY),
  googleClientId: cleanEnvString(process.env.GOOGLE_CLIENT_ID),
  googleClientSecret: cleanEnvString(process.env.GOOGLE_CLIENT_SECRET),
  googleRedirectUri: cleanEnvString(process.env.GOOGLE_REDIRECT_URI),
  deepgramApiKey: process.env.DEEPGRAM_API_KEY || '',
  aiProvider: (process.env.AI_PROVIDER || 'auto').toLowerCase(),
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: rawGeminiModel || 'gemini-3.5-flash-lite',
  geminiFallbackModels: parseGeminiFallbackModels(process.env.GEMINI_FALLBACK_MODELS),
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  isRenderBackend: Boolean(
    process.env.RENDER ||
      process.env.RENDER_SERVICE_ID ||
      process.env.RENDER_EXTERNAL_URL ||
      process.env.RENDER_INSTANCE_ID
  ),
  renderRegion: process.env.RENDER_REGION || null,
  deployedGitCommit: process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || null,
};

export function getProviderReadiness() {
  const hasGemini = Boolean(env.geminiApiKey);
  const hasOpenAI = Boolean(env.openaiApiKey);

  let activeAiProvider = null;
  if (env.aiProvider === 'gemini' && hasGemini) activeAiProvider = 'gemini';
  else if (env.aiProvider === 'openai' && hasOpenAI) activeAiProvider = 'openai';
  else if (hasGemini) activeAiProvider = 'gemini';
  else if (hasOpenAI) activeAiProvider = 'openai';

  return {
    databaseConfigured: Boolean(env.mongoUri),
    sttConfigured: Boolean(env.deepgramApiKey),
    sttProvider: env.deepgramApiKey ? 'deepgram' : null,
    aiConfigured: Boolean(activeAiProvider),
    aiProvider: activeAiProvider,
    geminiModel: env.geminiModel,
    geminiFallbackModels: env.geminiFallbackModels,
    openaiModel: env.openaiModel,
    jiraOAuthConfigured: Boolean(
      env.jiraClientId &&
        env.jiraClientSecret &&
        env.jiraRedirectUri &&
        env.jiraTokenEncryptionKey
    ),
    googleOAuthConfigured: Boolean(
      env.googleClientId &&
        env.googleClientSecret &&
        env.googleRedirectUri
    ),
  };
}
