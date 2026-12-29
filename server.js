// server.ts
import "dotenv/config";
import crypto4 from "crypto";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

// src/server/config/env.ts
var KEY_VERSION_RE = /^[a-zA-Z0-9_-]{2,32}$/;
var PLACEHOLDER_RE = /^(MY_|CHANGE_ME|REPLACE_|EXAMPLE|TODO|PLACEHOLDER)/i;
var VALID_HOST_RE = /^[a-z0-9.-]+(:\d{1,5})?$/i;
function parseList(raw) {
  if (!raw) return [];
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}
function parseTrustProxy(raw) {
  const value = (raw || "").trim();
  if (!value || value === "false" || value === "0") return false;
  if (value === "true") return 1;
  if (/^\d+$/.test(value)) {
    const hops = Number(value);
    return hops >= 0 && hops <= 5 ? hops : false;
  }
  return value;
}
function hasStrong32ByteKey(rawKey) {
  if (!rawKey || PLACEHOLDER_RE.test(rawKey)) return false;
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) return true;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(rawKey)) return false;
  try {
    return Buffer.from(rawKey, "base64").length === 32;
  } catch {
    return false;
  }
}
function parseEncryptionKeyRing(keysRaw, legacySingleKey, activeVersionRaw) {
  const errors = [];
  const entriesMap = /* @__PURE__ */ new Map();
  const trimmedRaw = keysRaw.trim();
  if (trimmedRaw) {
    if (trimmedRaw.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmedRaw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          errors.push("TOKEN_ENCRYPTION_KEYS JSON must be an object mapping version to key.");
        } else {
          for (const [ver, val] of Object.entries(parsed)) {
            if (!KEY_VERSION_RE.test(ver)) {
              errors.push(`TOKEN_ENCRYPTION_KEYS contains invalid version identifier "${ver}".`);
              continue;
            }
            if (typeof val !== "string" || !hasStrong32ByteKey(val.trim())) {
              errors.push(`TOKEN_ENCRYPTION_KEYS entry "${ver}" is not a valid 32-byte hex or base64 key.`);
              continue;
            }
            entriesMap.set(ver, val.trim());
          }
        }
      } catch {
        errors.push("TOKEN_ENCRYPTION_KEYS is not valid JSON.");
      }
    } else {
      for (const pair of trimmedRaw.split(",").map((s) => s.trim()).filter(Boolean)) {
        const colonIdx = pair.indexOf(":");
        if (colonIdx <= 0) {
          errors.push('TOKEN_ENCRYPTION_KEYS entries must use "version:key" format.');
          continue;
        }
        const ver = pair.slice(0, colonIdx).trim();
        const key = pair.slice(colonIdx + 1).trim();
        if (!KEY_VERSION_RE.test(ver)) {
          errors.push(`TOKEN_ENCRYPTION_KEYS contains invalid version identifier "${ver}".`);
          continue;
        }
        if (!hasStrong32ByteKey(key)) {
          errors.push(`TOKEN_ENCRYPTION_KEYS entry "${ver}" is not a valid 32-byte hex or base64 key.`);
          continue;
        }
        entriesMap.set(ver, key);
      }
    }
  }
  if (legacySingleKey) {
    if (!hasStrong32ByteKey(legacySingleKey)) {
      errors.push("TOKEN_ENCRYPTION_KEY must be a valid 32-byte hex (64 chars) or base64 value.");
    } else if (!entriesMap.has("env-v1")) {
      entriesMap.set("env-v1", legacySingleKey);
    }
  }
  const entries = Array.from(entriesMap.entries()).map(([version, key]) => ({ version, key }));
  const requestedActive = activeVersionRaw.trim();
  let activeVersion = requestedActive;
  if (requestedActive) {
    if (!entriesMap.has(requestedActive)) {
      errors.push(`TOKEN_ENCRYPTION_ACTIVE_VERSION "${requestedActive}" is not present in the configured key ring.`);
    }
  } else if (entries.length > 0) {
    activeVersion = entries[0].version;
  }
  return { entries, activeVersion, errors };
}
function getServerEnv(source = process.env) {
  const nodeEnv = source.NODE_ENV || "development";
  const isProduction = nodeEnv === "production";
  const rawPort = Number(source.PORT || "3000");
  const rawTimeout = Number(source.REQUEST_TIMEOUT_MS || "15000");
  const frameAncestorsEnv = parseList(source.CSP_FRAME_ANCESTORS);
  const defaultFrameAncestors = isProduction ? ["'self'"] : ["'self'", "https://aistudio.google.com", "https://*.google.com"];
  return {
    nodeEnv,
    isProduction,
    port: Number.isFinite(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 3e3,
    appUrl: (source.APP_URL || "").trim().replace(/\/+$/, ""),
    mongodbUri: (source.MONGODB_URI || "").trim(),
    redisUrl: (source.REDIS_URL || "").trim(),
    tokenEncryptionKey: (source.TOKEN_ENCRYPTION_KEY || "").trim(),
    tokenEncryptionKeysRaw: (source.TOKEN_ENCRYPTION_KEYS || "").trim(),
    tokenEncryptionActiveVersion: (source.TOKEN_ENCRYPTION_ACTIVE_VERSION || "").trim(),
    signingSecretKey: (source.SIGNING_SECRET_KEY || "").trim(),
    youtubeApiKey: (source.YOUTUBE_API_KEY || "").trim(),
    youtubeClientId: (source.YOUTUBE_CLIENT_ID || "").trim(),
    youtubeClientSecret: (source.YOUTUBE_CLIENT_SECRET || "").trim(),
    instagramAppId: (source.INSTAGRAM_APP_ID || "").trim(),
    instagramAppSecret: (source.INSTAGRAM_APP_SECRET || "").trim(),
    trustProxy: parseTrustProxy(source.TRUST_PROXY),
    trustCloudflareHeaders: source.TRUST_CLOUDFLARE_HEADERS === "true",
    allowedHosts: parseList(source.ALLOWED_HOSTS),
    allowedOrigins: parseList(source.ALLOWED_ORIGINS),
    cspFrameAncestors: frameAncestorsEnv.length > 0 ? frameAncestorsEnv : defaultFrameAncestors,
    requestTimeoutMs: Number.isFinite(rawTimeout) && rawTimeout >= 3e3 && rawTimeout <= 6e4 ? rawTimeout : 15e3,
    allowLocalProdTest: source.ALLOW_LOCAL_PROD_TEST === "true"
  };
}
function validateProductionEnv(env2 = getServerEnv()) {
  const errors = [];
  const warnings = [];
  if (!env2.isProduction) {
    return { valid: true, errors, warnings };
  }
  if (!env2.appUrl || PLACEHOLDER_RE.test(env2.appUrl)) {
    errors.push("APP_URL is required in production and must not be a placeholder.");
  } else {
    try {
      const parsed = new URL(env2.appUrl);
      if (parsed.protocol !== "https:" && !env2.allowLocalProdTest) {
        errors.push("APP_URL must use https:// in production.");
      }
      if (parsed.pathname !== "/" && parsed.pathname !== "") {
        errors.push("APP_URL must be an origin without a trailing path.");
      }
      if (!env2.allowLocalProdTest && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")) {
        errors.push("APP_URL must not point to localhost in production.");
      }
    } catch {
      errors.push("APP_URL is not a valid URL.");
    }
  }
  if (env2.allowedHosts.length === 0) {
    errors.push("ALLOWED_HOSTS is required in production.");
  } else {
    for (const host of env2.allowedHosts) {
      if (host.includes("*") || !VALID_HOST_RE.test(host)) {
        errors.push("ALLOWED_HOSTS must contain exact hostnames without wildcards.");
        break;
      }
    }
  }
  if (env2.allowedOrigins.length === 0) {
    errors.push("ALLOWED_ORIGINS is required in production.");
  } else {
    for (const origin of env2.allowedOrigins) {
      if (origin.includes("*")) {
        errors.push("ALLOWED_ORIGINS must not contain wildcards.");
        break;
      }
      try {
        const parsed = new URL(origin);
        if (parsed.protocol !== "https:" && !env2.allowLocalProdTest) {
          errors.push("ALLOWED_ORIGINS entries must use https:// in production.");
          break;
        }
        if (parsed.pathname !== "/" && parsed.pathname !== "") {
          errors.push("ALLOWED_ORIGINS entries must be exact origins without paths.");
          break;
        }
      } catch {
        errors.push("ALLOWED_ORIGINS contains an invalid URL.");
        break;
      }
    }
  }
  const keyRing = parseEncryptionKeyRing(
    env2.tokenEncryptionKeysRaw,
    env2.tokenEncryptionKey,
    env2.tokenEncryptionActiveVersion
  );
  if (keyRing.entries.length === 0 && keyRing.errors.length === 0) {
    errors.push("TOKEN_ENCRYPTION_KEY (or TOKEN_ENCRYPTION_KEYS) is required in production.");
  }
  errors.push(...keyRing.errors);
  if (env2.signingSecretKey) {
    if (!hasStrong32ByteKey(env2.signingSecretKey)) {
      errors.push("SIGNING_SECRET_KEY must be a valid 32-byte hex (64 chars) or base64 value.");
    } else if (env2.signingSecretKey === env2.tokenEncryptionKey || keyRing.entries.some((e) => e.key === env2.signingSecretKey)) {
      errors.push("SIGNING_SECRET_KEY must be distinct from encryption keys.");
    }
  } else {
    warnings.push("SIGNING_SECRET_KEY is not set; falling back to HKDF-derived signing key.");
  }
  if (env2.mongodbUri) {
    if (!env2.mongodbUri.startsWith("mongodb://") && !env2.mongodbUri.startsWith("mongodb+srv://")) {
      errors.push("MONGODB_URI must use mongodb:// or mongodb+srv:// scheme.");
    }
  }
  if (env2.redisUrl) {
    if (!env2.redisUrl.startsWith("redis://") && !env2.redisUrl.startsWith("rediss://")) {
      errors.push("REDIS_URL must use redis:// or rediss:// scheme.");
    } else if (env2.redisUrl.startsWith("redis://") && !env2.allowLocalProdTest) {
      warnings.push("REDIS_URL uses plaintext redis://; prefer TLS rediss:// in production.");
    }
  } else {
    warnings.push("REDIS_URL is not configured; distributed rate limiting is inactive.");
  }
  return { valid: errors.length === 0, errors, warnings };
}
function assertProductionEnv(env2 = getServerEnv()) {
  const result = validateProductionEnv(env2);
  if (!result.valid) {
    const err = new Error(
      `Production environment validation failed: ${result.errors.join(" | ")}`
    );
    err.name = "InvalidProductionEnvError";
    throw err;
  }
}
function getIntegrationReadiness() {
  const env2 = getServerEnv();
  const keyRing = parseEncryptionKeyRing(
    env2.tokenEncryptionKeysRaw,
    env2.tokenEncryptionKey,
    env2.tokenEncryptionActiveVersion
  );
  return {
    database: {
      provider: "MongoDB Atlas (Mongoose)",
      configured: Boolean(env2.mongodbUri)
    },
    queue: {
      provider: "Redis + BullMQ",
      configured: Boolean(env2.redisUrl)
    },
    tokenEncryption: {
      provider: "AES-256-GCM versioned token encryption",
      configured: keyRing.entries.length > 0 && keyRing.errors.length === 0
    },
    youtubePublicApi: {
      provider: "YouTube Data API v3 (Public)",
      configured: Boolean(env2.youtubeApiKey)
    },
    youtubeOAuth: {
      provider: "Google OAuth for YouTube (Optional)",
      configured: Boolean(env2.youtubeClientId && env2.youtubeClientSecret)
    },
    instagramOAuth: {
      provider: "Meta OAuth for Instagram Professional (Optional)",
      configured: Boolean(env2.instagramAppId && env2.instagramAppSecret)
    }
  };
}

// src/server/db/mongoose.ts
import mongoose from "mongoose";

// src/server/security/logger.ts
var REDACTED_KEY_RE = /password|passcode|secret|token|authorization|cookie|set-cookie|api[_-]?key|tracking[_-]?id|x-tracking-id|session[_-]?id|cp_session|cp_oauth_nonce|code[_-]?verifier|auth[_-]?code|client[_-]?secret|access[_-]?token|refresh[_-]?token|id[_-]?token|nonce|mongodb|redis|encryption[_-]?key|email|message/i;
var SENSITIVE_VALUE_PATTERNS = [
  /cps_[A-Za-z0-9_-]{20,}/g,
  /cp_[A-Za-z0-9_-]{20,}/g,
  /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /ya29\.[A-Za-z0-9._-]+/g,
  /1\/\/[A-Za-z0-9._-]{16,}/g,
  /GOCSPX-[A-Za-z0-9._-]+/g,
  /([?&]code=)[^&\s"']+/gi,
  /mongodb(\+srv)?:\/\/[^\s"']+/gi,
  /rediss?:\/\/[^\s"']+/gi,
  /AIza[0-9A-Za-z_-]{30,}/g,
  /sk-[0-9A-Za-z]{20,}/g,
  /ghp_[0-9A-Za-z]{20,}/g
];
function redactString(input) {
  let out = input;
  for (const pattern of SENSITIVE_VALUE_PATTERNS) {
    out = out.replace(pattern, "[REDACTED]");
  }
  return out.length > 300 ? `${out.slice(0, 300)}...` : out;
}
function sanitizeLogMeta(meta) {
  if (!meta) return void 0;
  const clean = {};
  for (const [key, value] of Object.entries(meta)) {
    if (REDACTED_KEY_RE.test(key)) {
      clean[key] = "[REDACTED]";
      continue;
    }
    if (value === null || value === void 0) {
      clean[key] = value;
    } else if (typeof value === "string") {
      clean[key] = redactString(value);
    } else if (typeof value === "number" || typeof value === "boolean") {
      clean[key] = value;
    } else if (Array.isArray(value)) {
      clean[key] = value.slice(0, 10).map(
        (item) => typeof item === "string" ? redactString(item) : typeof item === "number" || typeof item === "boolean" ? item : "[COMPLEX]"
      );
    } else {
      clean[key] = "[OBJECT]";
    }
  }
  return clean;
}
var ANOMALY_WINDOW_MS = 5 * 6e4;
var ANOMALY_THRESHOLD = 12;
var MAX_ANOMALY_BUCKETS = 2e3;
var anomalyBuckets = /* @__PURE__ */ new Map();
var MONITORED_EVENTS = /* @__PURE__ */ new Set([
  "rate_limit_exceeded",
  "nosql_injection_blocked",
  "csrf_origin_rejected",
  "unauthorized_private_access",
  "invalid_tracking_id",
  "oauth_state_invalid",
  "oauth_redirect_rejected"
]);
function recordAnomaly(event, clientKey) {
  if (!clientKey || !MONITORED_EVENTS.has(event)) return;
  const now = Date.now();
  if (anomalyBuckets.size >= MAX_ANOMALY_BUCKETS) {
    for (const [k, b] of anomalyBuckets.entries()) {
      if (b.resetAt <= now) anomalyBuckets.delete(k);
    }
    if (anomalyBuckets.size >= MAX_ANOMALY_BUCKETS) {
      const firstKey = anomalyBuckets.keys().next().value;
      if (firstKey) anomalyBuckets.delete(firstKey);
    }
  }
  const existing = anomalyBuckets.get(clientKey);
  if (!existing || existing.resetAt <= now) {
    anomalyBuckets.set(clientKey, { count: 1, resetAt: now + ANOMALY_WINDOW_MS, alerted: false });
    return;
  }
  existing.count += 1;
  if (existing.count >= ANOMALY_THRESHOLD && !existing.alerted) {
    existing.alerted = true;
    emitStructuredLog("warn", "suspicious_activity_threshold", {
      triggerEvent: event,
      countInWindow: existing.count,
      windowSeconds: Math.floor(ANOMALY_WINDOW_MS / 1e3)
    });
  }
}
function emitStructuredLog(severity, event, meta) {
  const entry = {
    ts: (/* @__PURE__ */ new Date()).toISOString(),
    level: severity,
    category: "security",
    event,
    ...meta ? { meta: sanitizeLogMeta(meta) } : {}
  };
  const line = JSON.stringify(entry);
  if (severity === "error") {
    console.error(line);
  } else if (severity === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}
function logSecurityEvent(severity, event, meta, clientKey) {
  emitStructuredLog(severity, event, meta);
  recordAnomaly(event, clientKey);
}

// src/server/db/mongoose.ts
var globalForMongoose = globalThis;
var cached = globalForMongoose.__creatorAnalyticsMongoose ?? {
  conn: null,
  promise: null,
  listenersAttached: false
};
globalForMongoose.__creatorAnalyticsMongoose = cached;
mongoose.set("strictQuery", true);
mongoose.set("sanitizeFilter", true);
function isValidMongoUri(uri) {
  return uri.startsWith("mongodb://") || uri.startsWith("mongodb+srv://");
}
function sanitizeMongoError(err) {
  const errObj = err && typeof err === "object" ? err : {};
  const rawName = typeof errObj.name === "string" && /^[A-Za-z0-9_]{1,64}$/.test(errObj.name) ? errObj.name : "Error";
  const rawCode = typeof errObj.code === "number" || typeof errObj.code === "string" && /^[A-Z0-9_]{1,32}$/i.test(errObj.code) ? errObj.code : void 0;
  const rawCodeName = typeof errObj.codeName === "string" && /^[A-Za-z0-9_]{1,48}$/.test(errObj.codeName) ? errObj.codeName : void 0;
  const rawMsg = err instanceof Error ? err.message : "";
  let category = "connection_error";
  if (rawName === "InvalidMongoUriError" || rawName === "MongoParseError" || /invalid .*uri|scheme/i.test(rawMsg)) {
    category = "invalid_uri";
  } else if (rawCode === 18 || rawCode === 8e3 || rawCodeName === "AuthenticationFailed" || /authentication failed|bad auth/i.test(rawMsg)) {
    category = "authentication_failed";
  } else if (rawCode === "ENOTFOUND" || rawCode === "EAI_AGAIN" || /querySrv|ENOTFOUND|getaddrinfo/i.test(rawMsg)) {
    category = "dns_resolution_failed";
  } else if (rawCode === "ECONNREFUSED" || /ECONNREFUSED|connection refused/i.test(rawMsg)) {
    category = "connection_refused";
  } else if (/whitelist|allowlist|ip.*not.*authorized|ssl.*alert.*internal error/i.test(rawMsg)) {
    category = "ip_not_allowlisted";
  } else if (/tls|ssl|certificate|handshake/i.test(rawMsg)) {
    category = "tls_handshake_failed";
  } else if (rawCode === "ETIMEDOUT" || /timed out|timeout/i.test(rawMsg)) {
    category = "network_timeout";
  } else if (rawName === "MongooseServerSelectionError" || rawName === "MongoServerSelectionError") {
    category = "server_selection_failed";
  }
  return {
    errorName: rawName,
    ...rawCode !== void 0 ? { errorCode: rawCode } : {},
    ...rawCodeName ? { codeName: rawCodeName } : {},
    category
  };
}
function attachMongoConnectionListeners() {
  if (cached.listenersAttached) return;
  cached.listenersAttached = true;
  mongoose.connection.on("connected", () => {
    logSecurityEvent("info", "mongodb_connected", {
      readyState: mongoose.connection.readyState
    });
  });
  mongoose.connection.on("disconnected", () => {
    logSecurityEvent("warn", "mongodb_disconnected", {
      readyState: mongoose.connection.readyState
    });
  });
  mongoose.connection.on("error", (err) => {
    logSecurityEvent("error", "mongodb_connection_failed", {
      phase: "runtime",
      ...sanitizeMongoError(err)
    });
  });
}
async function connectMongoDB() {
  const { mongodbUri, isProduction } = getServerEnv();
  if (!mongodbUri) {
    return null;
  }
  if (!isValidMongoUri(mongodbUri)) {
    logSecurityEvent("error", "mongodb_connection_failed", {
      phase: "config",
      errorName: "InvalidMongoUriError",
      category: "invalid_uri"
    });
    const invalidErr = new Error("Invalid MONGODB_URI scheme. Expected mongodb:// or mongodb+srv://.");
    invalidErr.name = "InvalidMongoUriError";
    throw invalidErr;
  }
  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }
  attachMongoConnectionListeners();
  const isSrv = mongodbUri.startsWith("mongodb+srv://");
  if (!cached.promise) {
    logSecurityEvent("info", "mongodb_connecting", {
      scheme: isSrv ? "srv" : "standard",
      tlsExplicit: isSrv || isProduction
    });
    cached.promise = mongoose.connect(mongodbUri, {
      bufferCommands: false,
      maxPoolSize: 10,
      minPoolSize: 1,
      serverSelectionTimeoutMS: 5e3,
      socketTimeoutMS: 15e3,
      tls: isSrv || isProduction ? true : void 0
    }).then((instance) => instance);
  }
  try {
    cached.conn = await cached.promise;
    return cached.conn;
  } catch (err) {
    cached.promise = null;
    cached.conn = null;
    const safeInfo = sanitizeMongoError(err);
    logSecurityEvent("error", "mongodb_connection_failed", {
      phase: "connect",
      ...safeInfo
    });
    const wrapped = new Error(`MongoDB connection failed (${safeInfo.category}).`);
    wrapped.name = "MongoConnectionError";
    throw wrapped;
  }
}
async function initializeMongoDBForStartup(deps = {}) {
  const env2 = deps.env ?? getServerEnv();
  const connectFn = deps.connectFn ?? connectMongoDB;
  if (!env2.mongodbUri) {
    if (env2.isProduction && !env2.allowLocalProdTest) {
      logSecurityEvent("error", "mongodb_not_configured", {
        requiredInProduction: true
      });
      const err = new Error("MONGODB_URI is required in production.");
      err.name = "MissingMongoUriError";
      throw err;
    }
    logSecurityEvent("warn", "mongodb_not_configured", {
      mode: env2.isProduction ? "local_prod_test" : "development_preview"
    });
    return null;
  }
  return await connectFn();
}
async function disconnectMongoDB() {
  if (cached.conn) {
    await mongoose.disconnect();
    cached.conn = null;
    cached.promise = null;
  }
}
function mapMongoReadyState(readyState) {
  switch (readyState) {
    case 1:
      return "connected";
    case 2:
      return "connecting";
    case 3:
      return "disconnecting";
    case 0:
    default:
      return "disconnected";
  }
}
function getMongoConnectionStatus() {
  try {
    return mapMongoReadyState(mongoose.connection.readyState);
  } catch {
    return "disconnected";
  }
}

// src/server/routes/api.ts
import { Router as Router3 } from "express";
import { z as z5 } from "zod";

// src/server/models/index.ts
import mongoose2, { Schema } from "mongoose";
var EncryptedTokenSchema = new Schema(
  {
    ciphertext: { type: String, required: true },
    iv: { type: String, required: true },
    authTag: { type: String, required: true },
    keyVersion: { type: String, required: true }
  },
  { _id: false }
);
var DEFAULT_GUEST_RETENTION_MS = 180 * 24 * 60 * 60 * 1e3;
var TrackedChannelSchema = new Schema(
  {
    trackingOwnerHash: { type: String, required: true, index: true },
    platform: { type: String, enum: ["youtube", "instagram"], required: true },
    normalizedHandle: { type: String, required: true, trim: true, maxlength: 120 },
    externalChannelId: { type: String, trim: true, maxlength: 120 },
    canonicalUrl: { type: String, required: true, trim: true, maxlength: 300 },
    displayName: { type: String, required: true, trim: true, maxlength: 120 },
    accessMode: { type: String, enum: ["public", "connected"], default: "public" },
    connectedAccountId: { type: Schema.Types.ObjectId, ref: "ConnectedAccount" },
    syncStatus: {
      type: String,
      enum: ["pending", "active", "paused", "error"],
      default: "pending"
    },
    lastSyncedAt: { type: Date },
    trackingStartedAt: { type: Date, default: () => /* @__PURE__ */ new Date() },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + DEFAULT_GUEST_RETENTION_MS)
    }
  },
  { timestamps: true, collection: "trackedChannels" }
);
TrackedChannelSchema.index(
  { trackingOwnerHash: 1, platform: 1, normalizedHandle: 1 },
  { unique: true }
);
TrackedChannelSchema.index({ trackingOwnerHash: 1, createdAt: -1 });
TrackedChannelSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
var ConnectedAccountSchema = new Schema(
  {
    sessionOwnerId: { type: String, required: true, index: true },
    trackingOwnerHash: { type: String, index: true },
    platform: { type: String, enum: ["youtube", "instagram"], required: true },
    externalAccountId: { type: String, required: true, trim: true, maxlength: 120 },
    accountLabel: { type: String, required: true, trim: true, maxlength: 160 },
    accountType: {
      type: String,
      enum: ["personal", "creator", "business", "channel"]
    },
    scopes: { type: [String], default: [] },
    // Hidden by default from normal queries; opt in explicitly via .select('+accessTokenEncrypted +refreshTokenEncrypted').
    // Optional so revocation can $unset both access and refresh tokens cleanly.
    accessTokenEncrypted: { type: EncryptedTokenSchema, select: false },
    refreshTokenEncrypted: { type: EncryptedTokenSchema, select: false },
    tokenType: { type: String, trim: true, maxlength: 32 },
    tokenExpiresAt: { type: Date },
    analyticsPermissionGranted: { type: Boolean, default: false },
    lastRefreshedAt: { type: Date },
    lastSyncedAt: { type: Date },
    status: {
      type: String,
      enum: ["active", "revoked", "expired", "error"],
      default: "active"
    },
    revokedAt: { type: Date }
  },
  { timestamps: true, collection: "connectedAccounts" }
);
ConnectedAccountSchema.index(
  { sessionOwnerId: 1, platform: 1, externalAccountId: 1 },
  { unique: true }
);
ConnectedAccountSchema.index({ sessionOwnerId: 1, platform: 1, status: 1 });
var OAuthStateSchema = new Schema(
  {
    stateHash: { type: String, required: true, unique: true, maxlength: 64 },
    platform: { type: String, enum: ["youtube", "instagram"], required: true },
    sessionOwnerId: { type: String, required: true, index: true, maxlength: 120 },
    existingSessionTokenHash: { type: String, maxlength: 64 },
    browserNonceHash: { type: String, required: true, maxlength: 64 },
    codeVerifierEncrypted: { type: EncryptedTokenSchema, required: true },
    redirectUri: { type: String, required: true, trim: true, maxlength: 300 },
    usedAt: { type: Date },
    expiresAt: { type: Date, required: true }
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "oauthStates" }
);
OAuthStateSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
OAuthStateSchema.index({ stateHash: 1, platform: 1, usedAt: 1 });
var PrivateSessionSchema = new Schema(
  {
    tokenHash: { type: String, required: true, unique: true, maxlength: 64 },
    sessionOwnerId: { type: String, required: true, index: true, maxlength: 120 },
    connectedAccountIds: {
      type: [{ type: Schema.Types.ObjectId, ref: "ConnectedAccount" }],
      default: []
    },
    platforms: {
      type: [{ type: String, enum: ["youtube", "instagram"] }],
      default: []
    },
    status: {
      type: String,
      enum: ["active", "revoked", "expired"],
      default: "active",
      index: true
    },
    rotationGeneration: { type: Number, default: 0, min: 0 },
    lastRotatedAt: { type: Date, default: () => /* @__PURE__ */ new Date() },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date }
  },
  { timestamps: true, collection: "privateSessions" }
);
PrivateSessionSchema.index({ sessionOwnerId: 1, status: 1 });
PrivateSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
var ChannelSnapshotSchema = new Schema(
  {
    trackedChannelId: {
      type: Schema.Types.ObjectId,
      ref: "TrackedChannel",
      required: true,
      index: true
    },
    platform: { type: String, enum: ["youtube", "instagram"], required: true },
    snapshotDate: { type: String, required: true },
    accessMode: { type: String, enum: ["public", "connected"], required: true, default: "public" },
    publicMetrics: {
      followersOrSubscribers: { type: Number },
      totalViews: { type: Number },
      mediaOrVideoCount: { type: Number }
    },
    connectedMetrics: {
      watchTimeMinutes: { type: Number },
      subscribersGained: { type: Number },
      subscribersLost: { type: Number },
      reach: { type: Number },
      profileViews: { type: Number },
      impressions: { type: Number }
    }
  },
  { timestamps: true, collection: "channelSnapshots" }
);
ChannelSnapshotSchema.index({ trackedChannelId: 1, snapshotDate: 1 }, { unique: true });
ChannelSnapshotSchema.index({ trackedChannelId: 1, snapshotDate: -1 });
var ContentItemSchema = new Schema(
  {
    trackedChannelId: {
      type: Schema.Types.ObjectId,
      ref: "TrackedChannel",
      required: true,
      index: true
    },
    platform: { type: String, enum: ["youtube", "instagram"], required: true },
    externalContentId: { type: String, required: true, trim: true },
    contentType: {
      type: String,
      enum: ["youtube_video", "youtube_short", "instagram_reel", "instagram_post"],
      required: true
    },
    titleOrCaption: { type: String, required: true, trim: true },
    canonicalUrl: { type: String, trim: true },
    thumbnailUrl: { type: String, trim: true },
    durationSeconds: { type: Number },
    publishedAt: { type: Date },
    accessMode: { type: String, enum: ["public", "connected"], required: true, default: "public" },
    latestPublicMetrics: {
      views: { type: Number },
      likes: { type: Number },
      comments: { type: Number }
    },
    latestConnectedMetrics: {
      watchTimeMinutes: { type: Number },
      averageViewDurationSeconds: { type: Number },
      clickThroughRatePct: { type: Number },
      reach: { type: Number },
      saves: { type: Number },
      shares: { type: Number },
      completionRatePct: { type: Number }
    }
  },
  { timestamps: true, collection: "contentItems" }
);
ContentItemSchema.index({ trackedChannelId: 1, externalContentId: 1 }, { unique: true });
var ContentSnapshotSchema = new Schema(
  {
    contentItemId: {
      type: Schema.Types.ObjectId,
      ref: "ContentItem",
      required: true,
      index: true
    },
    trackedChannelId: {
      type: Schema.Types.ObjectId,
      ref: "TrackedChannel",
      required: true,
      index: true
    },
    platform: { type: String, enum: ["youtube", "instagram"], required: true },
    snapshotDate: { type: String, required: true },
    accessMode: { type: String, enum: ["public", "connected"], required: true, default: "public" },
    publicMetrics: {
      views: { type: Number },
      likes: { type: Number },
      comments: { type: Number }
    },
    connectedMetrics: {
      watchTimeMinutes: { type: Number },
      averageViewDurationSeconds: { type: Number },
      reach: { type: Number },
      saves: { type: Number },
      shares: { type: Number }
    }
  },
  { timestamps: true, collection: "contentSnapshots" }
);
ContentSnapshotSchema.index({ contentItemId: 1, snapshotDate: 1 }, { unique: true });
ContentSnapshotSchema.index({ trackedChannelId: 1, snapshotDate: -1 });
var SyncJobSchema = new Schema(
  {
    trackedChannelId: { type: Schema.Types.ObjectId, ref: "TrackedChannel", index: true },
    connectedAccountId: { type: Schema.Types.ObjectId, ref: "ConnectedAccount", index: true },
    platform: { type: String, enum: ["youtube", "instagram"], required: true },
    jobType: {
      type: String,
      enum: ["public_channel_snapshot", "public_content_sync", "connected_insights_sync", "backfill"],
      required: true
    },
    queueJobId: { type: String, trim: true },
    status: {
      type: String,
      enum: ["queued", "running", "completed", "failed", "cancelled"],
      default: "queued",
      index: true
    },
    attempts: { type: Number, default: 0 },
    startedAt: { type: Date },
    finishedAt: { type: Date },
    errorCode: { type: String, trim: true },
    errorSummary: { type: String, trim: true }
  },
  { timestamps: true, collection: "syncJobs" }
);
SyncJobSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });
var AuditLogSchema = new Schema(
  {
    trackingOwnerHash: { type: String, index: true },
    action: {
      type: String,
      enum: [
        "channel_track_added",
        "channel_track_removed",
        "oauth_connect_requested",
        "oauth_connected",
        "oauth_disconnected",
        "oauth_revoked",
        "oauth_state_invalid",
        "oauth_token_refreshed",
        "oauth_token_refresh_failed",
        "youtube_analytics_fetched",
        "private_access_denied",
        "private_session_revoked",
        "cross_account_access_denied",
        "contact_inquiry_submitted"
      ],
      required: true,
      index: true
    },
    platform: { type: String, enum: ["youtube", "instagram"] },
    outcome: { type: String, enum: ["success", "denied", "failed"], required: true },
    metadata: {
      type: Schema.Types.Mixed,
      validate: {
        validator(val) {
          if (val === void 0 || val === null) return true;
          if (typeof val !== "object" || Array.isArray(val)) return false;
          const entries = Object.entries(val);
          if (entries.length > 16) return false;
          return entries.every(([k, v]) => {
            if (!k || k.startsWith("$") || k.includes(".")) return false;
            return v === null || typeof v === "boolean" || typeof v === "number" || typeof v === "string" && v.length <= 200;
          });
        },
        message: "Audit log metadata must be a flat map of primitive values."
      }
    }
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "auditLogs" }
);
AuditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });
var ContactInquirySchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 160 },
    company: { type: String, trim: true, maxlength: 120 },
    topic: {
      type: String,
      enum: ["early_access", "studio_plan", "technical", "general"],
      default: "general"
    },
    message: { type: String, required: true, trim: true, maxlength: 2e3 }
  },
  { timestamps: true, collection: "contactInquiries" }
);
ContactInquirySchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 24 * 60 * 60 });
function getOrCreateModel(name, schema) {
  return mongoose2.models[name] || mongoose2.model(name, schema);
}
var TrackedChannelModel = getOrCreateModel(
  "TrackedChannel",
  TrackedChannelSchema
);
var ConnectedAccountModel = getOrCreateModel(
  "ConnectedAccount",
  ConnectedAccountSchema
);
var OAuthStateModel = getOrCreateModel(
  "OAuthState",
  OAuthStateSchema
);
var PrivateSessionModel = getOrCreateModel(
  "PrivateSession",
  PrivateSessionSchema
);
var ChannelSnapshotModel = getOrCreateModel(
  "ChannelSnapshot",
  ChannelSnapshotSchema
);
var ContentItemModel = getOrCreateModel("ContentItem", ContentItemSchema);
var ContentSnapshotModel = getOrCreateModel(
  "ContentSnapshot",
  ContentSnapshotSchema
);
var SyncJobModel = getOrCreateModel("SyncJob", SyncJobSchema);
var AuditLogModel = getOrCreateModel("AuditLog", AuditLogSchema);
var ContactInquiryModel = getOrCreateModel(
  "ContactInquiry",
  ContactInquirySchema
);

