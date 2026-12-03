import http from 'node:http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { Server as SocketIOServer } from 'socket.io';
import { env } from './config/env.js';
import { connectDatabase } from './config/db.js';
import { authenticateSocket } from './middleware/auth.js';
import { registerRecordingSocket } from './sockets/recordingSocket.js';
import authRoutes from './routes/authRoutes.js';
import meetingRoutes from './routes/meetingRoutes.js';
import shareRoutes from './routes/shareRoutes.js';
import healthRoutes from './routes/healthRoutes.js';
import webhookRoutes from './routes/webhookRoutes.js';
import chatRoutes from './routes/chatRoutes.js';
import jiraRoutes from './routes/jiraRoutes.js';

const allowedOriginSet = new Set(env.clientOrigins);

/**
 * Shared CORS options for Express HTTP routes and Socket.IO handshake.
 * Rejects wildcard origins cleanly when credentials are enabled.
 */
export const corsOptions = {
  origin(origin, callback) {
    if (!origin) {
      return callback(null, true);
    }
    const normalized = origin.trim().replace(/\/+$/, '');
    if (allowedOriginSet.has(normalized)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true,
  optionsSuccessStatus: 204,
};

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  app.use(cors(corsOptions));
  app.options('*', cors(corsOptions));

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.use(express.json({ limit: '2mb' }));

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.method === 'OPTIONS',
  });
  app.use('/api', apiLimiter);

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.method === 'OPTIONS',
    message: { error: 'Too many authentication attempts. Please wait a few minutes and try again.' },
  });
  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/register', authLimiter);

  app.use('/api/health', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/meetings', meetingRoutes);
  app.use('/api/webhooks', webhookRoutes);
  app.use('/api/share', shareRoutes);
  app.use('/api/chat', chatRoutes);
  app.use('/api/jira', jiraRoutes);

  app.use((req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err, _req, res, _next) => {
    const status = err.status || 500;
    console.error('[Server] Request error:', err.message);
    if (res.headersSent) return;
    const clientMessage =
      status >= 500 && env.nodeEnv === 'production'
        ? 'Internal server error.'
        : err.message || 'Internal server error.';
    res.status(status).json({ error: clientMessage });
  });

  return app;
}

async function startServer() {
  await connectDatabase();

  const app = createApp();
  const server = http.createServer(app);

  const io = new SocketIOServer(server, {
    cors: {
      origin: corsOptions.origin,
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: true,
    },
    perMessageDeflate: false,
    pingInterval: 15000,
    pingTimeout: 30000,
    maxHttpBufferSize: 5 * 1024 * 1024,
  });

  io.use(authenticateSocket);
  registerRecordingSocket(io);

  server.listen(env.port, () => {
    console.log(`[Server] Vinxa API listening on http://localhost:${env.port}`);
  });
}

// Start server only when executed directly (allows clean unit testing of createApp)
if (process.argv[1] && process.argv[1].endsWith('index.js')) {
  startServer();
}
