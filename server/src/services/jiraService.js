import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { JiraConnection, JiraOAuthState } from '../models/JiraConnection.js';
import { User } from '../models/User.js';
import { decryptJiraToken, encryptJiraToken } from '../utils/cryptoSecrets.js';

export const ATLASSIAN_AUTHORIZE_URL = 'https://auth.atlassian.com/authorize';
export const ATLASSIAN_TOKEN_URL = 'https://auth.atlassian.com/oauth/token';
export const ATLASSIAN_ACCESSIBLE_RESOURCES_URL =
  'https://api.atlassian.com/oauth/token/accessible-resources';
export const ATLASSIAN_PROFILE_URL = 'https://api.atlassian.com/me';

export const JIRA_OAUTH_SCOPES = [
  'read:jira-work',
  'write:jira-work',
  'read:jira-user',
  'offline_access',
];

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const ACCESS_TOKEN_REFRESH_BUFFER_MS = 60 * 1000;
const ATLASSIAN_HTTP_TIMEOUT_MS = 15000;

const refreshInFlight = new Map();

export function getJiraOAuthConfig(overrides = {}) {
  const merged = {
    clientId: String(overrides?.clientId ?? env.jiraClientId ?? '').trim(),
    clientSecret: String(overrides?.clientSecret ?? env.jiraClientSecret ?? '').trim(),
    redirectUri: String(overrides?.redirectUri ?? env.jiraRedirectUri ?? '').trim(),
    tokenEncryptionKey: String(
      overrides?.tokenEncryptionKey ?? env.jiraTokenEncryptionKey ?? ''
    ).trim(),
    clientOrigins: Array.isArray(overrides?.clientOrigins)
      ? overrides.clientOrigins
      : env.clientOrigins,
    clientPrimaryUrl: String(overrides?.clientPrimaryUrl ?? env.clientPrimaryUrl ?? '').trim(),
  };
  return merged;
}

export function isJiraOAuthConfigured(config = getJiraOAuthConfig()) {
  const hasCore = Boolean(config.clientId && config.clientSecret && config.redirectUri);
  if (!hasCore) return false;
  if (env.nodeEnv === 'production' && !config.tokenEncryptionKey) {
    return false;
  }
  return Boolean(config.tokenEncryptionKey || env.nodeEnv !== 'production');
}

export function sanitizeJiraErrorText(rawText, config = getJiraOAuthConfig()) {
  let msg = String(rawText || 'Jira integration request failed.');
  if (config.clientSecret) msg = msg.split(config.clientSecret).join('[REDACTED]');
  if (config.tokenEncryptionKey) msg = msg.split(config.tokenEncryptionKey).join('[REDACTED]');
  if (env.jwtSecret) msg = msg.split(env.jwtSecret).join('[REDACTED]');
  msg = msg.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  msg = msg.replace(
    /"(access_token|refresh_token|client_secret)"\s*:\s*"[^"]+"/gi,
    '"$1":"[REDACTED]"'
  );
  return msg;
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
  const material = `${config.clientSecret || ''}:${config.tokenEncryptionKey || env.jwtSecret || ''}`;
  if (!config.clientSecret && env.nodeEnv === 'production') {
    throw new Error('JIRA_CLIENT_SECRET must be configured in production.');
  }
  return crypto.createHash('sha256').update(material || 'vinxa-dev-jira-state').digest();
}

function hashStateToken(state) {
  return crypto.createHash('sha256').update(String(state || '')).digest('hex');
}

const defaultStateStore = {
  async save({ stateHash, userId, returnOrigin, expiresAt }) {
    await JiraOAuthState.create({ stateHash, userId, returnOrigin, expiresAt });
  },
  async consume({ stateHash, userId, now }) {
    return JiraOAuthState.findOneAndDelete({
      stateHash,
      userId,
      expiresAt: { $gt: new Date(now) },
    }).lean();
  },
  async clearForUser(userId) {
    await JiraOAuthState.deleteMany({ userId });
  },
};

const defaultConnectionStore = {
  async findPublicByUserId(userId) {
    return JiraConnection.findOne({ userId }).lean();
  },
  async findWithSecretsByUserId(userId) {
    return JiraConnection.findOne({ userId })
      .select('+encryptedAccessToken +encryptedRefreshToken')
      .lean();
  },
  async upsertByUserId(userId, fields) {
    return JiraConnection.findOneAndUpdate(
      { userId },
      { $set: { ...fields, userId } },
      { upsert: true, new: true }
    ).lean();
  },
  async deleteByUserId(userId) {
    return JiraConnection.deleteOne({ userId });
  },
};