// src/server/security/redis.ts
import net from "net";
import { Redis } from "ioredis";
var redisClient = null;
var lastStartupDiagnostics = null;
var DEFAULT_CONNECT_TIMEOUT_MS = 5e3;
var DEFAULT_COMMAND_TIMEOUT_MS = 2e3;
var RATE_LIMIT_LUA = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;
function sanitizeRedisError(err) {
  const errObj = err && typeof err === "object" ? err : {};
  const rawName = typeof errObj.name === "string" && /^[A-Za-z0-9_]{1,64}$/.test(errObj.name) ? errObj.name : "Error";
  const rawCode = typeof errObj.code === "number" || typeof errObj.code === "string" && /^[A-Z0-9_]{1,48}$/i.test(errObj.code) ? errObj.code : void 0;
  const rawMsg = err instanceof Error ? err.message : "";
  let category = "connection_error";
  if (rawCode === "ERR_INVALID_URL" || /invalid url|invalid argument/i.test(rawMsg)) {
    category = "invalid_url";
  } else if (rawCode === "NOAUTH" || rawCode === "WRONGPASS" || rawCode === "NOPERM" || /WRONGPASS|NOAUTH|NOPERM|invalid username-password|invalid password|ERR AUTH|authentication failed/i.test(
    rawMsg
  )) {
    category = "authentication_failed";
  } else if (typeof rawCode === "string" && /^(ERR_SSL_|ERR_TLS_|CERT_|UNABLE_TO_VERIFY|DEPTH_ZERO_SELF_SIGNED|SELF_SIGNED_CERT|HOSTNAME_MISMATCH)/i.test(
    rawCode
  ) || /tls|ssl|certificate|wrong version number|packet length too long|handshake|altnames/i.test(
    rawMsg
  )) {
    category = "tls_handshake_failed";
  } else if (rawCode === "ENOTFOUND" || rawCode === "EAI_AGAIN" || /ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(rawMsg)) {
    category = "dns_resolution_failed";
  } else if (rawCode === "ECONNREFUSED" || /ECONNREFUSED|connection refused/i.test(rawMsg)) {
    category = "connection_refused";
  } else if (/command timed out/i.test(rawMsg)) {
    category = "command_timeout";
  } else if (rawCode === "ETIMEDOUT" || /ETIMEDOUT|timed out|connection timeout/i.test(rawMsg)) {
    category = "connection_timeout";
  } else if (rawCode === "ECONNRESET" || rawCode === "EPIPE" || /ECONNRESET|EPIPE|socket hang up/i.test(rawMsg)) {
    category = "connection_reset";
  } else if (rawName === "RedisSilentCloseError" || /closed without error/i.test(rawMsg)) {
    category = "closed_without_error";
  } else if (rawName === "RedisNotReadyError" || /stream isn't writeable|enableOfflineQueue|connection is closed/i.test(rawMsg)) {
    category = "client_not_ready";
  }
  return {
    errorName: rawName,
    ...rawCode !== void 0 ? { errorCode: rawCode } : {},
    category
  };
}
function buildRedisClientOptions(redisUrl) {
  const useTls = /^rediss:\/\//i.test(redisUrl);
  const isPlain = /^redis:\/\//i.test(redisUrl);
  let tlsServername;
  let urlValid = false;
  let hasUsername = false;
  let hasPassword = false;
  try {
    const parsed = new URL(redisUrl);
    urlValid = useTls || isPlain;
    hasUsername = Boolean(parsed.username);
    hasPassword = Boolean(parsed.password);
    if (useTls) {
      const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
      if (hostname && net.isIP(hostname) === 0) {
        tlsServername = hostname;
      }
    }
  } catch {
    urlValid = false;
  }
  const options = {
    protocol: 2,
    maintNotifications: "disabled",
    disableClientInfo: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: DEFAULT_CONNECT_TIMEOUT_MS,
    commandTimeout: DEFAULT_COMMAND_TIMEOUT_MS,
    lazyConnect: false,
    ...useTls ? {
      tls: {
        rejectUnauthorized: true,
        ...tlsServername ? { servername: tlsServername } : {}
      }
    } : {},
    retryStrategy(times) {
      if (times > 5) return 15e3;
      return Math.min(times * 500, 5e3);
    }
  };
  return {
    options,
    useTls,
    tlsServernameSet: Boolean(tlsServername),
    config: {
      useTls,
      scheme: useTls ? "rediss" : isPlain ? "redis" : "invalid",
      urlValid,
      tlsServernameSet: Boolean(tlsServername),
      hasUsername,
      hasPassword
    }
  };
}
function attachRedisLifecycleListeners(client, meta) {
  let attemptCount = 0;
  let attemptStartedAt = Date.now();
  let attemptErrorSeen = false;
  let hadTcpConnect = false;
  let everReady = false;
  let lastErrorInfo = null;
  let lastLoggedErrorKey = "";
  let lastErrorLogAt = 0;
  let lastReconnectLogAt = 0;
  let lastDisconnectLogAt = 0;
  client.on("connecting", () => {
    attemptCount += 1;
    attemptStartedAt = Date.now();
    attemptErrorSeen = false;
    hadTcpConnect = false;
    logSecurityEvent("info", "redis_connecting", {
      attempt: attemptCount,
      scheme: meta.scheme,
      useTls: meta.useTls,
      tlsServernameSet: meta.tlsServernameSet,
      state: client.status
    });
  });
  client.on("connect", () => {
    hadTcpConnect = true;
    logSecurityEvent("info", "redis_connecting", {
      phase: "tcp_connected",
      attempt: attemptCount,
      useTls: meta.useTls,
      state: client.status
    });
  });
  client.on("ready", () => {
    everReady = true;
    lastErrorInfo = null;
    lastLoggedErrorKey = "";
    logSecurityEvent("info", "redis_connected", {
      attempt: attemptCount,
      scheme: meta.scheme,
      useTls: meta.useTls,
      tlsServernameSet: meta.tlsServernameSet,
      state: client.status
    });
  });
  client.on("error", (err) => {
    const info = sanitizeRedisError(err);
    attemptErrorSeen = true;
    lastErrorInfo = info;
    const now = Date.now();
    const errorKey = `${info.category}:${info.errorCode ?? ""}:${info.errorName}`;
    if (errorKey !== lastLoggedErrorKey || now - lastErrorLogAt >= 1e4) {
      lastLoggedErrorKey = errorKey;
      lastErrorLogAt = now;
      logSecurityEvent("warn", "redis_error", {
        phase: "client",
        attempt: attemptCount,
        hadTcpConnect,
        useTls: meta.useTls,
        scheme: meta.scheme,
        ...info
      });
    }
  });
  client.on("close", () => {
    const now = Date.now();
    const durationMs = Math.max(0, now - attemptStartedAt);
    if (!attemptErrorSeen) {
      const silentInfo = {
        errorName: "RedisSilentCloseError",
        category: "closed_without_error"
      };
      lastErrorInfo = silentInfo;
      const errorKey = `${silentInfo.category}:${hadTcpConnect}`;
      if (errorKey !== lastLoggedErrorKey || now - lastErrorLogAt >= 1e4) {
        lastLoggedErrorKey = errorKey;
        lastErrorLogAt = now;
        logSecurityEvent("warn", "redis_error", {
          phase: "close_without_error",
          attempt: attemptCount,
          hadTcpConnect,
          durationMs,
          useTls: meta.useTls,
          scheme: meta.scheme,
          ...silentInfo
        });
      }
    }
    if (now - lastDisconnectLogAt >= 1e4 || attemptCount === 1) {
      lastDisconnectLogAt = now;
      logSecurityEvent("warn", "redis_disconnected", {
        phase: "close",
        attempt: attemptCount,
        hadTcpConnect,
        everReady,
        durationMs,
        useTls: meta.useTls,
        state: client.status,
        ...lastErrorInfo ? { lastErrorCategory: lastErrorInfo.category } : {}
      });
    }
  });
  client.on("reconnecting", (delayMs) => {
    const now = Date.now();
    if (now - lastReconnectLogAt < 15e3 && attemptCount > 1) return;
    lastReconnectLogAt = now;
    logSecurityEvent("info", "redis_connecting", {
      phase: "reconnecting",
      attempt: attemptCount,
      delayMs: typeof delayMs === "number" ? delayMs : void 0,
      hadTcpConnect,
      everReady,
      scheme: meta.scheme,
      useTls: meta.useTls,
      tlsServernameSet: meta.tlsServernameSet,
      state: client.status,
      ...lastErrorInfo ? {
        lastErrorCategory: lastErrorInfo.category,
        ...lastErrorInfo.errorCode !== void 0 ? { lastErrorCode: lastErrorInfo.errorCode } : {}
      } : {}
    });
  });
  client.on("end", () => {
    logSecurityEvent("warn", "redis_disconnected", {
      phase: "end",
      attempt: attemptCount,
      everReady,
      state: client.status,
      ...lastErrorInfo ? { lastErrorCategory: lastErrorInfo.category } : {}
    });
  });
}
function isRedisConfigured() {
  return Boolean(getServerEnv().redisUrl);
}
function getRedisConnectionStatus(client = redisClient) {
  if (!isRedisConfigured() && !client) {
    return "not_configured";
  }
  if (!client) {
    return "disconnected";
  }
  switch (client.status) {
    case "ready":
      return "connected";
    case "connecting":
    case "connect":
    case "reconnecting":
      return "connecting";
    case "close":
    case "end":
    case "wait":
    default:
      return "disconnected";
  }
}
function getRedisClient() {
  const { redisUrl } = getServerEnv();
  if (!redisUrl) return null;
  if (redisClient) return redisClient;
  const { options, config } = buildRedisClientOptions(redisUrl);
  if (!config.urlValid) {
    logSecurityEvent("error", "redis_error", {
      phase: "config",
      errorName: "InvalidRedisUrlError",
      category: "invalid_url",
      scheme: config.scheme,
      useTls: config.useTls
    });
  }
  const client = new Redis(redisUrl, options);
  attachRedisLifecycleListeners(client, config);
  redisClient = client;
  return client;
}
async function initializeRedisForStartup(deps = {}) {
  const redisUrl = deps.redisUrl ?? getServerEnv().redisUrl;
  if (!redisUrl) {
    logSecurityEvent("warn", "redis_not_configured", {
      distributedRateLimitActive: false
    });
    const res = { status: "not_configured" };
    lastStartupDiagnostics = res;
    return res;
  }
  const { config } = buildRedisClientOptions(redisUrl);
  let client;
  try {
    client = deps.createClient ? deps.createClient() : getRedisClient();
  } catch (err) {
    const info = sanitizeRedisError(err);
    logSecurityEvent("error", "redis_error", {
      phase: "startup_init",
      scheme: config.scheme,
      useTls: config.useTls,
      urlValid: config.urlValid,
      ...info
    });
    const res = { status: "disconnected", error: info, config };
    lastStartupDiagnostics = res;
    return res;
  }
  if (!client) {
    const res = { status: "disconnected", config };
    lastStartupDiagnostics = res;
    return res;
  }
  if (client.status === "ready") {
    const res = { status: "connected", config, hadTcpConnect: true };
    lastStartupDiagnostics = res;
    return res;
  }
  const timeoutMs = deps.timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const result = await new Promise((resolve) => {
    let settled = false;
    let hadTcpConnect = false;
    let timer;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      client.off("connect", onConnect);
      client.off("ready", onReady);
      client.off("error", onError);
      client.off("close", onClose);
      client.off("end", onEnd);
      resolve(res);
    };
    const onConnect = () => {
      hadTcpConnect = true;
    };
    const onReady = () => {
      finish({ status: "connected", config, hadTcpConnect: true });
    };
    const onError = (err) => {
      const info = sanitizeRedisError(err);
      finish({ status: "disconnected", error: info, config, hadTcpConnect });
    };
    const onClose = () => {
      finish({
        status: "disconnected",
        error: { errorName: "RedisSilentCloseError", category: "closed_without_error" },
        config,
        hadTcpConnect
      });
    };
    const onEnd = () => {
      finish({
        status: "disconnected",
        error: { errorName: "RedisClosedError", category: "connection_error" },
        config,
        hadTcpConnect
      });
    };
    client.on("connect", onConnect);
    client.on("ready", onReady);
    client.on("error", onError);
    client.on("close", onClose);
    client.on("end", onEnd);
    timer = setTimeout(() => {
      const info = {
        errorName: "RedisStartupTimeoutError",
        category: "connection_timeout"
      };
      logSecurityEvent("warn", "redis_error", {
        phase: "startup_timeout",
        scheme: config.scheme,
        useTls: config.useTls,
        hadTcpConnect,
        ...info
      });
      finish({ status: "disconnected", error: info, config, hadTcpConnect });
    }, timeoutMs);
  });
  lastStartupDiagnostics = result;
  return result;
}
async function incrementRedisRateLimit(key, windowMs, injectedClient) {
  const client = injectedClient !== void 0 ? injectedClient : getRedisClient();
  if (!client) {
    throw new Error("Redis client is not configured.");
  }
  if (client.status !== "ready") {
    const err = new Error("Redis client is not ready.");
    err.name = "RedisNotReadyError";
    throw err;
  }
  try {
    const res = await client.eval(RATE_LIMIT_LUA, 1, key, String(windowMs));
    const count = Number(res?.[0] ?? 1);
    const ttlMs = Math.max(1e3, Number(res?.[1] ?? windowMs));
    return { count, ttlMs };
  } catch (err) {
    logSecurityEvent("warn", "redis_error", {
      phase: "rate_limit_eval",
      ...sanitizeRedisError(err)
    });
    throw err;
  }
}
async function disconnectRedis() {
  if (!redisClient) return;
  const current = redisClient;
  redisClient = null;
  try {
    await current.quit();
  } catch {
    current.disconnect();
  }
}

