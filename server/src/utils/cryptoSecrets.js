import crypto from 'node:crypto';
import { env } from '../config/env.js';

function deriveKey() {
  const material = env.webhookEncryptionKey || env.jwtSecret;
  if (!material && env.nodeEnv === 'production') {
    throw new Error('WEBHOOK_ENCRYPTION_KEY or JWT_SECRET must be configured in production.');
  }
  return crypto.createHash('sha256').update(material || 'vinxa-dev-webhook-key').digest();
}

export function encryptSecret(plainText) {
  const value = String(plainText || '');
  if (!value) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(payload) {
  const raw = String(payload || '');
  if (!raw) return '';
  const parts = raw.split('.');
  if (parts.length !== 3) {
    return raw;
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    deriveKey(),
    Buffer.from(ivB64, 'base64url')
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
