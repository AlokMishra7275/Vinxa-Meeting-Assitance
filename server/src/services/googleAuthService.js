import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { GoogleAuthHandoff, GoogleOAuthState } from '../models/GoogleOAuthSession.js';
import { User } from '../models/User.js';

export const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
export const GOOGLE_VALID_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
export const GOOGLE_OAUTH_COOKIE_NAME = 'vinxa_google_oauth_csrf';

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const HANDOFF_CODE_TTL_MS = 60 * 1000;
const GOOGLE_HTTP_TIMEOUT_MS = 15000;

export const GOOGLE_CALLBACK_PATH = '/api/auth/google/callback';

let jwksCache = { keys: [], expiresAt: 0 };

export function clearGoogleJwksCache() {
  jwksCache = { keys: [], expiresAt: 0 };
}

function stripOuterQuotes(value) {
  return String(value || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim();
}

export function normalizeGoogleRedirectUri(
  rawUri,
  { isProduction = env.nodeEnv === 'production' || env.isRenderBackend } = {}
) {
  const cleaned = stripOuterQuotes(rawUri);
  if (!cleaned) return '';

  let parsed;
  try {
    parsed = new URL(cleaned);
  } catch {
    return '';
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return '';
  }

  const isLocalHost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (isProduction && !isLocalHost && parsed.protocol === 'http:') {
    parsed.protocol = 'https:';
  }

  const normalizedPath = parsed.pathname.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
  if (normalizedPath !== GOOGLE_CALLBACK_PATH) {
    return '';
  }

  parsed.pathname = normalizedPath;
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

export function getGoogleOAuthConfig(overrides = {}) {
  const rawRedirect = overrides?.redirectUri ?? env.googleRedirectUri ?? '';
  const isProdOverride =
    typeof overrides?.isProduction === 'boolean'
      ? overrides.isProduction
      : env.nodeEnv === 'production' || env.isRenderBackend;

  return {
    clientId: stripOuterQuotes(overrides?.clientId ?? env.googleClientId ?? ''),
    clientSecret: stripOuterQuotes(overrides?.clientSecret ?? env.googleClientSecret ?? ''),
    redirectUri: normalizeGoogleRedirectUri(rawRedirect, { isProduction: isProdOverride }),
    rawRedirectUri: stripOuterQuotes(rawRedirect),
    clientOrigins: Array.isArray(overrides?.clientOrigins)
      ? overrides.clientOrigins
      : env.clientOrigins,
    clientPrimaryUrl: String(overrides?.clientPrimaryUrl ?? env.clientPrimaryUrl ?? '').trim(),
  };
}

export function isGoogleOAuthConfigured(config = getGoogleOAuthConfig()) {
  return Boolean(config.clientId && config.clientSecret && config.redirectUri);
}

export function sanitizeGoogleErrorText(rawText, config = getGoogleOAuthConfig()) {
  let msg = String(rawText || 'Google authentication failed.');
  if (config.clientSecret) msg = msg.split(config.clientSecret).join('[REDACTED]');
  if (env.jwtSecret) msg = msg.split(env.jwtSecret).join('[REDACTED]');
  msg = msg.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  msg = msg.replace(
    /"(access_token|refresh_token|id_token|client_secret)"\s*:\s*"[^"]+"/gi,
    '"$1":"[REDACTED]"'
  );
  return msg;
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function safeEqualHexOrStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  return bufA.length > 0 && bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function resolveAllowedReturnOrigin(candidateOrigin, config) {
  const fallback =
    config.clientPrimaryUrl ||
    config.clientOrigins?.[0] ||
    'https://client-three-flame-75.vercel.app';
  const normalized = String(candidateOrigin || '')
    .trim()
    .replace(/\/+$/, '');
  if (!normalized) return fallback;
  return config.clientOrigins?.includes(normalized) ? normalized : fallback;
}

function getStateSigningKey(config) {
  if (!config.clientSecret && env.nodeEnv === 'production') {
    throw new Error('GOOGLE_CLIENT_SECRET must be configured in production.');
  }
  const material = `${config.clientSecret || ''}:${env.jwtSecret || ''}`;
  return crypto.createHash('sha256').update(material || 'vinxa-dev-google-state').digest();
}

export function parseCookieHeader(cookieHeader = '') {
  const result = {};
  for (const pair of String(cookieHeader || '').split(';')) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

const defaultStateStore = {
  async save({ stateHash, csrfHash, nonceHash, returnOrigin, mode, expiresAt }) {
    await GoogleOAuthState.create({ stateHash, csrfHash, nonceHash, returnOrigin, mode, expiresAt });
  },
  async consume({ stateHash, now }) {
    return GoogleOAuthState.findOneAndDelete({
      stateHash,
      expiresAt: { $gt: new Date(now) },
    }).lean();
  },
};

const defaultHandoffStore = {
  async save({ codeHash, userId, expiresAt }) {
    await GoogleAuthHandoff.create({ codeHash, userId, expiresAt });
  },
  async consume({ codeHash, now }) {
    return GoogleAuthHandoff.findOneAndDelete({
      codeHash,
      expiresAt: { $gt: new Date(now) },
    }).lean();
  },
};

const defaultUserStore = {
  async findByGoogleId(googleId) {
    return User.findOne({ googleId }).select('+passwordHash');
  },
  async findByEmail(email) {
    return User.findOne({ email }).select('+passwordHash');
  },
  async findById(userId) {
    return User.findById(userId);
  },
  async createUser(data) {
    return User.create(data);
  },
  async saveUser(userDoc) {
    return userDoc.save();
  },
};

export async function createGoogleOAuthState({
  returnOrigin = null,
  mode = 'login',
  config = getGoogleOAuthConfig(),
  stateStore = defaultStateStore,
  ttlMs = OAUTH_STATE_TTL_MS,
  now = Date.now(),
} = {}) {
  const safeOrigin = resolveAllowedReturnOrigin(returnOrigin, config);
  const safeMode = mode === 'register' ? 'register' : 'login';
  const csrfToken = crypto.randomBytes(24).toString('base64url');
  const nonce = crypto.randomBytes(24).toString('base64url');
  const csrfHash = sha256Hex(csrfToken);
  const nonceHash = sha256Hex(nonce);

  const payload = {
    csrfHash,
    nonceHash,
    returnOrigin: safeOrigin,
    mode: safeMode,
    iat: now,
    exp: now + ttlMs,
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getStateSigningKey(config))
    .update(encodedPayload)
    .digest('base64url');

  const state = `${encodedPayload}.${signature}`;
  const stateHash = sha256Hex(state);

  await stateStore.save({
    stateHash,
    csrfHash,
    nonceHash,
    returnOrigin: safeOrigin,
    mode: safeMode,
    expiresAt: new Date(payload.exp),
  });

  return {
    state,
    nonce,
    csrfToken,
    returnOrigin: safeOrigin,
    mode: safeMode,
    expiresAt: payload.exp,
  };
}

export function decodeAndVerifyGoogleSignedState(
  state,
  { config = getGoogleOAuthConfig(), now = Date.now() } = {}
) {
  const raw = String(state || '').trim();
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) {
    throw new Error('Invalid or missing Google OAuth state parameter.');
  }
  const encodedPayload = raw.slice(0, dotIdx);
  const providedSig = raw.slice(dotIdx + 1);
  if (!providedSig) {
    throw new Error('Malformed Google OAuth state signature.');
  }

  const expectedSig = crypto
    .createHmac('sha256', getStateSigningKey(config))
    .update(encodedPayload)
    .digest('base64url');

  if (!safeEqualHexOrStr(providedSig, expectedSig)) {
    throw new Error('Google OAuth state signature verification failed.');
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
  } catch {
    throw new Error('Corrupted Google OAuth state payload.');
  }

  if (!payload?.csrfHash || !payload?.nonceHash || !payload?.exp) {
    throw new Error('Incomplete Google OAuth state payload.');
  }
  if (now >= Number(payload.exp)) {
    throw new Error('Google sign-in session expired. Please try again.');
  }

  return {
    csrfHash: String(payload.csrfHash),
    nonceHash: String(payload.nonceHash),
    returnOrigin: resolveAllowedReturnOrigin(payload.returnOrigin, config),
    mode: payload.mode === 'register' ? 'register' : 'login',
    exp: Number(payload.exp),
  };
}

export async function verifyAndConsumeGoogleOAuthState({
  state,
  csrfCookie,
  config = getGoogleOAuthConfig(),
  stateStore = defaultStateStore,
  now = Date.now(),
}) {
  const parsed = decodeAndVerifyGoogleSignedState(state, { config, now });

  if (!csrfCookie || !safeEqualHexOrStr(sha256Hex(csrfCookie), parsed.csrfHash)) {
    throw new Error('OAuth CSRF verification failed. Please retry Google Sign-In.');
  }

  const stateHash = sha256Hex(state);
  const record = await stateStore.consume({ stateHash, now });
  if (
    !record ||
    !safeEqualHexOrStr(record.csrfHash, parsed.csrfHash) ||
    !safeEqualHexOrStr(record.nonceHash, parsed.nonceHash)
  ) {
    throw new Error('OAuth state was already used or expired. Please try again.');
  }

  return {
    nonceHash: parsed.nonceHash,
    returnOrigin: resolveAllowedReturnOrigin(record.returnOrigin || parsed.returnOrigin, config),
    mode: record.mode === 'register' ? 'register' : parsed.mode,
  };
}

export function buildGoogleAuthorizeUrl({
  state,
  nonce,
  loginHint = '',
  config = getGoogleOAuthConfig(),
}) {
  if (!isGoogleOAuthConfigured(config)) {
    const err = new Error('Google OAuth is not configured on the server.');
    err.status = 503;
    throw err;
  }

  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    prompt: 'select_account',
  });
  if (loginHint) {
    params.set('login_hint', String(loginHint).trim());
  }

  return `${GOOGLE_AUTHORIZE_URL}?${params.toString()}`;
}