// src/server/security/crypto.ts
import crypto from "crypto";
var EPHEMERAL_DEV_KEY = crypto.randomBytes(32);
var warnedAboutEphemeralKey = false;
function decode32ByteKey(rawKey) {
  if (/^[0-9a-fA-F]{64}$/.test(rawKey)) {
    return Buffer.from(rawKey, "hex");
  }
  const asBase64 = Buffer.from(rawKey, "base64");
  if (asBase64.length === 32) {
    return asBase64;
  }
  throw new Error("Encryption key must be a 32-byte hex (64 chars) or base64 value.");
}
function resolveKeyRing(override) {
  if (override) return override;
  const env2 = getServerEnv();
  const parsed = parseEncryptionKeyRing(
    env2.tokenEncryptionKeysRaw,
    env2.tokenEncryptionKey,
    env2.tokenEncryptionActiveVersion
  );
  if (parsed.errors.length > 0) {
    throw new Error(`Invalid encryption key configuration: ${parsed.errors[0]}`);
  }
  if (parsed.entries.length > 0 && parsed.activeVersion) {
    const keys = /* @__PURE__ */ new Map();
    for (const entry of parsed.entries) {
      keys.set(entry.version, decode32ByteKey(entry.key));
    }
    return {
      keys,
      activeVersion: parsed.activeVersion,
      persistent: true
    };
  }
  if (env2.isProduction) {
    throw new Error(
      "TOKEN_ENCRYPTION_KEY (or TOKEN_ENCRYPTION_KEYS) is required in production. Refusing to use ephemeral key."
    );
  }
  if (!warnedAboutEphemeralKey) {
    warnedAboutEphemeralKey = true;
    console.warn(
      JSON.stringify({
        ts: (/* @__PURE__ */ new Date()).toISOString(),
        level: "warn",
        category: "security",
        event: "server_config_warning",
        meta: {
          message: "TOKEN_ENCRYPTION_KEY is not configured; using ephemeral in-memory dev key. Persistent OAuth token storage remains disabled."
        }
      })
    );
  }
  return {
    keys: /* @__PURE__ */ new Map([["ephemeral-dev", EPHEMERAL_DEV_KEY]]),
    activeVersion: "ephemeral-dev",
    persistent: false
  };
}
function isPersistentTokenEncryptionConfigured() {
  const env2 = getServerEnv();
  const parsed = parseEncryptionKeyRing(
    env2.tokenEncryptionKeysRaw,
    env2.tokenEncryptionKey,
    env2.tokenEncryptionActiveVersion
  );
  return parsed.entries.length > 0 && parsed.errors.length === 0;
}
function generateOpaqueTrackingId() {
  return `cp_${crypto.randomBytes(32).toString("base64url")}`;
}
function generatePrivateSessionToken() {
  return `cps_${crypto.randomBytes(32).toString("base64url")}`;
}
function isValidPrivateSessionTokenFormat(value) {
  return typeof value === "string" && /^cps_[A-Za-z0-9_-]{43}$/.test(value);
}
function sha256Hex(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}
function hashPrivateSessionToken(token) {
  return sha256Hex(`cp_private_session_v1:${token}`);
}
function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length || a.length === 0) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
  } catch {
    return false;
  }
}
function encryptSecret(plaintext, aad, override) {
  if (!plaintext) {
    throw new Error("Cannot encrypt empty secret.");
  }
  const ring = resolveKeyRing(override);
  const activeKey = ring.keys.get(ring.activeVersion);
  if (!activeKey) {
    throw new Error("Active encryption key version is missing from key ring.");
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", activeKey, iv);
  if (aad) {
    cipher.setAAD(Buffer.from(aad, "utf8"));
  }
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    keyVersion: ring.activeVersion
  };
}
function decryptSecret(payload, aad, override) {
  const ring = resolveKeyRing(override);
  const key = ring.keys.get(payload.keyVersion);
  if (!key) {
    throw new Error(`Encryption key version "${payload.keyVersion}" is unavailable for decryption.`);
  }
  const iv = Buffer.from(payload.iv, "base64");
  const authTag = Buffer.from(payload.authTag, "base64");
  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error("Invalid encrypted payload metadata.");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  if (aad) {
    decipher.setAAD(Buffer.from(aad, "utf8"));
  }
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, "base64")),
    decipher.final()
  ]);
  return decrypted.toString("utf8");
}
function reencryptSecret(payload, aad, override) {
  const ring = resolveKeyRing(override);
  if (payload.keyVersion === ring.activeVersion) {
    return { payload, rotated: false };
  }
  const plaintext = decryptSecret(payload, aad, ring);
  const nextPayload = encryptSecret(plaintext, aad, ring);
  return { payload: nextPayload, rotated: true };
}

// src/server/security/requestGuard.ts
function resolveClientIp(req) {
  const env2 = getServerEnv();
  if (env2.trustCloudflareHeaders) {
    const cfIp = req.headers["cf-connecting-ip"];
    if (typeof cfIp === "string") {
      const trimmed = cfIp.trim();
      if (trimmed.length > 0 && trimmed.length <= 64 && /^[0-9a-fA-F.:]+$/.test(trimmed)) {
        return trimmed;
      }
    }
  }
  return req.ip || req.socket.remoteAddress || "unknown";
}
function clientLogKey(req) {
  return sha256Hex(resolveClientIp(req)).slice(0, 16);
}
var FORBIDDEN_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
var MAX_OBJECT_DEPTH = 8;
function findUnsafeKey(value, depth = 0) {
  if (depth > MAX_OBJECT_DEPTH) return "max_depth_exceeded";
  if (value === null || value === void 0 || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    if (value.length > 100) return "array_too_large";
    for (const item of value) {
      const hit = findUnsafeKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  const record = value;
  const keys = Object.keys(record);
  if (keys.length > 50) return "too_many_keys";
  for (const key of keys) {
    if (FORBIDDEN_KEYS.has(key) || key.startsWith("$") || key.includes(".") || key.includes("\0")) {
      return key;
    }
    const nested = findUnsafeKey(record[key], depth + 1);
    if (nested) return nested;
  }
  return null;
}
function rejectUnsafeKeys(req, res, next) {
  const sources = [
    ["body", req.body],
    ["query", req.query],
    ["params", req.params]
  ];
  for (const [location, payload] of sources) {
    const unsafe = findUnsafeKey(payload);
    if (unsafe) {
      logSecurityEvent(
        "warn",
        "nosql_injection_blocked",
        {
          path: req.originalUrl.split("?")[0],
          method: req.method,
          location
        },
        clientLogKey(req)
      );
      res.status(400).json({
        ok: false,
        error: "Request contains invalid parameter names or structure."
      });
      return;
    }
  }
  next();
}
var STATE_CHANGING_METHODS = /* @__PURE__ */ new Set(["POST", "PUT", "PATCH", "DELETE"]);
function extractOriginHost(originHeader) {
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return { host: parsed.host.toLowerCase(), protocol: parsed.protocol };
  } catch {
    return null;
  }
}
function verifyRequestOrigin(req, res, next) {
  if (!STATE_CHANGING_METHODS.has(req.method)) {
    next();
    return;
  }
  const originHeader = req.headers.origin;
  if (!originHeader || typeof originHeader !== "string") {
    next();
    return;
  }
  const parsedOrigin = extractOriginHost(originHeader);
  if (!parsedOrigin) {
    logSecurityEvent(
      "warn",
      "csrf_origin_rejected",
      { path: req.originalUrl.split("?")[0], method: req.method, reason: "invalid_origin_url" },
      clientLogKey(req)
    );
    res.status(403).json({ ok: false, error: "Cross-origin request rejected." });
    return;
  }
  const env2 = getServerEnv();
  const allowedHosts = new Set(env2.allowedHosts.map((h) => h.toLowerCase()));
  const allowedOrigins = new Set(env2.allowedOrigins.map((o) => o.toLowerCase()));
  if (env2.appUrl) {
    const appOrigin = extractOriginHost(env2.appUrl);
    if (appOrigin) allowedHosts.add(appOrigin.host);
    allowedOrigins.add(env2.appUrl.toLowerCase());
  }
  const requestHost = (req.get("host") || "").trim().toLowerCase();
  if (requestHost) allowedHosts.add(requestHost);
  const normalizedOrigin = `${parsedOrigin.protocol}//${parsedOrigin.host}`;
  if (allowedOrigins.has(normalizedOrigin) || allowedHosts.has(parsedOrigin.host)) {
    next();
    return;
  }
  logSecurityEvent(
    "warn",
    "csrf_origin_rejected",
    { path: req.originalUrl.split("?")[0], method: req.method, reason: "origin_mismatch" },
    clientLogKey(req)
  );
  res.status(403).json({ ok: false, error: "Cross-origin request rejected." });
}
function allowMethods(methods) {
  const allowed = new Set(methods.map((m) => m.toUpperCase()));
  const headerValue = Array.from(allowed).join(", ");
  return (req, res, next) => {
    if (!allowed.has(req.method.toUpperCase())) {
      res.setHeader("Allow", headerValue);
      logSecurityEvent(
        "info",
        "method_not_allowed",
        { path: req.originalUrl.split("?")[0], method: req.method },
        clientLogKey(req)
      );
      res.status(405).json({ ok: false, error: "HTTP method not allowed on this endpoint." });
      return;
    }
    next();
  };
}
function resolveSafeOrigin(req) {
  const env2 = getServerEnv();
  if (env2.appUrl) {
    try {
      const parsed = new URL(env2.appUrl);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.origin;
      }
    } catch {
    }
  }
  const rawProto = (req.protocol || "http").toLowerCase();
  const proto = rawProto === "https" ? "https" : "http";
  const rawHost = (req.get("host") || `localhost:${env2.port}`).trim().toLowerCase();
  const validHost = /^[a-z0-9.-]+(:\d{1,5})?$/.test(rawHost);
  if (!validHost) {
    return `http://localhost:${env2.port}`;
  }
  if (env2.allowedHosts.length > 0) {
    const allowed = new Set(env2.allowedHosts.map((h) => h.toLowerCase()));
    const hostWithoutPort = rawHost.split(":")[0];
    if (!allowed.has(rawHost) && !allowed.has(hostWithoutPort)) {
      return `http://localhost:${env2.port}`;
    }
  }
  return `${proto}://${rawHost}`;
}

// src/server/security/rateLimit.ts
var MAX_BUCKETS_PER_LIMITER = 5e3;
var stores = /* @__PURE__ */ new Map();
function getStore(name) {
  let store = stores.get(name);
  if (!store) {
    store = /* @__PURE__ */ new Map();
    stores.set(name, store);
  }
  return store;
}
function pruneExpired(store, now) {
  if (store.size < MAX_BUCKETS_PER_LIMITER) return;
  for (const [k, bucket] of store.entries()) {
    if (bucket.resetAt <= now) {
      store.delete(k);
    }
  }
}
function consumeMemoryBucket(store, key, windowMs, now) {
  pruneExpired(store, now);
  const existing = store.get(key);
  if (existing && existing.resetAt > now) {
    existing.count += 1;
    return {
      count: existing.count,
      ttlMs: Math.max(1, existing.resetAt - now),
      saturated: false
    };
  }
  if (store.size >= MAX_BUCKETS_PER_LIMITER) {
    return { count: Number.MAX_SAFE_INTEGER, ttlMs: 3e4, saturated: true };
  }
  store.set(key, { count: 1, resetAt: now + windowMs });
  return { count: 1, ttlMs: windowMs, saturated: false };
}
var defaultRedisBackend = {
  increment: incrementRedisRateLimit
};
function applyHeadersAndCheckLimit(req, res, next, options, count, ttlMs) {
  const remaining = Math.max(0, options.max - count);
  const resetEpoch = Math.ceil((Date.now() + ttlMs) / 1e3);
  res.setHeader("X-RateLimit-Limit", String(options.max));
  res.setHeader("X-RateLimit-Remaining", String(remaining));
  res.setHeader("X-RateLimit-Reset", String(resetEpoch));
  if (count > options.max) {
    const retryAfterSec = Math.max(1, Math.ceil(ttlMs / 1e3));
    res.setHeader("Retry-After", String(retryAfterSec));
    logSecurityEvent(
      "warn",
      "rate_limit_exceeded",
      {
        limiter: options.name,
        path: req.originalUrl.split("?")[0],
        method: req.method,
        retryAfterSec
      },
      clientLogKey(req)
    );
    res.status(429).json({
      ok: false,
      error: "Too many requests. Please wait a moment and try again.",
      retryAfterSeconds: retryAfterSec
    });
    return;
  }
  next();
}
function createRateLimiter(options) {
  const store = getStore(options.name);
  const keyFn = options.keyGenerator || resolveClientIp;
  const backend = options.backend || defaultRedisBackend;
  const checkDistributed = options.isDistributed || isRedisConfigured;
  return async (req, res, next) => {
    const clientKey = keyFn(req);
    const redisKey = `cp:rl:${options.name}:${clientKey}`;
    if (checkDistributed()) {
      try {
        const { count, ttlMs } = await backend.increment(redisKey, options.windowMs);
        applyHeadersAndCheckLimit(req, res, next, options, count, ttlMs);
        return;
      } catch (err) {
        const reason = err instanceof Error && err.name === "RedisNotReadyError" ? "client_not_ready" : "operation_failed";
        const shouldFailClosed = options.failClosed ?? getServerEnv().isProduction;
        if (shouldFailClosed) {
          logSecurityEvent(
            "warn",
            "redis_outage_fail_closed",
            { limiter: options.name, path: req.originalUrl.split("?")[0], reason },
            clientLogKey(req)
          );
          res.setHeader("Retry-After", "30");
          res.status(503).json({
            ok: false,
            error: "Service temporarily unavailable. Please try again shortly."
          });
          return;
        }
        logSecurityEvent("warn", "redis_outage_fallback", {
          limiter: options.name,
          path: req.originalUrl.split("?")[0],
          reason
        });
      }
    }
    const mem = consumeMemoryBucket(store, clientKey, options.windowMs, Date.now());
    if (mem.saturated) {
      res.setHeader("Retry-After", "30");
      res.status(429).json({
        ok: false,
        error: "Too many requests. Please wait a moment and try again."
      });
      return;
    }
    applyHeadersAndCheckLimit(req, res, next, options, mem.count, mem.ttlMs);
  };
}

// src/server/routes/privateApi.ts
import { Router } from "express";
import mongoose4 from "mongoose";
import { z as z3 } from "zod";