export async function createJiraOAuthState({
  userId,
  returnOrigin = null,
  config = getJiraOAuthConfig(),
  stateStore = defaultStateStore,
  ttlMs = OAUTH_STATE_TTL_MS,
  now = Date.now(),
}) {
  if (!userId) {
    throw new Error('Authenticated user is required to start Jira OAuth.');
  }
  const safeOrigin = resolveAllowedReturnOrigin(returnOrigin, config);
  const payload = {
    nonce: crypto.randomBytes(16).toString('base64url'),
    userId: String(userId),
    returnOrigin: safeOrigin,
    iat: now,
    exp: now + ttlMs,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getStateSigningKey(config))
    .update(encodedPayload)
    .digest('base64url');
  const state = `${encodedPayload}.${signature}`;
  const stateHash = hashStateToken(state);

  await stateStore.save({
    stateHash,
    userId: String(userId),
    returnOrigin: safeOrigin,
    expiresAt: new Date(payload.exp),
  });

  return { state, expiresAt: payload.exp, returnOrigin: safeOrigin };
}

export function decodeAndVerifySignedState(state, { config = getJiraOAuthConfig(), now = Date.now() } = {}) {
  const raw = String(state || '').trim();
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) {
    throw new Error('Invalid or missing OAuth state parameter.');
  }
  const encodedPayload = raw.slice(0, dotIdx);
  const providedSig = raw.slice(dotIdx + 1);
  if (!providedSig) {
    throw new Error('Malformed OAuth state signature.');
  }

  const expectedSig = crypto
    .createHmac('sha256', getStateSigningKey(config))
    .update(encodedPayload)
    .digest('base64url');

  const bufProvided = Buffer.from(providedSig, 'utf8');
  const bufExpected = Buffer.from(expectedSig, 'utf8');
  if (bufProvided.length !== bufExpected.length || !crypto.timingSafeEqual(bufProvided, bufExpected)) {
    throw new Error('OAuth state signature verification failed.');
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
  } catch {
    throw new Error('Corrupted OAuth state payload.');
  }

  if (!payload?.userId || !payload?.nonce || !payload?.exp) {
    throw new Error('Incomplete OAuth state payload.');
  }
  if (now >= Number(payload.exp)) {
    throw new Error('OAuth authorization session expired. Please try connecting again.');
  }

  return {
    userId: String(payload.userId),
    nonce: String(payload.nonce),
    returnOrigin: resolveAllowedReturnOrigin(payload.returnOrigin, config),
    exp: Number(payload.exp),
  };
}

export async function verifyAndConsumeJiraOAuthState(
  state,
  { config = getJiraOAuthConfig(), stateStore = defaultStateStore, now = Date.now() } = {}
) {
  const parsed = decodeAndVerifySignedState(state, { config, now });
  const stateHash = hashStateToken(state);
  const record = await stateStore.consume({
    stateHash,
    userId: parsed.userId,
    now,
  });

  if (!record || String(record.userId) !== parsed.userId) {
    throw new Error('OAuth state was already used, expired, or does not match the current user.');
  }

  return {
    userId: parsed.userId,
    returnOrigin: resolveAllowedReturnOrigin(record.returnOrigin || parsed.returnOrigin, config),
  };
}

export function buildJiraAuthorizeUrl({ state, config = getJiraOAuthConfig() }) {
  if (!isJiraOAuthConfigured(config)) {
    const err = new Error('Jira OAuth integration is not configured on the server.');
    err.status = 503;
    throw err;
  }

  const params = new URLSearchParams({
    audience: 'api.atlassian.com',
    client_id: config.clientId,
    scope: JIRA_OAUTH_SCOPES.join(' '),
    redirect_uri: config.redirectUri,
    state,
    response_type: 'code',
    prompt: 'consent',
  });

  return `${ATLASSIAN_AUTHORIZE_URL}?${params.toString()}`;
}

async function fetchJsonWithTimeout(url, options = {}, { _fetch = null, config = getJiraOAuthConfig() } = {}) {
  const fetchFn = typeof _fetch === 'function' ? _fetch : fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ATLASSIAN_HTTP_TIMEOUT_MS);
  try {
    const response = await fetchFn(url, { ...options, signal: controller.signal });
    const rawText = await response.text();
    let data = null;
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      data = { rawText };
    }

    if (!response.ok) {
      const detail =
        data?.error_description ||
        data?.message ||
        data?.error ||
        `Atlassian API returned HTTP ${response.status}`;
      const err = new Error(sanitizeJiraErrorText(detail, config));
      err.status = response.status === 400 || response.status === 401 ? response.status : 502;
      err.atlassianError = typeof data?.error === 'string' ? data.error : null;
      throw err;
    }

    return data;
  } finally {
    clearTimeout(timer);
  }
}

