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

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.clientOrigins,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/api', apiLimiter);

  app.use('/api/health', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/meetings', meetingRoutes);
  app.use('/api/share', shareRoutes);

  app.use((req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}

async function startServer() {
  await connectDatabase();

  const app = createApp();
  const server = http.createServer(app);

  const io = new SocketIOServer(server, {
    cors: {
      origin: env.clientOrigins,
      credentials: true,
    },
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