// src/server/security/oauth.ts
import crypto2 from "crypto";
var ALLOWED_READONLY_SCOPES = {
  youtube: [
    "https://www.googleapis.com/auth/youtube.readonly",
    "https://www.googleapis.com/auth/yt-analytics.readonly"
  ],
  instagram: ["instagram_basic", "instagram_manage_insights"]
};
var OAUTH_CALLBACK_PATHS = {
  youtube: "/auth/callback/youtube",
  instagram: "/auth/callback/instagram"
};
var STATE_TTL_MS = 10 * 6e4;
function generatePkcePair() {
  const codeVerifier = crypto2.randomBytes(32).toString("base64url");
  const codeChallenge = crypto2.createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
  return {
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: "S256"
  };
}
function validateOAuthRedirectUri(platform, candidateUri) {
  const env2 = getServerEnv();
  if (!env2.appUrl) {
    return { valid: false, reason: "app_url_not_configured" };
  }
  let expectedBase;
  let candidate;
  try {
    expectedBase = new URL(env2.appUrl);
    candidate = new URL(candidateUri);
  } catch {
    return { valid: false, reason: "invalid_url" };
  }
  if (env2.isProduction && candidate.protocol !== "https:") {
    return { valid: false, reason: "https_required_in_production" };
  }
  if (candidate.protocol !== "https:" && candidate.protocol !== "http:") {
    return { valid: false, reason: "unsupported_scheme" };
  }
  if (candidate.origin !== expectedBase.origin) {
    return { valid: false, reason: "origin_mismatch" };
  }
  if (candidate.pathname !== OAUTH_CALLBACK_PATHS[platform]) {
    return { valid: false, reason: "path_mismatch" };
  }
  if (candidate.search || candidate.hash) {
    return { valid: false, reason: "unexpected_query_or_hash" };
  }
  return { valid: true, uri: `${candidate.origin}${candidate.pathname}` };
}
function filterAllowedReadOnlyScopes(platform, requestedScopes) {
  const allowlist = new Set(ALLOWED_READONLY_SCOPES[platform]);
  return Array.from(new Set(requestedScopes.filter((scope) => allowlist.has(scope))));
}
function isTokenExpired(expiresAt, bufferMs = 6e4) {
  if (!expiresAt) return false;
  const ts = expiresAt instanceof Date ? expiresAt.getTime() : Date.parse(expiresAt);
  if (!Number.isFinite(ts)) return true;
  return ts - bufferMs <= Date.now();
}
var OAUTH_STATE_TTL_MS = STATE_TTL_MS;
var OAUTH_STATE_TTL_SECONDS = Math.floor(STATE_TTL_MS / 1e3);
var OAUTH_NONCE_COOKIE_SECURE = "__Host-cp_oauth_nonce";
var OAUTH_NONCE_COOKIE_LOCAL = "cp_oauth_nonce";
function generateOpaqueOAuthValue() {
  return crypto2.randomBytes(32).toString("base64url");
}
function isValidOpaqueOAuthStateFormat(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{32,128}$/.test(value);
}
function formatOAuthNonceCookieHeader(nonce, options) {
  const name = options.secure ? OAUTH_NONCE_COOKIE_SECURE : OAUTH_NONCE_COOKIE_LOCAL;
  const parts = [
    `${name}=${encodeURIComponent(nonce)}`,
    "Path=/",
    "HttpOnly",
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`
  ];
  if (options.secure) {
    parts.push("Secure", "SameSite=None");
  } else {
    parts.push("SameSite=Lax");
  }
  return parts.join("; ");
}
function escapeCallbackText(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function renderOAuthCallbackHtml(params) {
  const safeMessage = params.message || (params.success ? "YouTube channel connected. This window will close automatically." : "Authorization could not be completed. You can close this window and try again.");
  const fallbackPath = params.success ? `/app/settings?connected=${params.platform}` : `/app/settings?oauth_error=${encodeURIComponent(params.errorCode || "auth_failed")}`;
  const payload = params.success ? { type: "OAUTH_AUTH_SUCCESS", platform: params.platform } : {
    type: "OAUTH_AUTH_ERROR",
    platform: params.platform,
    error: params.errorCode || "auth_failed",
    message: safeMessage
  };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const safeFallbackJson = JSON.stringify(fallbackPath).replace(/</g, "\\u003c");
  const safeNonce = escapeCallbackText(params.nonce);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>CreatorPulse Authorization</title>
  </head>
  <body>
    <p>${escapeCallbackText(safeMessage)}</p>
    <script nonce="${safeNonce}">
      (function () {
        var msg = ${safeJson};
        var fallback = ${safeFallbackJson};
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(msg, window.location.origin);
            window.close();
            return;
          }
        } catch (_e) {}
        window.location.replace(fallback);
      })();
    </script>
  </body>
</html>`;
}

// src/server/security/privateSession.ts
import crypto3 from "crypto";
var PRIVATE_SESSION_COOKIE_SECURE = "__Host-cp_session";
var PRIVATE_SESSION_COOKIE_LOCAL = "cp_session";
var PRIVATE_SESSION_TTL_MS = 24 * 60 * 60 * 1e3;
var PRIVATE_SESSION_MAX_AGE_SECONDS = Math.floor(PRIVATE_SESSION_TTL_MS / 1e3);
function parseCookieHeader(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== "string") return cookies;
  for (const part of cookieHeader.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const rawName = part.slice(0, eqIndex).trim();
    const rawVal = part.slice(eqIndex + 1).trim();
    if (!rawName || !/^[A-Za-z0-9._-]+$/.test(rawName)) continue;
    try {
      cookies[rawName] = decodeURIComponent(rawVal);
    } catch {
      cookies[rawName] = rawVal;
    }
  }
  return cookies;
}
function readPrivateSessionTokenFromCookies(req) {
  const cookies = parseCookieHeader(req.headers.cookie);
  const candidate = cookies[PRIVATE_SESSION_COOKIE_SECURE] ?? cookies[PRIVATE_SESSION_COOKIE_LOCAL];
  if (!candidate) return null;
  return candidate.trim();
}
function shouldUseSecureCookie(req) {
  const env2 = getServerEnv();
  return env2.isProduction || req.secure;
}
function formatPrivateSessionCookieHeader(token, options) {
  const name = options.secure ? PRIVATE_SESSION_COOKIE_SECURE : PRIVATE_SESSION_COOKIE_LOCAL;
  const parts = [
    `${name}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`
  ];
  if (options.secure) {
    parts.push("Secure", "SameSite=None", "Partitioned");
  } else {
    parts.push("SameSite=Lax");
  }
  return parts.join("; ");
}
function setPrivateSessionCookie(res, token, req) {
  const secure = shouldUseSecureCookie(req);
  res.append(
    "Set-Cookie",
    formatPrivateSessionCookieHeader(token, {
      secure,
      maxAgeSeconds: PRIVATE_SESSION_MAX_AGE_SECONDS
    })
  );
}
function clearPrivateSessionCookie(res, req) {
  const secure = shouldUseSecureCookie(req);
  const cookieHeader = formatPrivateSessionCookieHeader("", {
    secure,
    maxAgeSeconds: 0
  });
  res.append("Set-Cookie", cookieHeader);
}
function generateSessionOwnerId() {
  return `own_${crypto3.randomBytes(24).toString("base64url")}`;
}
var mongoPrivateSessionStore = {
  async findSessionByTokenHash(tokenHash) {
    const db = await connectMongoDB();
    if (!db) return null;
    const doc = await PrivateSessionModel.findOne({ tokenHash }).lean();
    if (!doc) return null;
    return {
      id: String(doc._id),
      tokenHash: doc.tokenHash,
      sessionOwnerId: doc.sessionOwnerId,
      connectedAccountIds: (doc.connectedAccountIds || []).map((id) => String(id)),
      platforms: doc.platforms || [],
      status: doc.status,
      rotationGeneration: doc.rotationGeneration || 0,
      lastRotatedAt: doc.lastRotatedAt,
      expiresAt: doc.expiresAt,
      revokedAt: doc.revokedAt || null
    };
  },
  async createSession(record) {
    const db = await connectMongoDB();
    if (!db) {
      throw new Error("Database persistence is required to create private sessions.");
    }
    const created = await PrivateSessionModel.create({
      tokenHash: record.tokenHash,
      sessionOwnerId: record.sessionOwnerId,
      connectedAccountIds: record.connectedAccountIds,
      platforms: record.platforms,
      status: record.status,
      rotationGeneration: record.rotationGeneration,
      lastRotatedAt: record.lastRotatedAt,
      expiresAt: record.expiresAt,
      revokedAt: record.revokedAt || void 0
    });
    return {
      id: String(created._id),
      tokenHash: created.tokenHash,
      sessionOwnerId: created.sessionOwnerId,
      connectedAccountIds: (created.connectedAccountIds || []).map((id) => String(id)),
      platforms: created.platforms || [],
      status: created.status,
      rotationGeneration: created.rotationGeneration || 0,
      lastRotatedAt: created.lastRotatedAt,
      expiresAt: created.expiresAt,
      revokedAt: created.revokedAt || null
    };
  },
  async revokeSessionByTokenHash(tokenHash, revokedAt) {
    const db = await connectMongoDB();
    if (!db) return false;
    const result = await PrivateSessionModel.updateOne(
      { tokenHash, status: "active" },
      { $set: { status: "revoked", revokedAt } }
    );
    return result.modifiedCount > 0;
  },
  async findActiveAccountForOwner(params) {
    const db = await connectMongoDB();
    if (!db) return null;
    const query = {
      sessionOwnerId: params.sessionOwnerId,
      platform: params.platform,
      status: "active"
    };
    if (params.accountId) {
      query._id = params.accountId;
    }
    const doc = await ConnectedAccountModel.findOne(query).select({ _id: 1, sessionOwnerId: 1, platform: 1, accountLabel: 1, scopes: 1, status: 1, tokenExpiresAt: 1 }).lean();
    if (!doc) return null;
    return {
      id: String(doc._id),
      sessionOwnerId: doc.sessionOwnerId,
      platform: doc.platform,
      accountLabel: doc.accountLabel,
      scopes: doc.scopes || [],
      status: doc.status,
      tokenExpiresAt: doc.tokenExpiresAt || null
    };
  }
};
async function verifyPrivateSessionToken(rawToken, store, nowMs = Date.now()) {
  if (!rawToken) {
    return { ok: false, status: 401, reason: "missing_session" };
  }
  if (!isValidPrivateSessionTokenFormat(rawToken)) {
    return { ok: false, status: 401, reason: "invalid_format" };
  }
  const presentedHash = hashPrivateSessionToken(rawToken);
  const session = await store.findSessionByTokenHash(presentedHash);
  if (!session) {
    return { ok: false, status: 401, reason: "session_not_found" };
  }
  if (!timingSafeEqualHex(session.tokenHash, presentedHash)) {
    return { ok: false, status: 401, reason: "session_not_found" };
  }
  if (session.status === "revoked" || session.revokedAt) {
    return { ok: false, status: 401, reason: "session_revoked" };
  }
  const expiresMs = session.expiresAt instanceof Date ? session.expiresAt.getTime() : Date.parse(String(session.expiresAt));
  if (session.status === "expired" || !Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return { ok: false, status: 401, reason: "session_expired" };
  }
  return { ok: true, session };
}
async function authorizeAccountAccess(session, platform, requestedAccountId, store) {
  if (!session.platforms.includes(platform)) {
    return { ok: false, status: 403, reason: "platform_not_authorized" };
  }
  if (requestedAccountId && !session.connectedAccountIds.includes(requestedAccountId)) {
    return { ok: false, status: 403, reason: "cross_account_denied" };
  }
  const account = await store.findActiveAccountForOwner({
    sessionOwnerId: session.sessionOwnerId,
    platform,
    accountId: requestedAccountId
  });
  if (!account) {
    return requestedAccountId ? { ok: false, status: 403, reason: "cross_account_denied" } : { ok: false, status: 401, reason: "no_active_grant" };
  }
  if (account.sessionOwnerId !== session.sessionOwnerId) {
    return { ok: false, status: 403, reason: "cross_account_denied" };
  }
  if (!session.connectedAccountIds.includes(account.id)) {
    return { ok: false, status: 403, reason: "cross_account_denied" };
  }
  if (isTokenExpired(account.tokenExpiresAt)) {
    return { ok: false, status: 401, reason: "token_expired" };
  }
  return { ok: true, account };
}
async function issuePrivateSession(params, store = mongoPrivateSessionStore) {
  const rawToken = generatePrivateSessionToken();
  const tokenHash = hashPrivateSessionToken(rawToken);
  const now = /* @__PURE__ */ new Date();
  const expiresAt = new Date(now.getTime() + (params.ttlMs ?? PRIVATE_SESSION_TTL_MS));
  const session = await store.createSession({
    tokenHash,
    sessionOwnerId: params.sessionOwnerId,
    connectedAccountIds: Array.from(new Set(params.connectedAccountIds)),
    platforms: Array.from(new Set(params.platforms)),
    status: "active",
    rotationGeneration: 0,
    lastRotatedAt: now,
    expiresAt,
    revokedAt: null
  });
  logSecurityEvent("info", "private_session_created", {
    platformCount: session.platforms.length,
    rotationGeneration: session.rotationGeneration
  });
  return { rawToken, session };
}
async function rotatePrivateSession(existingSession, store = mongoPrivateSessionStore) {
  const now = /* @__PURE__ */ new Date();
  await store.revokeSessionByTokenHash(existingSession.tokenHash, now);
  const rawToken = generatePrivateSessionToken();
  const tokenHash = hashPrivateSessionToken(rawToken);
  const expiresAt = new Date(now.getTime() + PRIVATE_SESSION_TTL_MS);
  const rotated = await store.createSession({
    tokenHash,
    sessionOwnerId: existingSession.sessionOwnerId,
    connectedAccountIds: existingSession.connectedAccountIds,
    platforms: existingSession.platforms,
    status: "active",
    rotationGeneration: existingSession.rotationGeneration + 1,
    lastRotatedAt: now,
    expiresAt,
    revokedAt: null
  });
  logSecurityEvent("info", "private_session_rotated", {
    rotationGeneration: rotated.rotationGeneration
  });
  return { rawToken, session: rotated };
}
function requireCsrfHeaderForCookieAuth(req, res, next) {
  const method = req.method.toUpperCase();
  if (method !== "POST" && method !== "PUT" && method !== "PATCH" && method !== "DELETE") {
    next();
    return;
  }
  const hasCookie = Boolean(readPrivateSessionTokenFromCookies(req));
  if (!hasCookie) {
    next();
    return;
  }
  const hasOrigin = typeof req.headers.origin === "string" && req.headers.origin.length > 0;
  const requestedWith = req.headers["x-requested-with"];
  const hasCustomHeader = typeof requestedWith === "string" && requestedWith === "CreatorPulse";
  if (!hasOrigin && !hasCustomHeader) {
    logSecurityEvent(
      "warn",
      "csrf_origin_rejected",
      { path: req.originalUrl.split("?")[0], method, reason: "missing_origin_and_csrf_header" },
      clientLogKey(req)
    );
    res.status(403).json({
      ok: false,
      error: "CSRF verification failed for cookie-authenticated request."
    });
    return;
  }
  next();
}
async function requirePrivateSession(req, res, next) {
  res.setHeader("Cache-Control", "no-store");
  const rawToken = readPrivateSessionTokenFromCookies(req);
  try {
    const db = await connectMongoDB();
    if (!db && rawToken) {
      clearPrivateSessionCookie(res, req);
      logSecurityEvent(
        "warn",
        "private_session_rejected",
        { reason: "store_unavailable", path: req.originalUrl.split("?")[0] },
        clientLogKey(req)
      );
      res.status(401).json({
        ok: false,
        error: "Private session verification is unavailable.",
        accessMode: "connected"
      });
      return;
    }
    const result = await verifyPrivateSessionToken(rawToken, mongoPrivateSessionStore);
    if (!result.ok) {
      if (rawToken) {
        clearPrivateSessionCookie(res, req);
      }
      logSecurityEvent(
        "warn",
        "private_session_rejected",
        { reason: result.reason, path: req.originalUrl.split("?")[0] },
        clientLogKey(req)
      );
      res.status(401).json({
        ok: false,
        error: "Valid private OAuth session is required. Guest tracking keys cannot access private analytics.",
        accessMode: "connected"
      });
      return;
    }
    req.privateSession = result.session;
    next();
  } catch (err) {
    logSecurityEvent("error", "api_error", {
      path: req.originalUrl.split("?")[0],
      errorName: err instanceof Error ? err.name : "UnknownError"
    });
    res.status(500).json({ ok: false, error: "Unable to verify private session." });
  }
}

// src/server/services/youtubeAnalyticsService.ts
import { z } from "zod";
var YOUTUBE_CHANNELS_ENDPOINT = "https://www.googleapis.com/youtube/v3/channels";
var YOUTUBE_ANALYTICS_REPORTS_ENDPOINT = "https://youtubeanalytics.googleapis.com/v2/reports";
var API_TIMEOUT_MS = 1e4;
var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
var MAX_DATE_RANGE_DAYS = 366;
var YouTubeApiError = class extends Error {
  constructor(code, safeMessage, httpStatus = 502) {
    super(safeMessage);
    this.name = "YouTubeApiError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
};
function parseOptionalCount(raw) {
  if (raw === void 0 || raw === "") return null;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : null;
}
function safeHttpsThumbnail(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}
var googleApiErrorSchema = z.object({
  error: z.object({
    code: z.number().optional(),
    errors: z.array(
      z.object({
        reason: z.string().optional()
      })
    ).optional(),
    status: z.string().optional()
  }).optional()
});
function classifyGoogleApiError(status, body, context) {
  const parsed = googleApiErrorSchema.safeParse(body);
  const reasons = parsed.success ? (parsed.data.error?.errors || []).map((e) => e.reason || "").filter(Boolean) : [];
  if (status === 401) {
    return new YouTubeApiError(
      "token_expired",
      "Your YouTube authorization has expired. Please reconnect your channel.",
      401
    );
  }
  if (status === 429 || reasons.some((r) => /quotaExceeded|rateLimitExceeded|userRateLimitExceeded/i.test(r))) {
    return new YouTubeApiError(
      "quota_exceeded",
      "YouTube API quota limit reached. Please try again later.",
      429
    );
  }
  if (status === 403 && reasons.some((r) => /insufficientPermissions|forbidden|accessNotConfigured/i.test(r))) {
    return new YouTubeApiError(
      context === "analytics" ? "missing_permission" : "permission_denied",
      context === "analytics" ? "YouTube Analytics permission is missing. Reconnect and grant read-only analytics access." : "YouTube read permission is unavailable for this account.",
      403
    );
  }
  if (status === 403) {
    return new YouTubeApiError(
      context === "analytics" ? "missing_permission" : "permission_denied",
      "Access to the requested YouTube resource was denied by Google.",
      403
    );
  }
  if (context === "analytics" && (status === 400 || status === 404)) {
    return new YouTubeApiError(
      "report_unavailable",
      "YouTube Analytics report is not available for the selected date range.",
      404
    );
  }
  if (context === "channels" && status === 404) {
    return new YouTubeApiError(
      "channel_not_found",
      "No YouTube channel was found for the authorized Google account.",
      404
    );
  }
  return new YouTubeApiError(
    "api_unavailable",
    "Unable to retrieve YouTube data right now. Please try again shortly.",
    502
  );
}
var channelResponseSchema = z.object({
  items: z.array(
    z.object({
      id: z.string().min(2).max(120),
      snippet: z.object({
        title: z.string().min(1).max(200),
        customUrl: z.string().max(120).optional(),
        publishedAt: z.string().max(64).optional(),
        thumbnails: z.object({
          high: z.object({ url: z.string().optional() }).optional(),
          medium: z.object({ url: z.string().optional() }).optional(),
          default: z.object({ url: z.string().optional() }).optional()
        }).optional()
      }).optional(),
      statistics: z.object({
        viewCount: z.string().optional(),
        subscriberCount: z.string().optional(),
        videoCount: z.string().optional(),
        hiddenSubscriberCount: z.boolean().optional()
      }).optional()
    })
  ).optional()
});
async function fetchJsonWithTimeout(fetchFn, url, accessToken) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const resp = await fetchFn(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json"
      },
      signal: controller.signal
    });
    const data = await resp.json().catch(() => null);
    return { ok: resp.ok, status: resp.status, data };
  } finally {
    clearTimeout(timer);
  }
}
async function fetchAuthenticatedYouTubeChannel(accessToken, fetchFn = fetch) {
  const url = new URL(YOUTUBE_CHANNELS_ENDPOINT);
  url.searchParams.set("part", "snippet,statistics");
  url.searchParams.set("mine", "true");
  let result;
  try {
    result = await fetchJsonWithTimeout(fetchFn, url.toString(), accessToken);
  } catch {
    logSecurityEvent("warn", "youtube_api_error", {
      endpoint: "channels",
      category: "network_error"
    });
    throw new YouTubeApiError(
      "api_unavailable",
      "Unable to reach YouTube Data API right now.",
      502
    );
  }
  if (!result.ok) {
    const apiErr = classifyGoogleApiError(result.status, result.data, "channels");
    logSecurityEvent("warn", "youtube_api_error", {
      endpoint: "channels",
      category: apiErr.code,
      httpStatus: result.status
    });
    throw apiErr;
  }
  const parsed = channelResponseSchema.safeParse(result.data);
  if (!parsed.success) {
    throw new YouTubeApiError(
      "api_unavailable",
      "Unexpected response format from YouTube Data API.",
      502
    );
  }
  const first = parsed.data.items?.[0];
  if (!first) {
    throw new YouTubeApiError(
      "channel_not_found",
      "No YouTube channel is associated with this Google account.",
      404
    );
  }
  const hiddenSubscriberCount = Boolean(first.statistics?.hiddenSubscriberCount);
  const thumbRaw = first.snippet?.thumbnails?.medium?.url || first.snippet?.thumbnails?.high?.url || first.snippet?.thumbnails?.default?.url;
  return {
    channelId: first.id,
    title: first.snippet?.title || "YouTube Channel",
    customUrl: first.snippet?.customUrl || null,
    thumbnailUrl: safeHttpsThumbnail(thumbRaw),
    publishedAt: first.snippet?.publishedAt || null,
    hiddenSubscriberCount,
    statistics: {
      viewCount: parseOptionalCount(first.statistics?.viewCount),
      subscriberCount: hiddenSubscriberCount ? null : parseOptionalCount(first.statistics?.subscriberCount),
      videoCount: parseOptionalCount(first.statistics?.videoCount)
    }
  };
}
function validateAnalyticsDateRange(startDateRaw, endDateRaw) {
  const today = /* @__PURE__ */ new Date();
  const defaultEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 1));
  const defaultStart = new Date(defaultEnd.getTime() - 27 * 24 * 60 * 60 * 1e3);
  const startDate = typeof startDateRaw === "string" && startDateRaw.trim() ? startDateRaw.trim() : defaultStart.toISOString().slice(0, 10);
  const endDate = typeof endDateRaw === "string" && endDateRaw.trim() ? endDateRaw.trim() : defaultEnd.toISOString().slice(0, 10);
  if (!DATE_RE.test(startDate) || !DATE_RE.test(endDate)) {
    throw new YouTubeApiError(
      "invalid_date_range",
      "Dates must use YYYY-MM-DD format.",
      400
    );
  }
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
    throw new YouTubeApiError(
      "invalid_date_range",
      "startDate must be a valid date on or before endDate.",
      400
    );
  }
  const rangeDays = Math.floor((endMs - startMs) / (24 * 60 * 60 * 1e3)) + 1;
  if (rangeDays > MAX_DATE_RANGE_DAYS) {
    throw new YouTubeApiError(
      "invalid_date_range",
      "Date range cannot exceed 366 days.",
      400
    );
  }
  if (endMs > today.getTime() + 24 * 60 * 60 * 1e3) {
    throw new YouTubeApiError(
      "invalid_date_range",
      "endDate cannot be in the future.",
      400
    );
  }
  return { startDate, endDate };
}
var analyticsResponseSchema = z.object({
  columnHeaders: z.array(
    z.object({
      name: z.string()
    })
  ).optional(),
  rows: z.array(z.array(z.union([z.string(), z.number()]))).optional()
});
function toFiniteNumber(val) {
  const num = typeof val === "number" ? val : Number(val);
  return Number.isFinite(num) ? num : 0;
}
async function fetchYouTubeChannelAnalytics(accessToken, params, fetchFn = fetch) {
  const range = validateAnalyticsDateRange(params.startDate, params.endDate);
  const url = new URL(YOUTUBE_ANALYTICS_REPORTS_ENDPOINT);
  url.searchParams.set("ids", "channel==MINE");
  url.searchParams.set("startDate", range.startDate);
  url.searchParams.set("endDate", range.endDate);
  url.searchParams.set("dimensions", "day");
  url.searchParams.set(
    "metrics",
    "views,estimatedMinutesWatched,averageViewDuration,likes,comments,subscribersGained,subscribersLost"
  );
  url.searchParams.set("sort", "day");
  let result;
  try {
    result = await fetchJsonWithTimeout(fetchFn, url.toString(), accessToken);
  } catch {
    logSecurityEvent("warn", "youtube_api_error", {
      endpoint: "analytics_reports",
      category: "network_error"
    });
    throw new YouTubeApiError(
      "api_unavailable",
      "Unable to reach YouTube Analytics API right now.",
      502
    );
  }
  if (!result.ok) {
    const apiErr = classifyGoogleApiError(result.status, result.data, "analytics");
    logSecurityEvent("warn", "youtube_api_error", {
      endpoint: "analytics_reports",
      category: apiErr.code,
      httpStatus: result.status
    });
    throw apiErr;
  }
  const parsed = analyticsResponseSchema.safeParse(result.data);
  if (!parsed.success) {
    throw new YouTubeApiError(
      "api_unavailable",
      "Unexpected response format from YouTube Analytics API.",
      502
    );
  }
  const headers = (parsed.data.columnHeaders || []).map((h) => h.name);
  const idx = (name) => headers.indexOf(name);
  const rows = (parsed.data.rows || []).map((row) => ({
    date: String(row[idx("day")] ?? ""),
    views: toFiniteNumber(row[idx("views")]),
    estimatedMinutesWatched: toFiniteNumber(row[idx("estimatedMinutesWatched")]),
    averageViewDurationSeconds: toFiniteNumber(row[idx("averageViewDuration")]),
    likes: toFiniteNumber(row[idx("likes")]),
    comments: toFiniteNumber(row[idx("comments")]),
    subscribersGained: toFiniteNumber(row[idx("subscribersGained")]),
    subscribersLost: toFiniteNumber(row[idx("subscribersLost")])
  })).filter((row) => DATE_RE.test(row.date));
  return {
    startDate: range.startDate,
    endDate: range.endDate,
    metricsAvailable: rows.length > 0,
    rows
  };
}