export async function exchangeJiraAuthorizationCode(
  code,
  { config = getJiraOAuthConfig(), _fetch = null } = {}
) {
  const cleanCode = String(code || '').trim();
  if (!cleanCode) {
    const err = new Error('Authorization code is required.');
    err.status = 400;
    throw err;
  }
  if (!isJiraOAuthConfigured(config)) {
    const err = new Error('Jira OAuth integration is not configured on the server.');
    err.status = 503;
    throw err;
  }

  const data = await fetchJsonWithTimeout(
    ATLASSIAN_TOKEN_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code: cleanCode,
        redirect_uri: config.redirectUri,
      }),
    },
    { _fetch, config }
  );

  if (!data?.access_token || typeof data.access_token !== 'string') {
    const err = new Error('Atlassian OAuth token response did not include an access token.');
    err.status = 502;
    throw err;
  }

  const expiresInSeconds = Math.max(60, Number(data.expires_in) || 3600);
  const scopes =
    typeof data.scope === 'string' && data.scope.trim()
      ? data.scope.trim().split(/\s+/)
      : [...JIRA_OAUTH_SCOPES];

  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : '',
    expiresAt: new Date(Date.now() + expiresInSeconds * 1000),
    scopes,
  };
}

export async function fetchAccessibleJiraResources(
  accessToken,
  { config = getJiraOAuthConfig(), _fetch = null } = {}
) {
  const resources = await fetchJsonWithTimeout(
    ATLASSIAN_ACCESSIBLE_RESOURCES_URL,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
    { _fetch, config }
  );

  if (!Array.isArray(resources) || resources.length === 0) {
    const err = new Error(
      'No accessible Jira Cloud sites were found for this Atlassian account.'
    );
    err.status = 422;
    throw err;
  }

  const normalizedSites = resources
    .filter((r) => r && r.id)
    .map((r) => ({
      cloudId: String(r.id),
      name: String(r.name || 'Jira Cloud Site'),
      url: String(r.url || ''),
      avatarUrl: String(r.avatarUrl || ''),
      scopes: Array.isArray(r.scopes) ? r.scopes.map(String) : [],
    }));

  if (normalizedSites.length === 0) {
    const err = new Error('No valid Jira Cloud site ID was returned by Atlassian.');
    err.status = 422;
    throw err;
  }

  const jiraScoped = normalizedSites.find((site) =>
    site.scopes.some((s) => s.includes('jira-work') || s.includes('jira'))
  );
  const selectedSite = jiraScoped || normalizedSites[0];

  return {
    selectedSite,
    sites: normalizedSites,
  };
}

export async function fetchAtlassianProfile(
  accessToken,
  { config = getJiraOAuthConfig(), _fetch = null } = {}
) {
  try {
    const profile = await fetchJsonWithTimeout(
      ATLASSIAN_PROFILE_URL,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      },
      { _fetch, config }
    );
    return {
      accountId: String(profile?.account_id || ''),
      accountName: String(profile?.name || profile?.nickname || ''),
      accountEmail: String(profile?.email || ''),
    };
  } catch {
    return { accountId: '', accountName: '', accountEmail: '' };
  }
}

