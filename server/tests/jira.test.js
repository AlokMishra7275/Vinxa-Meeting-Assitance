import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { createApp } from '../src/index.js';
import { signAuthToken } from '../src/middleware/auth.js';
import { decryptJiraToken, encryptJiraToken } from '../src/utils/cryptoSecrets.js';
import {
  ATLASSIAN_AUTHORIZE_URL,
  JIRA_OAUTH_SCOPES,
  buildJiraAuthorizeUrl,
  createJiraOAuthState,
  decodeAndVerifySignedState,
  disconnectJiraForUser,
  getJiraConnectionStatusForUser,
  getValidJiraAccessToken,
  persistRotatedJiraTokens,
  refreshJiraConnectionTokens,
  sanitizeJiraErrorText,
  serializeJiraConnectionStatus,
  verifyAndConsumeJiraOAuthState,
} from '../src/services/jiraService.js';
import { createJiraRouter } from '../src/routes/jiraRoutes.js';

const TEST_CONFIG = {
  clientId: 'test-jira-client-id',
  clientSecret: 'super-secret-atlassian-client-secret-value',
  redirectUri: 'https://vinxa-meeting-assitance.onrender.com/api/jira/oauth/callback',
  tokenEncryptionKey: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  clientOrigins: ['https://client-three-flame-75.vercel.app', 'http://localhost:5173'],
  clientPrimaryUrl: 'https://client-three-flame-75.vercel.app',
};