// src/server/services/youtubeOAuthService.ts
import mongoose3 from "mongoose";
import { z as z2 } from "zod";
var GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
var GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
var GOOGLE_REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";
var OUTBOUND_TIMEOUT_MS = 1e4;
var REVOKE_TIMEOUT_MS = 8e3;
var googleTokenResponseSchema = z2.object({
  access_token: z2.string().min(10).max(4096),
  expires_in: z2.number().finite().positive().max(86400 * 30).optional(),
  refresh_token: z2.string().min(10).max(4096).optional(),
  scope: z2.string().max(2048).optional(),
  token_type: z2.string().max(64).optional()
});
var YouTubeOAuthError = class extends Error {
  constructor(code, safeMessage) {
    super(safeMessage);
    this.name = "YouTubeOAuthError";
    this.code = code;
  }
};
function stateAad(stateHash) {
  return `oauth-state:youtube:${stateHash}`;
}
function accountTokenAad(sessionOwnerId) {
  return `${sessionOwnerId}:youtube`;
}
function resolveYouTubeRedirectUri() {
  const env2 = getServerEnv();
  const candidate = `${env2.appUrl}${OAUTH_CALLBACK_PATHS.youtube}`;
  const check = validateOAuthRedirectUri("youtube", candidate);
  if (!check.valid || !check.uri) {
    throw new YouTubeOAuthError(
      "invalid_redirect_uri",
      "OAuth redirect URI is not properly configured on this server."
    );
  }
  return check.uri;
}
function buildGoogleYouTubeAuthUrl(params) {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", ALLOWED_READONLY_SCOPES.youtube.join(" "));
  url.searchParams.set("state", params.state);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "false");
  return url.toString();
}
var mongoOAuthStateStore = {
  async create(doc) {
    await OAuthStateModel.create(doc);
  },
  async consumeAtomically(stateHash, now) {
    const consumed = await OAuthStateModel.findOneAndUpdate(
      {
        stateHash,
        platform: "youtube",
        usedAt: null,
        expiresAt: mongoose3.trusted({ $gt: now })
      },
      { $set: { usedAt: now } },
      { new: false }
    ).lean();
    if (!consumed) return null;
    return {
      stateHash: consumed.stateHash,
      sessionOwnerId: consumed.sessionOwnerId,
      existingSessionTokenHash: consumed.existingSessionTokenHash || null,
      browserNonceHash: consumed.browserNonceHash,
      codeVerifierEncrypted: consumed.codeVerifierEncrypted,
      redirectUri: consumed.redirectUri
    };
  }
};
async function createYouTubeAuthorizationRequest(params, store = mongoOAuthStateStore) {
  const state = generateOpaqueOAuthValue();
  const browserNonce = generateOpaqueOAuthValue();
  const stateHash = sha256Hex(state);
  const browserNonceHash = sha256Hex(browserNonce);
  const pkce = generatePkcePair();
  const expiresAt = new Date(Date.now() + OAUTH_STATE_TTL_MS);
  const codeVerifierEncrypted = encryptSecret(pkce.codeVerifier, stateAad(stateHash));
  await store.create({
    stateHash,
    platform: "youtube",
    sessionOwnerId: params.sessionOwnerId,
    existingSessionTokenHash: params.existingSessionTokenHash,
    browserNonceHash,
    codeVerifierEncrypted,
    redirectUri: params.redirectUri,
    expiresAt
  });
  const authorizationUrl = buildGoogleYouTubeAuthUrl({
    clientId: params.clientId,
    redirectUri: params.redirectUri,
    state,
    codeChallenge: pkce.codeChallenge
  });
  return {
    authorizationUrl,
    browserNonce,
    redirectUri: params.redirectUri,
    expiresAt
  };
}
async function consumeYouTubeOAuthState(params, store = mongoOAuthStateStore) {
  if (!isValidOpaqueOAuthStateFormat(params.receivedState)) {
    throw new YouTubeOAuthError("invalid_state", "Invalid or missing OAuth state parameter.");
  }
  if (!params.cookieNonce || !isValidOpaqueOAuthStateFormat(params.cookieNonce)) {
    throw new YouTubeOAuthError("nonce_mismatch", "Missing OAuth browser binding cookie.");
  }
  const stateHash = sha256Hex(params.receivedState);
  const consumed = await store.consumeAtomically(stateHash, /* @__PURE__ */ new Date());
  if (!consumed) {
    throw new YouTubeOAuthError(
      "state_replayed_or_expired",
      "OAuth authorization request has expired or was already used."
    );
  }
  const presentedNonceHash = sha256Hex(params.cookieNonce);
  if (!timingSafeEqualHex(consumed.browserNonceHash, presentedNonceHash)) {
    throw new YouTubeOAuthError(
      "nonce_mismatch",
      "OAuth browser verification failed. Please restart the connection."
    );
  }
  if (consumed.existingSessionTokenHash) {
    if (!params.currentSessionTokenHash || !timingSafeEqualHex(consumed.existingSessionTokenHash, params.currentSessionTokenHash)) {
      throw new YouTubeOAuthError(
        "session_mismatch",
        "OAuth session binding mismatch. Please restart from your active session."
      );
    }
  }
  const codeVerifier = decryptSecret(consumed.codeVerifierEncrypted, stateAad(consumed.stateHash));
  return {
    sessionOwnerId: consumed.sessionOwnerId,
    existingSessionTokenHash: consumed.existingSessionTokenHash || null,
    codeVerifier,
    redirectUri: consumed.redirectUri
  };
}
function parseValidatedGoogleTokenPayload(raw, fallbackScopes = []) {
  const parsed = googleTokenResponseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new YouTubeOAuthError(
      "token_exchange_failed",
      "Authorization server returned an unexpected token response."
    );
  }
  const rawScopes = parsed.data.scope ? parsed.data.scope.split(/\s+/).map((s) => s.trim()).filter(Boolean) : fallbackScopes;
  const grantedScopes = filterAllowedReadOnlyScopes("youtube", rawScopes);
  const hasChannelScope = grantedScopes.includes(ALLOWED_READONLY_SCOPES.youtube[0]);
  if (!hasChannelScope && rawScopes.length > 0) {
    throw new YouTubeOAuthError(
      "missing_required_scope",
      "Required read-only YouTube channel permission was not granted."
    );
  }
  const effectiveScopes = hasChannelScope ? grantedScopes : ALLOWED_READONLY_SCOPES.youtube.slice(0, 1);
  const analyticsPermissionGranted = effectiveScopes.includes(ALLOWED_READONLY_SCOPES.youtube[1]);
  const expiresInSeconds = parsed.data.expires_in ?? 3600;
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token,
    expiresAt: new Date(Date.now() + expiresInSeconds * 1e3),
    grantedScopes: effectiveScopes,
    analyticsPermissionGranted,
    tokenType: parsed.data.token_type || "Bearer"
  };
}
async function fetchWithTimeout(fetchFn, url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
async function exchangeGoogleAuthCode(params, fetchFn = fetch) {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: params.clientId,
    client_secret: params.clientSecret,
    code: params.code,
    redirect_uri: params.redirectUri,
    code_verifier: params.codeVerifier
  });
  let resp;
  try {
    resp = await fetchWithTimeout(
      fetchFn,
      GOOGLE_TOKEN_ENDPOINT,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: body.toString()
      },
      OUTBOUND_TIMEOUT_MS
    );
  } catch {
    throw new YouTubeOAuthError(
      "token_exchange_failed",
      "Unable to reach Google authorization server. Please try again."
    );
  }
  let data;
  try {
    data = await resp.json();
  } catch {
    throw new YouTubeOAuthError(
      "token_exchange_failed",
      "Invalid response received from Google authorization server."
    );
  }
  if (!resp.ok) {
    const errCode = typeof data.error === "string" ? data.error : `http_${resp.status}`;
    logSecurityEvent("warn", "oauth_callback_failed", {
      platform: "youtube",
      stage: "token_exchange",
      providerError: /^[a-z0-9_]{1,48}$/i.test(errCode) ? errCode : "provider_error",
      httpStatus: resp.status
    });
    throw new YouTubeOAuthError(
      "token_exchange_failed",
      "Authorization code exchange failed. Please restart the connection."
    );
  }
  return parseValidatedGoogleTokenPayload(data);
}
async function refreshGoogleAccessToken(params, fetchFn = fetch) {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: params.clientId,
    client_secret: params.clientSecret,
    refresh_token: params.refreshToken
  });
  let resp;
  try {
    resp = await fetchWithTimeout(
      fetchFn,
      GOOGLE_TOKEN_ENDPOINT,
      {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: body.toString()
      },
      OUTBOUND_TIMEOUT_MS
    );
  } catch {
    throw new YouTubeOAuthError(
      "token_refresh_failed",
      "Unable to refresh YouTube authorization right now."
    );
  }
  let data;
  try {
    data = await resp.json();
  } catch {
    throw new YouTubeOAuthError(
      "token_refresh_failed",
      "Invalid token refresh response received from Google."
    );
  }
  if (!resp.ok) {
    const providerError = typeof data.error === "string" ? data.error : `http_${resp.status}`;
    const isRevoked = providerError === "invalid_grant" || resp.status === 400 || resp.status === 401;
    throw new YouTubeOAuthError(
      isRevoked ? "token_revoked" : "token_refresh_failed",
      isRevoked ? "Your Google authorization is no longer valid. Please reconnect your YouTube channel." : "Unable to refresh YouTube authorization right now."
    );
  }
  return parseValidatedGoogleTokenPayload(data, params.existingScopes);
}
async function revokeGoogleToken(token, fetchFn = fetch) {
  if (!token) return false;
  try {
    const body = new URLSearchParams({ token });
    const resp = await fetchWithTimeout(
      fetchFn,
      GOOGLE_REVOKE_ENDPOINT,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString()
      },
      REVOKE_TIMEOUT_MS
    );
    return resp.ok;
  } catch {
    return false;
  }
}
var mongoTokenRefreshStore = {
  async getOwnedAccountWithTokens({ accountId, sessionOwnerId }) {
    const doc = await ConnectedAccountModel.findOne({
      _id: accountId,
      sessionOwnerId,
      platform: "youtube",
      status: "active"
    }).select(
      "+accessTokenEncrypted +refreshTokenEncrypted sessionOwnerId scopes status tokenExpiresAt analyticsPermissionGranted"
    ).lean();
    if (!doc) return null;
    return {
      id: String(doc._id),
      sessionOwnerId: doc.sessionOwnerId,
      scopes: doc.scopes || [],
      status: doc.status,
      tokenExpiresAt: doc.tokenExpiresAt || null,
      analyticsPermissionGranted: Boolean(doc.analyticsPermissionGranted),
      accessTokenEncrypted: doc.accessTokenEncrypted || null,
      refreshTokenEncrypted: doc.refreshTokenEncrypted || null
    };
  },
  async saveRefreshedTokens(params) {
    const setFields = {
      accessTokenEncrypted: params.accessTokenEncrypted,
      tokenExpiresAt: params.tokenExpiresAt,
      scopes: params.scopes,
      analyticsPermissionGranted: params.analyticsPermissionGranted,
      lastRefreshedAt: params.refreshedAt
    };
    if (params.refreshTokenEncrypted) {
      setFields.refreshTokenEncrypted = params.refreshTokenEncrypted;
    }
    await ConnectedAccountModel.updateOne(
      { _id: params.accountId, sessionOwnerId: params.sessionOwnerId, platform: "youtube" },
      { $set: setFields }
    );
  },
  async markAccountExpiredAndClearTokens({ accountId, sessionOwnerId }) {
    await ConnectedAccountModel.updateOne(
      { _id: accountId, sessionOwnerId, platform: "youtube" },
      {
        $set: { status: "expired" },
        $unset: { accessTokenEncrypted: 1, refreshTokenEncrypted: 1 }
      }
    );
  }
};
async function getValidYouTubeAccessToken(params, deps = {}) {
  const store = deps.store ?? mongoTokenRefreshStore;
  const fetchFn = deps.fetchFn ?? fetch;
  const env2 = getServerEnv();
  const clientId = params.clientId ?? env2.youtubeClientId;
  const clientSecret = params.clientSecret ?? env2.youtubeClientSecret;
  const account = await store.getOwnedAccountWithTokens({
    accountId: params.accountId,
    sessionOwnerId: params.sessionOwnerId
  });
  if (!account || account.status !== "active" || account.sessionOwnerId !== params.sessionOwnerId) {
    throw new YouTubeOAuthError("account_not_found", "Connected YouTube account not found.");
  }
  const aad = accountTokenAad(account.sessionOwnerId);
  if (account.accessTokenEncrypted && !isTokenExpired(account.tokenExpiresAt)) {
    const accessToken = decryptSecret(account.accessTokenEncrypted, aad);
    return {
      accessToken,
      scopes: account.scopes,
      analyticsPermissionGranted: account.analyticsPermissionGranted
    };
  }
  if (!account.refreshTokenEncrypted) {
    await store.markAccountExpiredAndClearTokens({
      accountId: account.id,
      sessionOwnerId: account.sessionOwnerId
    });
    logSecurityEvent("warn", "oauth_token_refresh_failed", {
      platform: "youtube",
      reason: "missing_refresh_token"
    });
    throw new YouTubeOAuthError(
      "token_revoked",
      "Your YouTube authorization expired. Please reconnect your channel."
    );
  }
  if (!clientId || !clientSecret) {
    throw new YouTubeOAuthError(
      "not_configured",
      "Google OAuth credentials are not configured on this server."
    );
  }
  const refreshToken = decryptSecret(account.refreshTokenEncrypted, aad);
  try {
    const refreshed = await refreshGoogleAccessToken(
      {
        refreshToken,
        clientId,
        clientSecret,
        existingScopes: account.scopes
      },
      fetchFn
    );
    const newAccessEnc = encryptSecret(refreshed.accessToken, aad);
    const nextRefreshEnc = refreshed.refreshToken ? encryptSecret(refreshed.refreshToken, aad) : reencryptSecret(account.refreshTokenEncrypted, aad).rotated ? reencryptSecret(account.refreshTokenEncrypted, aad).payload : void 0;
    await store.saveRefreshedTokens({
      accountId: account.id,
      sessionOwnerId: account.sessionOwnerId,
      accessTokenEncrypted: newAccessEnc,
      refreshTokenEncrypted: nextRefreshEnc,
      tokenExpiresAt: refreshed.expiresAt,
      scopes: refreshed.grantedScopes,
      analyticsPermissionGranted: refreshed.analyticsPermissionGranted,
      refreshedAt: /* @__PURE__ */ new Date()
    });
    logSecurityEvent("info", "oauth_token_refreshed", { platform: "youtube" });
    return {
      accessToken: refreshed.accessToken,
      scopes: refreshed.grantedScopes,
      analyticsPermissionGranted: refreshed.analyticsPermissionGranted
    };
  } catch (err) {
    if (err instanceof YouTubeOAuthError && err.code === "token_revoked") {
      await store.markAccountExpiredAndClearTokens({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId
      });
    }
    logSecurityEvent("warn", "oauth_token_refresh_failed", {
      platform: "youtube",
      reason: err instanceof YouTubeOAuthError ? err.code : "refresh_error"
    });
    throw err;
  }
}

