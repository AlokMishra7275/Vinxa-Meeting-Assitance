import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  buildJiraAuthorizeUrl,
  completeJiraOAuthCallback,
  createJiraOAuthState,
  disconnectJiraForUser,
  getJiraConnectionStatusForUser,
  getJiraOAuthConfig,
  isJiraOAuthConfigured,
  sanitizeJiraErrorText,
} from '../services/jiraService.js';

export function createJiraRouter({
  configOverrides = null,
  stateStore = undefined,
  connectionStore = undefined,
  userChecker = null,
  _fetch = null,
  authMiddleware = requireAuth,
} = {}) {
  const router = Router();
  const resolveConfig = () => getJiraOAuthConfig(configOverrides || {});

  // GET /api/jira/connect — Initiate Atlassian 3LO OAuth with user-bound single-use state
  router.get('/connect', authMiddleware, async (req, res) => {
    const config = resolveConfig();
    try {
      if (!isJiraOAuthConfigured(config)) {
        return res.status(503).json({
          error:
            'Jira OAuth is not configured on the server. Set JIRA_CLIENT_ID, JIRA_CLIENT_SECRET, JIRA_REDIRECT_URI, and JIRA_TOKEN_ENCRYPTION_KEY.',
          code: 'JIRA_NOT_CONFIGURED',
        });
      }

      const originHeader = req.headers.origin || req.query.returnOrigin || null;
      const { state } = await createJiraOAuthState({
        userId: req.user.id,
        returnOrigin: originHeader,
        config,
        ...(stateStore ? { stateStore } : {}),
      });

      const authorizeUrl = buildJiraAuthorizeUrl({ state, config });

      if (req.query.redirect === '1') {
        return res.redirect(302, authorizeUrl);
      }

      return res.json({ authorizeUrl });
    } catch (err) {
      const safeErr = sanitizeJiraErrorText(err.message, config);
      console.error('[Jira] Connect failed:', safeErr);
      return res.status(err.status || 500).json({ error: safeErr });
    }
  });

  // GET /api/jira/oauth/callback — Exchange authorization code, fetch cloudId, encrypt & store tokens
  router.get('/oauth/callback', async (req, res) => {
    const config = resolveConfig();
    const fallbackOrigin =
      config.clientPrimaryUrl ||
      config.clientOrigins?.[0] ||
      'https://client-three-flame-75.vercel.app';

    try {
      const { code = '', state = '', error = '', error_description = '' } = req.query;
      const { returnOrigin } = await completeJiraOAuthCallback({
        code,
        state,
        oauthError: error || null,
        oauthErrorDescription: error_description || null,
        config,
        ...(stateStore ? { stateStore } : {}),
        ...(connectionStore ? { connectionStore } : {}),
        userChecker,
        _fetch,
      });

      return res.redirect(302, `${returnOrigin}/app/settings?jira=connected`);
    } catch (err) {
      const safeMessage = sanitizeJiraErrorText(
        err.message || 'Jira authorization failed.',
        config
      ).slice(0, 220);
      console.error('[Jira] OAuth callback failed:', safeMessage);
      const targetOrigin = err.returnOrigin || fallbackOrigin;
      const params = new URLSearchParams({
        jira: 'error',
        message: safeMessage,
      });
      return res.redirect(302, `${targetOrigin}/app/settings?${params.toString()}`);
    }
  });

  // GET /api/jira/status — Return safe connection metadata for authenticated user only
  router.get('/status', authMiddleware, async (req, res) => {
    const config = resolveConfig();
    try {
      const status = await getJiraConnectionStatusForUser(req.user.id, {
        config,
        ...(connectionStore ? { connectionStore } : {}),
        _fetch,
      });
      return res.json(status);
    } catch (err) {
      const safeErr = sanitizeJiraErrorText(err.message, config);
      console.error('[Jira] Status check failed:', safeErr);
      return res.status(err.status || 500).json({ error: safeErr });
    }
  });

  // POST /api/jira/disconnect — Remove encrypted tokens and Jira connection for authenticated user
  router.post('/disconnect', authMiddleware, async (req, res) => {
    const config = resolveConfig();
    try {
      const result = await disconnectJiraForUser(req.user.id, {
        ...(connectionStore ? { connectionStore } : {}),
        ...(stateStore ? { stateStore } : {}),
      });
      return res.json(result);
    } catch (err) {
      const safeErr = sanitizeJiraErrorText(err.message, config);
      console.error('[Jira] Disconnect failed:', safeErr);
      return res.status(err.status || 500).json({ error: safeErr });
    }
  });

  return router;
}

export default createJiraRouter();