function createMemoryStores() {
  const states = new Map();
  const connections = new Map();

  const stateStore = {
    async save({ stateHash, userId, returnOrigin, expiresAt }) {
      states.set(stateHash, { stateHash, userId: String(userId), returnOrigin, expiresAt });
    },
    async consume({ stateHash, userId, now }) {
      const rec = states.get(stateHash);
      if (!rec) return null;
      if (String(rec.userId) !== String(userId)) return null;
      if (new Date(rec.expiresAt).getTime() <= now) {
        states.delete(stateHash);
        return null;
      }
      states.delete(stateHash);
      return rec;
    },
    async clearForUser(userId) {
      for (const [k, v] of states.entries()) {
        if (String(v.userId) === String(userId)) states.delete(k);
      }
    },
  };

  const connectionStore = {
    async findPublicByUserId(userId) {
      const doc = connections.get(String(userId));
      if (!doc) return null;
      const { encryptedAccessToken: _a, encryptedRefreshToken: _r, ...pub } = doc;
      return pub;
    },
    async findWithSecretsByUserId(userId) {
      const doc = connections.get(String(userId));
      return doc ? { ...doc } : null;
    },
    async upsertByUserId(userId, fields) {
      const existing = connections.get(String(userId)) || { userId: String(userId) };
      const next = { ...existing, ...fields, userId: String(userId) };
      connections.set(String(userId), next);
      return { ...next };
    },
    async deleteByUserId(userId) {
      const existed = connections.delete(String(userId));
      return { deletedCount: existed ? 1 : 0 };
    },
  };

  return { states, connections, stateStore, connectionStore };
}

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('Jira Token Encryption: AES-256-GCM uses unique IVs, roundtrips, and rejects tampering or wrong keys', () => {
  const keyA = TEST_CONFIG.tokenEncryptionKey;
  const keyB = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
  const secretToken = 'atlassian-oauth-token-example-xyz-123';

  const cipher1 = encryptJiraToken(secretToken, keyA);
  const cipher2 = encryptJiraToken(secretToken, keyA);
  assert.notEqual(cipher1, cipher2, 'Random 96-bit IV should produce distinct ciphertexts');
  assert.equal(cipher1.split('.').length, 3);
  assert.equal(decryptJiraToken(cipher1, keyA), secretToken);
  assert.equal(decryptJiraToken(cipher2, keyA), secretToken);

  // Tampered tag/ciphertext must throw
  const parts = cipher1.split('.');
  const flipped = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -2)}AA`;
  assert.throws(() => decryptJiraToken(flipped, keyA));
  assert.throws(() => decryptJiraToken('not-an-envelope', keyA));
  assert.throws(() => decryptJiraToken(cipher1, keyB));
});

test('Jira OAuth State Validation: binds user, enforces single-use replay & expiry, and prevents open redirects', async () => {
  const { stateStore } = createMemoryStores();
  const baseNow = 1_760_000_000_000;

  const { state, returnOrigin } = await createJiraOAuthState({
    userId: 'user-owner-1',
    returnOrigin: 'https://evil-attacker.example.com',
    config: TEST_CONFIG,
    stateStore,
    now: baseNow,
  });
  assert.equal(
    returnOrigin,
    'https://client-three-flame-75.vercel.app',
    'Untrusted origin must fall back to allowlisted origin'
  );

  // Authorize URL check
  const authorizeUrl = buildJiraAuthorizeUrl({ state, config: TEST_CONFIG });
  const parsedUrl = new URL(authorizeUrl);
  assert.equal(`${parsedUrl.origin}${parsedUrl.pathname}`, ATLASSIAN_AUTHORIZE_URL);
  assert.equal(parsedUrl.searchParams.get('audience'), 'api.atlassian.com');
  assert.equal(parsedUrl.searchParams.get('client_id'), TEST_CONFIG.clientId);
  assert.equal(parsedUrl.searchParams.get('redirect_uri'), TEST_CONFIG.redirectUri);
  assert.equal(parsedUrl.searchParams.get('response_type'), 'code');
  assert.equal(parsedUrl.searchParams.get('prompt'), 'consent');
  assert.equal(parsedUrl.searchParams.get('scope'), JIRA_OAUTH_SCOPES.join(' '));

  // Tampered state must fail
  assert.throws(() =>
    decodeAndVerifySignedState(`${state}tampered`, { config: TEST_CONFIG, now: baseNow + 1000 })
  );

  // Expired state must fail
  assert.throws(() =>
    decodeAndVerifySignedState(state, { config: TEST_CONFIG, now: baseNow + 11 * 60 * 1000 })
  );

  // First consumption succeeds with exact bound userId
  const verified = await verifyAndConsumeJiraOAuthState(state, {
    config: TEST_CONFIG,
    stateStore,
    now: baseNow + 5000,
  });
  assert.equal(verified.userId, 'user-owner-1');
  assert.equal(verified.returnOrigin, 'https://client-three-flame-75.vercel.app');

  // Replay attempt must fail (single-use consumption)
  await assert.rejects(
    verifyAndConsumeJiraOAuthState(state, {
      config: TEST_CONFIG,
      stateStore,
      now: baseNow + 6000,
    }),
    /already used|expired/i
  );

  // User mismatch in stateStore rejects consumption
  const { state: stateUserA } = await createJiraOAuthState({
    userId: 'user-A',
    returnOrigin: 'http://localhost:5173',
    config: TEST_CONFIG,
    stateStore,
    now: baseNow,
  });
  const badStore = {
    async consume({ stateHash }) {
      return { stateHash, userId: 'user-B', returnOrigin: 'http://localhost:5173' };
    },
  };
  await assert.rejects(
    verifyAndConsumeJiraOAuthState(stateUserA, {
      config: TEST_CONFIG,
      stateStore: badStore,
      now: baseNow + 1000,
    }),
    /does not match/i
  );
});

test('Jira Token Refresh & Rotation: encrypts rotated tokens safely, resolves fresh tokens, and flags missing/invalid refresh state', async () => {
  const { connectionStore } = createMemoryStores();
  const baseNow = 1_760_000_000_000;

  // Seed a connection missing a refresh token -> refresh must flag needsReauth cleanly
  await connectionStore.upsertByUserId('user-refresh-1', {
    cloudId: 'cloud-123',
    siteName: 'Acme Engineering',
    siteUrl: 'https://acme.atlassian.net',
    scopes: JIRA_OAUTH_SCOPES,
    encryptedAccessToken: encryptJiraToken('expired-access-1', TEST_CONFIG.tokenEncryptionKey),
    encryptedRefreshToken: '',
    expiresAt: new Date(baseNow - 10_000),
    connectedAt: new Date(baseNow - 3600_000),
    needsReauth: false,
  });

  await assert.rejects(
    refreshJiraConnectionTokens('user-refresh-1', {
      config: TEST_CONFIG,
      connectionStore,
      now: baseNow,
    }),
    /reconnect Jira Cloud/i
  );
  const afterMissing = await connectionStore.findWithSecretsByUserId('user-refresh-1');
  assert.equal(afterMissing.needsReauth, true);

  // Rotate & persist new encrypted access + refresh tokens via persistRotatedJiraTokens
  const rotated = await persistRotatedJiraTokens(
    'user-refresh-1',
    {
      accessToken: 'rotated-access-2',
      refreshToken: 'rotated-refresh-v2',
      expiresInSeconds: 3600,
      scopes: JIRA_OAUTH_SCOPES,
    },
    { config: TEST_CONFIG, connectionStore, existingConnection: afterMissing, now: baseNow }
  );
  assert.equal(rotated.cloudId, 'cloud-123');
  assert.equal(rotated.connection.needsReauth, false);

  // Fresh encrypted access token is returned cleanly via getValidJiraAccessToken without remote calls
  const valid = await getValidJiraAccessToken('user-refresh-1', {
    config: TEST_CONFIG,
    connectionStore,
    now: baseNow + 60_000,
  });
  assert.equal(valid.accessToken, 'rotated-access-2');
  assert.equal(valid.cloudId, 'cloud-123');

  // Verify encrypted storage & public DTO omission
  const stored = await connectionStore.findWithSecretsByUserId('user-refresh-1');
  assert.equal(decryptJiraToken(stored.encryptedAccessToken, TEST_CONFIG.tokenEncryptionKey), 'rotated-access-2');
  assert.equal(decryptJiraToken(stored.encryptedRefreshToken, TEST_CONFIG.tokenEncryptionKey), 'rotated-refresh-v2');
  const pubStatus = serializeJiraConnectionStatus(stored, { config: TEST_CONFIG });
  assert.equal(pubStatus.connected, true);
  assert.equal('encryptedAccessToken' in pubStatus, false);
  assert.equal('encryptedRefreshToken' in pubStatus, false);

  // Verify error text sanitization strips secrets & bearer tokens
  const sanitized = sanitizeJiraErrorText(
    `OAuth failed with secret ${TEST_CONFIG.clientSecret} and Authorization: Bearer raw-token-999`,
    TEST_CONFIG
  );
  assert.doesNotMatch(sanitized, new RegExp(TEST_CONFIG.clientSecret));
  assert.doesNotMatch(sanitized, /raw-token-999/);
});

test('Jira Routes Auth, Status, Disconnect, and Cross-User Isolation', async () => {
  // 1. Live Express createApp() rejects unauthenticated requests cleanly
  const realApp = createApp();
  await withServer(realApp, async (baseUrl) => {
    for (const [method, path] of [
      ['GET', '/api/jira/connect'],
      ['GET', '/api/jira/status'],
      ['POST', '/api/jira/disconnect'],
    ]) {
      const res = await fetch(`${baseUrl}${path}`, { method });
      assert.equal(res.status, 401, `${method} ${path} must require auth`);
    }

    const invalidJwt = await fetch(`${baseUrl}/api/jira/status`, {
      headers: { Authorization: 'Bearer invalid.jwt.value' },
    });
    assert.equal(invalidJwt.status, 401);
  });

  // 2. Isolated router checks cross-user isolation for connect, status, and disconnect
  const { stateStore, connectionStore } = createMemoryStores();
  const userAToken = signAuthToken({ _id: 'user-alpha', email: 'a@vinxa.dev', name: 'Alpha' });
  const userBToken = signAuthToken({ _id: 'user-beta', email: 'b@vinxa.dev', name: 'Beta' });

  await connectionStore.upsertByUserId('user-alpha', {
    cloudId: 'alpha-cloud-id',
    siteName: 'Alpha Jira',
    siteUrl: 'https://alpha.atlassian.net',
    scopes: JIRA_OAUTH_SCOPES,
    encryptedAccessToken: encryptJiraToken('alpha-access', TEST_CONFIG.tokenEncryptionKey),
    encryptedRefreshToken: encryptJiraToken('alpha-refresh', TEST_CONFIG.tokenEncryptionKey),
    expiresAt: new Date(Date.now() + 3600_000),
    connectedAt: new Date(),
  });

  const routerApp = express();
  routerApp.use(express.json());
  routerApp.use(
    '/api/jira',
    createJiraRouter({
      configOverrides: TEST_CONFIG,
      stateStore,
      connectionStore,
      authMiddleware: (req, res, next) => {
        const header = req.headers.authorization || '';
        const uid = header.includes(userAToken)
          ? 'user-alpha'
          : header.includes(userBToken)
            ? 'user-beta'
            : null;
        if (!uid) return res.status(401).json({ error: 'Authentication required.' });
        req.user = { id: uid };
        return next();
      },
    })
  );

  await withServer(routerApp, async (baseUrl) => {
    // User A sees own connection (no secrets exposed)
    const statusA = await fetch(`${baseUrl}/api/jira/status`, {
      headers: { Authorization: `Bearer ${userAToken}` },
    });
    assert.equal(statusA.status, 200);
    const bodyA = await statusA.json();
    assert.equal(bodyA.connected, true);
    assert.equal(bodyA.cloudId, 'alpha-cloud-id');
    assert.equal(bodyA.siteName, 'Alpha Jira');
    assert.equal(JSON.stringify(bodyA).includes('alpha-access'), false);
    assert.equal(JSON.stringify(bodyA).includes('alpha-refresh'), false);

    // User B does NOT see User A's connection
    const statusB = await fetch(`${baseUrl}/api/jira/status`, {
      headers: { Authorization: `Bearer ${userBToken}` },
    });
    assert.equal(statusB.status, 200);
    const bodyB = await statusB.json();
    assert.equal(bodyB.connected, false);
    assert.equal(bodyB.cloudId, null);

    // User B disconnect only affects User B (Alpha stays connected)
    const disconnectB = await fetch(`${baseUrl}/api/jira/disconnect`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userBToken}` },
    });
    assert.equal(disconnectB.status, 200);
    const alphaStillConnected = await getJiraConnectionStatusForUser('user-alpha', {
      config: TEST_CONFIG,
      connectionStore,
    });
    assert.equal(alphaStillConnected.connected, true);

    // User A connect builds official Atlassian authorize URL with user-bound state
    const connectA = await fetch(`${baseUrl}/api/jira/connect`, {
      headers: {
        Authorization: `Bearer ${userAToken}`,
        Origin: 'http://localhost:5173',
      },
    });
    assert.equal(connectA.status, 200);
    const { authorizeUrl } = await connectA.json();
    assert.match(authorizeUrl, /^https:\/\/auth\.atlassian\.com\/authorize\?/);

    // User A disconnect clears User A's stored tokens
    const disconnectA = await fetch(`${baseUrl}/api/jira/disconnect`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${userAToken}` },
    });
    assert.equal(disconnectA.status, 200);
    assert.equal(await connectionStore.findWithSecretsByUserId('user-alpha'), null);

    // Direct service disconnect check
    const emptyRes = await disconnectJiraForUser('user-alpha', { connectionStore, stateStore });
    assert.equal(emptyRes.connected, false);
    assert.equal(emptyRes.disconnected, true);
  });
});