// src/server/routes/privateApi.ts
var privateApiRouter = Router();
var privateApiLimiter = createRateLimiter({
  name: "private_api",
  windowMs: 6e4,
  max: 30,
  failClosed: true
});
var privateAuthLimiter = createRateLimiter({
  name: "private_auth_sensitive",
  windowMs: 6e4,
  max: 10,
  failClosed: true
});
var privateDestructiveLimiter = createRateLimiter({
  name: "private_destructive_ops",
  windowMs: 6e4,
  max: 10,
  failClosed: true
});
var platformParamSchema = z3.enum(["youtube", "instagram"]);
var PLATFORM_OAUTH_SPECS = {
  youtube: {
    providerName: "Google OAuth for YouTube",
    accountRequirement: "Any YouTube channel linked to a Google account.",
    authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    callbackPath: OAUTH_CALLBACK_PATHS.youtube,
    scopes: [
      {
        scope: ALLOWED_READONLY_SCOPES.youtube[0],
        label: "Read basic channel details and public video list (read-only).",
        readOnly: true
      },
      {
        scope: ALLOWED_READONLY_SCOPES.youtube[1],
        label: "Read watch time, retention, and subscriber gains/losses where available (read-only).",
        readOnly: true
      }
    ]
  },
  instagram: {
    providerName: "Meta OAuth for Instagram Professional Accounts",
    accountRequirement: "Eligible Instagram Creator or Business account linked to a Meta app.",
    authorizationEndpoint: "https://www.facebook.com/v20.0/dialog/oauth",
    callbackPath: OAUTH_CALLBACK_PATHS.instagram,
    scopes: [
      {
        scope: ALLOWED_READONLY_SCOPES.instagram[0],
        label: "Read basic professional profile information and media metadata (read-only).",
        readOnly: true
      },
      {
        scope: ALLOWED_READONLY_SCOPES.instagram[1],
        label: "Read reach, saves, shares, and account insights where permitted (read-only).",
        readOnly: true
      }
    ]
  }
};
privateApiRouter.use(requireCsrfHeaderForCookieAuth);
async function requireAuthorizedPlatformAccount(req, res, next) {
  const platformCheck = platformParamSchema.safeParse(req.params.platform);
  if (!platformCheck.success) {
    res.status(400).json({ ok: false, error: "Unsupported platform." });
    return;
  }
  const session = req.privateSession;
  if (!session) {
    res.status(401).json({
      ok: false,
      error: "Valid private OAuth session is required.",
      accessMode: "connected"
    });
    return;
  }
  const requestedAccountId = typeof req.params.accountId === "string" ? req.params.accountId.trim() : void 0;
  if (requestedAccountId && !mongoose4.Types.ObjectId.isValid(requestedAccountId)) {
    res.status(400).json({ ok: false, error: "Invalid connected account identifier." });
    return;
  }
  try {
    const authResult = await authorizeAccountAccess(
      session,
      platformCheck.data,
      requestedAccountId,
      mongoPrivateSessionStore
    );
    if (!authResult.ok) {
      const isCrossAccount = authResult.reason === "cross_account_denied" || authResult.reason === "platform_not_authorized";
      await AuditLogModel.create({
        action: isCrossAccount ? "cross_account_access_denied" : "private_access_denied",
        platform: platformCheck.data,
        outcome: "denied",
        metadata: { reason: authResult.reason }
      }).catch(() => void 0);
      logSecurityEvent(
        "warn",
        isCrossAccount ? "cross_account_access_denied" : "unauthorized_private_access",
        { platform: platformCheck.data, reason: authResult.reason },
        clientLogKey(req)
      );
      res.status(authResult.status).json({
        ok: false,
        error: isCrossAccount ? "You are not authorized to access this connected account resource." : authResult.reason === "token_expired" ? "Your OAuth authorization has expired. Reconnect your account for Connected Analytics." : "No active OAuth authorization found for this platform.",
        accessMode: "connected"
      });
      return;
    }
    req.authorizedAccount = authResult.account;
    next();
  } catch (err) {
    logSecurityEvent("error", "api_error", {
      path: req.originalUrl.split("?")[0],
      errorName: err instanceof Error ? err.name : "UnknownError"
    });
    res.status(500).json({ ok: false, error: "Unable to verify authorization status." });
  }
}
function requireOwnedPlatformAccount(fixedPlatform) {
  return async (req, res, next) => {
    const platformCheck = fixedPlatform ? { success: true, data: fixedPlatform } : platformParamSchema.safeParse(req.params.platform);
    if (!platformCheck.success) {
      res.status(400).json({ ok: false, error: "Unsupported platform." });
      return;
    }
    const platform = platformCheck.data;
    const session = req.privateSession;
    if (!session) {
      res.status(401).json({
        ok: false,
        error: "Valid private OAuth session is required.",
        accessMode: "connected"
      });
      return;
    }
    const requestedAccountId = typeof req.params.accountId === "string" ? req.params.accountId.trim() : void 0;
    if (requestedAccountId && !mongoose4.Types.ObjectId.isValid(requestedAccountId)) {
      res.status(400).json({ ok: false, error: "Invalid connected account identifier." });
      return;
    }
    const deny = async (status, reason) => {
      const isCrossAccount = reason === "cross_account_denied" || reason === "platform_not_authorized";
      await AuditLogModel.create({
        action: isCrossAccount ? "cross_account_access_denied" : "private_access_denied",
        platform,
        outcome: "denied",
        metadata: { reason }
      }).catch(() => void 0);
      logSecurityEvent(
        "warn",
        isCrossAccount ? "cross_account_access_denied" : "unauthorized_private_access",
        { platform, reason },
        clientLogKey(req)
      );
      res.status(status).json({
        ok: false,
        error: isCrossAccount ? "You are not authorized to access this connected account resource." : "No active OAuth authorization found for this platform.",
        accessMode: "connected"
      });
    };
    if (!session.platforms.includes(platform)) {
      await deny(403, "platform_not_authorized");
      return;
    }
    if (requestedAccountId && !session.connectedAccountIds.includes(requestedAccountId)) {
      await deny(403, "cross_account_denied");
      return;
    }
    try {
      const account = await mongoPrivateSessionStore.findActiveAccountForOwner({
        sessionOwnerId: session.sessionOwnerId,
        platform,
        accountId: requestedAccountId
      });
      if (!account) {
        await deny(
          requestedAccountId ? 403 : 401,
          requestedAccountId ? "cross_account_denied" : "no_active_grant"
        );
        return;
      }
      if (account.sessionOwnerId !== session.sessionOwnerId || !session.connectedAccountIds.includes(account.id)) {
        await deny(403, "cross_account_denied");
        return;
      }
      req.authorizedAccount = account;
      next();
    } catch (err) {
      logSecurityEvent("error", "api_error", {
        path: req.originalUrl.split("?")[0],
        errorName: err instanceof Error ? err.name : "UnknownError"
      });
      res.status(500).json({ ok: false, error: "Unable to verify authorization status." });
    }
  };
}
function handleYouTubeEndpointError(res, err, pathLabel) {
  if (err instanceof YouTubeOAuthError) {
    const status = err.code === "token_revoked" || err.code === "account_not_found" ? 401 : err.code === "not_configured" ? 501 : 502;
    res.status(status).json({
      ok: false,
      accessMode: "connected",
      errorCode: err.code,
      error: err.message
    });
    return;
  }
  if (err instanceof YouTubeApiError) {
    res.status(err.httpStatus).json({
      ok: false,
      accessMode: "connected",
      errorCode: err.code,
      error: err.message
    });
    return;
  }
  logSecurityEvent("error", "api_error", {
    path: pathLabel,
    errorName: err instanceof Error ? err.name : "UnknownError"
  });
  res.status(500).json({
    ok: false,
    accessMode: "connected",
    error: "Unable to retrieve YouTube analytics right now."
  });
}
privateApiRouter.all("/oauth/status", allowMethods(["GET"]), privateApiLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const env2 = getServerEnv();
  const encryptionConfigured = isPersistentTokenEncryptionConfigured();
  let authenticated = false;
  let activeConnections = [];
  try {
    const rawSessionToken = readPrivateSessionTokenFromCookies(req);
    const db = await connectMongoDB();
    if (db && rawSessionToken) {
      const verification = await verifyPrivateSessionToken(
        rawSessionToken,
        mongoPrivateSessionStore
      );
      if (verification.ok) {
        authenticated = true;
        const docs = await ConnectedAccountModel.find({
          _id: mongoose4.trusted({ $in: verification.session.connectedAccountIds }),
          sessionOwnerId: verification.session.sessionOwnerId,
          status: "active"
        }).select({
          platform: 1,
          accountLabel: 1,
          scopes: 1,
          status: 1,
          analyticsPermissionGranted: 1,
          lastRefreshedAt: 1,
          lastSyncedAt: 1
        }).lean();
        activeConnections = docs.map((d) => ({
          platform: d.platform,
          accountLabel: d.accountLabel,
          scopes: d.scopes,
          status: d.status,
          analyticsPermissionGranted: Boolean(d.analyticsPermissionGranted),
          lastRefreshedAt: d.lastRefreshedAt ? d.lastRefreshedAt.toISOString() : null,
          lastSyncedAt: d.lastSyncedAt ? d.lastSyncedAt.toISOString() : null
        }));
      }
    }
  } catch (err) {
    logSecurityEvent("error", "api_error", {
      path: "/api/private/oauth/status",
      errorName: err instanceof Error ? err.name : "UnknownError"
    });
  }
  const youtubeConfigured = Boolean(env2.youtubeClientId && env2.youtubeClientSecret);
  const instagramConfigured = Boolean(env2.instagramAppId && env2.instagramAppSecret);
  const appUrlConfigured = Boolean(env2.appUrl);
  res.json({
    ok: true,
    optional: true,
    authenticated,
    tokenEncryptionConfigured: encryptionConfigured,
    platforms: {
      youtube: {
        ...PLATFORM_OAUTH_SPECS.youtube,
        configured: youtubeConfigured && encryptionConfigured && appUrlConfigured,
        credentialsPresent: youtubeConfigured,
        connected: activeConnections.some((c) => c.platform === "youtube"),
        activeConnection: activeConnections.find((c) => c.platform === "youtube") || null
      },
      instagram: {
        ...PLATFORM_OAUTH_SPECS.instagram,
        configured: instagramConfigured && encryptionConfigured,
        credentialsPresent: instagramConfigured,
        connected: activeConnections.some((c) => c.platform === "instagram"),
        activeConnection: activeConnections.find((c) => c.platform === "instagram") || null
      }
    }
  });
});
privateApiRouter.all("/oauth/:platform/authorize", allowMethods(["POST"]), privateAuthLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const platformCheck = platformParamSchema.safeParse(req.params.platform);
  if (!platformCheck.success) {
    res.status(400).json({ ok: false, error: "Unsupported OAuth platform." });
    return;
  }
  const platform = platformCheck.data;
  const spec = PLATFORM_OAUTH_SPECS[platform];
  const env2 = getServerEnv();
  const credentialsPresent = platform === "youtube" ? Boolean(env2.youtubeClientId && env2.youtubeClientSecret) : Boolean(env2.instagramAppId && env2.instagramAppSecret);
  const encryptionReady = isPersistentTokenEncryptionConfigured();
  const appUrlReady = Boolean(env2.appUrl);
  logSecurityEvent("info", "oauth_connect_requested", {
    platform,
    configured: credentialsPresent && encryptionReady && appUrlReady
  });
  if (!credentialsPresent || !encryptionReady) {
    res.status(501).json({
      ok: false,
      configured: false,
      platform,
      error: `${spec.providerName} is not configured on this server yet. You can continue using Public Analytics without connecting an account.`,
      callbackPath: spec.callbackPath,
      scopes: spec.scopes
    });
    return;
  }
  if (platform === "instagram") {
    res.status(501).json({
      ok: false,
      configured: true,
      platform,
      error: "Optional Instagram OAuth callback exchange is not yet activated on this deployment. No authorization session was started.",
      callbackPath: spec.callbackPath,
      scopes: spec.scopes
    });
    return;
  }
  if (!appUrlReady) {
    res.status(501).json({
      ok: false,
      configured: false,
      platform,
      error: "APP_URL must be configured on the server before starting Google OAuth.",
      callbackPath: spec.callbackPath,
      scopes: spec.scopes
    });
    return;
  }
  try {
    const db = await connectMongoDB();
    if (!db) {
      res.status(501).json({
        ok: false,
        configured: false,
        platform,
        error: "Database persistence is currently unavailable. Please try again shortly.",
        callbackPath: spec.callbackPath,
        scopes: spec.scopes
      });
      return;
    }
    const redirectUri = resolveYouTubeRedirectUri();
    let sessionOwnerId = generateSessionOwnerId();
    let existingSessionTokenHash;
    const rawExistingToken = readPrivateSessionTokenFromCookies(req);
    if (rawExistingToken && isValidPrivateSessionTokenFormat(rawExistingToken)) {
      const existing = await verifyPrivateSessionToken(rawExistingToken, mongoPrivateSessionStore);
      if (existing.ok) {
        sessionOwnerId = existing.session.sessionOwnerId;
        existingSessionTokenHash = existing.session.tokenHash;
      }
    }
    const auth = await createYouTubeAuthorizationRequest({
      clientId: env2.youtubeClientId,
      redirectUri,
      sessionOwnerId,
      existingSessionTokenHash
    });
    const secureCookie = env2.isProduction || req.secure;
    res.append(
      "Set-Cookie",
      formatOAuthNonceCookieHeader(auth.browserNonce, {
        secure: secureCookie,
        maxAgeSeconds: OAUTH_STATE_TTL_SECONDS
      })
    );
    res.json({
      ok: true,
      platform: "youtube",
      authorizationUrl: auth.authorizationUrl,
      redirectUri: auth.redirectUri,
      scopes: spec.scopes,
      expiresAt: auth.expiresAt.toISOString()
    });
  } catch (err) {
    handleYouTubeEndpointError(res, err, "/api/private/oauth/youtube/authorize");
  }
});
privateApiRouter.all(
  "/oauth/:platform/disconnect",
  allowMethods(["POST"]),
  privateDestructiveLimiter,
  requirePrivateSession,
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const platformCheck = platformParamSchema.safeParse(req.params.platform);
    if (!platformCheck.success) {
      res.status(400).json({ ok: false, error: "Unsupported OAuth platform." });
      return;
    }
    const platform = platformCheck.data;
    const session = req.privateSession;
    try {
      let providerRevoked = false;
      if (platform === "youtube") {
        const ownedDocs = await ConnectedAccountModel.find({
          _id: mongoose4.trusted({ $in: session.connectedAccountIds }),
          sessionOwnerId: session.sessionOwnerId,
          platform: "youtube",
          status: "active"
        }).select("+accessTokenEncrypted +refreshTokenEncrypted sessionOwnerId").lean();
        const revokeTasks = ownedDocs.map(async (doc) => {
          const aad = accountTokenAad(doc.sessionOwnerId);
          let tokenToRevoke = null;
          try {
            if (doc.refreshTokenEncrypted) {
              tokenToRevoke = decryptSecret(doc.refreshTokenEncrypted, aad);
            } else if (doc.accessTokenEncrypted) {
              tokenToRevoke = decryptSecret(doc.accessTokenEncrypted, aad);
            }
          } catch {
            return false;
          }
          if (!tokenToRevoke) return false;
          const revoked = await revokeGoogleToken(tokenToRevoke);
          if (!revoked && doc.refreshTokenEncrypted && doc.accessTokenEncrypted) {
            try {
              const accessToken = decryptSecret(doc.accessTokenEncrypted, aad);
              return await revokeGoogleToken(accessToken);
            } catch {
              return false;
            }
          }
          return revoked;
        });
        const settled = await Promise.allSettled(revokeTasks);
        providerRevoked = settled.some(
          (entry) => entry.status === "fulfilled" && entry.value === true
        );
      }
      const result = await ConnectedAccountModel.updateMany(
        {
          _id: mongoose4.trusted({ $in: session.connectedAccountIds }),
          sessionOwnerId: session.sessionOwnerId,
          platform,
          status: "active"
        },
        {
          $set: { status: "revoked", revokedAt: /* @__PURE__ */ new Date() },
          $unset: { accessTokenEncrypted: 1, refreshTokenEncrypted: 1 }
        }
      );
      const remainingActive = await ConnectedAccountModel.countDocuments({
        _id: mongoose4.trusted({ $in: session.connectedAccountIds }),
        sessionOwnerId: session.sessionOwnerId,
        status: "active"
      });
      if (remainingActive === 0) {
        await mongoPrivateSessionStore.revokeSessionByTokenHash(session.tokenHash, /* @__PURE__ */ new Date());
        clearPrivateSessionCookie(res, req);
      }
      await AuditLogModel.create({
        action: "oauth_revoked",
        platform,
        outcome: "success",
        metadata: { revokedCount: result.modifiedCount, providerRevoked }
      }).catch(() => void 0);
      logSecurityEvent("info", "oauth_revoked", {
        platform,
        revokedCount: result.modifiedCount,
        providerRevoked,
        sessionEnded: remainingActive === 0
      });
      res.json({
        ok: true,
        platform,
        status: "revoked",
        revokedCount: result.modifiedCount,
        providerRevoked,
        note: providerRevoked ? "Authorization revoked with the provider, encrypted tokens cleared, and local session ended." : "Local access revoked and encrypted tokens cleared. To remove the grant completely on the provider side, also revoke CreatorPulse in your Google or Meta account security settings."
      });
    } catch (err) {
      logSecurityEvent("error", "api_error", {
        path: "/api/private/oauth/disconnect",
        errorName: err instanceof Error ? err.name : "UnknownError"
      });
      res.status(500).json({
        ok: false,
        error: "Unable to revoke OAuth connection right now."
      });
    }
  }
);
privateApiRouter.all("/session/logout", allowMethods(["POST"]), privateAuthLimiter, async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const rawToken = readPrivateSessionTokenFromCookies(req);
  try {
    if (rawToken) {
      const db = await connectMongoDB();
      if (db && rawToken.startsWith("cps_")) {
        const tokenHash = hashPrivateSessionToken(rawToken);
        const revoked = await mongoPrivateSessionStore.revokeSessionByTokenHash(
          tokenHash,
          /* @__PURE__ */ new Date()
        );
        if (revoked) {
          await AuditLogModel.create({
            action: "private_session_revoked",
            outcome: "success"
          }).catch(() => void 0);
          logSecurityEvent("info", "private_session_revoked", { reason: "user_logout" });
        }
      }
    }
  } catch (err) {
    logSecurityEvent("error", "api_error", {
      path: "/api/private/session/logout",
      errorName: err instanceof Error ? err.name : "UnknownError"
    });
  } finally {
    clearPrivateSessionCookie(res, req);
  }
  res.json({ ok: true, status: "logged_out" });
});
privateApiRouter.all(
  "/analytics/youtube/channel",
  allowMethods(["GET"]),
  privateApiLimiter,
  requirePrivateSession,
  requireOwnedPlatformAccount("youtube"),
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const account = req.authorizedAccount;
    try {
      const tokenResult = await getValidYouTubeAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId
      });
      const channel = await fetchAuthenticatedYouTubeChannel(tokenResult.accessToken);
      await ConnectedAccountModel.updateOne(
        { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: "youtube" },
        {
          $set: {
            accountLabel: channel.title.slice(0, 160),
            lastSyncedAt: /* @__PURE__ */ new Date()
          }
        }
      ).catch(() => void 0);
      res.json({
        ok: true,
        accessMode: "connected",
        platform: "youtube",
        accountId: account.id,
        analyticsPermissionGranted: tokenResult.analyticsPermissionGranted,
        channel
      });
    } catch (err) {
      handleYouTubeEndpointError(res, err, "/api/private/analytics/youtube/channel");
    }
  }
);
privateApiRouter.all(
  "/analytics/youtube/daily",
  allowMethods(["GET"]),
  privateApiLimiter,
  requirePrivateSession,
  requireOwnedPlatformAccount("youtube"),
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const account = req.authorizedAccount;
    try {
      const range = validateAnalyticsDateRange(req.query.startDate, req.query.endDate);
      const tokenResult = await getValidYouTubeAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId
      });
      if (!tokenResult.analyticsPermissionGranted) {
        res.status(403).json({
          ok: false,
          accessMode: "connected",
          errorCode: "missing_permission",
          error: "YouTube Analytics read permission was not granted. Reconnect your channel and allow analytics access."
        });
        return;
      }
      const report = await fetchYouTubeChannelAnalytics(tokenResult.accessToken, range);
      await Promise.allSettled([
        ConnectedAccountModel.updateOne(
          { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: "youtube" },
          { $set: { lastSyncedAt: /* @__PURE__ */ new Date() } }
        ),
        AuditLogModel.create({
          action: "youtube_analytics_fetched",
          platform: "youtube",
          outcome: "success",
          metadata: { rowCount: report.rows.length }
        })
      ]);
      res.json({
        ok: true,
        accessMode: "connected",
        platform: "youtube",
        accountId: account.id,
        ...report
      });
    } catch (err) {
      handleYouTubeEndpointError(res, err, "/api/private/analytics/youtube/daily");
    }
  }
);
privateApiRouter.all(
  "/analytics/:platform",
  allowMethods(["GET"]),
  privateApiLimiter,
  requirePrivateSession,
  (req, res, next) => {
    if (req.params.platform === "youtube") {
      void requireOwnedPlatformAccount("youtube")(req, res, next);
      return;
    }
    void requireAuthorizedPlatformAccount(req, res, next);
  },
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const account = req.authorizedAccount;
    if (account.platform === "youtube") {
      try {
        const tokenResult = await getValidYouTubeAccessToken({
          accountId: account.id,
          sessionOwnerId: account.sessionOwnerId
        });
        const channel = await fetchAuthenticatedYouTubeChannel(tokenResult.accessToken);
        await ConnectedAccountModel.updateOne(
          { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: "youtube" },
          { $set: { accountLabel: channel.title.slice(0, 160), lastSyncedAt: /* @__PURE__ */ new Date() } }
        ).catch(() => void 0);
        res.json({
          ok: true,
          accessMode: "connected",
          platform: "youtube",
          accountId: account.id,
          accountLabel: channel.title,
          analyticsPermissionGranted: tokenResult.analyticsPermissionGranted,
          metricsAvailable: true,
          channel
        });
      } catch (err) {
        handleYouTubeEndpointError(res, err, "/api/private/analytics/youtube");
      }
      return;
    }
    res.json({
      ok: true,
      accessMode: "connected",
      platform: account.platform,
      accountLabel: account.accountLabel,
      metricsAvailable: false,
      note: "Private session verified, but live Instagram insights syncing is not yet activated."
    });
  }
);
privateApiRouter.all(
  "/analytics/:platform/accounts/:accountId",
  allowMethods(["GET"]),
  privateApiLimiter,
  requirePrivateSession,
  (req, res, next) => {
    if (req.params.platform === "youtube") {
      void requireOwnedPlatformAccount("youtube")(req, res, next);
      return;
    }
    void requireAuthorizedPlatformAccount(req, res, next);
  },
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const account = req.authorizedAccount;
    if (account.platform === "youtube") {
      try {
        const tokenResult = await getValidYouTubeAccessToken({
          accountId: account.id,
          sessionOwnerId: account.sessionOwnerId
        });
        const channel = await fetchAuthenticatedYouTubeChannel(tokenResult.accessToken);
        await ConnectedAccountModel.updateOne(
          { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: "youtube" },
          { $set: { accountLabel: channel.title.slice(0, 160), lastSyncedAt: /* @__PURE__ */ new Date() } }
        ).catch(() => void 0);
        res.json({
          ok: true,
          accessMode: "connected",
          platform: "youtube",
          accountId: account.id,
          accountLabel: channel.title,
          analyticsPermissionGranted: tokenResult.analyticsPermissionGranted,
          metricsAvailable: true,
          channel
        });
      } catch (err) {
        handleYouTubeEndpointError(res, err, "/api/private/analytics/youtube/accounts");
      }
      return;
    }
    res.json({
      ok: true,
      accessMode: "connected",
      platform: account.platform,
      accountId: account.id,
      accountLabel: account.accountLabel,
      metricsAvailable: false,
      note: "Private session and account ownership verified, but live Instagram insights syncing is not yet activated."
    });
  }
);

// src/server/routes/publicApi.ts
import { Router as Router2 } from "express";
import mongoose6 from "mongoose";
import { z as z4 } from "zod";

// src/shared/channelInput.ts
var YOUTUBE_HOSTS = /* @__PURE__ */ new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "youtu.be"
]);
var INSTAGRAM_HOSTS = /* @__PURE__ */ new Set([
  "instagram.com",
  "www.instagram.com"
]);
var YOUTUBE_HANDLE_RE = /^[a-zA-Z0-9._-]{3,30}$/;
var YOUTUBE_CHANNEL_ID_RE = /^UC[a-zA-Z0-9_-]{22}$/;
var INSTAGRAM_USERNAME_RE = /^[a-zA-Z0-9._]{1,30}$/;
var RESERVED_IG_SEGMENTS = /* @__PURE__ */ new Set([
  "p",
  "reel",
  "reels",
  "stories",
  "explore",
  "accounts",
  "direct",
  "about",
  "developer"
]);
var RESERVED_YT_SEGMENTS = /* @__PURE__ */ new Set([
  "watch",
  "shorts",
  "feed",
  "results",
  "playlist",
  "live",
  "account",
  "studio"
]);
function parseYouTubeInput(raw) {
  const value = raw.trim();
  if (!value) {
    return { ok: false, error: "Enter a YouTube channel URL, @handle, or channel ID." };
  }
  if (value.length > 240) {
    return { ok: false, error: "YouTube input is too long." };
  }
  if (!value.includes("/") && !value.includes(":")) {
    const stripped = value.startsWith("@") ? value.slice(1) : value;
    if (YOUTUBE_CHANNEL_ID_RE.test(stripped)) {
      return {
        ok: true,
        platform: "youtube",
        normalizedHandle: stripped,
        canonicalUrl: `https://www.youtube.com/channel/${stripped}`,
        displayLabel: stripped,
        inputType: "channel_id"
      };
    }
    if (YOUTUBE_HANDLE_RE.test(stripped)) {
      return {
        ok: true,
        platform: "youtube",
        normalizedHandle: `@${stripped.toLowerCase()}`,
        canonicalUrl: `https://www.youtube.com/@${stripped}`,
        displayLabel: `@${stripped}`,
        inputType: "handle"
      };
    }
    return {
      ok: false,
      error: "Enter a valid YouTube @handle (3-30 letters, numbers, ., _, or -) or channel URL."
    };
  }
  let parsed;
  try {
    const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: "Enter a valid YouTube channel URL or @handle." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Only http and https YouTube URLs are allowed." };
  }
  const host = parsed.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) {
    return { ok: false, error: "URL must belong to youtube.com." };
  }
  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length === 0) {
    return { ok: false, error: "Include a channel @handle or /channel/ID path in the URL." };
  }
  const first = segments[0];
  if (RESERVED_YT_SEGMENTS.has(first.toLowerCase())) {
    return { ok: false, error: "Use a YouTube channel URL (e.g. youtube.com/@handle), not a video link." };
  }
  if (first.startsWith("@")) {
    const handle = first.slice(1);
    if (!YOUTUBE_HANDLE_RE.test(handle)) {
      return { ok: false, error: "The YouTube @handle in that URL is invalid." };
    }
    return {
      ok: true,
      platform: "youtube",
      normalizedHandle: `@${handle.toLowerCase()}`,
      canonicalUrl: `https://www.youtube.com/@${handle}`,
      displayLabel: `@${handle}`,
      inputType: "url"
    };
  }
  if (first === "channel" && segments[1] && YOUTUBE_CHANNEL_ID_RE.test(segments[1])) {
    return {
      ok: true,
      platform: "youtube",
      normalizedHandle: segments[1],
      canonicalUrl: `https://www.youtube.com/channel/${segments[1]}`,
      displayLabel: segments[1],
      inputType: "channel_id"
    };
  }
  if ((first === "c" || first === "user") && segments[1] && YOUTUBE_HANDLE_RE.test(segments[1])) {
    const name = segments[1];
    return {
      ok: true,
      platform: "youtube",
      normalizedHandle: `${first}/${name.toLowerCase()}`,
      canonicalUrl: `https://www.youtube.com/${first}/${name}`,
      displayLabel: name,
      inputType: "url"
    };
  }
  return {
    ok: false,
    error: "Use a YouTube channel URL like youtube.com/@handle or youtube.com/channel/UC..."
  };
}
function parseInstagramInput(raw) {
  const value = raw.trim();
  if (!value) {
    return { ok: false, error: "Enter an Instagram username or profile URL." };
  }
  if (value.length > 240) {
    return { ok: false, error: "Instagram input is too long." };
  }
  if (!value.includes("/") && !value.includes(":")) {
    const username = value.startsWith("@") ? value.slice(1) : value;
    if (!INSTAGRAM_USERNAME_RE.test(username) || username.startsWith(".") || username.endsWith(".") || username.includes("..") || RESERVED_IG_SEGMENTS.has(username.toLowerCase())) {
      return {
        ok: false,
        error: "Enter a valid Instagram username (1-30 letters, numbers, underscores, or dots)."
      };
    }
    return {
      ok: true,
      platform: "instagram",
      normalizedHandle: `@${username.toLowerCase()}`,
      canonicalUrl: `https://www.instagram.com/${username.toLowerCase()}/`,
      displayLabel: `@${username.toLowerCase()}`,
      inputType: "handle"
    };
  }
  let parsed;
  try {
    const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: "Enter a valid Instagram profile URL or username." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Only http and https Instagram URLs are allowed." };
  }
  if (!INSTAGRAM_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { ok: false, error: "URL must belong to instagram.com." };
  }
  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length === 0) {
    return { ok: false, error: "Include an Instagram username in the URL." };
  }
  const first = segments[0].replace(/^@/, "");
  if (RESERVED_IG_SEGMENTS.has(first.toLowerCase()) || !INSTAGRAM_USERNAME_RE.test(first) || first.startsWith(".") || first.endsWith(".") || first.includes("..")) {
    return { ok: false, error: "Use an Instagram profile URL (e.g. instagram.com/username)." };
  }
  return {
    ok: true,
    platform: "instagram",
    normalizedHandle: `@${first.toLowerCase()}`,
    canonicalUrl: `https://www.instagram.com/${first.toLowerCase()}/`,
    displayLabel: `@${first.toLowerCase()}`,
    inputType: "url"
  };
}
function parseChannelInput(platform, raw) {
  return platform === "youtube" ? parseYouTubeInput(raw) : parseInstagramInput(raw);
}
function isValidTrackingIdFormat(value) {
  return typeof value === "string" && /^cp_[A-Za-z0-9_-]{32,96}$/.test(value);
}

