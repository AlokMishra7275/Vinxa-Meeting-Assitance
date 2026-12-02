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

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  clientOrigins: rawOrigins,
  mongoUri: process.env.MONGODB_URI || '',
  jwtSecret: process.env.JWT_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'vinxa-dev-only-insecure-secret-change-me'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  webhookEncryptionKey: process.env.WEBHOOK_ENCRYPTION_KEY || '',
  deepgramApiKey: process.env.DEEPGRAM_API_KEY || '',
  aiProvider: (process.env.AI_PROVIDER || 'auto').toLowerCase(),
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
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
  };
}