export async function completeJiraOAuthCallback({
  code,
  state,
  oauthError = null,
  oauthErrorDescription = null,
  config = getJiraOAuthConfig(),
  stateStore = defaultStateStore,
  connectionStore = defaultConnectionStore,
  userChecker = null,
  _fetch = null,
  now = Date.now(),
}) {
  if (oauthError) {
    let returnOrigin = config.clientPrimaryUrl || config.clientOrigins?.[0];
    if (state) {
      try {
        const consumed = await verifyAndConsumeJiraOAuthState(state, {
          config,
          stateStore,
          now,
        });
        returnOrigin = consumed.returnOrigin;
      } catch {
        // Keep safe fallback origin
      }
    }
    const reason = sanitizeJiraErrorText(oauthErrorDescription || oauthError, config);
    const err = new Error(reason);
    err.status = 400;
    err.returnOrigin = returnOrigin;
    throw err;
  }

  const { userId, returnOrigin } = await verifyAndConsumeJiraOAuthState(state, {
    config,
    stateStore,
    now,
  });

  try {
    const verifyUser =
      typeof userChecker === 'function'
        ? userChecker
        : (uid) => User.exists({ _id: uid });
    const userExists = await verifyUser(userId);
    if (!userExists) {
      const err = new Error('Authenticated Vinxa account no longer exists.');
      err.status = 401;
      throw err;
    }

    const tokens = await exchangeJiraAuthorizationCode(code, { config, _fetch });
    const [{ selectedSite, sites }, profile] = await Promise.all([
      fetchAccessibleJiraResources(tokens.accessToken, { config, _fetch }),
      fetchAtlassianProfile(tokens.accessToken, { config, _fetch }),
    ]);

    const encryptedAccessToken = encryptJiraToken(
      tokens.accessToken,
      config.tokenEncryptionKey
    );
    const encryptedRefreshToken = tokens.refreshToken
      ? encryptJiraToken(tokens.refreshToken, config.tokenEncryptionKey)
      : '';

    const saved = await connectionStore.upsertByUserId(userId, {
      cloudId: selectedSite.cloudId,
      siteName: selectedSite.name,
      siteUrl: selectedSite.url,
      avatarUrl: selectedSite.avatarUrl,
      availableSites: sites,
      accountId: profile.accountId,
      accountName: profile.accountName,
      accountEmail: profile.accountEmail,
      scopes: tokens.scopes,
      encryptedAccessToken,
      encryptedRefreshToken,
      expiresAt: tokens.expiresAt,
      connectedAt: new Date(now),
      lastRefreshedAt: null,
      needsReauth: false,
      lastError: '',
    });

    return {
      returnOrigin,
      connection: serializeJiraConnectionStatus(saved, { config }),
    };
  } catch (err) {
    err.returnOrigin = err.returnOrigin || returnOrigin;
    throw err;
  }
}

export async function persistRotatedJiraTokens(
  userId,
  { accessToken, refreshToken, expiresInSeconds = 3600, scopes = null },
  { config = getJiraOAuthConfig(), connectionStore = defaultConnectionStore, existingConnection = null, now = Date.now() } = {}
) {
  const safeExpiresIn = Math.max(60, Number(expiresInSeconds) || 3600);
  const nextScopes = Array.isArray(scopes) && scopes.length > 0
    ? scopes
    : existingConnection?.scopes || [...JIRA_OAUTH_SCOPES];

  const updated = await connectionStore.upsertByUserId(userId, {
    encryptedAccessToken: encryptJiraToken(accessToken, config.tokenEncryptionKey),
    encryptedRefreshToken: refreshToken
      ? encryptJiraToken(refreshToken, config.tokenEncryptionKey)
      : existingConnection?.encryptedRefreshToken || '',
    expiresAt: new Date(now + safeExpiresIn * 1000),
    lastRefreshedAt: new Date(now),
    scopes: nextScopes,
    needsReauth: false,
    lastError: '',
  });

  return {
    accessToken,
    cloudId: updated.cloudId,
    connection: serializeJiraConnectionStatus(updated, { config }),
  };
}

export async function refreshJiraConnectionTokens(
  userId,
  { config = getJiraOAuthConfig(), connectionStore = defaultConnectionStore, _fetch = null, now = Date.now() } = {}
) {
  const key = String(userId);
  if (refreshInFlight.has(key)) {
    return refreshInFlight.get(key);
  }

  const refreshPromise = (async () => {
    const connection = await connectionStore.findWithSecretsByUserId(userId);
    if (!connection) {
      const err = new Error('Jira Cloud is not connected for this user.');
      err.status = 404;
      throw err;
    }
    if (!connection.encryptedRefreshToken) {
      await connectionStore.upsertByUserId(userId, {
        needsReauth: true,
        lastError: 'Missing rotating refresh token. Please reconnect Jira Cloud.',
      });
      const err = new Error('Jira refresh token unavailable. Please reconnect Jira Cloud.');
      err.status = 401;
      throw err;
    }

    const currentRefreshToken = decryptJiraToken(
      connection.encryptedRefreshToken,
      config.tokenEncryptionKey
    );

    try {
      const data = await fetchJsonWithTimeout(
        ATLASSIAN_TOKEN_URL,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            grant_type: 'refresh_token',
            client_id: config.clientId,
            client_secret: config.clientSecret,
            refresh_token: currentRefreshToken,
          }),
        },
        { _fetch, config }
      );

      if (!data?.access_token) {
        throw new Error('Atlassian token refresh response did not include an access token.');
      }

      // Rotate refresh token immediately when Atlassian issues a new one
      const nextRefreshToken = data.refresh_token || currentRefreshToken;
      const scopes =
        typeof data.scope === 'string' && data.scope.trim()
          ? data.scope.trim().split(/\s+/)
          : null;

      return await persistRotatedJiraTokens(
        userId,
        {
          accessToken: data.access_token,
          refreshToken: nextRefreshToken,
          expiresInSeconds: data.expires_in,
          scopes,
        },
        { config, connectionStore, existingConnection: connection, now }
      );
    } catch (err) {
      const safeErr = sanitizeJiraErrorText(err.message, config);
      await connectionStore.upsertByUserId(userId, {
        needsReauth: true,
        lastError: safeErr,
        ...(err.status === 400 || err.status === 401
          ? { encryptedRefreshToken: '' }
          : {}),
      });
      const wrapped = new Error(safeErr);
      wrapped.status = err.status || 401;
      throw wrapped;
    }
  })().finally(() => {
    refreshInFlight.delete(key);
  });

  refreshInFlight.set(key, refreshPromise);
  return refreshPromise;
}

