import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { validateWebhookUrl } from '../src/services/webhookService.js';
import { createApp } from '../src/index.js';
import { registerRecordingSocket } from '../src/sockets/recordingSocket.js';
import { authenticateSocket } from '../src/middleware/auth.js';

function createFakeIo() {
  const io = new EventEmitter();
  const socketsMap = new Map();
  io.sockets = { sockets: socketsMap };
  io.connectFakeUser = (id, user) => {
    const s = new EventEmitter();
    s.id = id;
    s.user = user;
    s.connected = true;
    s.emitted = [];
    const origEmit = s.emit.bind(s);
    s.emitLocal = origEmit;
    s.emit = (ev, payload) => {
      s.emitted.push({ ev, payload });
      return true;
    };
    socketsMap.set(id, s);
    io.emit('connection', s);
    return s;
  };
  return io;
}

test('Security: validateWebhookUrl rejects loopback, cloud metadata, and RFC1918 private network URLs (SSRF)', () => {
  const ssrfTargets = [
    'http://127.0.0.1:5000/api/health',
    'http://localhost:5000/api/webhooks',
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://10.0.0.5/internal',
    'http://172.16.0.10/internal',
    'http://192.168.1.50/router',
    'http://[::1]:5000/local',
    'http://0.0.0.0:5000/',
  ];

  for (const target of ssrfTargets) {
    assert.throws(
      () => validateWebhookUrl(target),
      /private|local|metadata|restricted|invalid/i,
      `Expected SSRF block for ${target}`
    );
  }

  assert.equal(
    validateWebhookUrl('https://hooks.slack.com/services/T000/B000/XXX'),
    'https://hooks.slack.com/services/T000/B000/XXX'
  );
});

test('Security: auth register rejects >128-character passwords to prevent bcrypt CPU DoS', async () => {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Dos User',
        email: 'dos-check@vinxa.test',
        password: 'A'.repeat(200),
      }),
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /128|maximum|too long/i);
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test('Security & Reliability: Socket.IO authenticateSocket & invalid meetingId rejection', async () => {
  await new Promise((resolve) => {
    authenticateSocket({ handshake: { auth: {}, headers: {} } }, (err) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /missing/i);
      resolve();
    });
  });

  const io = createFakeIo();
  registerRecordingSocket(io);
  const s = io.connectFakeUser('sock-1', { id: '507f1f77bcf86cd799439011', email: 'u@test', name: 'U' });

  const hlAck = await new Promise((resolve) =>
    s.emitLocal('add-highlight', { meetingId: 'not-an-objectid', text: 'Test' }, resolve)
  );
  assert.equal(hlAck.ok, false);
  assert.match(hlAck.error, /invalid meeting/i);

  const stopAck = await new Promise((resolve) =>
    s.emitLocal('stop-session', { meetingId: 'not-an-objectid' }, resolve)
  );
  assert.equal(stopAck.ok, false);
  assert.match(stopAck.error, /invalid meeting/i);
});