async function fetchJsonWithTimeout(url, options = {}, { _fetch = null, config = getGoogleOAuthConfig() } = {}) {
  const fetchFn = typeof _fetch === 'function' ? _fetch : fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GOOGLE_HTTP_TIMEOUT_MS);
  try {
    const res = await fetchFn(url, { ...options, signal: controller.signal });
    const rawText = await res.text();
    let data = null;
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      data = { rawText };
    }
    if (!res.ok) {
      const detail =
        data?.error_description ||
        data?.error ||
        `Google OAuth returned HTTP ${res.status}`;
      const err = new Error(sanitizeGoogleErrorText(detail, config));
      err.status = res.status === 400 || res.status === 401 ? res.status : 502;
      throw err;
    }
    return { data, headers: res.headers };
  } finally {
    clearTimeout(timer);
  }
}

export async function exchangeGoogleAuthorizationCode(
  code,
  { config = getGoogleOAuthConfig(), _fetch = null } = {}
) {
  const cleanCode = String(code || '').trim();
  if (!cleanCode) {
    const err = new Error('Authorization code is missing.');
    err.status = 400;
    throw err;
  }
  if (!isGoogleOAuthConfigured(config)) {
    const err = new Error('Google OAuth is not configured on the server.');
    err.status = 503;
    throw err;
  }

  const body = new URLSearchParams({
    code: cleanCode,
    client_id: config.clientId,
    client_secret: config.clientSecret,
    redirect_uri: config.redirectUri,
    grant_type: 'authorization_code',
  });

  const { data } = await fetchJsonWithTimeout(
    GOOGLE_TOKEN_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    },
    { _fetch, config }
  );

  if (!data?.id_token || typeof data.id_token !== 'string') {
    const err = new Error('Google token response did not include an OpenID ID token.');
    err.status = 502;
    throw err;
  }

  return {
    idToken: data.id_token,
  };
}

