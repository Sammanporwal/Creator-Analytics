import crypto from 'crypto';
import { getServerEnv } from '../config/env.js';

/**
 * Server-side cryptographic utilities for:
 * - Opaque guest tracking identifier generation & SHA-256 hashing (plaintext never persisted in DB)
 * - AES-256-GCM authenticated encryption for OAuth access/refresh tokens at rest
 * - Constant-time digest comparison
 */

const EPHEMERAL_DEV_KEY = crypto.randomBytes(32);
let warnedAboutEphemeralKey = false;

function resolveEncryptionKey(): { key: Buffer; persistent: boolean } {
  const { tokenEncryptionKey } = getServerEnv();
  if (tokenEncryptionKey) {
    // Support either 64-char hex or base64 encoding of 32 bytes; otherwise derive via SHA-256.
    if (/^[0-9a-fA-F]{64}$/.test(tokenEncryptionKey)) {
      return { key: Buffer.from(tokenEncryptionKey, 'hex'), persistent: true };
    }
    const asBase64 = Buffer.from(tokenEncryptionKey, 'base64');
    if (asBase64.length === 32) {
      return { key: asBase64, persistent: true };
    }
    return {
      key: crypto.createHash('sha256').update(tokenEncryptionKey, 'utf8').digest(),
      persistent: true,
    };
  }

  if (!warnedAboutEphemeralKey) {
    warnedAboutEphemeralKey = true;
    console.warn(
      '[security] TOKEN_ENCRYPTION_KEY is not set; using an ephemeral in-memory key for this process only. Do not store persistent OAuth tokens until TOKEN_ENCRYPTION_KEY is configured.'
    );
  }
  return { key: EPHEMERAL_DEV_KEY, persistent: false };
}

export function isPersistentTokenEncryptionConfigured(): boolean {
  return Boolean(getServerEnv().tokenEncryptionKey);
}

export function generateOpaqueTrackingId(): string {
  // 32 random bytes -> 43 base64url chars (256 bits of entropy).
  return `cp_${crypto.randomBytes(32).toString('base64url')}`;
}

export function generateOAuthToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length || a.length === 0) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

export interface EncryptedSecretPayload {
  ciphertext: string; // base64
  iv: string; // base64 (12 bytes for GCM)
  authTag: string; // base64 (16 bytes for GCM)
  keyVersion: string;
}

export function encryptSecret(plaintext: string): EncryptedSecretPayload {
  if (!plaintext) {
    throw new Error('Cannot encrypt empty secret.');
  }
  const { key, persistent } = resolveEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    keyVersion: persistent ? 'env-v1' : 'ephemeral-dev',
  };
}

export function decryptSecret(payload: EncryptedSecretPayload): string {
  const { key } = resolveEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(payload.authTag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
