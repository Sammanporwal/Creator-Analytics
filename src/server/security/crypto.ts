import crypto from 'crypto';
import {
  getServerEnv,
  hasStrong32ByteKey,
  parseEncryptionKeyRing,
} from '../config/env.js';

/**
 * Server-side cryptographic utilities for:
 * - Opaque guest tracking identifier generation & SHA-256 hashing
 * - Distinct private session token (`cps_...`) generation & hashing
 * - Versioned AES-256-GCM authenticated encryption for OAuth tokens at rest (with optional AAD)
 * - Zero-downtime encryption key rotation (`reencryptSecret`)
 * - Purpose-separated signing key (SIGNING_SECRET_KEY or HKDF-derived) for HMAC-SHA256
 * - Constant-time digest comparison
 *
 * Security rule: NEVER log raw keys, key material, or decrypted plaintext.
 */

const EPHEMERAL_DEV_KEY = crypto.randomBytes(32);
let warnedAboutEphemeralKey = false;

export interface ResolvedKeyRing {
  keys: Map<string, Buffer>;
  activeVersion: string;
  persistent: boolean;
}

function decode32ByteKey(rawKey: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, 'hex');
  }
  const asBase64 = Buffer.from(rawKey, 'base64');
  if (asBase64.length === 32) {
    return asBase64;
  }
  throw new Error('Encryption key must be a 32-byte hex (64 chars) or base64 value.');
}

function resolveKeyRing(override?: ResolvedKeyRing): ResolvedKeyRing {
  if (override) return override;

  const env = getServerEnv();
  const parsed = parseEncryptionKeyRing(
    env.tokenEncryptionKeysRaw,
    env.tokenEncryptionKey,
    env.tokenEncryptionActiveVersion
  );

  if (parsed.errors.length > 0) {
    throw new Error(`Invalid encryption key configuration: ${parsed.errors[0]}`);
  }

  if (parsed.entries.length > 0 && parsed.activeVersion) {
    const keys = new Map<string, Buffer>();
    for (const entry of parsed.entries) {
      keys.set(entry.version, decode32ByteKey(entry.key));
    }
    return {
      keys,
      activeVersion: parsed.activeVersion,
      persistent: true,
    };
  }

  // Never allow insecure ephemeral fallback in production.
  if (env.isProduction) {
    throw new Error(
      'TOKEN_ENCRYPTION_KEY (or TOKEN_ENCRYPTION_KEYS) is required in production. Refusing to use ephemeral key.'
    );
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
            'TOKEN_ENCRYPTION_KEY is not configured; using ephemeral in-memory dev key. Persistent OAuth token storage remains disabled.',
        },
      })
    );
  }

  return {
    keys: new Map([['ephemeral-dev', EPHEMERAL_DEV_KEY]]),
    activeVersion: 'ephemeral-dev',
    persistent: false,
  };
}

function resolveSigningMasterKey(override?: ResolvedKeyRing): Buffer {
  const env = getServerEnv();
  if (!override && env.signingSecretKey) {
    if (!hasStrong32ByteKey(env.signingSecretKey)) {
      throw new Error('SIGNING_SECRET_KEY must be a valid 32-byte hex or base64 value.');
    }
    return decode32ByteKey(env.signingSecretKey);
  }

  if (!override && env.isProduction && !env.tokenEncryptionKey && !env.tokenEncryptionKeysRaw) {
    throw new Error('Signing key material is unavailable in production.');
  }

  const ring = resolveKeyRing(override);
  const activeKey = ring.keys.get(ring.activeVersion);
  if (!activeKey) {
    throw new Error('Active key not found for signing key derivation.');
  }
  // Cryptographically distinct from the AES encryption key via HKDF.
  return Buffer.from(crypto.hkdfSync('sha256', activeKey, 'creatorpulse-signing-v1', 'hmac-master', 32));
}

export function isPersistentTokenEncryptionConfigured(): boolean {
  const env = getServerEnv();
  const parsed = parseEncryptionKeyRing(
    env.tokenEncryptionKeysRaw,
    env.tokenEncryptionKey,
    env.tokenEncryptionActiveVersion
  );
  return parsed.entries.length > 0 && parsed.errors.length === 0;
}

export function getActiveEncryptionKeyVersion(override?: ResolvedKeyRing): string {
  return resolveKeyRing(override).activeVersion;
}

export function generateOpaqueTrackingId(): string {
  return `cp_${crypto.randomBytes(32).toString('base64url')}`;
}

export function generatePrivateSessionToken(): string {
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

export function hmacSha256Hex(
  value: string,
  purpose = 'oauth-state',
  override?: ResolvedKeyRing
): string {
  const masterSigningKey = resolveSigningMasterKey(override);
  const derivedKey = Buffer.from(
    crypto.hkdfSync('sha256', masterSigningKey, 'creatorpulse-v1', purpose, 32)
  );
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
 * Encrypts a secret using the active AES-256-GCM key version.
 * Pass `aad` (e.g. `${sessionOwnerId}:${platform}`) to prevent cross-record ciphertext substitution.
 */
export function encryptSecret(
  plaintext: string,
  aad?: string,
  override?: ResolvedKeyRing
): EncryptedSecretPayload {
  if (!plaintext) {
    throw new Error('Cannot encrypt empty secret.');
  }
  const ring = resolveKeyRing(override);
  const activeKey = ring.keys.get(ring.activeVersion);
  if (!activeKey) {
    throw new Error('Active encryption key version is missing from key ring.');
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', activeKey, iv);
  if (aad) {
    cipher.setAAD(Buffer.from(aad, 'utf8'));
  }
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    keyVersion: ring.activeVersion,
  };
}

/**
 * Decrypts a secret by selecting the exact key matching `payload.keyVersion`.
 * Safely rejects unknown key versions, tampered tags, or mismatched AAD.
 */
export function decryptSecret(
  payload: EncryptedSecretPayload,
  aad?: string,
  override?: ResolvedKeyRing
): string {
  const ring = resolveKeyRing(override);
  const key = ring.keys.get(payload.keyVersion);
  if (!key) {
    throw new Error(`Encryption key version "${payload.keyVersion}" is unavailable for decryption.`);
  }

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

/**
 * Safely rotates an encrypted secret payload from an older key version to the active key version
 * without exposing plaintext outside this function.
 */
export function reencryptSecret(
  payload: EncryptedSecretPayload,
  aad?: string,
  override?: ResolvedKeyRing
): { payload: EncryptedSecretPayload; rotated: boolean } {
  const ring = resolveKeyRing(override);
  if (payload.keyVersion === ring.activeVersion) {
    return { payload, rotated: false };
  }
  const plaintext = decryptSecret(payload, aad, ring);
  const nextPayload = encryptSecret(plaintext, aad, ring);
  return { payload: nextPayload, rotated: true };
}