async function getGoogleJwksKeys({ forceRefresh = false, _fetch = null, config, now = Date.now() } = {}) {
  if (!forceRefresh && jwksCache.keys.length > 0 && now < jwksCache.expiresAt) {
    return jwksCache.keys;
  }

  const { data, headers } = await fetchJsonWithTimeout(
    GOOGLE_JWKS_URL,
    { method: 'GET', headers: { Accept: 'application/json' } },
    { _fetch, config }
  );

  const keys = Array.isArray(data?.keys) ? data.keys : [];
  if (keys.length === 0) {
    throw new Error('Failed to load Google public signing keys.');
  }

  let ttlMs = 3600 * 1000;
  const cacheControl = headers?.get?.('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  if (maxAgeMatch) {
    ttlMs = Math.max(60_000, Number(maxAgeMatch[1]) * 1000);
  }
  jwksCache = { keys, expiresAt: now + ttlMs };
  return keys;
}

export async function verifyGoogleIdToken(
  idToken,
  {
    expectedNonceHash = null,
    config = getGoogleOAuthConfig(),
    _fetch = null,
    _jwks = null,
    now = Date.now(),
  } = {}
) {
  const token = String(idToken || '').trim();
  if (!token) {
    const err = new Error('Google ID token is required.');
    err.status = 401;
    throw err;
  }
  if (!config.clientId) {
    const err = new Error('GOOGLE_CLIENT_ID is not configured.');
    err.status = 503;
    throw err;
  }

  const decoded = jwt.decode(token, { complete: true });
  const header = decoded?.header;
  if (!header || header.alg !== 'RS256' || !header.kid) {
    const err = new Error('Invalid Google ID token header or signing algorithm.');
    err.status = 401;
    throw err;
  }

  let jwk = null;
  if (Array.isArray(_jwks)) {
    jwk = _jwks.find((k) => k?.kid === header.kid);
  } else {
    let keys = await getGoogleJwksKeys({ forceRefresh: false, _fetch, config, now });
    jwk = keys.find((k) => k?.kid === header.kid);
    if (!jwk) {
      keys = await getGoogleJwksKeys({ forceRefresh: true, _fetch, config, now });
      jwk = keys.find((k) => k?.kid === header.kid);
    }
  }

  if (!jwk) {
    const err = new Error('Unable to match Google ID token signing key.');
    err.status = 401;
    throw err;
  }

  let publicKey;
  try {
    publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  } catch {
    const err = new Error('Invalid Google JWK public key.');
    err.status = 401;
    throw err;
  }

  let claims;
  try {
    claims = jwt.verify(token, publicKey, {
      algorithms: ['RS256'],
      issuer: GOOGLE_VALID_ISSUERS,
      audience: config.clientId,
      clockTimestamp: Math.floor(now / 1000),
      clockTolerance: 30,
    });
  } catch (verifyErr) {
    const err = new Error(
      verifyErr.name === 'TokenExpiredError'
        ? 'Google ID token has expired.'
        : 'Google ID token signature or claims verification failed.'
    );
    err.status = 401;
    throw err;
  }

  if (expectedNonceHash) {
    if (!claims?.nonce || !safeEqualHexOrStr(sha256Hex(claims.nonce), expectedNonceHash)) {
      const err = new Error('Google ID token nonce mismatch.');
      err.status = 401;
      throw err;
    }
  }

  if (claims?.email_verified !== true) {
    const err = new Error(
      'Your Google account email is not verified. Verify your email with Google before signing in.'
    );
    err.status = 403;
    throw err;
  }

  const googleId = String(claims?.sub || '').trim();
  const email = String(claims?.email || '').trim().toLowerCase();
  if (!googleId || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    const err = new Error('Google ID token is missing required account identity claims.');
    err.status = 401;
    throw err;
  }

  const rawName = String(claims?.name || '').trim();
  const fallbackName = email.split('@')[0] || 'Vinxa User';
  const normalizedName = (rawName.length >= 2 ? rawName : fallbackName.padEnd(2, '0')).slice(0, 80);

  let avatarUrl = '';
  if (typeof claims?.picture === 'string' && claims.picture.trim()) {
    try {
      const picUrl = new URL(claims.picture.trim());
      if (picUrl.protocol === 'https:') {
        avatarUrl = picUrl.toString().slice(0, 1000);
      }
    } catch {
      avatarUrl = '';
    }
  }

  return {
    googleId,
    email,
    emailVerified: true,
    name: normalizedName,
    avatarUrl,
  };
}

