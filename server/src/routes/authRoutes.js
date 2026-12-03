import { Router } from 'express';
import { User } from '../models/User.js';
import { env } from '../config/env.js';
import { isDatabaseConnected } from '../config/db.js';
import { requireAuth, requireDatabase, signAuthToken } from '../middleware/auth.js';
import {
  INTERFACE_LANGUAGES,
  normalizeOutputLanguage,
  normalizeTranscriptLanguage,
  resolveEffectiveUserPreferences,
} from '../config/languages.js';
import {
  GOOGLE_OAUTH_COOKIE_NAME,
  buildGoogleAuthorizeUrl,
  consumeGoogleAuthHandoff,
  createGoogleAuthHandoff,
  createGoogleOAuthState,
  decodeAndVerifyGoogleSignedState,
  exchangeGoogleAuthorizationCode,
  getGoogleOAuthConfig,
  isGoogleOAuthConfigured,
  parseCookieHeader,
  resolveOrCreateGoogleUser,
  sanitizeGoogleErrorText,
  verifyAndConsumeGoogleOAuthState,
  verifyGoogleIdToken,
} from '../services/googleAuthService.js';

function rejectOversizedPassword(req, res, next) {
  const password = req.body?.password;
  if (password !== undefined && password !== null && String(password).length > 128) {
    return res.status(400).json({ error: 'Password must not exceed 128 characters.' });
  }
  return next();
}

export function sanitizeUser(user) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    avatarUrl: user.avatarUrl || '',
    authProvider: user.authProvider || 'local',
    emailVerified: Boolean(user.emailVerified),
    preferences: resolveEffectiveUserPreferences(user.preferences || {}),
    createdAt: user.createdAt,
  };
}

