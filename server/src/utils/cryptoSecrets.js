import crypto from 'node:crypto';
import { env } from '../config/env.js';

function deriveKey(customMaterial = null) {
  const material = customMaterial !== null ? customMaterial : env.webhookEncryptionKey || env.jwtSecret;
  if (!material && env.nodeEnv === 'production') {
    throw new Error('Encryption key material must be configured in production.');
  }
  return crypto.createHash('sha256').update(material || 'vinxa-dev-webhook-key').digest();
}

function resolveJiraKeyMaterial(keyOverride = null) {
  const key = String(keyOverride ?? env.jiraTokenEncryptionKey ?? '').trim();
  if (!key) {
    if (env.nodeEnv === 'production') {
      throw new Error('JIRA_TOKEN_ENCRYPTION_KEY must be configured in production.');
    }
    return env.jwtSecret || 'vinxa-dev-jira-token-key';
  }
  return key;
}

export function encryptSecret(plainText, keyMaterial = null) {
  const value = String(plainText || '');
  if (!value) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(keyMaterial), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(payload, keyMaterial = null) {
  const raw = String(payload || '');
  if (!raw) return '';
  const parts = raw.split('.');
  if (parts.length !== 3) {
    return raw;
  }
  const [ivB64, tagB64, dataB64] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    deriveKey(keyMaterial),
    Buffer.from(ivB64, 'base64url')
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function encryptJiraToken(plainText, keyOverride = null) {
  const value = String(plainText || '');
  if (!value) return '';
  return encryptSecret(value, resolveJiraKeyMaterial(keyOverride));
}

export function decryptJiraToken(payload, keyOverride = null) {
  const raw = String(payload || '').trim();
  if (!raw) return '';
  const parts = raw.split('.');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted Jira token envelope.');
  }
  return decryptSecret(raw, resolveJiraKeyMaterial(keyOverride));
}
