import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createAuthRouter, sanitizeUser } from '../src/routes/authRoutes.js';
import { createApp } from '../src/index.js';
import { verifyAuthToken } from '../src/middleware/auth.js';
import {
  GOOGLE_AUTHORIZE_URL,
  GOOGLE_OAUTH_COOKIE_NAME,
  buildGoogleAuthorizeUrl,
  clearGoogleJwksCache,
  consumeGoogleAuthHandoff,
  createGoogleAuthHandoff,
  createGoogleOAuthState,
  getGoogleOAuthConfig,
  isGoogleOAuthConfigured,
  normalizeGoogleRedirectUri,
  parseCookieHeader,
  resolveOrCreateGoogleUser,
  verifyAndConsumeGoogleOAuthState,
  verifyGoogleIdToken,
} from '../src/services/googleAuthService.js';

const { publicKey: rsaPubKey, privateKey: rsaPrivKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const { privateKey: wrongRsaPrivKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const TEST_JWK = {
  ...rsaPubKey.export({ format: 'jwk' }),
  kid: 'test-google-kid-1',
  use: 'sig',
  alg: 'RS256',
};

const TEST_GOOGLE_CONFIG = {
  clientId: 'test-google-client-id.apps.googleusercontent.com',
  clientSecret: 'test-google-client-secret-xyz-12345',
  redirectUri: 'https://vinxa-meeting-assitance.onrender.com/api/auth/google/callback',
  clientOrigins: ['https://client-three-flame-75.vercel.app', 'http://localhost:5173'],
  clientPrimaryUrl: 'https://client-three-flame-75.vercel.app',
};

function signTestGoogleIdToken(claims, { key = rsaPrivKey, kid = TEST_JWK.kid, expiresIn = 3600 } = {}) {
  return jwt.sign(claims, key, {
    algorithm: 'RS256',
    keyid: kid,
    expiresIn,
  });
}

function createMemoryAuthStores() {
  const states = new Map();
  const handoffs = new Map();
  const users = new Map();
  let seq = 1;

  const stateStore = {
    async save({ stateHash, csrfHash, nonceHash, returnOrigin, mode, expiresAt }) {
      states.set(stateHash, { stateHash, csrfHash, nonceHash, returnOrigin, mode, expiresAt });
    },
    async consume({ stateHash, now }) {
      const rec = states.get(stateHash);
      if (!rec) return null;
      if (new Date(rec.expiresAt).getTime() <= now) {
        states.delete(stateHash);
        return null;
      }
      states.delete(stateHash);
      return rec;
    },
  };

  const handoffStore = {
    async save({ codeHash, userId, expiresAt }) {
      handoffs.set(codeHash, { codeHash, userId: String(userId), expiresAt });
    },
    async consume({ codeHash, now }) {
      const rec = handoffs.get(codeHash);
      if (!rec) return null;
      if (new Date(rec.expiresAt).getTime() <= now) {
        handoffs.delete(codeHash);
        return null;
      }
      handoffs.delete(codeHash);
      return rec;
    },
  };

  const userStore = {
    async findByGoogleId(googleId) {
      for (const u of users.values()) {
        if (u.googleId === googleId) return u;
      }
      return null;
    },
    async findByEmail(email) {
      const target = String(email).toLowerCase();
      for (const u of users.values()) {
        if (u.email === target) return u;
      }
      return null;
    },
    async findById(id) {
      return users.get(String(id)) || null;
    },
    async createUser(data) {
      const id = `6500000000000000000000${String(seq++).padStart(2, '0')}`;
      const doc = {
        _id: id,
        preferences: {},
        createdAt: new Date(),
        ...data,
      };
      users.set(id, doc);
      return doc;
    },
    async saveUser(doc) {
      users.set(String(doc._id), doc);
      return doc;
    },
  };

  return { states, handoffs, users, stateStore, handoffStore, userStore };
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

test('Google ID Token Verification: verifies signature, issuer, audience, expiration, nonce, and email_verified', async () => {
  clearGoogleJwksCache();
  const nonce = 'test-oidc-nonce-value-123';
  const expectedNonceHash = crypto.createHash('sha256').update(nonce).digest('hex');
  const baseClaims = {
    iss: 'https://accounts.google.com',
    aud: TEST_GOOGLE_CONFIG.clientId,
    sub: 'google-sub-1001',
    email: 'Ada.Lovelace@Example.COM',
    email_verified: true,
    name: 'Ada Lovelace',
    picture: 'https://lh3.googleusercontent.com/a/avatar-ada',
    nonce,
  };

  const validToken = signTestGoogleIdToken(baseClaims);
  const verified = await verifyGoogleIdToken(validToken, {
    expectedNonceHash,
    config: TEST_GOOGLE_CONFIG,
    _jwks: [TEST_JWK],
  });
  assert.equal(verified.googleId, 'google-sub-1001');
  assert.equal(verified.email, 'ada.lovelace@example.com');
  assert.equal(verified.emailVerified, true);
  assert.equal(verified.name, 'Ada Lovelace');
  assert.equal(verified.avatarUrl, 'https://lh3.googleusercontent.com/a/avatar-ada');

  // Unverified Google email must be rejected
  const unverifiedToken = signTestGoogleIdToken({ ...baseClaims, email_verified: false });
  await assert.rejects(
    verifyGoogleIdToken(unverifiedToken, {
      expectedNonceHash,
      config: TEST_GOOGLE_CONFIG,
      _jwks: [TEST_JWK],
    }),
    /not verified/i
  );

  // Invalid signature must be rejected
  const forgedToken = signTestGoogleIdToken(baseClaims, { key: wrongRsaPrivKey });
  await assert.rejects(
    verifyGoogleIdToken(forgedToken, {
      expectedNonceHash,
      config: TEST_GOOGLE_CONFIG,
      _jwks: [TEST_JWK],
    }),
    /verification failed/i
  );

  // Expired ID token must be rejected
  const expiredToken = signTestGoogleIdToken(baseClaims, { expiresIn: -120 });
  await assert.rejects(
    verifyGoogleIdToken(expiredToken, {
      expectedNonceHash,
      config: TEST_GOOGLE_CONFIG,
      _jwks: [TEST_JWK],
    }),
    /expired/i
  );

  // Wrong audience, issuer, or nonce must be rejected
  const wrongAud = signTestGoogleIdToken({ ...baseClaims, aud: 'wrong-client-id' });
  await assert.rejects(
    verifyGoogleIdToken(wrongAud, { expectedNonceHash, config: TEST_GOOGLE_CONFIG, _jwks: [TEST_JWK] })
  );

  const wrongIss = signTestGoogleIdToken({ ...baseClaims, iss: 'https://evil.example.com' });
  await assert.rejects(
    verifyGoogleIdToken(wrongIss, { expectedNonceHash, config: TEST_GOOGLE_CONFIG, _jwks: [TEST_JWK] })
  );

  const wrongNonce = signTestGoogleIdToken({ ...baseClaims, nonce: 'tampered-nonce' });
  await assert.rejects(
    verifyGoogleIdToken(wrongNonce, { expectedNonceHash, config: TEST_GOOGLE_CONFIG, _jwks: [TEST_JWK] }),
    /nonce mismatch/i
  );
});

test('Google Account Resolution: registers new users, links existing email accounts safely, and prevents duplicates', async () => {
  const { userStore, users } = createMemoryAuthStores();

  // 1. New Google user registration
  const regResult = await resolveOrCreateGoogleUser(
    {
      googleId: 'g-new-1',
      email: 'newgoogle@vinxa.dev',
      emailVerified: true,
      name: 'Grace Hopper',
      avatarUrl: 'https://lh3.googleusercontent.com/a/grace',
    },
    { userStore }
  );
  assert.equal(regResult.action, 'registered_new_google');
  assert.equal(regResult.user.emailVerified, true);
  assert.equal(regResult.user.authProvider, 'google');
  assert.equal(users.size, 1);

  // 2. Subsequent login with same Google user returns existing account (no duplicates)
  const loginAgain = await resolveOrCreateGoogleUser(
    {
      googleId: 'g-new-1',
      email: 'newgoogle@vinxa.dev',
      emailVerified: true,
      name: 'Grace Hopper',
      avatarUrl: 'https://lh3.googleusercontent.com/a/grace-v2',
    },
    { userStore }
  );
  assert.equal(loginAgain.action, 'login_existing_google');
  assert.equal(String(loginAgain.user._id), String(regResult.user._id));
  assert.equal(loginAgain.user.avatarUrl, 'https://lh3.googleusercontent.com/a/grace-v2');
  assert.equal(users.size, 1);

  // 3. Existing local email/password user gets linked seamlessly without losing ID/data & becomes emailVerified
  const existingLocal = await userStore.createUser({
    name: 'Local Owner',
    email: 'local@vinxa.dev',
    passwordHash: '$2a$12$fakehashedpasswordforlocaluser',
    authProvider: 'local',
    emailVerified: false,
  });
  const linkedResult = await resolveOrCreateGoogleUser(
    {
      googleId: 'g-linked-2',
      email: 'local@vinxa.dev',
      emailVerified: true,
      name: 'Local Owner Google',
      avatarUrl: 'https://lh3.googleusercontent.com/a/local',
    },
    { userStore }
  );
  assert.equal(linkedResult.action, 'linked_existing_account');
  assert.equal(String(linkedResult.user._id), String(existingLocal._id), 'Existing user _id & meetings preserved');
  assert.equal(linkedResult.user.authProvider, 'both');
  assert.equal(linkedResult.user.emailVerified, true);

  // 4. Conflicting googleId on already-linked email must be rejected (409 account takeover protection)
  await assert.rejects(
    resolveOrCreateGoogleUser(
      {
        googleId: 'g-attacker-999',
        email: 'local@vinxa.dev',
        emailVerified: true,
        name: 'Hijack Attempt',
        avatarUrl: '',
      },
      { userStore }
    ),
    /already linked to a different Google account/i
  );
});

test('Google OAuth CSRF/State, Cancellation, Handoff Exchange, and JWT Session Issuance', async () => {
  const { stateStore, handoffStore, userStore } = createMemoryAuthStores();
  const baseNow = Date.now();

  // Direct CSRF & replay unit check
  const { state, csrfToken, nonce } = await createGoogleOAuthState({
    returnOrigin: 'https://evil-attacker.example.com',
    mode: 'register',
    config: TEST_GOOGLE_CONFIG,
    stateStore,
    now: baseNow,
  });
  const authUrl = new URL(buildGoogleAuthorizeUrl({ state, nonce, config: TEST_GOOGLE_CONFIG }));
  assert.equal(`${authUrl.origin}${authUrl.pathname}`, GOOGLE_AUTHORIZE_URL);
  assert.equal(authUrl.searchParams.get('client_id'), TEST_GOOGLE_CONFIG.clientId);
  assert.equal(authUrl.searchParams.get('redirect_uri'), TEST_GOOGLE_CONFIG.redirectUri);
  assert.equal(authUrl.searchParams.get('scope'), 'openid email profile');

  // Missing CSRF cookie fails
  await assert.rejects(
    verifyAndConsumeGoogleOAuthState({
      state,
      csrfCookie: 'wrong-csrf-cookie',
      config: TEST_GOOGLE_CONFIG,
      stateStore,
      now: baseNow + 1000,
    }),
    /CSRF verification failed/i
  );

  // Valid CSRF cookie consumes state once; replay fails
  const consumed = await verifyAndConsumeGoogleOAuthState({
    state,
    csrfCookie: csrfToken,
    config: TEST_GOOGLE_CONFIG,
    stateStore,
    now: baseNow + 2000,
  });
  assert.equal(consumed.returnOrigin, 'https://client-three-flame-75.vercel.app');
  await assert.rejects(
    verifyAndConsumeGoogleOAuthState({
      state,
      csrfCookie: csrfToken,
      config: TEST_GOOGLE_CONFIG,
      stateStore,
      now: baseNow + 3000,
    }),
    /already used|expired/i
  );

  // Express HTTP flow: /api/auth/google -> /api/auth/google/callback -> /api/auth/google/exchange
  let currentNonceForMockFetch = '';
  let tokenExchangeRedirectUri = '';
  let tokenExchangeClientId = '';
  const app = express();
  app.use(express.json());
  app.use(
    '/api/auth',
    createAuthRouter({
      googleConfigOverrides: TEST_GOOGLE_CONFIG,
      stateStore,
      handoffStore,
      userStore,
      skipDbCheck: true,
      _jwks: [TEST_JWK],
      _fetch: async (url, init) => {
        if (url === 'https://oauth2.googleapis.com/token') {
          const params = new URLSearchParams(init.body);
          tokenExchangeRedirectUri = params.get('redirect_uri');
          tokenExchangeClientId = params.get('client_id');
          const idToken = signTestGoogleIdToken({
            iss: 'https://accounts.google.com',
            aud: TEST_GOOGLE_CONFIG.clientId,
            sub: 'google-http-user-1',
            email: 'oauth.http@vinxa.dev',
            email_verified: true,
            name: 'OAuth HTTP User',
            picture: 'https://lh3.googleusercontent.com/a/oauth-http',
            nonce: currentNonceForMockFetch,
          });
          return {
            ok: true,
            status: 200,
            headers: new Headers(),
            async text() {
              return JSON.stringify({ id_token: idToken });
            },
          };
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      },
    })
  );

  await withServer(app, async (baseUrl) => {
    // 1. Cancellation check
    const startCancel = await fetch(
      `${baseUrl}/api/auth/google?mode=login&returnOrigin=http://localhost:5173`,
      { redirect: 'manual' }
    );
    assert.equal(startCancel.status, 302);
    const setCookie1 = startCancel.headers.get('set-cookie') || '';
    const csrfVal1 = parseCookieHeader(setCookie1.split(';')[0])[GOOGLE_OAUTH_COOKIE_NAME];
    const loc1 = new URL(startCancel.headers.get('location'));
    const cancelState = loc1.searchParams.get('state');

    const cancelCb = await fetch(
      `${baseUrl}/api/auth/google/callback?error=access_denied&state=${encodeURIComponent(cancelState)}`,
      {
        redirect: 'manual',
        headers: { Cookie: `${GOOGLE_OAUTH_COOKIE_NAME}=${encodeURIComponent(csrfVal1)}` },
      }
    );
    assert.equal(cancelCb.status, 302);
    const cancelRedirect = new URL(cancelCb.headers.get('location'));
    assert.equal(cancelRedirect.origin, 'http://localhost:5173');
    assert.match(cancelRedirect.searchParams.get('oauthError') || '', /cancelled/i);

    // 2. Full callback -> handoff code -> JWT session exchange
    const startOk = await fetch(
      `${baseUrl}/api/auth/google?mode=register&returnOrigin=http://localhost:5173`,
      { redirect: 'manual' }
    );
    assert.equal(startOk.status, 302);
    const setCookie2 = startOk.headers.get('set-cookie') || '';
    const csrfVal2 = parseCookieHeader(setCookie2.split(';')[0])[GOOGLE_OAUTH_COOKIE_NAME];
    const loc2 = new URL(startOk.headers.get('location'));
    const okState = loc2.searchParams.get('state');
    currentNonceForMockFetch = loc2.searchParams.get('nonce');
    const authRedirectUri = loc2.searchParams.get('redirect_uri');
    assert.equal(authRedirectUri, 'https://vinxa-meeting-assitance.onrender.com/api/auth/google/callback');

    const okCb = await fetch(
      `${baseUrl}/api/auth/google/callback?code=code-valid-new-user&state=${encodeURIComponent(okState)}`,
      {
        redirect: 'manual',
        headers: { Cookie: `${GOOGLE_OAUTH_COOKIE_NAME}=${encodeURIComponent(csrfVal2)}` },
      }
    );
    assert.equal(okCb.status, 302);
    assert.equal(
      tokenExchangeRedirectUri,
      authRedirectUri,
      'Token exchange redirect_uri must match authorization request redirect_uri byte-for-byte'
    );
    assert.equal(tokenExchangeClientId, TEST_GOOGLE_CONFIG.clientId);
    const okRedirect = new URL(okCb.headers.get('location'));
    assert.equal(okRedirect.origin, 'http://localhost:5173');
    assert.equal(okRedirect.searchParams.get('mode'), 'register');
    const googleCode = okRedirect.searchParams.get('googleCode');
    assert.ok(googleCode, 'Must redirect with single-use handoff code instead of raw JWT');

    // Exchange handoff code for JWT
    const exchangeRes = await fetch(`${baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: googleCode }),
    });
    assert.equal(exchangeRes.status, 200);
    const exchangeJson = await exchangeRes.json();
    assert.ok(exchangeJson.token);
    assert.equal(exchangeJson.user.email, 'oauth.http@vinxa.dev');
    assert.equal(exchangeJson.user.emailVerified, true);
    assert.equal(exchangeJson.user.avatarUrl, 'https://lh3.googleusercontent.com/a/oauth-http');

    // Verify JWT validates cleanly via existing auth middleware helper
    const jwtPayload = verifyAuthToken(exchangeJson.token);
    assert.equal(jwtPayload.email, 'oauth.http@vinxa.dev');

    // Reusing handoff code must fail (401)
    const replayExchange = await fetch(`${baseUrl}/api/auth/google/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: googleCode }),
    });
    assert.equal(replayExchange.status, 401);

    // Direct app sanity: /api/auth/providers & /api/meetings still enforces 401 without token
    const realApp = createApp();
    await withServer(realApp, async (realUrl) => {
      const unauthMeetings = await fetch(`${realUrl}/api/meetings`);
      assert.equal(unauthMeetings.status, 401);
      const providersRes = await fetch(`${realUrl}/api/auth/providers`);
      assert.equal(providersRes.status, 200);
    });
  });

  // Handoff helper direct check
  const sampleUser = await userStore.createUser({
    name: 'Sanitize User',
    email: 'san@vinxa.dev',
    googleId: 'g-san',
    authProvider: 'google',
    emailVerified: true,
  });
  const sanitized = sanitizeUser(sampleUser);
  assert.equal(sanitized.emailVerified, true);
  assert.equal('passwordHash' in sanitized, false);
  const directCode = await createGoogleAuthHandoff(sampleUser._id, { handoffStore });
  const fetched = await consumeGoogleAuthHandoff(directCode, { handoffStore, userStore });
  assert.equal(String(fetched._id), String(sampleUser._id));
});

test('Google Redirect URI Normalization: strips quotes/trailing slashes, enforces HTTPS in production, and rejects invalid paths', async () => {
  assert.equal(
    normalizeGoogleRedirectUri('  "https://vinxa-meeting-assitance.onrender.com/api/auth/google/callback/"  ', {
      isProduction: true,
    }),
    'https://vinxa-meeting-assitance.onrender.com/api/auth/google/callback'
  );
  assert.equal(
    normalizeGoogleRedirectUri('http://vinxa-meeting-assitance.onrender.com/api/auth/google/callback/', {
      isProduction: true,
    }),
    'https://vinxa-meeting-assitance.onrender.com/api/auth/google/callback'
  );
  assert.equal(
    normalizeGoogleRedirectUri('http://localhost:5000/api/auth/google/callback/', {
      isProduction: false,
    }),
    'http://localhost:5000/api/auth/google/callback'
  );
  assert.equal(
    normalizeGoogleRedirectUri('https://vinxa-meeting-assitance.onrender.com/wrong/callback', {
      isProduction: true,
    }),
    ''
  );

  const messyConfig = getGoogleOAuthConfig({
    clientId: '  "my-client-id.apps.googleusercontent.com"  ',
    clientSecret: ' "secret-val" ',
    redirectUri: 'http://vinxa-meeting-assitance.onrender.com/api/auth/google/callback/',
    isProduction: true,
  });
  assert.equal(messyConfig.clientId, 'my-client-id.apps.googleusercontent.com');
  assert.equal(messyConfig.clientSecret, 'secret-val');
  assert.equal(messyConfig.redirectUri, 'https://vinxa-meeting-assitance.onrender.com/api/auth/google/callback');
  assert.equal(isGoogleOAuthConfigured(messyConfig), true);

  const badPathConfig = getGoogleOAuthConfig({
    clientId: 'my-client-id',
    clientSecret: 'my-secret',
    redirectUri: 'https://vinxa-meeting-assitance.onrender.com/api/auth/wrong',
    isProduction: true,
  });
  assert.equal(isGoogleOAuthConfigured(badPathConfig), false);

  const app = express();
  app.use('/api/auth', createAuthRouter({ googleConfigOverrides: messyConfig, skipDbCheck: true }));
  await withServer(app, async (baseUrl) => {
    const provRes = await fetch(`${baseUrl}/api/auth/providers`);
    assert.equal(provRes.status, 200);
    const provJson = await provRes.json();
    assert.equal(provJson.google, true);
    assert.equal(
      provJson.googleRedirectUri,
      'https://vinxa-meeting-assitance.onrender.com/api/auth/google/callback'
    );
    assert.equal(JSON.stringify(provJson).includes('secret-val'), false);
  });
});