export function createAuthRouter({
  googleConfigOverrides = null,
  stateStore = undefined,
  handoffStore = undefined,
  userStore = undefined,
  _fetch = null,
  _jwks = null,
  skipDbCheck = false,
} = {}) {
  const router = Router();
  const resolveGoogleConfig = () => getGoogleOAuthConfig(googleConfigOverrides || {});
  const dbGuard = (req, res, next) => (skipDbCheck ? next() : requireDatabase(req, res, next));

  router.get('/providers', (_req, res) => {
    const config = resolveGoogleConfig();
    return res.json({
      google: isGoogleOAuthConfigured(config),
      googleRedirectUri: config.redirectUri || null,
    });
  });

  router.get('/google', async (req, res) => {
    const config = resolveGoogleConfig();
    const mode = req.query.mode === 'register' ? 'register' : 'login';
    const rawOrigin = req.query.returnOrigin || req.headers.origin || null;

    try {
      if (!skipDbCheck && !isDatabaseConnected()) {
        throw Object.assign(new Error('Database is temporarily unavailable.'), { status: 503 });
      }
      if (!isGoogleOAuthConfigured(config)) {
        const reason =
          config.clientId && config.clientSecret && config.rawRedirectUri && !config.redirectUri
            ? `GOOGLE_REDIRECT_URI must be a valid URL ending with /api/auth/google/callback.`
            : 'Google Sign-In is not configured on the server yet.';
        throw Object.assign(new Error(reason), { status: 503 });
      }

      const { state, nonce, csrfToken, returnOrigin } = await createGoogleOAuthState({
        returnOrigin: rawOrigin,
        mode,
        config,
        ...(stateStore ? { stateStore } : {}),
      });

      const isSecureCookie =
        req.secure ||
        req.headers['x-forwarded-proto'] === 'https' ||
        env.nodeEnv === 'production';

      res.cookie(GOOGLE_OAUTH_COOKIE_NAME, csrfToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: Boolean(isSecureCookie),
        maxAge: 10 * 60 * 1000,
        path: '/api/auth/google',
      });

      const authorizeUrl = buildGoogleAuthorizeUrl({ state, nonce, config });
      if (req.query.format === 'json') {
        return res.json({ authorizeUrl });
      }
      return res.redirect(302, authorizeUrl);
    } catch (err) {
      const safeErr = sanitizeGoogleErrorText(err.message, config);
      if (req.query.format === 'json') {
        return res.status(err.status || 500).json({ error: safeErr });
      }
      const fallbackOrigin =
        (rawOrigin && config.clientOrigins?.includes(String(rawOrigin).replace(/\/+$/, ''))
          ? String(rawOrigin).replace(/\/+$/, '')
          : config.clientPrimaryUrl || config.clientOrigins?.[0]) ||
        'https://client-three-flame-75.vercel.app';
      const params = new URLSearchParams({
        mode,
        oauthError: safeErr,
      });
      return res.redirect(302, `${fallbackOrigin}/auth?${params.toString()}`);
    }
  });

  router.get('/google/callback', async (req, res) => {
    const config = resolveGoogleConfig();
    const fallbackOrigin =
      config.clientPrimaryUrl ||
      config.clientOrigins?.[0] ||
      'https://client-three-flame-75.vercel.app';
    let targetOrigin = fallbackOrigin;
    let targetMode = 'login';

    const clearCsrfCookie = () => {
      res.clearCookie(GOOGLE_OAUTH_COOKIE_NAME, { path: '/api/auth/google' });
    };

    try {
      const { code = '', state = '', error = '', error_description = '' } = req.query;
      const cookies = parseCookieHeader(req.headers.cookie || '');
      const csrfCookie = cookies[GOOGLE_OAUTH_COOKIE_NAME] || '';
      clearCsrfCookie();

      if (state) {
        try {
          const decoded = decodeAndVerifyGoogleSignedState(state, { config });
          targetOrigin = decoded.returnOrigin;
          targetMode = decoded.mode;
        } catch {
          // Keep safe fallback targetOrigin/targetMode
        }
      }

      if (error) {
        if (state && csrfCookie) {
          try {
            await verifyAndConsumeGoogleOAuthState({
              state,
              csrfCookie,
              config,
              ...(stateStore ? { stateStore } : {}),
            });
          } catch {
            // Best-effort consumption on cancellation
          }
        }
        const cancelMsg =
          String(error) === 'access_denied'
            ? 'Google sign-in was cancelled. You can try again or use email and password.'
            : sanitizeGoogleErrorText(error_description || error, config);
        const params = new URLSearchParams({
          mode: targetMode,
          oauthError: cancelMsg.slice(0, 220),
        });
        return res.redirect(302, `${targetOrigin}/auth?${params.toString()}`);
      }

      if (!skipDbCheck && !isDatabaseConnected()) {
        throw new Error('Database is not connected on the server.');
      }

      const verifiedState = await verifyAndConsumeGoogleOAuthState({
        state,
        csrfCookie,
        config,
        ...(stateStore ? { stateStore } : {}),
      });
      targetOrigin = verifiedState.returnOrigin;
      targetMode = verifiedState.mode;

      const { idToken } = await exchangeGoogleAuthorizationCode(code, { config, _fetch });
      const verifiedProfile = await verifyGoogleIdToken(idToken, {
        expectedNonceHash: verifiedState.nonceHash,
        config,
        _fetch,
        _jwks,
      });

      const { user } = await resolveOrCreateGoogleUser(verifiedProfile, {
        ...(userStore ? { userStore } : {}),
      });

      const handoffCode = await createGoogleAuthHandoff(user._id, {
        ...(handoffStore ? { handoffStore } : {}),
      });

      const params = new URLSearchParams({
        mode: targetMode,
        googleCode: handoffCode,
      });
      return res.redirect(302, `${targetOrigin}/auth?${params.toString()}`);
    } catch (err) {
      clearCsrfCookie();
      const safeMessage = sanitizeGoogleErrorText(
        err.message || 'Google authentication failed.',
        config
      ).slice(0, 220);
      console.error('[Auth] Google callback failed:', safeMessage);
      const params = new URLSearchParams({
        mode: targetMode,
        oauthError: safeMessage,
      });
      return res.redirect(302, `${targetOrigin}/auth?${params.toString()}`);
    }
  });

  router.post('/google/exchange', dbGuard, async (req, res) => {
    try {
      const code = req.body?.code;
      const user = await consumeGoogleAuthHandoff(code, {
        ...(handoffStore ? { handoffStore } : {}),
        ...(userStore ? { userStore } : {}),
      });
      const token = signAuthToken(user);
      return res.json({
        token,
        user: sanitizeUser(user),
      });
    } catch (err) {
      return res.status(err.status || 401).json({
        error: err.message || 'Google session exchange failed.',
      });
    }
  });

  router.post('/register', rejectOversizedPassword, dbGuard, async (req, res) => {
    try {
      const { name, email, password } = req.body || {};
      if (!name || !email || !password) {
        return res.status(400).json({ error: 'Name, email, and password are required.' });
      }
      if (String(password).length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters.' });
      }
      if (String(password).length > 128) {
        return res.status(400).json({ error: 'Password must not exceed 128 characters.' });
      }

      const normalizedEmail = String(email).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
      }
      const existing = await User.findOne({ email: normalizedEmail });
      if (existing) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }

      const passwordHash = await User.hashPassword(String(password));
      const user = await User.create({
        name: String(name).trim(),
        email: normalizedEmail,
        passwordHash,
      });

      const token = signAuthToken(user);
      return res.status(201).json({
        token,
        user: sanitizeUser(user),
      });
    } catch (err) {
      console.error('[Auth] Register error:', err);
      return res.status(500).json({ error: 'Registration failed.' });
    }
  });

  router.post('/login', rejectOversizedPassword, dbGuard, async (req, res) => {
    try {
      const { email, password } = req.body || {};
      if (!email || !password) {
        return res.status(400).json({ error: 'Email and password are required.' });
      }
      if (String(password).length > 128) {
        return res.status(400).json({ error: 'Invalid email or password.' });
      }

      const normalizedEmail = String(email).trim().toLowerCase();
      const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash');
      if (!user || !user.passwordHash) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      const valid = await user.comparePassword(String(password));
      if (!valid) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      const token = signAuthToken(user);
      return res.json({
        token,
        user: sanitizeUser(user),
      });
    } catch (err) {
      console.error('[Auth] Login error:', err);
      return res.status(500).json({ error: 'Login failed.' });
    }
  });

  router.get('/me', requireAuth, async (req, res) => {
    return res.json({ user: req.user });
  });

  router.patch('/preferences', requireAuth, async (req, res) => {
    try {
      const {
        name,
        defaultAudioSource,
        autoScrollTranscript,
        autoGenerateNotes,
        interfaceLanguage,
        theme,
        defaultTranscriptLanguage,
        defaultOutputLanguage,
      } = req.body || {};
      const updates = {};
      if (typeof name === 'string' && name.trim().length >= 2) {
        updates.name = name.trim().slice(0, 80);
      }
      if (['microphone', 'tab', 'combined'].includes(defaultAudioSource)) {
        updates['preferences.defaultAudioSource'] = defaultAudioSource;
      }
      if (typeof autoScrollTranscript === 'boolean') {
        updates['preferences.autoScrollTranscript'] = autoScrollTranscript;
      }
      if (typeof autoGenerateNotes === 'boolean') {
        updates['preferences.autoGenerateNotes'] = autoGenerateNotes;
      }
      if (INTERFACE_LANGUAGES.includes(interfaceLanguage)) {
        updates['preferences.interfaceLanguage'] = interfaceLanguage;
      }
      if (['dark', 'light'].includes(theme)) {
        updates['preferences.theme'] = theme;
      }
      if (typeof defaultTranscriptLanguage === 'string') {
        updates['preferences.defaultTranscriptLanguage'] = normalizeTranscriptLanguage(
          defaultTranscriptLanguage
        );
        updates['preferences.explicitTranscriptLanguage'] = true;
      }
      if (typeof defaultOutputLanguage === 'string') {
        updates['preferences.defaultOutputLanguage'] = normalizeOutputLanguage(defaultOutputLanguage);
      }

      const user = await User.findByIdAndUpdate(req.user.id, { $set: updates }, { new: true }).lean();
      return res.json({ user: sanitizeUser(user) });
    } catch (err) {
      console.error('[Auth] Preferences update error:', err);
      return res.status(500).json({ error: 'Failed to update settings.' });
    }
  });

  return router;
}

export default createAuthRouter();