export async function getValidJiraAccessToken(
  userId,
  { config = getJiraOAuthConfig(), connectionStore = defaultConnectionStore, _fetch = null, now = Date.now() } = {}
) {
  const connection = await connectionStore.findWithSecretsByUserId(userId);
  if (!connection) {
    const err = new Error('Jira Cloud is not connected.');
    err.status = 404;
    throw err;
  }

  const expiresMs = connection.expiresAt ? new Date(connection.expiresAt).getTime() : 0;
  if (!connection.encryptedAccessToken || !expiresMs || expiresMs - ACCESS_TOKEN_REFRESH_BUFFER_MS <= now) {
    return refreshJiraConnectionTokens(userId, { config, connectionStore, _fetch, now });
  }

  return {
    accessToken: decryptJiraToken(connection.encryptedAccessToken, config.tokenEncryptionKey),
    cloudId: connection.cloudId,
    connection: serializeJiraConnectionStatus(connection, { config }),
  };
}

export function serializeJiraConnectionStatus(
  connection,
  { config = getJiraOAuthConfig() } = {}
) {
  const configured = isJiraOAuthConfigured(config);
  if (!connection) {
    return {
      configured,
      connected: false,
      needsReauth: false,
      cloudId: null,
      siteName: '',
      siteUrl: '',
      avatarUrl: '',
      sites: [],
      account: null,
      scopes: [],
      expiresAt: null,
      connectedAt: null,
      lastRefreshedAt: null,
      lastError: '',
    };
  }

  return {
    configured,
    connected: true,
    needsReauth: Boolean(connection.needsReauth),
    cloudId: connection.cloudId || null,
    siteName: connection.siteName || '',
    siteUrl: connection.siteUrl || '',
    avatarUrl: connection.avatarUrl || '',
    sites: Array.isArray(connection.availableSites)
      ? connection.availableSites.map((s) => ({
          cloudId: s.cloudId,
          name: s.name,
          url: s.url,
          avatarUrl: s.avatarUrl || '',
        }))
      : [],
    account:
      connection.accountId || connection.accountName || connection.accountEmail
        ? {
            accountId: connection.accountId || '',
            name: connection.accountName || '',
            email: connection.accountEmail || '',
          }
        : null,
    scopes: Array.isArray(connection.scopes) ? connection.scopes : [],
    expiresAt: connection.expiresAt || null,
    connectedAt: connection.connectedAt || null,
    lastRefreshedAt: connection.lastRefreshedAt || null,
    lastError: connection.lastError || '',
  };
}

export async function getJiraConnectionStatusForUser(
  userId,
  { config = getJiraOAuthConfig(), connectionStore = defaultConnectionStore, _fetch = null, now = Date.now() } = {}
) {
  let connection = await connectionStore.findWithSecretsByUserId(userId);
  if (!connection) {
    return serializeJiraConnectionStatus(null, { config });
  }

  const expiresMs = connection.expiresAt ? new Date(connection.expiresAt).getTime() : 0;
  const shouldRefresh =
    !connection.needsReauth &&
    Boolean(connection.encryptedRefreshToken) &&
    isJiraOAuthConfigured(config) &&
    expiresMs > 0 &&
    expiresMs - ACCESS_TOKEN_REFRESH_BUFFER_MS <= now;

  if (shouldRefresh) {
    try {
      const refreshed = await refreshJiraConnectionTokens(userId, {
        config,
        connectionStore,
        _fetch,
        now,
      });
      return refreshed.connection;
    } catch {
      connection = await connectionStore.findPublicByUserId(userId);
    }
  }

  return serializeJiraConnectionStatus(connection, { config });
}

export async function disconnectJiraForUser(
  userId,
  { connectionStore = defaultConnectionStore, stateStore = defaultStateStore } = {}
) {
  await Promise.all([
    connectionStore.deleteByUserId(userId),
    stateStore.clearForUser(userId),
  ]);
  return {
    connected: false,
    disconnected: true,
  };
}