// src/server/db/transactions.ts
import mongoose5 from "mongoose";
var defaultMongooseDeps = {
  startSession: async () => mongoose5.startSession(),
  async deleteChannel(channelId, ownerHash, session) {
    const removed = await TrackedChannelModel.findOneAndDelete(
      { _id: channelId, trackingOwnerHash: ownerHash },
      { session }
    ).lean();
    if (!removed) return null;
    return { id: String(removed._id), platform: removed.platform };
  },
  async deleteChannelSnapshots(trackedChannelId, session) {
    await ChannelSnapshotModel.deleteMany({ trackedChannelId }, { session });
  },
  async deleteContentSnapshots(trackedChannelId, session) {
    await ContentSnapshotModel.deleteMany({ trackedChannelId }, { session });
  },
  async deleteContentItems(trackedChannelId, session) {
    await ContentItemModel.deleteMany({ trackedChannelId }, { session });
  },
  async deleteSyncJobs(trackedChannelId, session) {
    await SyncJobModel.deleteMany({ trackedChannelId }, { session });
  },
  async writeAuditLog(entry, session) {
    await AuditLogModel.create(
      [
        {
          trackingOwnerHash: entry.trackingOwnerHash,
          action: "channel_track_removed",
          platform: entry.platform,
          outcome: "success"
        }
      ],
      { session }
    );
  }
};
async function deleteTrackedChannelAtomically(params, deps = defaultMongooseDeps) {
  const session = await deps.startSession();
  let outcome = { deleted: false };
  try {
    await session.withTransaction(async () => {
      const removed = await deps.deleteChannel(params.channelId, params.ownerHash, session);
      if (!removed) {
        outcome = { deleted: false };
        return;
      }
      await Promise.all([
        deps.deleteChannelSnapshots(removed.id, session),
        deps.deleteContentSnapshots(removed.id, session),
        deps.deleteContentItems(removed.id, session),
        deps.deleteSyncJobs(removed.id, session)
      ]);
      await deps.writeAuditLog(
        { trackingOwnerHash: params.ownerHash, platform: removed.platform },
        session
      );
      outcome = { deleted: true, platform: removed.platform };
    });
    return outcome;
  } catch (err) {
    logSecurityEvent("error", "transaction_rollback", {
      operation: "delete_tracked_channel",
      errorName: err instanceof Error ? err.name : "TransactionError"
    });
    throw err;
  } finally {
    await session.endSession().catch(() => void 0);
  }
}

// src/server/routes/publicApi.ts
var publicApiRouter = Router2();
var MAX_TRACKED_CHANNELS_PER_OWNER = 25;
var GUEST_RETENTION_MS = 180 * 24 * 60 * 60 * 1e3;
var publicReadLimiter = createRateLimiter({
  name: "public_read",
  windowMs: 6e4,
  max: 60,
  failClosed: false
});
var publicWriteLimiter = createRateLimiter({
  name: "public_write",
  windowMs: 6e4,
  max: 15,
  failClosed: true
});
var destructiveOpLimiter = createRateLimiter({
  name: "destructive_ops",
  windowMs: 6e4,
  max: 10,
  failClosed: true
});
var sessionCreateLimiter = createRateLimiter({
  name: "public_session_create",
  windowMs: 6e4,
  max: 10,
  failClosed: true
});
var trackChannelSchema = z4.strictObject({
  platform: z4.enum(["youtube", "instagram"]),
  input: z4.string().trim().min(1, "Enter a channel URL, handle, or username.").max(240)
});
function readTrackingIdFromHeader(req) {
  const headerVal = req.headers["x-tracking-id"];
  if (typeof headerVal !== "string") return null;
  const trimmed = headerVal.trim();
  return isValidTrackingIdFormat(trimmed) ? trimmed : null;
}
publicApiRouter.all("/tracking/session", allowMethods(["POST"]), sessionCreateLimiter, (_req, res) => {
  const trackingId = generateOpaqueTrackingId();
  res.setHeader("Cache-Control", "no-store");
  res.status(201).json({
    ok: true,
    trackingId,
    storageNotice: "Keep this tracking key private. Only its SHA-256 hash is used server-side when persistence is enabled. Browser-saved preferences may not transfer to another device."
  });
});
publicApiRouter.all("/analytics/capabilities", allowMethods(["GET", "HEAD"]), publicReadLimiter, (_req, res) => {
  res.json({
    ok: true,
    accessModel: "no_mandatory_login_optional_oauth",
    integrations: getIntegrationReadiness(),
    modes: {
      public: {
        label: "Public Analytics",
        requiresOAuth: false,
        requiresLogin: false,
        includes: [
          "Public channel profile information",
          "Available public counts and metadata",
          "Public videos and published content items",
          "Daily snapshots collected after tracking starts"
        ],
        unavailableByDesign: [
          "YouTube watch time and retention curves",
          "Exact subscriber gains and losses",
          "Instagram professional account insights (reach, saves, shares, impressions)",
          "Private or unlisted content analytics"
        ]
      },
      connected: {
        label: "Connected Analytics",
        requiresOAuth: true,
        requiresLogin: false,
        includes: [
          "Authorized private metrics via official read-only APIs",
          "YouTube watch time where available",
          "Subscriber gains and losses where available",
          "Instagram professional account insights where permitted",
          "Advanced individual content analytics"
        ]
      }
    }
  });
});
publicApiRouter.all("/channels", allowMethods(["GET"]), publicReadLimiter, async (req, res) => {
  const trackingId = readTrackingIdFromHeader(req);
  if (!trackingId) {
    logSecurityEvent(
      "info",
      "invalid_tracking_id",
      { path: "/api/public/channels", method: "GET" },
      clientLogKey(req)
    );
    res.status(400).json({
      ok: false,
      error: "Missing or invalid X-Tracking-Id header."
    });
    return;
  }
  const ownerHash = sha256Hex(trackingId);
  res.setHeader("Cache-Control", "no-store");
  try {
    const db = await connectMongoDB();
    if (!db) {
      res.json({
        ok: true,
        storedIn: "browser_only",
        databaseConnected: false,
        channels: [],
        note: "Database persistence is not configured yet. Tracked channels are stored only in this browser session."
      });
      return;
    }
    const docs = await TrackedChannelModel.find({ trackingOwnerHash: ownerHash }).sort({ createdAt: -1 }).limit(MAX_TRACKED_CHANNELS_PER_OWNER).lean();
    res.json({
      ok: true,
      storedIn: "mongodb",
      databaseConnected: true,
      channels: docs.map((doc) => ({
        id: String(doc._id),
        platform: doc.platform,
        normalizedHandle: doc.normalizedHandle,
        canonicalUrl: doc.canonicalUrl,
        displayName: doc.displayName,
        accessMode: doc.accessMode,
        syncStatus: doc.syncStatus,
        trackingStartedAt: doc.trackingStartedAt,
        lastSyncedAt: doc.lastSyncedAt || null
      }))
    });
  } catch (err) {
    logSecurityEvent("error", "api_error", {
      path: "/api/public/channels",
      method: "GET",
      errorName: err instanceof Error ? err.name : "UnknownError"
    });
    res.status(500).json({
      ok: false,
      error: "Unable to load tracked channels right now."
    });
  }
});
publicApiRouter.all("/channels/track", allowMethods(["POST"]), publicWriteLimiter, async (req, res) => {
  let trackingId = readTrackingIdFromHeader(req);
  const parsedBody = trackChannelSchema.safeParse(req.body);
  if (!parsedBody.success) {
    logSecurityEvent(
      "info",
      "invalid_input",
      { path: "/api/public/channels/track" },
      clientLogKey(req)
    );
    res.status(400).json({
      ok: false,
      error: parsedBody.error.issues[0]?.message || "Invalid tracking request."
    });
    return;
  }
  const parsedChannel = parseChannelInput(parsedBody.data.platform, parsedBody.data.input);
  if (!parsedChannel.ok) {
    res.status(400).json({
      ok: false,
      error: parsedChannel.error
    });
    return;
  }
  let issuedNewTrackingId = false;
  if (!trackingId) {
    trackingId = generateOpaqueTrackingId();
    issuedNewTrackingId = true;
  }
  const ownerHash = sha256Hex(trackingId);
  const now = /* @__PURE__ */ new Date();
  const expiresAt = new Date(now.getTime() + GUEST_RETENTION_MS);
  res.setHeader("Cache-Control", "no-store");
  try {
    const db = await connectMongoDB();
    if (!db) {
      res.status(202).json({
        ok: true,
        storedIn: "browser_only",
        databaseConnected: false,
        issuedTrackingId: issuedNewTrackingId ? trackingId : void 0,
        channel: {
          id: `local_${parsedChannel.platform}_${sha256Hex(parsedChannel.normalizedHandle).slice(0, 12)}`,
          platform: parsedChannel.platform,
          normalizedHandle: parsedChannel.normalizedHandle,
          canonicalUrl: parsedChannel.canonicalUrl,
          displayName: parsedChannel.displayLabel,
          accessMode: "public",
          syncStatus: "pending",
          trackingStartedAt: now.toISOString(),
          lastSyncedAt: null
        },
        note: "Saved locally in this browser. Live daily snapshots begin once server persistence and official platform API credentials are configured."
      });
      return;
    }
    const existing = await TrackedChannelModel.findOne({
      trackingOwnerHash: ownerHash,
      platform: parsedChannel.platform,
      normalizedHandle: parsedChannel.normalizedHandle
    }).select({ _id: 1 }).lean();
    if (!existing) {
      const currentCount = await TrackedChannelModel.countDocuments({
        trackingOwnerHash: ownerHash
      });
      if (currentCount >= MAX_TRACKED_CHANNELS_PER_OWNER) {
        logSecurityEvent(
          "warn",
          "tracking_limit_reached",
          { platform: parsedChannel.platform, limit: MAX_TRACKED_CHANNELS_PER_OWNER },
          clientLogKey(req)
        );
        res.status(429).json({
          ok: false,
          error: `Guest tracking limit reached (maximum ${MAX_TRACKED_CHANNELS_PER_OWNER} channels per tracking key). Remove an existing channel to add another.`
        });
        return;
      }
    }
    const doc = await TrackedChannelModel.findOneAndUpdate(
      {
        trackingOwnerHash: ownerHash,
        platform: parsedChannel.platform,
        normalizedHandle: parsedChannel.normalizedHandle
      },
      {
        $setOnInsert: {
          trackingOwnerHash: ownerHash,
          platform: parsedChannel.platform,
          normalizedHandle: parsedChannel.normalizedHandle,
          canonicalUrl: parsedChannel.canonicalUrl,
          displayName: parsedChannel.displayLabel,
          accessMode: "public",
          syncStatus: "pending",
          trackingStartedAt: now
        },
        $set: { expiresAt }
      },
      { upsert: true, new: true }
    ).lean();
    await AuditLogModel.create({
      trackingOwnerHash: ownerHash,
      action: "channel_track_added",
      platform: parsedChannel.platform,
      outcome: "success",
      metadata: {
        inputType: parsedChannel.inputType,
        accessMode: "public"
      }
    });
    logSecurityEvent("info", "channel_track_added", {
      platform: parsedChannel.platform,
      inputType: parsedChannel.inputType
    });
    res.status(201).json({
      ok: true,
      storedIn: "mongodb",
      databaseConnected: true,
      issuedTrackingId: issuedNewTrackingId ? trackingId : void 0,
      channel: {
        id: String(doc._id),
        platform: doc.platform,
        normalizedHandle: doc.normalizedHandle,
        canonicalUrl: doc.canonicalUrl,
        displayName: doc.displayName,
        accessMode: doc.accessMode,
        syncStatus: doc.syncStatus,
        trackingStartedAt: doc.trackingStartedAt,
        lastSyncedAt: doc.lastSyncedAt || null
      }
    });
  } catch (err) {
    logSecurityEvent("error", "api_error", {
      path: "/api/public/channels/track",
      errorName: err instanceof Error ? err.name : "UnknownError"
    });
    res.status(500).json({
      ok: false,
      error: "Unable to register tracked channel right now."
    });
  }
});
publicApiRouter.all("/channels/:channelId", allowMethods(["DELETE"]), destructiveOpLimiter, async (req, res) => {
  const trackingId = readTrackingIdFromHeader(req);
  if (!trackingId) {
    logSecurityEvent(
      "info",
      "invalid_tracking_id",
      { path: "/api/public/channels/:id", method: "DELETE" },
      clientLogKey(req)
    );
    res.status(400).json({
      ok: false,
      error: "Missing or invalid X-Tracking-Id header."
    });
    return;
  }
  const channelId = String(req.params.channelId || "").trim();
  if (!channelId || channelId.length > 80) {
    res.status(400).json({ ok: false, error: "Invalid channel identifier." });
    return;
  }
  const ownerHash = sha256Hex(trackingId);
  res.setHeader("Cache-Control", "no-store");
  try {
    const db = await connectMongoDB();
    if (!db || channelId.startsWith("local_")) {
      res.json({ ok: true, removedFrom: "browser_only", channelId });
      return;
    }
    if (!mongoose6.Types.ObjectId.isValid(channelId)) {
      res.status(400).json({ ok: false, error: "Invalid channel identifier format." });
      return;
    }
    const result = await deleteTrackedChannelAtomically({ channelId, ownerHash });
    if (!result.deleted) {
      res.status(404).json({ ok: false, error: "Tracked channel not found for this tracking key." });
      return;
    }
    logSecurityEvent("info", "channel_track_removed", { platform: result.platform });
    res.json({ ok: true, removedFrom: "mongodb", channelId });
  } catch (err) {
    logSecurityEvent("error", "api_error", {
      path: "/api/public/channels/:id",
      method: "DELETE",
      errorName: err instanceof Error ? err.name : "UnknownError"
    });
    res.status(500).json({
      ok: false,
      error: "Unable to remove tracked channel right now."
    });
  }
});

// src/server/routes/api.ts
var apiRouter = Router3();
apiRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  next();
});
var globalApiLimiter = createRateLimiter({
  name: "api_global",
  windowMs: 6e4,
  max: 120,
  failClosed: false
});
var contactLimiter = createRateLimiter({
  name: "contact_form",
  windowMs: 6e4,
  max: 5,
  failClosed: true
});
apiRouter.use(globalApiLimiter);
apiRouter.use(rejectUnsafeKeys);
apiRouter.use(verifyRequestOrigin);
var contactSchema = z5.strictObject({
  name: z5.string().trim().min(2, "Please enter your name.").max(100),
  email: z5.string().trim().email("Please enter a valid email address.").max(160),
  company: z5.string().trim().max(120).optional().default(""),
  topic: z5.enum(["early_access", "studio_plan", "technical", "general"]).default("general"),
  message: z5.string().trim().min(10, "Message must be at least 10 characters.").max(2e3)
});
var previewInquiries = [];
apiRouter.use("/public", publicApiRouter);
apiRouter.use("/private", privateApiRouter);
apiRouter.all("/health", allowMethods(["GET", "HEAD"]), (_req, res) => {
  res.json({
    ok: true,
    status: "healthy",
    timestamp: (/* @__PURE__ */ new Date()).toISOString(),
    database: {
      status: getMongoConnectionStatus()
    }
  });
});
apiRouter.all("/contact", allowMethods(["POST"]), contactLimiter, async (req, res) => {
  const parsed = contactSchema.safeParse(req.body);
  if (!parsed.success) {
    const fieldErrors = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] || "form");
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    logSecurityEvent(
      "info",
      "invalid_input",
      { path: "/api/contact", issueCount: parsed.error.issues.length },
      clientLogKey(req)
    );
    res.status(400).json({
      ok: false,
      error: "Please check the highlighted fields.",
      fieldErrors
    });
    return;
  }
  try {
    const db = await connectMongoDB();
    if (db) {
      const created = await ContactInquiryModel.create({
        name: parsed.data.name,
        email: parsed.data.email,
        company: parsed.data.company || void 0,
        topic: parsed.data.topic,
        message: parsed.data.message
      });
      await AuditLogModel.create({
        action: "contact_inquiry_submitted",
        outcome: "success",
        metadata: { topic: parsed.data.topic }
      });
      res.status(201).json({
        ok: true,
        storedIn: "mongodb",
        referenceId: String(created._id)
      });
      return;
    }
    const referenceId = `inq_${Date.now().toString(36)}`;
    if (previewInquiries.length >= 100) previewInquiries.shift();
    previewInquiries.push({
      id: referenceId,
      receivedAt: (/* @__PURE__ */ new Date()).toISOString(),
      topic: parsed.data.topic
    });
    res.status(202).json({
      ok: true,
      storedIn: "preview",
      referenceId,
      message: "Received in preview mode. Configure database persistence to store inquiries."
    });
  } catch (err) {
    logSecurityEvent("error", "api_error", {
      path: "/api/contact",
      errorName: err instanceof Error ? err.name : "UnknownError"
    });
    res.status(500).json({
      ok: false,
      error: "Unable to submit your inquiry right now. Please try again later."
    });
  }
});
apiRouter.use((_req, res) => {
  res.status(404).json({ ok: false, error: "API endpoint not found." });
});

