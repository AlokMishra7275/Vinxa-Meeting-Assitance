import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { isDatabaseConnected } from '../config/db.js';
import { User } from '../models/User.js';
import { resolveEffectiveUserPreferences } from '../config/languages.js';

export function signAuthToken(user) {
  if (!env.jwtSecret) {
    throw new Error('JWT_SECRET must be configured in production.');
  }
  return jwt.sign(
    {
      sub: String(user._id),
      email: user.email,
      name: user.name,
    },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn }
  );
}

export function verifyAuthToken(token) {
  if (!env.jwtSecret) {
    throw new Error('JWT_SECRET is not configured.');
  }
  return jwt.verify(token, env.jwtSecret);
}

export function requireDatabase(req, res, next) {
  if (!isDatabaseConnected()) {
    return res.status(503).json({
      error: 'Database is not connected. Verify MONGODB_URI on the server.',
    });
  }
  return next();
}

export async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const payload = verifyAuthToken(token);
    if (!isDatabaseConnected()) {
      return res.status(503).json({
        error: 'Database is not connected. Verify MONGODB_URI on the server.',
      });
    }

    const user = await User.findById(payload.sub).lean();
    if (!user) {
      return res.status(401).json({ error: 'Account no longer exists.' });
    }

    req.user = {
      id: String(user._id),
      name: user.name,
      email: user.email,
      avatarUrl: user.avatarUrl || '',
      authProvider: user.authProvider || 'local',
      emailVerified: Boolean(user.emailVerified),
      preferences: resolveEffectiveUserPreferences(user.preferences || {}),
    };
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired session token.' });
  }
}

export function authenticateSocket(socket, next) {
  try {
    const token =
      socket.handshake.auth?.token ||
      (socket.handshake.headers?.authorization || '').replace(/^Bearer\s+/i, '');

    if (!token) {
      return next(new Error('Authentication token missing.'));
    }

    const payload = verifyAuthToken(token);
    socket.user = {
      id: String(payload.sub),
      email: payload.email,
      name: payload.name,
    };
    return next();
  } catch {
    return next(new Error('Invalid or expired authentication token.'));
  }
}
