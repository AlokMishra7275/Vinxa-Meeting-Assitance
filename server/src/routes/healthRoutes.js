import { Router } from 'express';
import { isDatabaseConnected } from '../config/db.js';
import { getProviderReadiness, env } from '../config/env.js';
import { normalizeGoogleRedirectUri } from '../services/googleAuthService.js';

const router = Router();

router.get('/', (_req, res) => {
  const readiness = getProviderReadiness();
  const dbConnected = isDatabaseConnected();

  const missingKeys = [];
  if (!readiness.databaseConfigured) missingKeys.push('MONGODB_URI');
  if (!readiness.sttConfigured) missingKeys.push('DEEPGRAM_API_KEY');
  if (!readiness.aiConfigured) missingKeys.push('GEMINI_API_KEY or OPENAI_API_KEY');

  return res.json({
    ok: true,
    service: 'vinxa-api',
    timestamp: new Date().toISOString(),
    databaseConnected: dbConnected,
    providers: readiness,
    missingKeys,
    deployment: {
      isRenderBackend: env.isRenderBackend,
      renderRegion: env.renderRegion,
      deployedGitCommit: env.deployedGitCommit,
      nodeEnv: env.nodeEnv,
    },
    // Diagnostic: show key presence/lengths (never secret values) so you can verify .env loaded
    _debug: {
      deepgramKeyLength: env.deepgramApiKey?.length ?? 0,
      geminiKeyLength: env.geminiApiKey?.length ?? 0,
      openaiKeyLength: env.openaiApiKey?.length ?? 0,
      googleClientIdSet: Boolean(env.googleClientId),
      googleClientSecretSet: Boolean(env.googleClientSecret),
      googleRedirectUriSet: Boolean(env.googleRedirectUri),
      googleRedirectUriNormalized: normalizeGoogleRedirectUri(env.googleRedirectUri) || null,
      mongoUriSet: Boolean(env.mongoUri),
      nodeEnv: env.nodeEnv,
    },
  });
});

export default router;