// src/server/routes/oauthCallback.ts
import { Router as Router4 } from "express";
var oauthCallbackRouter = Router4();
var oauthCallbackLimiter = createRateLimiter({
  name: "oauth_callback",
  windowMs: 6e4,
  max: 30,
  failClosed: false
});
function clearNonceCookie(res, req) {
  const env2 = getServerEnv();
  const secure = env2.isProduction || req.secure;
  res.append("Set-Cookie", formatOAuthNonceCookieHeader("", { secure, maxAgeSeconds: 0 }));
}
function sendCallbackHtml(res, status, params) {
  const nonce = String(res.locals.cspNonce || "");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.status(status).send(
    renderOAuthCallbackHtml({
      success: params.success,
      platform: "youtube",
      nonce,
      errorCode: params.errorCode,
      message: params.message
    })
  );
}
oauthCallbackRouter.all(
  [OAUTH_CALLBACK_PATHS.youtube, `${OAUTH_CALLBACK_PATHS.youtube}/`],
  allowMethods(["GET"]),
  oauthCallbackLimiter,
  async (req, res) => {
    clearNonceCookie(res, req);
    const env2 = getServerEnv();
    const logIpKey = clientLogKey(req);
    const providerError = typeof req.query.error === "string" ? req.query.error.trim() : "";
    if (providerError) {
      const denied = providerError === "access_denied";
      await AuditLogModel.create({
        action: "oauth_state_invalid",
        platform: "youtube",
        outcome: "denied",
        metadata: { reason: denied ? "access_denied" : "provider_error" }
      }).catch(() => void 0);
      logSecurityEvent(
        "info",
        "oauth_callback_failed",
        { platform: "youtube", stage: "provider_redirect", reason: denied ? "access_denied" : "provider_error" },
        logIpKey
      );
      sendCallbackHtml(res, 400, {
        success: false,
        errorCode: denied ? "access_denied" : "provider_error",
        message: denied ? "Google authorization was cancelled. You can continue using Public Analytics without connecting." : "Google could not complete authorization. Please try again."
      });
      return;
    }
    const code = typeof req.query.code === "string" ? req.query.code.trim() : "";
    const state = typeof req.query.state === "string" ? req.query.state.trim() : "";
    if (!code || code.length > 2048 || !state || state.length > 128) {
      logSecurityEvent(
        "warn",
        "oauth_callback_failed",
        { platform: "youtube", stage: "param_validation", reason: "missing_or_invalid_params" },
        logIpKey
      );
      sendCallbackHtml(res, 400, {
        success: false,
        errorCode: "invalid_callback",
        message: "Invalid authorization callback parameters. Please restart the connection."
      });
      return;
    }
    if (!env2.youtubeClientId || !env2.youtubeClientSecret || !isPersistentTokenEncryptionConfigured()) {
      logSecurityEvent(
        "warn",
        "oauth_callback_failed",
        { platform: "youtube", stage: "config_check", reason: "not_configured" },
        logIpKey
      );
      sendCallbackHtml(res, 400, {
        success: false,
        errorCode: "not_configured",
        message: "Google OAuth is not configured on this server yet."
      });
      return;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    const cookieNonce = cookies[OAUTH_NONCE_COOKIE_SECURE] ?? cookies[OAUTH_NONCE_COOKIE_LOCAL] ?? null;
    const existingSessionRaw = readPrivateSessionTokenFromCookies(req);
    const currentSessionTokenHash = existingSessionRaw && isValidPrivateSessionTokenFormat(existingSessionRaw) ? hashPrivateSessionToken(existingSessionRaw) : null;
    try {
      const db = await connectMongoDB();
      if (!db) {
        logSecurityEvent(
          "error",
          "oauth_callback_failed",
          { platform: "youtube", stage: "db_connect", reason: "store_unavailable" },
          logIpKey
        );
        sendCallbackHtml(res, 500, {
          success: false,
          errorCode: "server_unavailable",
          message: "Unable to store your connection securely right now. Please try again shortly."
        });
        return;
      }
      const consumed = await consumeYouTubeOAuthState({
        receivedState: state,
        cookieNonce,
        currentSessionTokenHash
      });
      const tokens = await exchangeGoogleAuthCode({
        code,
        codeVerifier: consumed.codeVerifier,
        redirectUri: consumed.redirectUri,
        clientId: env2.youtubeClientId,
        clientSecret: env2.youtubeClientSecret
      });
      let channel;
      try {
        channel = await fetchAuthenticatedYouTubeChannel(tokens.accessToken);
      } catch (channelErr) {
        if (channelErr instanceof YouTubeApiError && channelErr.code === "channel_not_found") {
          await revokeGoogleToken(tokens.accessToken);
          logSecurityEvent(
            "info",
            "oauth_callback_failed",
            { platform: "youtube", stage: "channel_lookup", reason: "channel_not_found" },
            logIpKey
          );
          sendCallbackHtml(res, 400, {
            success: false,
            errorCode: "channel_not_found",
            message: "No YouTube channel was found on this Google account."
          });
          return;
        }
        throw channelErr;
      }
      const aad = accountTokenAad(consumed.sessionOwnerId);
      const accessTokenEncrypted = encryptSecret(tokens.accessToken, aad);
      const now = /* @__PURE__ */ new Date();
      const setFields = {
        accountLabel: channel.title.slice(0, 160),
        accountType: "channel",
        scopes: tokens.grantedScopes,
        accessTokenEncrypted,
        tokenType: tokens.tokenType,
        tokenExpiresAt: tokens.expiresAt,
        analyticsPermissionGranted: tokens.analyticsPermissionGranted,
        status: "active",
        lastRefreshedAt: now
      };
      if (tokens.refreshToken) {
        setFields.refreshTokenEncrypted = encryptSecret(tokens.refreshToken, aad);
      }
      const accountDoc = await ConnectedAccountModel.findOneAndUpdate(
        {
          sessionOwnerId: consumed.sessionOwnerId,
          platform: "youtube",
          externalAccountId: channel.channelId
        },
        {
          $set: setFields,
          $unset: { revokedAt: 1 },
          $setOnInsert: {
            sessionOwnerId: consumed.sessionOwnerId,
            platform: "youtube",
            externalAccountId: channel.channelId
          }
        },
        { new: true, upsert: true }
      ).select({ _id: 1 }).lean();
      const connectedAccountId = String(accountDoc._id);
      let issued;
      if (consumed.existingSessionTokenHash) {
        const existingSession = await mongoPrivateSessionStore.findSessionByTokenHash(
          consumed.existingSessionTokenHash
        );
        if (existingSession && existingSession.status === "active" && !existingSession.revokedAt && existingSession.sessionOwnerId === consumed.sessionOwnerId) {
          issued = await rotatePrivateSession(
            {
              ...existingSession,
              connectedAccountIds: Array.from(
                /* @__PURE__ */ new Set([...existingSession.connectedAccountIds, connectedAccountId])
              ),
              platforms: Array.from(/* @__PURE__ */ new Set([...existingSession.platforms, "youtube"]))
            },
            mongoPrivateSessionStore
          );
        } else {
          issued = await issuePrivateSession(
            {
              sessionOwnerId: consumed.sessionOwnerId,
              connectedAccountIds: [connectedAccountId],
              platforms: ["youtube"]
            },
            mongoPrivateSessionStore
          );
        }
      } else {
        issued = await issuePrivateSession(
          {
            sessionOwnerId: consumed.sessionOwnerId,
            connectedAccountIds: [connectedAccountId],
            platforms: ["youtube"]
          },
          mongoPrivateSessionStore
        );
      }
      setPrivateSessionCookie(res, issued.rawToken, req);
      await AuditLogModel.create({
        action: "oauth_connected",
        platform: "youtube",
        outcome: "success",
        metadata: {
          analyticsPermissionGranted: tokens.analyticsPermissionGranted
        }
      }).catch(() => void 0);
      logSecurityEvent(
        "info",
        "oauth_callback_succeeded",
        {
          platform: "youtube",
          analyticsPermissionGranted: tokens.analyticsPermissionGranted
        },
        logIpKey
      );
      sendCallbackHtml(res, 200, { success: true });
    } catch (err) {
      if (err instanceof YouTubeOAuthError) {
        const isStateRejection = err.code === "invalid_state" || err.code === "state_replayed_or_expired" || err.code === "nonce_mismatch" || err.code === "session_mismatch";
        if (isStateRejection) {
          await AuditLogModel.create({
            action: "oauth_state_invalid",
            platform: "youtube",
            outcome: "denied",
            metadata: { reason: err.code }
          }).catch(() => void 0);
        }
        logSecurityEvent(
          "warn",
          "oauth_callback_failed",
          {
            platform: "youtube",
            stage: isStateRejection ? "state_validation" : "token_exchange",
            reason: err.code,
            hasBrowserBinding: Boolean(cookieNonce),
            hasExistingSession: Boolean(currentSessionTokenHash)
          },
          logIpKey
        );
        sendCallbackHtml(res, 400, {
          success: false,
          errorCode: err.code,
          message: err.message
        });
        return;
      }
      if (err instanceof YouTubeApiError) {
        logSecurityEvent(
          "warn",
          "oauth_callback_failed",
          { platform: "youtube", stage: "channel_lookup", reason: err.code },
          logIpKey
        );
        sendCallbackHtml(res, err.httpStatus >= 500 ? 500 : 400, {
          success: false,
          errorCode: err.code,
          message: err.message
        });
        return;
      }
      logSecurityEvent(
        "error",
        "oauth_callback_failed",
        {
          platform: "youtube",
          stage: "unexpected",
          errorName: err instanceof Error ? err.name : "UnknownError",
          hasBrowserBinding: Boolean(cookieNonce),
          hasExistingSession: Boolean(currentSessionTokenHash)
        },
        logIpKey
      );
      sendCallbackHtml(res, 500, {
        success: false,
        errorCode: "auth_failed",
        message: "Unable to complete YouTube authorization right now. Please try again."
      });
    }
  }
);

// src/shared/seo.ts
var SITE_NAME = "CreatorPulse";
var DEFAULT_DESCRIPTION = "Daily YouTube and Instagram Analytics Platform. Know Your Growth. Every Single Day.";
var ROUTE_SEO_LIST = [
  {
    path: "/",
    title: "CreatorPulse \u2013 Know Your Growth. Every Single Day.",
    description: "Daily YouTube and Instagram Analytics Platform. Track channel performance, individual videos, Reels, and historical growth trends with CreatorPulse.",
    indexable: true,
    priority: "1.0",
    changefreq: "weekly",
    ogType: "website",
    schemaType: "SoftwareApplication"
  },
  {
    path: "/features",
    title: "Features \u2013 Daily Snapshots & Multi-Platform Reporting | CreatorPulse",
    description: "Explore daily channel snapshots, video and Reel performance tracking, historical comparisons, and automated reporting in CreatorPulse.",
    indexable: true,
    priority: "0.9",
    changefreq: "weekly",
    ogType: "website",
    schemaType: "WebPage"
  },
  {
    path: "/youtube-analytics",
    title: "YouTube Analytics \u2013 Channel, Video & Retention Tracking | CreatorPulse",
    description: "Monitor daily YouTube channel growth, individual video views, watch time, and subscriber changes with CreatorPulse.",
    indexable: true,
    priority: "0.9",
    changefreq: "weekly",
    ogType: "website",
    schemaType: "WebPage"
  },
  {
    path: "/instagram-analytics",
    title: "Instagram Analytics \u2013 Account Reach & Reels Insights | CreatorPulse",
    description: "Track daily Instagram account growth, Reels reach, saves, shares, and completion rates over time with CreatorPulse.",
    indexable: true,
    priority: "0.9",
    changefreq: "weekly",
    ogType: "website",
    schemaType: "WebPage"
  },
  {
    path: "/blog",
    title: "Blog \u2013 Measurement Guides & Creator Data Strategy | CreatorPulse",
    description: "Practical guides on YouTube retention diagnostics, Instagram Reels benchmarks, historical cohort tracking, and creator studio operations.",
    indexable: true,
    priority: "0.8",
    changefreq: "weekly",
    ogType: "website",
    schemaType: "WebPage"
  },
  {
    path: "/about",
    title: "About \u2013 Product Principles & Architecture | CreatorPulse",
    description: "Learn why CreatorPulse focuses on durable historical data, transparent metrics, and clean tooling for independent creators and teams.",
    indexable: true,
    priority: "0.6",
    changefreq: "monthly",
    ogType: "website",
    schemaType: "AboutPage"
  },
  {
    path: "/contact",
    title: "Contact \u2013 Early Access & Support | CreatorPulse",
    description: "Reach out for early access, onboarding inquiries, or technical questions about our privacy-first YouTube and Instagram analytics platform.",
    indexable: true,
    priority: "0.6",
    changefreq: "monthly",
    ogType: "website",
    schemaType: "ContactPage"
  },
  {
    path: "/privacy",
    title: "Privacy Policy \u2013 No Mandatory Login & Optional OAuth | CreatorPulse",
    description: "Learn how CreatorPulse handles guest tracking identifiers, browser-saved preferences, optional read-only OAuth connections, and user-controlled disconnection.",
    indexable: true,
    priority: "0.5",
    changefreq: "monthly",
    ogType: "website",
    schemaType: "WebPage"
  },
  {
    path: "/terms",
    title: "Terms of Service | CreatorPulse",
    description: "Review the plain-language terms for using CreatorPulse guest analytics, public tracking, and optional connected analytics.",
    indexable: true,
    priority: "0.5",
    changefreq: "monthly",
    ogType: "website",
    schemaType: "WebPage"
  },
  {
    path: "/login",
    title: "Sign In | CreatorPulse",
    description: "Sign in to your CreatorPulse workspace to review channel snapshots and reports.",
    indexable: false
  },
  {
    path: "/register",
    title: "Create Account | CreatorPulse",
    description: "Create your CreatorPulse workspace account to prepare your channel reporting setup.",
    indexable: false
  },
  {
    path: "/app",
    title: "Dashboard Overview | CreatorPulse",
    description: "Private CreatorPulse workspace overview.",
    indexable: false
  },
  {
    path: "/app/youtube",
    title: "YouTube Channel | CreatorPulse",
    description: "Private YouTube analytics workspace.",
    indexable: false
  },
  {
    path: "/app/instagram",
    title: "Instagram Account | CreatorPulse",
    description: "Private Instagram analytics workspace.",
    indexable: false
  },
  {
    path: "/app/videos",
    title: "Videos | CreatorPulse",
    description: "Individual YouTube video performance table.",
    indexable: false
  },
  {
    path: "/app/reels",
    title: "Reels | CreatorPulse",
    description: "Individual Instagram Reels performance table.",
    indexable: false
  },
  {
    path: "/app/reports",
    title: "Daily Reports | CreatorPulse",
    description: "Daily performance table and CSV export workspace.",
    indexable: false
  },
  {
    path: "/app/growth",
    title: "Growth Analytics | CreatorPulse",
    description: "Track daily, weekly, and monthly audience growth across YouTube and Instagram.",
    indexable: false
  },
  {
    path: "/app/compare",
    title: "Content Comparison | CreatorPulse",
    description: "Compare YouTube vs Instagram, videos, and Reels side by side.",
    indexable: false
  },
  {
    path: "/app/settings",
    title: "Settings & Privacy | CreatorPulse",
    description: "Guest tracking, optional OAuth connections, backend readiness, and workspace preferences.",
    indexable: false
  }
];
var PUBLIC_SITEMAP_ROUTES = ROUTE_SEO_LIST.filter((r) => r.indexable);
function normalizePathname(pathname) {
  if (!pathname || pathname === "/") return "/";
  const cleaned = pathname.split("?")[0].split("#")[0].replace(/\/+$/, "");
  return cleaned || "/";
}
function getRouteSeo(pathname) {
  const normalized = normalizePathname(pathname);
  const exact = ROUTE_SEO_LIST.find((r) => r.path === normalized);
  if (exact) return exact;
  if (normalized.startsWith("/app/videos/")) {
    return {
      path: normalized,
      title: `Video Details | ${SITE_NAME}`,
      description: "Individual YouTube video daily performance history.",
      indexable: false
    };
  }
  if (normalized.startsWith("/app/reels/")) {
    return {
      path: normalized,
      title: `Reel Details | ${SITE_NAME}`,
      description: "Individual Instagram Reel daily performance history.",
      indexable: false
    };
  }
  if (normalized.startsWith("/app")) {
    return {
      path: normalized,
      title: `Workspace | ${SITE_NAME}`,
      description: "Private CreatorPulse workspace.",
      indexable: false
    };
  }
  return {
    path: normalized,
    title: `Page Not Found | ${SITE_NAME}`,
    description: DEFAULT_DESCRIPTION,
    indexable: false
  };
}
function isPrivatePath(pathname) {
  const normalized = normalizePathname(pathname);
  return normalized === "/app" || normalized.startsWith("/app/") || normalized === "/login" || normalized === "/register" || normalized.startsWith("/api/");
}
function buildCanonicalUrl(origin, pathname) {
  const cleanOrigin = origin.replace(/\/+$/, "");
  const normalized = normalizePathname(pathname);
  return normalized === "/" ? `${cleanOrigin}/` : `${cleanOrigin}${normalized}`;
}
function buildStructuredData(meta, canonicalUrl) {
  if (!meta.indexable) return null;
  if (meta.schemaType === "SoftwareApplication") {
    return {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: SITE_NAME,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      url: canonicalUrl,
      description: meta.description
    };
  }
  return {
    "@context": "https://schema.org",
    "@type": meta.schemaType || "WebPage",
    name: meta.title,
    url: canonicalUrl,
    description: meta.description,
    isPartOf: {
      "@type": "WebSite",
      name: SITE_NAME
    }
  };
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var env = getServerEnv();
assertProductionEnv(env);
var envCheck = validateProductionEnv(env);
for (const warning of envCheck.warnings) {
  logSecurityEvent("warn", "server_config_warning", { message: warning });
}
function escapeHtml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function buildCspHeader(nonce) {
  const scriptSrc = env.isProduction ? `script-src 'self' 'nonce-${nonce}'` : `script-src 'self' 'nonce-${nonce}' 'unsafe-inline'`;
  const connectSrc = env.isProduction ? "connect-src 'self'" : "connect-src 'self' ws: wss:";
  const directives = [
    "default-src 'self'",
    scriptSrc,
    // Recharts and Tailwind apply inline style attributes for layout & chart sizing.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    connectSrc,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${env.cspFrameAncestors.join(" ")}`,
    ...env.isProduction ? ["upgrade-insecure-requests"] : []
  ];
  return directives.join("; ");
}
function injectSeoIntoHtml(template, pathname, origin, nonce) {
  const meta = getRouteSeo(pathname);
  const canonicalUrl = buildCanonicalUrl(origin, pathname);
  const robotsContent = meta.indexable ? "index, follow" : "noindex, nofollow";
  const structuredData = buildStructuredData(meta, canonicalUrl);
  const safeTitle = escapeHtml(meta.title);
  const safeDesc = escapeHtml(meta.description);
  const safeCanonical = escapeHtml(canonicalUrl);
  const safeSiteName = escapeHtml(SITE_NAME);
  const dynamicHead = [
    `<title>${safeTitle}</title>`,
    `<meta name="description" content="${safeDesc}" />`,
    `<meta name="robots" content="${robotsContent}" />`,
    meta.indexable ? `<link rel="canonical" href="${safeCanonical}" />` : "",
    `<meta property="og:type" content="${meta.ogType || "website"}" />`,
    `<meta property="og:site_name" content="${safeSiteName}" />`,
    `<meta property="og:title" content="${safeTitle}" />`,
    `<meta property="og:description" content="${safeDesc}" />`,
    meta.indexable ? `<meta property="og:url" content="${safeCanonical}" />` : "",
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${safeTitle}" />`,
    `<meta name="twitter:description" content="${safeDesc}" />`,
    structuredData ? `<script nonce="${nonce}" type="application/ld+json">${JSON.stringify(structuredData).replace(/</g, "\\u003c")}</script>` : ""
  ].filter(Boolean).join("\n    ");
  const stripped = template.replace(/<title>[\s\S]*?<\/title>/i, "").replace(/<meta\s+name="description"[^>]*>/i, "").replace(/<meta\s+name="robots"[^>]*>/i, "").replace(/<link\s+rel="canonical"[^>]*>/i, "").replace(/<meta\s+property="og:type"[^>]*>/i, "").replace(/<meta\s+property="og:site_name"[^>]*>/i, "").replace(/<meta\s+property="og:title"[^>]*>/i, "").replace(/<meta\s+property="og:description"[^>]*>/i, "").replace(/<meta\s+name="twitter:card"[^>]*>/i, "").replace(/<meta\s+name="twitter:title"[^>]*>/i, "").replace(/<meta\s+name="twitter:description"[^>]*>/i, "").replace("<!--CSP_NONCE-->", nonce);
  return stripped.replace("<!--SEO_HEAD_SLOT-->", dynamicHead);
}
async function createServer() {
  await initializeMongoDBForStartup();
  const cacheStartup = await initializeRedisForStartup();
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", env.trustProxy);
  app.use(express.json({ limit: "64kb", strict: true }));
  app.use(express.urlencoded({ extended: false, limit: "16kb", parameterLimit: 32 }));
  app.use((err, req, res, next) => {
    if (err && (err.type === "entity.parse.failed" || err.type === "entity.too.large" || err instanceof SyntaxError && err.status === 400)) {
      const tooLarge = err.type === "entity.too.large";
      logSecurityEvent(
        "warn",
        "malformed_json",
        { path: req.originalUrl.split("?")[0], tooLarge },
        clientLogKey(req)
      );
      res.status(tooLarge ? 413 : 400).json({
        ok: false,
        error: tooLarge ? "Request payload exceeds the maximum allowed size." : "Malformed JSON request body."
      });
      return;
    }
    next(err);
  });
  app.use((req, res, next) => {
    const nonce = crypto4.randomBytes(16).toString("base64");
    res.locals.cspNonce = nonce;
    res.setHeader("Content-Security-Policy", buildCspHeader(nonce));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader(
      "Permissions-Policy",
      "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()"
    );
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    if (env.isProduction && req.secure) {
      res.setHeader(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains; preload"
      );
    }
    const pathname = req.originalUrl.split("?")[0] || "/";
    if (isPrivatePath(pathname)) {
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
    }
    next();
  });
  app.get("/robots.txt", (req, res) => {
    const origin = resolveSafeOrigin(req);
    const body = [
      "User-agent: *",
      "Allow: /",
      "Disallow: /app",
      "Disallow: /app/",
      "Disallow: /login",
      "Disallow: /register",
      "Disallow: /api/",
      "",
      `Sitemap: ${origin}/sitemap.xml`,
      ""
    ].join("\n");
    res.type("text/plain").send(body);
  });
  app.get("/sitemap.xml", (req, res) => {
    const origin = resolveSafeOrigin(req);
    const today = (/* @__PURE__ */ new Date()).toISOString().split("T")[0];
    const urls = PUBLIC_SITEMAP_ROUTES.map((route) => {
      const loc = escapeHtml(buildCanonicalUrl(origin, route.path));
      return [
        "  <url>",
        `    <loc>${loc}</loc>`,
        `    <lastmod>${today}</lastmod>`,
        `    <changefreq>${route.changefreq || "weekly"}</changefreq>`,
        `    <priority>${route.priority || "0.7"}</priority>`,
        "  </url>"
      ].join("\n");
    }).join("\n");
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      urls,
      "</urlset>"
    ].join("\n");
    res.type("application/xml").send(xml);
  });
  app.use("/api", apiRouter);
  app.use(oauthCallbackRouter);
  if (!env.isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "custom"
    });
    app.use(vite.middlewares);
    app.use("*", async (req, res, next) => {
      try {
        const url = req.originalUrl;
        const pathname = url.split("?")[0] || "/";
        const indexPath = path.resolve(__dirname, "index.html");
        let template = fs.readFileSync(indexPath, "utf-8");
        const nonce = String(res.locals.cspNonce || "");
        template = await vite.transformIndexHtml(url, template);
        const html = injectSeoIntoHtml(template, pathname, resolveSafeOrigin(req), nonce);
        res.status(200).set({ "Content-Type": "text/html" }).end(html);
      } catch (e) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    const distDir = path.resolve(__dirname, "dist");
    const indexPath = path.resolve(distDir, "index.html");
    app.use(
      express.static(distDir, {
        index: false,
        dotfiles: "deny",
        maxAge: "1h"
      })
    );
    app.use("*", (req, res) => {
      const pathname = req.originalUrl.split("?")[0] || "/";
      const nonce = String(res.locals.cspNonce || "");
      const template = fs.readFileSync(indexPath, "utf-8");
      const html = injectSeoIntoHtml(template, pathname, resolveSafeOrigin(req), nonce);
      res.status(200).set({ "Content-Type": "text/html" }).end(html);
    });
  }
  app.use((err, req, res, _next) => {
    const isApi = req.originalUrl.startsWith("/api");
    logSecurityEvent("error", "api_error", {
      path: req.originalUrl.split("?")[0],
      method: req.method,
      errorName: err?.name || "Error"
    });
    if (res.headersSent) return;
    if (isApi) {
      res.status(500).json({ ok: false, error: "An unexpected server error occurred." });
      return;
    }
    res.status(500).type("text/plain").send("Internal Server Error");
  });
  const server = app.listen(env.port, "0.0.0.0", () => {
    logSecurityEvent("info", "server_started", {
      port: env.port,
      nodeEnv: env.nodeEnv,
      trustProxy: String(env.trustProxy),
      trustCloudflareHeaders: env.trustCloudflareHeaders,
      mongoStatus: getMongoConnectionStatus(),
      cacheStatus: getRedisConnectionStatus(),
      ...cacheStartup.config ? {
        cacheScheme: cacheStartup.config.scheme,
        cacheUseTls: cacheStartup.config.useTls,
        cacheUrlValid: cacheStartup.config.urlValid,
        cacheHasAuth: cacheStartup.config.hasUsername || cacheStartup.config.hasPassword
      } : {},
      ...cacheStartup.error ? { cacheErrorCategory: cacheStartup.error.category } : {},
      ...cacheStartup.hadTcpConnect !== void 0 ? { cacheHadTcpConnect: cacheStartup.hadTcpConnect } : {}
    });
  });
  server.requestTimeout = env.requestTimeoutMs;
  server.headersTimeout = Math.min(env.requestTimeoutMs + 2e3, 2e4);
  server.keepAliveTimeout = 5e3;
  let shuttingDown = false;
  const shutdown = (signal, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(
      JSON.stringify({
        ts: (/* @__PURE__ */ new Date()).toISOString(),
        level: exitCode === 0 ? "info" : "error",
        category: "security",
        event: "shutdown",
        signal
      })
    );
    server.close(async () => {
      await Promise.allSettled([disconnectMongoDB(), disconnectRedis()]);
      process.exit(exitCode);
    });
    setTimeout(() => process.exit(exitCode === 0 ? 1 : exitCode), 5e3).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM", 0));
  process.on("SIGINT", () => shutdown("SIGINT", 0));
  process.on("unhandledRejection", (reason) => {
    logSecurityEvent("error", "api_error", {
      source: "unhandledRejection",
      errorName: reason instanceof Error ? reason.name : "UnhandledRejection"
    });
    shutdown("unhandledRejection", 1);
  });
  process.on("uncaughtException", (err) => {
    logSecurityEvent("error", "api_error", {
      source: "uncaughtException",
      errorName: err?.name || "UncaughtException"
    });
    shutdown("uncaughtException", 1);
  });
}
createServer().catch((err) => {
  console.error("Failed to start server:", err instanceof Error ? `${err.name}: ${err.message}` : "StartupError");
  process.exit(1);
});
