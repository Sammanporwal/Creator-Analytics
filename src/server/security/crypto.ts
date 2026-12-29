import crypto from 'crypto';
import { getServerEnv, hasStrongTokenEncryptionKey } from '../config/env.js';

/**
 * Server-side cryptographic utilities for:
 * - Opaque guest tracking identifier generation & SHA-256 hashing (plaintext never persisted in DB)
 * - AES-256-GCM authenticated encryption for OAuth access/refresh tokens at rest (with optional AAD binding)
 * - HMAC-SHA256 signing for OAuth state / CSRF tokens
 * - Constant-time digest comparison
 */

const EPHEMERAL_DEV_KEY = crypto.randomBytes(32);
let warnedAboutEphemeralKey = false;

function resolveEncryptionKey(): { key: Buffer; persistent: boolean; version: string } {
  const { tokenEncryptionKey, isProduction } = getServerEnv();
  if (tokenEncryptionKey) {
    if (/^[0-9a-fA-F]{64}$/.test(tokenEncryptionKey)) {
      return {
        key: Buffer.from(tokenEncryptionKey, 'hex'),
        persistent: true,
        version: 'env-v1',
      };
    }
    const asBase64 = Buffer.from(tokenEncryptionKey, 'base64');
    if (asBase64.length === 32) {
      return {
        key: asBase64,
        persistent: true,
        version: 'env-v1',
      };
    }
    if (isProduction) {
      throw new Error('TOKEN_ENCRYPTION_KEY must be a 32-byte hex (64 chars) or base64 value in production.');
    }
    return {
      key: crypto.createHash('sha256').update(tokenEncryptionKey, 'utf8').digest(),
      persistent: false,
      version: 'dev-derived',
    };
  }

  if (!warnedAboutEphemeralKey) {
    warnedAboutEphemeralKey = true;
    console.warn(
      JSON.stringify({
        ts: new Date().toISOString(),
        level: 'warn',
        category: 'security',
        event: 'server_config_warning',
        meta: {
          message:
            'TOKEN_ENCRYPTION_KEY is not configured; using ephemeral in-memory key. Persistent OAuth token storage remains disabled.',
        },
      })
    );
  }
  return { key: EPHEMERAL_DEV_KEY, persistent: false, version: 'ephemeral-dev' };
}

export function isPersistentTokenEncryptionConfigured(): boolean {
  return hasStrongTokenEncryptionKey(getServerEnv().tokenEncryptionKey);
}

export function generateOpaqueTrackingId(): string {
  // 32 CSPRNG bytes -> 43 base64url chars (256 bits of entropy).
  return `cp_${crypto.randomBytes(32).toString('base64url')}`;
}

export function generatePrivateSessionToken(): string {
  // Distinct `cps_` prefix + 32 CSPRNG bytes (256 bits) so private session tokens
  // are structurally incompatible with guest `cp_` tracking IDs.
  return `cps_${crypto.randomBytes(32).toString('base64url')}`;
}

export function isValidPrivateSessionTokenFormat(value: unknown): value is string {
  return typeof value === 'string' && /^cps_[A-Za-z0-9_-]{43}$/.test(value);
}

export function generateOAuthToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function hashPrivateSessionToken(token: string): string {
  return sha256Hex(`cp_private_session_v1:${token}`);
}

function derivePurposeKey(purpose: string): Buffer {
  const { key } = resolveEncryptionKey();
  return Buffer.from(crypto.hkdfSync('sha256', key, 'creatorpulse-v1', purpose, 32));
}

export function hmacSha256Hex(value: string, purpose = 'oauth-state'): string {
  const derivedKey = derivePurposeKey(purpose);
  return crypto.createHmac('sha256', derivedKey).update(value, 'utf8').digest('hex');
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

/**
 * Encrypts a secret using AES-256-GCM.
 * Pass `aad` (e.g. `${trackingOwnerHash}:${platform}`) to bind the ciphertext to its owner & provider,
 * preventing cross-record ciphertext substitution attacks.
 */
export function encryptSecret(plaintext: string, aad?: string): EncryptedSecretPayload {
  if (!plaintext) {
    throw new Error('Cannot encrypt empty secret.');
  }
  const { key, version } = resolveEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) {
    cipher.setAAD(Buffer.from(aad, 'utf8'));
  }
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    keyVersion: version,
  };
}

export function decryptSecret(payload: EncryptedSecretPayload, aad?: string): string {
  const { key } = resolveEncryptionKey();
  const iv = Buffer.from(payload.iv, 'base64');
  const authTag = Buffer.from(payload.authTag, 'base64');
  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error('Invalid encrypted payload metadata.');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  if (aad) {
    decipher.setAAD(Buffer.from(aad, 'utf8'));
  }
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
