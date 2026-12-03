import { Router } from 'express';
import { User } from '../models/User.js';
import { requireAuth, requireDatabase, signAuthToken } from '../middleware/auth.js';
import {
  INTERFACE_LANGUAGES,
  normalizeOutputLanguage,
  normalizeTranscriptLanguage,
  resolveEffectiveUserPreferences,
} from '../config/languages.js';

const router = Router();

function rejectOversizedPassword(req, res, next) {
  const password = req.body?.password;
  if (password !== undefined && password !== null && String(password).length > 128) {
    return res.status(400).json({ error: 'Password must not exceed 128 characters.' });
  }
  return next();
}

function sanitizeUser(user) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    preferences: resolveEffectiveUserPreferences(user.preferences || {}),
    createdAt: user.createdAt,
  };
}

router.post('/register', rejectOversizedPassword, requireDatabase, async (req, res) => {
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

router.post('/login', rejectOversizedPassword, requireDatabase, async (req, res) => {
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
    if (!user) {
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

export default router;