export async function resolveOrCreateGoogleUser(
  verifiedProfile,
  { userStore = defaultUserStore } = {}
) {
  if (!verifiedProfile?.emailVerified || !verifiedProfile?.googleId || !verifiedProfile?.email) {
    const err = new Error('A verified Google identity is required.');
    err.status = 403;
    throw err;
  }

  const normalizedEmail = String(verifiedProfile.email).trim().toLowerCase();

  // 1. Existing user already linked with this exact Google account ID
  const byGoogle = await userStore.findByGoogleId(verifiedProfile.googleId);
  if (byGoogle) {
    let changed = false;
    if (!byGoogle.emailVerified) {
      byGoogle.emailVerified = true;
      byGoogle.emailVerifiedAt = byGoogle.emailVerifiedAt || new Date();
      changed = true;
    }
    if (verifiedProfile.avatarUrl && byGoogle.avatarUrl !== verifiedProfile.avatarUrl) {
      byGoogle.avatarUrl = verifiedProfile.avatarUrl;
      changed = true;
    }
    if (!byGoogle.authProvider || byGoogle.authProvider === 'local') {
      byGoogle.authProvider = byGoogle.passwordHash ? 'both' : 'google';
      changed = true;
    }
    if (changed) {
      await userStore.saveUser(byGoogle);
    }
    return { user: byGoogle, action: 'login_existing_google' };
  }

  // 2. Existing user with same verified email (safe linking; prevent conflicting googleId takeover)
  const byEmail = await userStore.findByEmail(normalizedEmail);
  if (byEmail) {
    if (byEmail.googleId && byEmail.googleId !== verifiedProfile.googleId) {
      const err = new Error(
        'This email address is already linked to a different Google account.'
      );
      err.status = 409;
      throw err;
    }

    byEmail.googleId = verifiedProfile.googleId;
    byEmail.emailVerified = true;
    byEmail.emailVerifiedAt = byEmail.emailVerifiedAt || new Date();
    byEmail.authProvider = byEmail.passwordHash ? 'both' : 'google';
    if (verifiedProfile.avatarUrl && !byEmail.avatarUrl) {
      byEmail.avatarUrl = verifiedProfile.avatarUrl;
    }
    await userStore.saveUser(byEmail);
    return { user: byEmail, action: 'linked_existing_account' };
  }

  // 3. Create new Google-backed user account cleanly (handling E11000 race cleanly)
  try {
    const created = await userStore.createUser({
      name: verifiedProfile.name,
      email: normalizedEmail,
      passwordHash: '',
      googleId: verifiedProfile.googleId,
      authProvider: 'google',
      emailVerified: true,
      emailVerifiedAt: new Date(),
      avatarUrl: verifiedProfile.avatarUrl || '',
    });
    return { user: created, action: 'registered_new_google' };
  } catch (createErr) {
    if (createErr?.code === 11000) {
      const racedByGoogle = await userStore.findByGoogleId(verifiedProfile.googleId);
      if (racedByGoogle) {
        return { user: racedByGoogle, action: 'login_existing_google' };
      }
      const racedByEmail = await userStore.findByEmail(normalizedEmail);
      if (racedByEmail && (!racedByEmail.googleId || racedByEmail.googleId === verifiedProfile.googleId)) {
        racedByEmail.googleId = verifiedProfile.googleId;
        racedByEmail.emailVerified = true;
        racedByEmail.emailVerifiedAt = racedByEmail.emailVerifiedAt || new Date();
        racedByEmail.authProvider = racedByEmail.passwordHash ? 'both' : 'google';
        await userStore.saveUser(racedByEmail);
        return { user: racedByEmail, action: 'linked_existing_account' };
      }
    }
    throw createErr;
  }
}

export async function createGoogleAuthHandoff(
  userId,
  { handoffStore = defaultHandoffStore, now = Date.now() } = {}
) {
  const code = crypto.randomBytes(32).toString('base64url');
  const codeHash = sha256Hex(code);
  await handoffStore.save({
    codeHash,
    userId,
    expiresAt: new Date(now + HANDOFF_CODE_TTL_MS),
  });
  return code;
}

export async function consumeGoogleAuthHandoff(
  code,
  { handoffStore = defaultHandoffStore, userStore = defaultUserStore, now = Date.now() } = {}
) {
  const cleanCode = String(code || '').trim();
  if (!cleanCode) {
    const err = new Error('Google authentication exchange code is required.');
    err.status = 400;
    throw err;
  }

  const record = await handoffStore.consume({
    codeHash: sha256Hex(cleanCode),
    now,
  });
  if (!record?.userId) {
    const err = new Error('Google sign-in session expired or already used. Please sign in again.');
    err.status = 401;
    throw err;
  }

  const user = await userStore.findById(record.userId);
  if (!user) {
    const err = new Error('Account no longer exists.');
    err.status = 401;
    throw err;
  }

  return user;
}
