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
var DEFAULT_INSTAGRAM_API_VERSION = "v27.0";
var INSTAGRAM_API_VERSION_RE = /^v\d{2,3}\.0$/;
var META_LOGIN_CONFIG_ID_RE = /^\d{6,32}$/;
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
    instagramRedirectUri: (source.INSTAGRAM_REDIRECT_URI || "").trim(),
    instagramApiVersion: (source.INSTAGRAM_API_VERSION || DEFAULT_INSTAGRAM_API_VERSION).trim(),
    metaAppId: (source.META_APP_ID || "").trim(),
    metaAppSecret: (source.META_APP_SECRET || "").trim(),
    metaRedirectUri: (source.META_REDIRECT_URI || "").trim(),
    metaLoginConfigId: (source.META_LOGIN_CONFIG_ID || "").trim(),
    metaAppIdLegacyFallback: false,
    metaAppSecretLegacyFallback: false,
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
  if (env2.instagramApiVersion && !INSTAGRAM_API_VERSION_RE.test(env2.instagramApiVersion)) {
    errors.push("INSTAGRAM_API_VERSION must match format vXX.0 (for example, v27.0).");
  }
  if (env2.metaLoginConfigId && !META_LOGIN_CONFIG_ID_RE.test(env2.metaLoginConfigId)) {
    errors.push("META_LOGIN_CONFIG_ID must be a numeric configuration ID from Meta App Dashboard.");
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
      provider: "Instagram API with Unified Login (Optional)",
      configured: Boolean(
        env2.metaAppId && env2.metaAppSecret && env2.metaLoginConfigId && META_LOGIN_CONFIG_ID_RE.test(env2.metaLoginConfigId)
      )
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
  /IGAA[A-Za-z0-9._-]+/g,
  /IGQV[A-Za-z0-9._-]+/g,
  /EAA[A-Za-z0-9._-]{8,}/g,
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
import { z as z7 } from "zod";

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
      enum: ["personal", "creator", "business", "professional", "channel"]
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
var REDIS_CACHE_OP_TIMEOUT_MS = 1500;
function withRedisCacheTimeout(promise, label) {
  let timer;
  return new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`Redis ${label} timed out`);
      err.name = "RedisCacheTimeoutError";
      reject(err);
    }, REDIS_CACHE_OP_TIMEOUT_MS);
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      }
    );
  });
}
async function getRedisJson(key, injectedClient) {
  const client = injectedClient !== void 0 ? injectedClient : getRedisClient();
  if (!client || client.status !== "ready") return null;
  try {
    const raw = await withRedisCacheTimeout(client.get(key), "get");
    if (!raw || typeof raw !== "string") return null;
    return JSON.parse(raw);
  } catch (err) {
    logSecurityEvent("warn", "redis_error", {
      phase: "cache_get",
      ...sanitizeRedisError(err)
    });
    return null;
  }
}
async function setRedisJson(key, value, ttlMs, injectedClient) {
  const client = injectedClient !== void 0 ? injectedClient : getRedisClient();
  if (!client || client.status !== "ready") return false;
  const safeTtlMs = Math.max(1e3, Math.trunc(ttlMs));
  try {
    const serialized = JSON.stringify(value);
    if (serialized.length > 512e3) return false;
    await withRedisCacheTimeout(client.set(key, serialized, "PX", safeTtlMs), "set");
    return true;
  } catch (err) {
    logSecurityEvent("warn", "redis_error", {
      phase: "cache_set",
      ...sanitizeRedisError(err)
    });
    return false;
  }
}
async function delRedisKeys(keys, injectedClient) {
  if (keys.length === 0) return 0;
  const client = injectedClient !== void 0 ? injectedClient : getRedisClient();
  if (!client || client.status !== "ready") return 0;
  try {
    return await withRedisCacheTimeout(client.del(...keys), "del");
  } catch (err) {
    logSecurityEvent("warn", "redis_error", {
      phase: "cache_del",
      ...sanitizeRedisError(err)
    });
    return 0;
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
  if (!env2.isProduction) {
    const requestHost = (req.get("host") || "").trim().toLowerCase();
    if (requestHost) allowedHosts.add(requestHost);
  } else if (allowedHosts.size === 0 && allowedOrigins.size === 0) {
    logSecurityEvent(
      "warn",
      "csrf_origin_rejected",
      { path: req.originalUrl.split("?")[0], method: req.method, reason: "missing_allowlist" },
      clientLogKey(req)
    );
    res.status(403).json({ ok: false, error: "Cross-origin request rejected." });
    return;
  }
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
import mongoose5 from "mongoose";
import { z as z5 } from "zod";

// src/server/security/oauth.ts
import crypto2 from "crypto";
var ALLOWED_READONLY_SCOPES = {
  youtube: [
    "https://www.googleapis.com/auth/youtube.readonly",
    "https://www.googleapis.com/auth/yt-analytics.readonly"
  ],
  instagram: [
    "instagram_basic",
    "instagram_manage_insights"
  ]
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
  const platformLabel = params.platform === "instagram" ? "Instagram Professional account" : "YouTube channel";
  const safeMessage = params.message || (params.success ? `${platformLabel} connected. This window will close automatically.` : "Authorization could not be completed. You can close this window and try again.");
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

// src/server/utils/resilience.ts
var DEFAULT_RETRYABLE_STATUSES = /* @__PURE__ */ new Set([429, 500, 502, 503, 504]);
function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function isTransientHttpStatus(status) {
  return DEFAULT_RETRYABLE_STATUSES.has(status);
}
function parseRetryAfterMs(headerValue, maxCapMs = 5e3) {
  if (!headerValue || typeof headerValue !== "string") return null;
  const trimmed = headerValue.trim();
  if (!/^\d{1,5}$/.test(trimmed)) return null;
  const seconds = Number(trimmed);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.min(seconds * 1e3, maxCapMs);
}
function computeBackoffDelayMs(attempt, options) {
  if (typeof options.retryAfterMs === "number" && options.retryAfterMs > 0) {
    return Math.min(options.retryAfterMs, options.maxDelayMs);
  }
  const exp = Math.min(options.maxDelayMs, options.baseDelayMs * Math.pow(2, Math.max(0, attempt)));
  const jitterSpread = Math.max(0, Math.min(1, options.jitterRatio));
  const factor = 1 - jitterSpread + options.randomFn() * jitterSpread;
  return Math.max(10, Math.round(exp * factor));
}
async function withHttpRetry(operation, options = {}) {
  const maxRetries = Math.max(0, Math.min(3, Math.trunc(options.maxRetries ?? 2)));
  const baseDelayMs = Math.max(10, Math.trunc(options.baseDelayMs ?? 150));
  const maxDelayMs = Math.max(baseDelayMs, Math.trunc(options.maxDelayMs ?? 2e3));
  const jitterRatio = options.jitterRatio ?? 0.35;
  const sleepFn = options.sleepFn ?? defaultSleep;
  const randomFn = options.randomFn ?? Math.random;
  const shouldRetryStatus = options.shouldRetryStatus ?? isTransientHttpStatus;
  const shouldRetryError = options.shouldRetryError ?? ((err) => {
    if (err instanceof Error) {
      return err.name === "AbortError" || err.name === "TypeError" || err.name === "FetchError";
    }
    return false;
  });
  let lastErr;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const result = await operation(attempt);
      if (!shouldRetryStatus(result.status) || attempt === maxRetries) {
        return { result, attempts: attempt + 1 };
      }
      const retryAfterMs = parseRetryAfterMs(result.retryAfterHeader, maxDelayMs);
      const delayMs = computeBackoffDelayMs(attempt, {
        baseDelayMs,
        maxDelayMs,
        jitterRatio,
        randomFn,
        retryAfterMs
      });
      await sleepFn(delayMs);
    } catch (err) {
      lastErr = err;
      if (!shouldRetryError(err) || attempt === maxRetries) {
        throw err;
      }
      const delayMs = computeBackoffDelayMs(attempt, {
        baseDelayMs,
        maxDelayMs,
        jitterRatio,
        randomFn
      });
      await sleepFn(delayMs);
    }
  }
  throw lastErr ?? new Error("Retry operation exhausted.");
}
var SingleFlightMap = class {
  constructor() {
    this.inflight = /* @__PURE__ */ new Map();
  }
  get size() {
    return this.inflight.size;
  }
  has(key) {
    return this.inflight.has(key);
  }
  async run(key, fn) {
    const existing = this.inflight.get(key);
    if (existing) {
      const value = await existing;
      return { value, coalesced: true };
    }
    const promise = Promise.resolve().then(fn);
    this.inflight.set(key, promise);
    try {
      const value = await promise;
      return { value, coalesced: false };
    } finally {
      if (this.inflight.get(key) === promise) {
        this.inflight.delete(key);
      }
    }
  }
};

// src/server/services/youtubeAnalyticsService.ts
var YOUTUBE_CHANNELS_ENDPOINT = "https://www.googleapis.com/youtube/v3/channels";
var YOUTUBE_PLAYLIST_ITEMS_ENDPOINT = "https://www.googleapis.com/youtube/v3/playlistItems";
var YOUTUBE_VIDEOS_ENDPOINT = "https://www.googleapis.com/youtube/v3/videos";
var YOUTUBE_ANALYTICS_REPORTS_ENDPOINT = "https://youtubeanalytics.googleapis.com/v2/reports";
var API_TIMEOUT_MS = 1e4;
var YOUTUBE_VIDEO_BATCH_SIZE = 50;
var MAX_PLAYLIST_PAGES = 2;
var MAX_PLAYLIST_PAGE_SIZE = 50;
var VIDEO_ID_RE = /^[A-Za-z0-9_-]{6,32}$/;
var PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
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
var YOUTUBE_REALTIME_LIMITATION_NOTE = "YouTube Studio's 60-minute and 48-hour realtime reports are not available via official public APIs. Data API v3 counters below represent latest cumulative lifetime totals, and any delta shown is strictly an observed change between two fetched snapshots.";
var YOUTUBE_REPORTING_TIMEZONE = "America/Los_Angeles";
var YOUTUBE_REPORTING_DELAY_NOTE = "YouTube Analytics reports daily metrics in Pacific Time (PT). Recent dates are commonly delayed 24\u201372 hours, and days with no finalized activity may be omitted by Google.";
function buildPreviousUtcDateRange(startDate, endDate) {
  const dayMs = 24 * 60 * 60 * 1e3;
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  const lengthDays = Math.max(1, Math.floor((endMs - startMs) / dayMs) + 1);
  const prevEndMs = startMs - dayMs;
  const prevStartMs = prevEndMs - (lengthDays - 1) * dayMs;
  return {
    startDate: new Date(prevStartMs).toISOString().slice(0, 10),
    endDate: new Date(prevEndMs).toISOString().slice(0, 10)
  };
}
function buildUtcDateRange(days, referenceDate = /* @__PURE__ */ new Date()) {
  const clampedDays = Math.max(1, Math.min(MAX_DATE_RANGE_DAYS, Math.trunc(days)));
  const end = new Date(
    Date.UTC(referenceDate.getUTCFullYear(), referenceDate.getUTCMonth(), referenceDate.getUTCDate() - 1)
  );
  const start = new Date(end.getTime() - (clampedDays - 1) * 24 * 60 * 60 * 1e3);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10)
  };
}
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
      contentDetails: z.object({
        relatedPlaylists: z.object({
          uploads: z.string().max(64).optional()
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
  const { result } = await withHttpRetry(
    async () => {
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
        return {
          ok: resp.ok,
          status: resp.status,
          data,
          retryAfterHeader: resp.headers?.get?.("retry-after") ?? null
        };
      } finally {
        clearTimeout(timer);
      }
    },
    { maxRetries: 2, baseDelayMs: 150, maxDelayMs: 1500 }
  );
  return { ok: result.ok, status: result.status, data: result.data };
}
async function fetchAuthenticatedYouTubeChannel(accessToken, fetchFn = fetch) {
  const url = new URL(YOUTUBE_CHANNELS_ENDPOINT);
  url.searchParams.set("part", "snippet,statistics,contentDetails");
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
  const rawUploadsId = first.contentDetails?.relatedPlaylists?.uploads;
  const uploadsPlaylistId = typeof rawUploadsId === "string" && PLAYLIST_ID_RE.test(rawUploadsId) ? rawUploadsId : null;
  return {
    channelId: first.id,
    title: first.snippet?.title || "YouTube Channel",
    customUrl: first.snippet?.customUrl || null,
    thumbnailUrl: safeHttpsThumbnail(thumbRaw),
    publishedAt: first.snippet?.publishedAt || null,
    hiddenSubscriberCount,
    uploadsPlaylistId,
    statistics: {
      viewCount: parseOptionalCount(first.statistics?.viewCount),
      subscriberCount: hiddenSubscriberCount ? null : parseOptionalCount(first.statistics?.subscriberCount),
      videoCount: parseOptionalCount(first.statistics?.videoCount)
    }
  };
}
function parseIso8601DurationSeconds(raw) {
  if (!raw || typeof raw !== "string") return null;
  const match = raw.trim().match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!match) return null;
  const days = match[1] ? Number(match[1]) : 0;
  const hours = match[2] ? Number(match[2]) : 0;
  const mins = match[3] ? Number(match[3]) : 0;
  const secs = match[4] ? Number(match[4]) : 0;
  if (!match[1] && !match[2] && !match[3] && !match[4]) return null;
  const total = days * 86400 + hours * 3600 + mins * 60 + secs;
  return Number.isFinite(total) && total >= 0 ? Math.trunc(total) : null;
}
var playlistItemsResponseSchema = z.object({
  nextPageToken: z.string().max(256).optional(),
  items: z.array(
    z.object({
      contentDetails: z.object({
        videoId: z.string().optional(),
        videoPublishedAt: z.string().max(64).optional()
      }).optional(),
      snippet: z.object({
        publishedAt: z.string().max(64).optional(),
        resourceId: z.object({
          kind: z.string().optional(),
          videoId: z.string().optional()
        }).optional()
      }).optional()
    })
  ).optional()
});
async function fetchUploadsPlaylistVideoIds(accessToken, uploadsPlaylistId, options = {}, fetchFn = fetch) {
  if (!PLAYLIST_ID_RE.test(uploadsPlaylistId)) {
    throw new YouTubeApiError("api_unavailable", "Invalid uploads playlist identifier.", 400);
  }
  const maxVideos = Math.max(1, Math.min(100, Math.trunc(options.maxVideos ?? 25)));
  const maxPages = Math.max(1, Math.min(MAX_PLAYLIST_PAGES, Math.trunc(options.maxPages ?? MAX_PLAYLIST_PAGES)));
  const discovered = /* @__PURE__ */ new Set();
  const seenPageTokens = /* @__PURE__ */ new Set();
  let pageToken;
  let pagesFetched = 0;
  let hasMore = false;
  while (pagesFetched < maxPages && discovered.size < maxVideos) {
    const remaining = maxVideos - discovered.size;
    const pageSize = Math.max(1, Math.min(MAX_PLAYLIST_PAGE_SIZE, remaining));
    const url = new URL(YOUTUBE_PLAYLIST_ITEMS_ENDPOINT);
    url.searchParams.set("part", "snippet,contentDetails");
    url.searchParams.set("playlistId", uploadsPlaylistId);
    url.searchParams.set("maxResults", String(pageSize));
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }
    let result;
    try {
      result = await fetchJsonWithTimeout(fetchFn, url.toString(), accessToken);
    } catch {
      logSecurityEvent("warn", "youtube_api_error", {
        endpoint: "playlist_items",
        category: "network_error"
      });
      throw new YouTubeApiError(
        "api_unavailable",
        "Unable to reach YouTube Data API playlist endpoint right now.",
        502
      );
    }
    if (!result.ok) {
      const apiErr = classifyGoogleApiError(result.status, result.data, "channels");
      logSecurityEvent("warn", "youtube_api_error", {
        endpoint: "playlist_items",
        category: apiErr.code,
        httpStatus: result.status
      });
      throw apiErr;
    }
    const parsed = playlistItemsResponseSchema.safeParse(result.data);
    if (!parsed.success) {
      throw new YouTubeApiError(
        "api_unavailable",
        "Unexpected response format from YouTube playlistItems API.",
        502
      );
    }
    pagesFetched += 1;
    for (const item of parsed.data.items || []) {
      const rawId = item.contentDetails?.videoId || item.snippet?.resourceId?.videoId;
      if (typeof rawId === "string" && VIDEO_ID_RE.test(rawId)) {
        discovered.add(rawId);
        if (discovered.size >= maxVideos) break;
      }
    }
    const nextToken = parsed.data.nextPageToken?.trim();
    if (!nextToken) {
      hasMore = false;
      break;
    }
    if (seenPageTokens.has(nextToken)) {
      hasMore = false;
      break;
    }
    seenPageTokens.add(nextToken);
    pageToken = nextToken;
    hasMore = true;
  }
  return {
    videoIds: Array.from(discovered),
    pagesFetched,
    hasMore
  };
}
var videosListResponseSchema = z.object({
  items: z.array(
    z.object({
      id: z.string().min(2).max(64),
      snippet: z.object({
        title: z.string().max(300).optional(),
        publishedAt: z.string().max(64).optional(),
        thumbnails: z.object({
          maxres: z.object({ url: z.string().optional() }).optional(),
          high: z.object({ url: z.string().optional() }).optional(),
          medium: z.object({ url: z.string().optional() }).optional(),
          default: z.object({ url: z.string().optional() }).optional()
        }).optional()
      }).optional(),
      contentDetails: z.object({
        duration: z.string().max(64).optional()
      }).optional(),
      status: z.object({
        privacyStatus: z.string().max(32).optional()
      }).optional(),
      statistics: z.object({
        viewCount: z.string().optional(),
        likeCount: z.string().optional(),
        commentCount: z.string().optional()
      }).optional()
    })
  ).optional()
});
async function fetchYouTubeVideosBatch(accessToken, videoIds, fetchFn = fetch) {
  const uniqueIds = Array.from(
    new Set(videoIds.map((id) => id.trim()).filter((id) => VIDEO_ID_RE.test(id)))
  );
  if (uniqueIds.length === 0) return [];
  const collected = [];
  for (let offset = 0; offset < uniqueIds.length; offset += YOUTUBE_VIDEO_BATCH_SIZE) {
    const chunk = uniqueIds.slice(offset, offset + YOUTUBE_VIDEO_BATCH_SIZE);
    const url = new URL(YOUTUBE_VIDEOS_ENDPOINT);
    url.searchParams.set("part", "statistics,snippet,contentDetails,status");
    url.searchParams.set("id", chunk.join(","));
    let result;
    try {
      result = await fetchJsonWithTimeout(fetchFn, url.toString(), accessToken);
    } catch {
      logSecurityEvent("warn", "youtube_api_error", {
        endpoint: "videos",
        category: "network_error"
      });
      throw new YouTubeApiError(
        "api_unavailable",
        "Unable to reach YouTube Data API videos endpoint right now.",
        502
      );
    }
    if (!result.ok) {
      const apiErr = classifyGoogleApiError(result.status, result.data, "channels");
      logSecurityEvent("warn", "youtube_api_error", {
        endpoint: "videos",
        category: apiErr.code,
        httpStatus: result.status
      });
      throw apiErr;
    }
    const parsed = videosListResponseSchema.safeParse(result.data);
    if (!parsed.success) {
      throw new YouTubeApiError(
        "api_unavailable",
        "Unexpected response format from YouTube videos API.",
        502
      );
    }
    for (const item of parsed.data.items || []) {
      const thumbRaw = item.snippet?.thumbnails?.medium?.url || item.snippet?.thumbnails?.high?.url || item.snippet?.thumbnails?.default?.url;
      const durationIso = item.contentDetails?.duration || null;
      collected.push({
        videoId: item.id,
        title: item.snippet?.title || "Untitled video",
        publishedAt: item.snippet?.publishedAt || null,
        thumbnailUrl: safeHttpsThumbnail(thumbRaw),
        durationIso,
        durationSeconds: parseIso8601DurationSeconds(durationIso || void 0),
        privacyStatus: item.status?.privacyStatus || null,
        viewCount: parseOptionalCount(item.statistics?.viewCount),
        likeCount: parseOptionalCount(item.statistics?.likeCount),
        commentCount: parseOptionalCount(item.statistics?.commentCount),
        observedChanges: null
      });
    }
  }
  return collected.sort((a, b) => {
    const aTime = a.publishedAt || "";
    const bTime = b.publishedAt || "";
    return bTime.localeCompare(aTime);
  });
}
async function fetchLatestYouTubeChannelSnapshot(accessToken, options = {}, fetchFn = fetch) {
  const requestedLimit = Math.max(1, Math.min(50, Math.trunc(options.maxVideos ?? 25)));
  const channel = await fetchAuthenticatedYouTubeChannel(accessToken, fetchFn);
  let videoIds = [];
  let pagesFetched = 0;
  let hasMore = false;
  let videos = [];
  if (channel.uploadsPlaylistId) {
    const discovered = await fetchUploadsPlaylistVideoIds(
      accessToken,
      channel.uploadsPlaylistId,
      { maxVideos: requestedLimit },
      fetchFn
    );
    videoIds = discovered.videoIds;
    pagesFetched = discovered.pagesFetched;
    hasMore = discovered.hasMore;
    if (videoIds.length > 0) {
      videos = await fetchYouTubeVideosBatch(accessToken, videoIds, fetchFn);
    }
  }
  return {
    fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
    channel,
    videos,
    pagination: {
      requestedLimit,
      discoveredCount: videoIds.length,
      returnedCount: videos.length,
      pagesFetched,
      hasMore
    },
    realtimeLimitationNote: YOUTUBE_REALTIME_LIMITATION_NOTE
  };
}
function validateAnalyticsDateRange(startDateRaw, endDateRaw) {
  const defaultRange = buildUtcDateRange(28);
  const startDate = typeof startDateRaw === "string" && startDateRaw.trim() ? startDateRaw.trim() : defaultRange.startDate;
  const endDate = typeof endDateRaw === "string" && endDateRaw.trim() ? endDateRaw.trim() : defaultRange.endDate;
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
  const nowMs = Date.now();
  if (endMs > nowMs + 24 * 60 * 60 * 1e3) {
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
  const dayIdx = idx("day");
  const readMetric = (row, name) => {
    const colIdx = idx(name);
    if (colIdx < 0) return 0;
    return toFiniteNumber(row[colIdx]);
  };
  const rows = dayIdx < 0 ? [] : (parsed.data.rows || []).map((row) => ({
    date: String(row[dayIdx] ?? ""),
    views: readMetric(row, "views"),
    estimatedMinutesWatched: readMetric(row, "estimatedMinutesWatched"),
    averageViewDurationSeconds: readMetric(row, "averageViewDuration"),
    likes: readMetric(row, "likes"),
    comments: readMetric(row, "comments"),
    subscribersGained: readMetric(row, "subscribersGained"),
    subscribersLost: readMetric(row, "subscribersLost")
  })).filter((row) => DATE_RE.test(row.date)).sort((a, b) => a.date.localeCompare(b.date));
  const startMs = Date.parse(`${range.startDate}T00:00:00Z`);
  const endMs = Date.parse(`${range.endDate}T00:00:00Z`);
  const requestedDays = Math.max(1, Math.floor((endMs - startMs) / (24 * 60 * 60 * 1e3)) + 1);
  const returnedDays = rows.length;
  const missingDays = Math.max(0, requestedDays - returnedDays);
  const earliestReturnedDate = rows.length > 0 ? rows[0].date : null;
  const latestReturnedDate = rows.length > 0 ? rows[rows.length - 1].date : null;
  return {
    startDate: range.startDate,
    endDate: range.endDate,
    earliestReturnedDate,
    latestReturnedDate,
    requestedDays,
    returnedDays,
    missingDays,
    reportingTimezone: YOUTUBE_REPORTING_TIMEZONE,
    reportingDelayNote: YOUTUBE_REPORTING_DELAY_NOTE,
    fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
    metricsAvailable: returnedDays > 0,
    rows
  };
}

// src/server/services/youtubeSnapshotCache.ts
var LATEST_SNAPSHOT_TTL_MS = 10 * 60 * 1e3;
var LATEST_STALE_MAX_AGE_MS = 24 * 60 * 60 * 1e3;
var MANUAL_REFRESH_COOLDOWN_MS = 60 * 1e3;
var DAILY_REPORT_TTL_MS = 30 * 60 * 1e3;
var DAILY_STALE_MAX_AGE_MS = 24 * 60 * 60 * 1e3;
var MAX_LATEST_ENTRIES = 200;
var MAX_DAILY_ENTRIES = 600;
function isQuotaOrTransientError(err) {
  return err instanceof YouTubeApiError && (err.code === "quota_exceeded" || err.code === "api_unavailable");
}
function logBackgroundRefreshFailure(endpoint, err) {
  if (err instanceof YouTubeApiError) {
    logSecurityEvent("warn", "youtube_api_error", {
      endpoint,
      phase: "background_revalidate",
      category: err.code,
      httpStatus: err.httpStatus
    });
    return;
  }
  logSecurityEvent("warn", "youtube_api_error", {
    endpoint,
    phase: "background_revalidate",
    category: "api_unavailable",
    errorName: err instanceof Error ? err.name : "UnknownError"
  });
}
function computeDelta(curr, prev) {
  if (typeof curr !== "number" || typeof prev !== "number") return null;
  if (!Number.isFinite(curr) || !Number.isFinite(prev)) return null;
  return curr - prev;
}
function computeAgeSeconds(fetchedAtIso, nowMs) {
  const ts = Date.parse(fetchedAtIso);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.floor((nowMs - ts) / 1e3));
}
function extractBaseline(snapshot) {
  return {
    fetchedAt: snapshot.fetchedAt,
    channel: {
      viewCount: snapshot.channel.statistics.viewCount,
      subscriberCount: snapshot.channel.statistics.subscriberCount,
      videoCount: snapshot.channel.statistics.videoCount
    },
    videos: snapshot.videos.map((v) => [
      v.videoId,
      { viewCount: v.viewCount, likeCount: v.likeCount, commentCount: v.commentCount }
    ])
  };
}
function applyObservedChanges(fresh, baseline) {
  if (!baseline) {
    return {
      snapshot: {
        ...fresh,
        videos: fresh.videos.map((v) => ({ ...v, observedChanges: null }))
      },
      channelObservedChanges: null
    };
  }
  const prevVideos = new Map(baseline.videos);
  const videosWithChanges = fresh.videos.map((v) => {
    const prev = prevVideos.get(v.videoId);
    if (!prev) {
      return { ...v, observedChanges: null };
    }
    return {
      ...v,
      observedChanges: {
        previousFetchedAt: baseline.fetchedAt,
        viewDelta: computeDelta(v.viewCount, prev.viewCount),
        likeDelta: computeDelta(v.likeCount, prev.likeCount),
        commentDelta: computeDelta(v.commentCount, prev.commentCount)
      }
    };
  });
  const channelObservedChanges = {
    previousFetchedAt: baseline.fetchedAt,
    viewDelta: computeDelta(fresh.channel.statistics.viewCount, baseline.channel.viewCount),
    likeDelta: null,
    commentDelta: null
  };
  return {
    snapshot: {
      ...fresh,
      videos: videosWithChanges
    },
    channelObservedChanges
  };
}
function enforceBound(map, maxEntries) {
  if (map.size < maxEntries) return;
  const oldestKey = map.keys().next().value;
  if (oldestKey !== void 0) {
    map.delete(oldestKey);
  }
}
var YouTubeSnapshotCache = class {
  constructor(options = {}) {
    this.latestEntries = /* @__PURE__ */ new Map();
    this.dailyEntries = /* @__PURE__ */ new Map();
    this.accountRedisKeys = /* @__PURE__ */ new Map();
    this.singleFlight = new SingleFlightMap();
    this.latestTtlMs = options.latestTtlMs ?? LATEST_SNAPSHOT_TTL_MS;
    this.latestStaleMaxAgeMs = options.latestStaleMaxAgeMs ?? LATEST_STALE_MAX_AGE_MS;
    this.refreshCooldownMs = options.refreshCooldownMs ?? MANUAL_REFRESH_COOLDOWN_MS;
    this.dailyTtlMs = options.dailyTtlMs ?? DAILY_REPORT_TTL_MS;
    this.dailyStaleMaxAgeMs = options.dailyStaleMaxAgeMs ?? DAILY_STALE_MAX_AGE_MS;
    this.nowFn = options.nowFn ?? Date.now;
    this.redisClient = options.redisClient;
    this.enableRedis = options.enableRedis ?? true;
  }
  ownerKeyPrefix(sessionOwnerId, accountId) {
    return accountId ? `${sessionOwnerId}:${accountId}:` : `${sessionOwnerId}:`;
  }
  latestKey(sessionOwnerId, accountId, maxVideos) {
    return `${sessionOwnerId}:${accountId}:v:${maxVideos}`;
  }
  dailyKey(sessionOwnerId, accountId, startDate, endDate) {
    return `${sessionOwnerId}:${accountId}:d:${startDate}:${endDate}`;
  }
  toRedisKey(localKey) {
    return `cp:yt:v1:${sha256Hex(localKey).slice(0, 32)}`;
  }
  trackRedisKey(sessionOwnerId, accountId, redisKey) {
    const scope = this.ownerKeyPrefix(sessionOwnerId, accountId);
    let set = this.accountRedisKeys.get(scope);
    if (!set) {
      if (this.accountRedisKeys.size >= 500) {
        const first = this.accountRedisKeys.keys().next().value;
        if (first) this.accountRedisKeys.delete(first);
      }
      set = /* @__PURE__ */ new Set();
      this.accountRedisKeys.set(scope, set);
    }
    set.add(redisKey);
  }
  async readLatest(key) {
    const mem = this.latestEntries.get(key);
    if (mem) {
      return { entry: mem, layer: "memory" };
    }
    if (!this.enableRedis) return null;
    const fromRedis = await getRedisJson(this.toRedisKey(key), this.redisClient);
    if (fromRedis && fromRedis.snapshot && typeof fromRedis.fetchedAtMs === "number") {
      enforceBound(this.latestEntries, MAX_LATEST_ENTRIES);
      this.latestEntries.set(key, fromRedis);
      return { entry: fromRedis, layer: "redis" };
    }
    return null;
  }
  async readDaily(key) {
    const mem = this.dailyEntries.get(key);
    if (mem) {
      return { entry: mem, layer: "memory" };
    }
    if (!this.enableRedis) return null;
    const fromRedis = await getRedisJson(this.toRedisKey(key), this.redisClient);
    if (fromRedis && fromRedis.report && typeof fromRedis.fetchedAtMs === "number") {
      enforceBound(this.dailyEntries, MAX_DAILY_ENTRIES);
      this.dailyEntries.set(key, fromRedis);
      return { entry: fromRedis, layer: "redis" };
    }
    return null;
  }
  async storeLatest(sessionOwnerId, accountId, key, entry) {
    this.latestEntries.delete(key);
    enforceBound(this.latestEntries, MAX_LATEST_ENTRIES);
    this.latestEntries.set(key, entry);
    if (this.enableRedis) {
      const rKey = this.toRedisKey(key);
      this.trackRedisKey(sessionOwnerId, accountId, rKey);
      await setRedisJson(rKey, entry, this.latestStaleMaxAgeMs, this.redisClient);
    }
  }
  async storeDaily(sessionOwnerId, accountId, key, entry) {
    this.dailyEntries.delete(key);
    enforceBound(this.dailyEntries, MAX_DAILY_ENTRIES);
    this.dailyEntries.set(key, entry);
    if (this.enableRedis) {
      const rKey = this.toRedisKey(key);
      this.trackRedisKey(sessionOwnerId, accountId, rKey);
      await setRedisJson(rKey, entry, this.dailyStaleMaxAgeMs, this.redisClient);
    }
  }
  refreshLatestUpstream(sessionOwnerId, accountId, key, existing, fetcher) {
    return this.singleFlight.run(`yt:latest:${key}`, async () => {
      const rawFresh = await fetcher();
      const fetchedAtMs = this.nowFn();
      const normalizedFresh = {
        ...rawFresh,
        fetchedAt: rawFresh.fetchedAt || new Date(fetchedAtMs).toISOString()
      };
      const previousBaseline = existing ? extractBaseline(existing.snapshot) : null;
      const { snapshot, channelObservedChanges } = applyObservedChanges(
        normalizedFresh,
        previousBaseline
      );
      const entry = {
        snapshot,
        fetchedAtMs,
        expiresAtMs: fetchedAtMs + this.latestTtlMs,
        baselineForDeltas: previousBaseline,
        channelObservedChanges
      };
      await this.storeLatest(sessionOwnerId, accountId, key, entry);
      return entry;
    });
  }
  refreshDailyUpstream(sessionOwnerId, accountId, key, fetcher) {
    return this.singleFlight.run(`yt:daily:${key}`, async () => {
      const report = await fetcher();
      const fetchedAtMs = this.nowFn();
      const entry = {
        report,
        fetchedAtMs,
        expiresAtMs: fetchedAtMs + this.dailyTtlMs
      };
      await this.storeDaily(sessionOwnerId, accountId, key, entry);
      return entry;
    });
  }
  async getOrFetchLatest(params, fetcher) {
    const key = this.latestKey(params.sessionOwnerId, params.accountId, params.maxVideos);
    const now = this.nowFn();
    const cached2 = await this.readLatest(key);
    const existing = cached2?.entry ?? null;
    const layer = cached2?.layer ?? "memory";
    if (existing) {
      const elapsedMs = now - existing.fetchedAtMs;
      if (!params.forceRefresh && existing.expiresAtMs > now) {
        return {
          snapshot: existing.snapshot,
          cacheStatus: "cache_hit",
          cacheLayer: layer,
          stale: false,
          throttled: false,
          retryAfterSeconds: 0,
          ageSeconds: computeAgeSeconds(existing.snapshot.fetchedAt, now),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          previousFetchedAt: existing.baselineForDeltas?.fetchedAt || null,
          channelObservedChanges: existing.channelObservedChanges,
          refreshError: null,
          backgroundRefreshTriggered: false,
          coalesced: false
        };
      }
      if (params.forceRefresh && elapsedMs < this.refreshCooldownMs) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((this.refreshCooldownMs - elapsedMs) / 1e3)
        );
        return {
          snapshot: existing.snapshot,
          cacheStatus: "throttled",
          cacheLayer: layer,
          stale: existing.expiresAtMs <= now,
          throttled: true,
          retryAfterSeconds,
          ageSeconds: computeAgeSeconds(existing.snapshot.fetchedAt, now),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          previousFetchedAt: existing.baselineForDeltas?.fetchedAt || null,
          channelObservedChanges: existing.channelObservedChanges,
          refreshError: null,
          backgroundRefreshTriggered: false,
          coalesced: false
        };
      }
      if (!params.forceRefresh && params.allowBackgroundRevalidate && existing.expiresAtMs <= now && elapsedMs < this.latestStaleMaxAgeMs) {
        const flightKey = `yt:latest:${key}`;
        const alreadyRefreshing = this.singleFlight.has(flightKey);
        if (!alreadyRefreshing) {
          void this.refreshLatestUpstream(
            params.sessionOwnerId,
            params.accountId,
            key,
            existing,
            fetcher
          ).catch((err) => {
            logBackgroundRefreshFailure("latest_snapshot", err);
          });
        }
        return {
          snapshot: existing.snapshot,
          cacheStatus: "stale_fallback",
          cacheLayer: layer,
          stale: true,
          throttled: false,
          retryAfterSeconds: 0,
          ageSeconds: computeAgeSeconds(existing.snapshot.fetchedAt, now),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          previousFetchedAt: existing.baselineForDeltas?.fetchedAt || null,
          channelObservedChanges: existing.channelObservedChanges,
          refreshError: null,
          backgroundRefreshTriggered: true,
          coalesced: alreadyRefreshing
        };
      }
    }
    try {
      const { value: entry, coalesced } = await this.refreshLatestUpstream(
        params.sessionOwnerId,
        params.accountId,
        key,
        existing,
        fetcher
      );
      return {
        snapshot: entry.snapshot,
        cacheStatus: "fresh",
        cacheLayer: "upstream",
        stale: false,
        throttled: false,
        retryAfterSeconds: 0,
        ageSeconds: computeAgeSeconds(entry.snapshot.fetchedAt, this.nowFn()),
        expiresAt: new Date(entry.expiresAtMs).toISOString(),
        previousFetchedAt: entry.baselineForDeltas?.fetchedAt || null,
        channelObservedChanges: entry.channelObservedChanges,
        refreshError: null,
        backgroundRefreshTriggered: false,
        coalesced
      };
    } catch (err) {
      if (existing && isQuotaOrTransientError(err)) {
        return {
          snapshot: existing.snapshot,
          cacheStatus: "stale_fallback",
          cacheLayer: layer,
          stale: true,
          throttled: false,
          retryAfterSeconds: 0,
          ageSeconds: computeAgeSeconds(existing.snapshot.fetchedAt, this.nowFn()),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          previousFetchedAt: existing.baselineForDeltas?.fetchedAt || null,
          channelObservedChanges: existing.channelObservedChanges,
          refreshError: {
            code: err.code,
            message: err.message
          },
          backgroundRefreshTriggered: false,
          coalesced: false
        };
      }
      throw err;
    }
  }
  async getOrFetchDaily(params, fetcher) {
    const key = this.dailyKey(
      params.sessionOwnerId,
      params.accountId,
      params.startDate,
      params.endDate
    );
    const now = this.nowFn();
    const cached2 = await this.readDaily(key);
    const existing = cached2?.entry ?? null;
    const layer = cached2?.layer ?? "memory";
    if (existing) {
      const elapsedMs = now - existing.fetchedAtMs;
      if (!params.forceRefresh && existing.expiresAtMs > now) {
        return {
          report: existing.report,
          cacheStatus: "cache_hit",
          cacheLayer: layer,
          stale: false,
          throttled: false,
          retryAfterSeconds: 0,
          ageSeconds: computeAgeSeconds(existing.report.fetchedAt, now),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          refreshError: null,
          backgroundRefreshTriggered: false,
          coalesced: false
        };
      }
      if (params.forceRefresh && elapsedMs < this.refreshCooldownMs) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((this.refreshCooldownMs - elapsedMs) / 1e3)
        );
        return {
          report: existing.report,
          cacheStatus: "throttled",
          cacheLayer: layer,
          stale: existing.expiresAtMs <= now,
          throttled: true,
          retryAfterSeconds,
          ageSeconds: computeAgeSeconds(existing.report.fetchedAt, now),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          refreshError: null,
          backgroundRefreshTriggered: false,
          coalesced: false
        };
      }
      if (!params.forceRefresh && params.allowBackgroundRevalidate && existing.expiresAtMs <= now && elapsedMs < this.dailyStaleMaxAgeMs) {
        const flightKey = `yt:daily:${key}`;
        const alreadyRefreshing = this.singleFlight.has(flightKey);
        if (!alreadyRefreshing) {
          void this.refreshDailyUpstream(
            params.sessionOwnerId,
            params.accountId,
            key,
            fetcher
          ).catch((err) => {
            logBackgroundRefreshFailure("daily_analytics", err);
          });
        }
        return {
          report: existing.report,
          cacheStatus: "stale_fallback",
          cacheLayer: layer,
          stale: true,
          throttled: false,
          retryAfterSeconds: 0,
          ageSeconds: computeAgeSeconds(existing.report.fetchedAt, now),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          refreshError: null,
          backgroundRefreshTriggered: true,
          coalesced: alreadyRefreshing
        };
      }
    }
    try {
      const { value: entry, coalesced } = await this.refreshDailyUpstream(
        params.sessionOwnerId,
        params.accountId,
        key,
        fetcher
      );
      return {
        report: entry.report,
        cacheStatus: "fresh",
        cacheLayer: "upstream",
        stale: false,
        throttled: false,
        retryAfterSeconds: 0,
        ageSeconds: computeAgeSeconds(entry.report.fetchedAt, this.nowFn()),
        expiresAt: new Date(entry.expiresAtMs).toISOString(),
        refreshError: null,
        backgroundRefreshTriggered: false,
        coalesced
      };
    } catch (err) {
      if (existing && isQuotaOrTransientError(err)) {
        return {
          report: existing.report,
          cacheStatus: "stale_fallback",
          cacheLayer: layer,
          stale: true,
          throttled: false,
          retryAfterSeconds: 0,
          ageSeconds: computeAgeSeconds(existing.report.fetchedAt, this.nowFn()),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          refreshError: {
            code: err.code,
            message: err.message
          },
          backgroundRefreshTriggered: false,
          coalesced: false
        };
      }
      throw err;
    }
  }
  /**
   * Clears cached entries (both memory and Redis) belonging strictly to a disconnected account.
   */
  invalidateAccount(sessionOwnerId, accountId) {
    const prefix = this.ownerKeyPrefix(sessionOwnerId, accountId);
    const redisKeysToDelete = [];
    for (const k of Array.from(this.latestEntries.keys())) {
      if (k.startsWith(prefix)) {
        this.latestEntries.delete(k);
        redisKeysToDelete.push(this.toRedisKey(k));
      }
    }
    for (const k of Array.from(this.dailyEntries.keys())) {
      if (k.startsWith(prefix)) {
        this.dailyEntries.delete(k);
        redisKeysToDelete.push(this.toRedisKey(k));
      }
    }
    for (const [scope, keySet] of Array.from(this.accountRedisKeys.entries())) {
      if (scope.startsWith(prefix)) {
        for (const rKey of keySet) {
          redisKeysToDelete.push(rKey);
        }
        this.accountRedisKeys.delete(scope);
      }
    }
    if (this.enableRedis && redisKeysToDelete.length > 0) {
      void delRedisKeys(Array.from(new Set(redisKeysToDelete)), this.redisClient);
    }
  }
};
var youtubeSnapshotCache = new YouTubeSnapshotCache();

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
    let nextRefreshEnc;
    if (refreshed.refreshToken) {
      nextRefreshEnc = encryptSecret(refreshed.refreshToken, aad);
    } else {
      const reenc = reencryptSecret(account.refreshTokenEncrypted, aad);
      nextRefreshEnc = reenc.rotated ? reenc.payload : void 0;
    }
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

// src/server/services/instagramAnalyticsService.ts
import { z as z4 } from "zod";

// src/server/services/instagramOAuthService.ts
import mongoose4 from "mongoose";
import { z as z3 } from "zod";
var META_DIALOG_HOST = "https://www.facebook.com";
var META_GRAPH_HOST = "https://graph.facebook.com";
var META_UNIFIED_SUAT_TOKEN_TYPE = "meta_unified_suat";
var META_UNIFIED_USER_TOKEN_TYPE = "meta_unified_user";
function isValidUnifiedInstagramTokenType(tokenType) {
  return tokenType === META_UNIFIED_SUAT_TOKEN_TYPE || tokenType === META_UNIFIED_USER_TOKEN_TYPE;
}
function evaluateInstagramConnectionRecord(record, nowMs = Date.now()) {
  if (record.status !== "active") {
    return { valid: false, reason: "inactive" };
  }
  if (!isValidUnifiedInstagramTokenType(record.tokenType)) {
    return { valid: false, reason: "reauth_required" };
  }
  const expiresMs = record.tokenExpiresAt instanceof Date ? record.tokenExpiresAt.getTime() : typeof record.tokenExpiresAt === "string" ? Date.parse(record.tokenExpiresAt) : null;
  if (record.tokenType === META_UNIFIED_USER_TOKEN_TYPE && (expiresMs === null || !Number.isFinite(expiresMs))) {
    return { valid: false, reason: "reauth_required" };
  }
  if (expiresMs !== null && (!Number.isFinite(expiresMs) || expiresMs <= nowMs + 6e4)) {
    return { valid: false, reason: "token_expired" };
  }
  return { valid: true, reason: "ok" };
}
var OUTBOUND_TIMEOUT_MS2 = 1e4;
function resolveInstagramApiVersion(override) {
  const candidate = (override ?? getServerEnv().instagramApiVersion ?? DEFAULT_INSTAGRAM_API_VERSION).trim();
  return INSTAGRAM_API_VERSION_RE.test(candidate) ? candidate : DEFAULT_INSTAGRAM_API_VERSION;
}
function getMetaUnifiedAuthEndpoint(apiVersion) {
  return `${META_DIALOG_HOST}/${resolveInstagramApiVersion(apiVersion)}/dialog/oauth`;
}
function getMetaTokenExchangeEndpoint(apiVersion) {
  return `${META_GRAPH_HOST}/${resolveInstagramApiVersion(apiVersion)}/oauth/access_token`;
}
function getMetaDebugTokenEndpoint(apiVersion) {
  return `${META_GRAPH_HOST}/${resolveInstagramApiVersion(apiVersion)}/debug_token`;
}
var InstagramOAuthError = class extends Error {
  constructor(code, safeMessage) {
    super(safeMessage);
    this.name = "InstagramOAuthError";
    this.code = code;
  }
};
function stateAad2(stateHash) {
  return `oauth-state:instagram:${stateHash}`;
}
function instagramTokenAad(sessionOwnerId) {
  return `${sessionOwnerId}:instagram`;
}
function normalizeInstagramAuthCode(rawCode) {
  return rawCode.trim().replace(/#_$/, "").trim();
}
function resolveInstagramRedirectUri() {
  const env2 = getServerEnv();
  const candidate = env2.metaRedirectUri || `${env2.appUrl}${OAUTH_CALLBACK_PATHS.instagram}`;
  const check = validateOAuthRedirectUri("instagram", candidate);
  if (!check.valid || !check.uri) {
    throw new InstagramOAuthError(
      "invalid_redirect_uri",
      "Meta Unified Login redirect URI is not properly configured on this server."
    );
  }
  return check.uri;
}
function buildMetaUnifiedLoginAuthUrl(params) {
  if (!META_LOGIN_CONFIG_ID_RE.test(params.configId)) {
    throw new InstagramOAuthError(
      "not_configured",
      "META_LOGIN_CONFIG_ID must be a numeric configuration ID from Meta App Dashboard."
    );
  }
  const url = new URL(getMetaUnifiedAuthEndpoint(params.apiVersion));
  url.searchParams.set("client_id", params.appId);
  url.searchParams.set("config_id", params.configId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("override_default_response_type", "true");
  url.searchParams.set("display", "popup");
  url.searchParams.set("prompt", "login");
  url.searchParams.set("state", params.state);
  return url.toString();
}
var mongoInstagramOAuthStateStore = {
  async create(doc) {
    await OAuthStateModel.create(doc);
  },
  async consumeAtomically(stateHash, now) {
    const consumed = await OAuthStateModel.findOneAndUpdate(
      {
        stateHash,
        platform: "instagram",
        usedAt: null,
        expiresAt: mongoose4.trusted({ $gt: now })
      },
      { $set: { usedAt: now } },
      { new: false }
    ).lean();
    if (!consumed) return null;
    return {
      stateHash: consumed.stateHash,
      sessionOwnerId: consumed.sessionOwnerId,
      existingSessionTokenHash: consumed.existingSessionTokenHash ?? null,
      browserNonceHash: consumed.browserNonceHash,
      codeVerifierEncrypted: consumed.codeVerifierEncrypted,
      redirectUri: consumed.redirectUri
    };
  }
};
async function createInstagramAuthorizationRequest(params, store = mongoInstagramOAuthStateStore) {
  const redirectCheck = validateOAuthRedirectUri("instagram", params.redirectUri);
  if (!redirectCheck.valid || !redirectCheck.uri) {
    throw new InstagramOAuthError(
      "invalid_redirect_uri",
      "Meta Unified Login redirect URI failed origin validation."
    );
  }
  const state = generateOpaqueOAuthValue();
  const browserNonce = generateOpaqueOAuthValue();
  const bindingSecret = generateOpaqueOAuthValue();
  const stateHash = sha256Hex(state);
  const browserNonceHash = sha256Hex(browserNonce);
  const expiresAt = new Date(Date.now() + OAUTH_STATE_TTL_MS);
  const authorizationUrl = buildMetaUnifiedLoginAuthUrl({
    appId: params.appId,
    configId: params.configId,
    redirectUri: redirectCheck.uri,
    state,
    apiVersion: params.apiVersion
  });
  const codeVerifierEncrypted = encryptSecret(bindingSecret, stateAad2(stateHash));
  await store.create({
    stateHash,
    platform: "instagram",
    sessionOwnerId: params.sessionOwnerId,
    existingSessionTokenHash: params.existingSessionTokenHash,
    browserNonceHash,
    codeVerifierEncrypted,
    redirectUri: redirectCheck.uri,
    expiresAt
  });
  return {
    authorizationUrl,
    redirectUri: redirectCheck.uri,
    browserNonce,
    expiresAt
  };
}
async function consumeInstagramOAuthState(params, store = mongoInstagramOAuthStateStore) {
  if (!isValidOpaqueOAuthStateFormat(params.receivedState)) {
    throw new InstagramOAuthError("invalid_state", "Invalid or missing OAuth state parameter.");
  }
  if (!params.cookieNonce || !isValidOpaqueOAuthStateFormat(params.cookieNonce)) {
    throw new InstagramOAuthError("nonce_mismatch", "Missing OAuth browser binding cookie.");
  }
  const stateHash = sha256Hex(params.receivedState);
  const consumed = await store.consumeAtomically(stateHash, /* @__PURE__ */ new Date());
  if (!consumed) {
    throw new InstagramOAuthError(
      "state_replayed_or_expired",
      "OAuth authorization request has expired or was already used."
    );
  }
  const presentedNonceHash = sha256Hex(params.cookieNonce);
  if (!timingSafeEqualHex(consumed.browserNonceHash, presentedNonceHash)) {
    throw new InstagramOAuthError(
      "nonce_mismatch",
      "OAuth browser verification failed. Please restart the connection."
    );
  }
  if (consumed.existingSessionTokenHash) {
    if (!params.currentSessionTokenHash || !timingSafeEqualHex(consumed.existingSessionTokenHash, params.currentSessionTokenHash)) {
      throw new InstagramOAuthError(
        "session_mismatch",
        "Your active session changed during authorization. Please restart from the dashboard."
      );
    }
  }
  try {
    decryptSecret(consumed.codeVerifierEncrypted, stateAad2(stateHash));
  } catch {
    throw new InstagramOAuthError("invalid_state", "Stored OAuth state integrity check failed.");
  }
  return {
    sessionOwnerId: consumed.sessionOwnerId,
    existingSessionTokenHash: consumed.existingSessionTokenHash ?? null,
    redirectUri: consumed.redirectUri
  };
}
async function fetchWithTimeout2(fetchFn, url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
var tokenExchangeSchema = z3.object({
  access_token: z3.string().min(10).max(4096),
  token_type: z3.string().max(64).optional(),
  expires_in: z3.number().finite().positive().max(86400 * 365).optional()
});
var debugTokenResponseSchema = z3.object({
  data: z3.object({
    is_valid: z3.boolean().optional(),
    type: z3.string().optional(),
    expires_at: z3.number().finite().nonnegative().optional(),
    scopes: z3.array(z3.string()).optional(),
    granular_scopes: z3.array(
      z3.object({
        scope: z3.string(),
        target_ids: z3.array(z3.string()).optional()
      })
    ).optional()
  }).optional()
});
var permissionsResponseSchema = z3.object({
  data: z3.array(
    z3.object({
      permission: z3.string(),
      status: z3.string()
    })
  ).optional()
});
async function inspectMetaTokenDiagnostics(params, fetchFn = fetch) {
  if (!params.appId || !params.appSecret) {
    return {
      inspected: false,
      isValid: null,
      tokenTypeCategory: "unknown",
      expiresAt: null,
      expiresAtReported: false,
      scopesReported: false,
      grantedScopes: [],
      assignedInstagramTargetCount: null,
      errorCode: "missing_app_credentials"
    };
  }
  try {
    const url = new URL(getMetaDebugTokenEndpoint(params.apiVersion));
    url.searchParams.set("input_token", params.accessToken);
    url.searchParams.set("access_token", `${params.appId}|${params.appSecret}`);
    const resp = await fetchWithTimeout2(
      fetchFn,
      url.toString(),
      { method: "GET", headers: { Accept: "application/json" } },
      OUTBOUND_TIMEOUT_MS2
    );
    const body = await resp.json().catch(() => null);
    if (!resp.ok) {
      return {
        inspected: true,
        isValid: null,
        tokenTypeCategory: "unknown",
        expiresAt: null,
        expiresAtReported: false,
        scopesReported: false,
        grantedScopes: [],
        assignedInstagramTargetCount: null,
        errorCode: `http_${resp.status}`
      };
    }
    const parsed = debugTokenResponseSchema.safeParse(body);
    if (!parsed.success || !parsed.data.data) {
      return {
        inspected: true,
        isValid: null,
        tokenTypeCategory: "unknown",
        expiresAt: null,
        expiresAtReported: false,
        scopesReported: false,
        grantedScopes: [],
        assignedInstagramTargetCount: null,
        errorCode: "invalid_debug_response"
      };
    }
    const info = parsed.data.data;
    const rawType = (info.type || "").toUpperCase();
    const tokenTypeCategory = rawType === "SYSTEM_USER" ? "system_user" : rawType === "USER" ? "user" : "unknown";
    const expiresAtReported = typeof info.expires_at === "number";
    const expiresAt = expiresAtReported && info.expires_at > 0 ? new Date(info.expires_at * 1e3) : null;
    const scopesReported = Array.isArray(info.scopes);
    const grantedScopes = filterAllowedReadOnlyScopes("instagram", info.scopes || []);
    const igGranular = (info.granular_scopes || []).filter(
      (g) => g.scope === "instagram_basic" || g.scope === "instagram_manage_insights"
    );
    const targetIdSet = /* @__PURE__ */ new Set();
    for (const entry of igGranular) {
      for (const id of entry.target_ids || []) {
        if (id) targetIdSet.add(id);
      }
    }
    return {
      inspected: true,
      isValid: typeof info.is_valid === "boolean" ? info.is_valid : null,
      tokenTypeCategory,
      expiresAt,
      expiresAtReported,
      scopesReported,
      grantedScopes,
      assignedInstagramTargetCount: Array.isArray(info.granular_scopes) ? targetIdSet.size : null,
      errorCode: null
    };
  } catch {
    return {
      inspected: true,
      isValid: null,
      tokenTypeCategory: "unknown",
      expiresAt: null,
      expiresAtReported: false,
      scopesReported: false,
      grantedScopes: [],
      assignedInstagramTargetCount: null,
      errorCode: "network_error"
    };
  }
}
async function exchangeMetaUnifiedAuthCode(params, fetchFn = fetch) {
  const cleanCode = normalizeInstagramAuthCode(params.code);
  if (!cleanCode) {
    throw new InstagramOAuthError(
      "token_exchange_failed",
      "Missing or invalid Meta authorization code."
    );
  }
  const version = resolveInstagramApiVersion(params.apiVersion);
  const exchangeUrl = new URL(getMetaTokenExchangeEndpoint(version));
  exchangeUrl.searchParams.set("client_id", params.appId);
  exchangeUrl.searchParams.set("client_secret", params.appSecret);
  exchangeUrl.searchParams.set("redirect_uri", params.redirectUri);
  exchangeUrl.searchParams.set("code", cleanCode);
  let resp;
  try {
    resp = await fetchWithTimeout2(
      fetchFn,
      exchangeUrl.toString(),
      { method: "GET", headers: { Accept: "application/json" } },
      OUTBOUND_TIMEOUT_MS2
    );
  } catch {
    throw new InstagramOAuthError(
      "token_exchange_failed",
      "Unable to reach Meta authorization server. Please try again."
    );
  }
  const rawBody = await resp.json().catch(() => null);
  const parsed = tokenExchangeSchema.safeParse(rawBody);
  if (!resp.ok || !parsed.success) {
    const errCode = rawBody && typeof rawBody === "object" && "error" in rawBody ? String(rawBody.error?.code ?? "unknown") : `http_${resp.status}`;
    logSecurityEvent("warn", "oauth_callback_failed", {
      platform: "instagram",
      stage: "token_exchange",
      httpStatus: resp.status,
      providerErrorCode: errCode
    });
    throw new InstagramOAuthError(
      "token_exchange_failed",
      "Meta rejected the authorization code exchange. Verify META_APP_ID, META_APP_SECRET, META_LOGIN_CONFIG_ID, and the registered redirect URI."
    );
  }
  const accessToken = parsed.data.access_token;
  const responseExpiresIn = parsed.data.expires_in;
  const diagnostics = await inspectMetaTokenDiagnostics(
    {
      accessToken,
      appId: params.appId,
      appSecret: params.appSecret,
      apiVersion: version
    },
    fetchFn
  );
  if (!diagnostics.inspected || diagnostics.errorCode !== null) {
    logSecurityEvent("warn", "oauth_callback_failed", {
      platform: "instagram",
      stage: "token_inspection",
      reason: diagnostics.errorCode || "debug_token_unavailable"
    });
    throw new InstagramOAuthError(
      "token_exchange_failed",
      "Unable to verify Meta token validity and expiration metadata. Please try again."
    );
  }
  if (diagnostics.isValid === false) {
    logSecurityEvent("warn", "oauth_callback_failed", {
      platform: "instagram",
      stage: "token_inspection",
      reason: "token_invalid"
    });
    throw new InstagramOAuthError(
      "token_revoked",
      "Meta reported that the issued authorization token is invalid or revoked."
    );
  }
  if (diagnostics.isValid !== true) {
    throw new InstagramOAuthError(
      "token_exchange_failed",
      "Meta did not confirm token validity. Please try again."
    );
  }
  const nowMs = Date.now();
  const responseExpiryDate = typeof responseExpiresIn === "number" && responseExpiresIn > 0 ? new Date(nowMs + responseExpiresIn * 1e3) : null;
  let tokenType;
  let expiresAt;
  if (diagnostics.tokenTypeCategory === "system_user") {
    tokenType = META_UNIFIED_SUAT_TOKEN_TYPE;
    if (diagnostics.expiresAt) {
      expiresAt = diagnostics.expiresAt;
    } else if (responseExpiryDate) {
      expiresAt = responseExpiryDate;
    } else if (diagnostics.expiresAtReported) {
      expiresAt = null;
    } else {
      throw new InstagramOAuthError(
        "token_exchange_failed",
        "Meta did not confirm expiration metadata for the issued System User token."
      );
    }
  } else if (diagnostics.tokenTypeCategory === "user") {
    tokenType = META_UNIFIED_USER_TOKEN_TYPE;
    expiresAt = diagnostics.expiresAt ?? responseExpiryDate;
    if (!expiresAt) {
      throw new InstagramOAuthError(
        "token_exchange_failed",
        "Meta did not provide an expiration timestamp for the issued user token."
      );
    }
  } else {
    throw new InstagramOAuthError(
      "token_exchange_failed",
      "Meta returned an unrecognized token type for Unified Login."
    );
  }
  if (expiresAt && expiresAt.getTime() <= nowMs + 6e4) {
    throw new InstagramOAuthError(
      "token_revoked",
      "The authorization token issued by Meta is already expired or expiring immediately."
    );
  }
  let rawGranted = [];
  let permissionsReported = false;
  try {
    const permUrl = new URL(`${META_GRAPH_HOST}/${version}/me/permissions`);
    const permResp = await fetchWithTimeout2(
      fetchFn,
      permUrl.toString(),
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json"
        }
      },
      OUTBOUND_TIMEOUT_MS2
    );
    if (permResp.ok) {
      const permJson = await permResp.json().catch(() => null);
      const permParsed = permissionsResponseSchema.safeParse(permJson);
      if (permParsed.success && Array.isArray(permParsed.data.data)) {
        permissionsReported = true;
        rawGranted = permParsed.data.data.filter((p) => p.status.toLowerCase() === "granted").map((p) => p.permission);
      }
    }
  } catch {
  }
  if (!permissionsReported && diagnostics.scopesReported) {
    permissionsReported = true;
    rawGranted = diagnostics.grantedScopes;
  }
  if (!permissionsReported) {
    throw new InstagramOAuthError(
      "missing_required_scope",
      "Unable to verify required Instagram read-only permissions (instagram_basic) with Meta. Please try again."
    );
  }
  const grantedScopes = filterAllowedReadOnlyScopes("instagram", rawGranted);
  if (!grantedScopes.includes("instagram_basic")) {
    throw new InstagramOAuthError(
      "missing_required_scope",
      "Required read-only permission (instagram_basic) was not granted. Please authorize instagram_basic and try again."
    );
  }
  const insightsPermissionGranted = grantedScopes.includes("instagram_manage_insights");
  return {
    accessToken,
    tokenType,
    isSystemUserToken: tokenType === META_UNIFIED_SUAT_TOKEN_TYPE,
    expiresAt,
    grantedScopes,
    permissionsReported,
    insightsPermissionGranted,
    diagnostics
  };
}
async function revokeInstagramPermissions() {
  return { supported: false, revoked: false };
}
var mongoInstagramTokenStore = {
  async getOwnedAccountWithToken({ accountId, sessionOwnerId }) {
    const doc = await ConnectedAccountModel.findOne({
      _id: accountId,
      sessionOwnerId,
      platform: "instagram",
      status: "active"
    }).select(
      "+accessTokenEncrypted sessionOwnerId externalAccountId scopes status tokenType tokenExpiresAt lastRefreshedAt analyticsPermissionGranted"
    ).lean();
    if (!doc) return null;
    return {
      id: String(doc._id),
      sessionOwnerId: doc.sessionOwnerId,
      externalAccountId: doc.externalAccountId,
      scopes: doc.scopes || [],
      status: doc.status,
      tokenType: doc.tokenType || null,
      tokenExpiresAt: doc.tokenExpiresAt || null,
      lastRefreshedAt: doc.lastRefreshedAt || null,
      analyticsPermissionGranted: Boolean(doc.analyticsPermissionGranted),
      accessTokenEncrypted: doc.accessTokenEncrypted || null
    };
  },
  async markAccountExpiredAndClearToken({ accountId, sessionOwnerId }) {
    await ConnectedAccountModel.updateOne(
      { _id: accountId, sessionOwnerId, platform: "instagram" },
      {
        $set: { status: "expired" },
        $unset: { accessTokenEncrypted: 1, refreshTokenEncrypted: 1 }
      }
    );
  }
};
async function getValidInstagramAccessToken(params, deps = {}) {
  const store = deps.store ?? mongoInstagramTokenStore;
  const nowMs = (deps.nowFn ?? Date.now)();
  const account = await store.getOwnedAccountWithToken({
    accountId: params.accountId,
    sessionOwnerId: params.sessionOwnerId
  });
  if (!account || account.status !== "active" || account.sessionOwnerId !== params.sessionOwnerId || !account.accessTokenEncrypted) {
    throw new InstagramOAuthError("account_not_found", "Connected Instagram account not found.");
  }
  if (!isValidUnifiedInstagramTokenType(account.tokenType)) {
    throw new InstagramOAuthError(
      "reauth_required",
      "This Instagram connection used an older token format and cannot be reused with Unified Login. Please reconnect."
    );
  }
  if (account.tokenType === META_UNIFIED_USER_TOKEN_TYPE && !account.tokenExpiresAt) {
    throw new InstagramOAuthError(
      "reauth_required",
      "This Instagram user token is missing expiration metadata and requires reconnection."
    );
  }
  if (account.tokenExpiresAt && account.tokenExpiresAt.getTime() <= nowMs + 6e4) {
    await store.markAccountExpiredAndClearToken({
      accountId: account.id,
      sessionOwnerId: account.sessionOwnerId
    });
    throw new InstagramOAuthError(
      "token_revoked",
      "Your Instagram authorization has expired. Please reconnect via Meta Unified Login."
    );
  }
  const aad = instagramTokenAad(account.sessionOwnerId);
  const currentToken = decryptSecret(account.accessTokenEncrypted, aad);
  return {
    accessToken: currentToken,
    externalAccountId: account.externalAccountId,
    scopes: account.scopes,
    tokenType: account.tokenType,
    insightsPermissionGranted: account.analyticsPermissionGranted,
    tokenExpiresAt: account.tokenExpiresAt || null
  };
}

// src/server/services/instagramAnalyticsService.ts
var API_TIMEOUT_MS2 = 1e4;
var DATE_RE2 = /^\d{4}-\d{2}-\d{2}$/;
var MAX_DAILY_RANGE_DAYS = 30;
function getInstagramGraphBase(apiVersion) {
  return `${META_GRAPH_HOST}/${resolveInstagramApiVersion(apiVersion)}`;
}
var InstagramApiError = class extends Error {
  constructor(code, safeMessage, httpStatus = 502) {
    super(safeMessage);
    this.name = "InstagramApiError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
};
function safeHttpsUrl(raw) {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}
var igErrorSchema = z4.object({
  error: z4.object({
    code: z4.number().optional(),
    error_subcode: z4.number().optional(),
    type: z4.string().optional()
  }).optional()
});
function classifyInstagramApiError(status, body) {
  const parsed = igErrorSchema.safeParse(body);
  const code = parsed.success ? parsed.data.error?.code : void 0;
  if (status === 401 || code === 190) {
    return new InstagramApiError(
      "token_expired",
      "Your Instagram authorization has expired or been revoked. Please reconnect via Meta Unified Login.",
      401
    );
  }
  if (status === 429 || code === 4 || code === 17 || code === 32 || code === 613) {
    return new InstagramApiError(
      "quota_exceeded",
      "Meta Graph API rate limit reached. Please try again later.",
      429
    );
  }
  if (status === 403 || code === 10 || code === 200) {
    return new InstagramApiError(
      "missing_permission",
      "Instagram insights permission (instagram_manage_insights) is missing or awaiting Meta App Review approval.",
      403
    );
  }
  if (status === 404) {
    return new InstagramApiError(
      "account_not_found",
      "No assigned Instagram Professional account was found.",
      404
    );
  }
  return new InstagramApiError(
    "api_unavailable",
    "Unable to retrieve Instagram data from Meta Graph API right now.",
    502
  );
}
async function fetchInstagramJson(fetchFn, url, accessToken) {
  const { result } = await withHttpRetry(
    async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS2);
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
        return {
          ok: resp.ok,
          status: resp.status,
          data,
          retryAfterHeader: resp.headers?.get?.("retry-after") ?? null
        };
      } finally {
        clearTimeout(timer);
      }
    },
    { maxRetries: 2, baseDelayMs: 150, maxDelayMs: 1500 }
  );
  return { ok: result.ok, status: result.status, data: result.data };
}
var assignedAccountEntrySchema = z4.object({
  id: z4.string(),
  username: z4.string().optional(),
  name: z4.string().optional(),
  profile_picture_url: z4.string().optional(),
  followers_count: z4.number().finite().nonnegative().optional(),
  follows_count: z4.number().finite().nonnegative().optional(),
  media_count: z4.number().finite().nonnegative().optional()
});
var assignedAccountsResponseSchema = z4.object({
  data: z4.array(assignedAccountEntrySchema).optional()
});
async function fetchAssignedInstagramAccounts(accessToken, fetchFn = fetch, apiVersion) {
  const graphBase = getInstagramGraphBase(apiVersion);
  const url = new URL(`${graphBase}/me/assigned_instagram_accounts`);
  url.searchParams.set(
    "fields",
    "id,username,name,profile_picture_url,followers_count,follows_count,media_count"
  );
  let result;
  try {
    result = await fetchInstagramJson(fetchFn, url.toString(), accessToken);
  } catch {
    throw new InstagramApiError(
      "api_unavailable",
      "Unable to reach Meta Graph API right now.",
      502
    );
  }
  if (!result.ok) {
    const err = classifyInstagramApiError(result.status, result.data);
    logSecurityEvent("warn", "instagram_api_error", {
      platform: "instagram",
      endpoint: "assigned_instagram_accounts",
      category: err.code,
      httpStatus: result.status
    });
    throw err;
  }
  const parsed = assignedAccountsResponseSchema.safeParse(result.data);
  if (!parsed.success) {
    throw new InstagramApiError(
      "api_unavailable",
      "Unexpected response from Meta assigned Instagram accounts endpoint.",
      502
    );
  }
  const accounts = [];
  for (const item of parsed.data.data || []) {
    const id = item.id.trim();
    if (!/^\d{5,32}$/.test(id)) continue;
    accounts.push({
      igUserId: id,
      username: item.username || id,
      name: item.name || item.username || "Instagram Professional Account",
      accountType: "professional",
      profilePictureUrl: safeHttpsUrl(item.profile_picture_url),
      followersCount: typeof item.followers_count === "number" ? Math.trunc(item.followers_count) : null,
      followsCount: typeof item.follows_count === "number" ? Math.trunc(item.follows_count) : null,
      mediaCount: typeof item.media_count === "number" ? Math.trunc(item.media_count) : null
    });
  }
  return accounts;
}
async function fetchConnectedInstagramAccount(accessToken, fetchFn = fetch, apiVersion, preferredIgUserId) {
  const accounts = await fetchAssignedInstagramAccounts(accessToken, fetchFn, apiVersion);
  if (accounts.length === 0) {
    logSecurityEvent("warn", "instagram_api_error", {
      platform: "instagram",
      endpoint: "assigned_instagram_accounts",
      category: "empty_assigned_accounts",
      httpStatus: 200
    });
    throw new InstagramApiError(
      "account_not_found",
      "No Instagram Professional account was assigned in your Meta Business Portfolio during Unified Login. Ensure you selected a Business Portfolio and assigned a Creator or Business Instagram account (note: in Development Mode Meta may return an empty list if the portfolio or app role does not match).",
      404
    );
  }
  if (preferredIgUserId) {
    const matched = accounts.find((a) => a.igUserId === preferredIgUserId);
    if (!matched) {
      logSecurityEvent("warn", "instagram_api_error", {
        platform: "instagram",
        endpoint: "assigned_instagram_accounts",
        category: "preferred_account_mismatch",
        httpStatus: 200
      });
      throw new InstagramApiError(
        "account_not_found",
        "The previously connected Instagram Professional account is no longer assigned to this Meta authorization. Please reconnect.",
        404
      );
    }
    return matched;
  }
  return accounts[0];
}
function validateInstagramDateRange(startDateRaw, endDateRaw) {
  const today = /* @__PURE__ */ new Date();
  const defaultEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const defaultStart = new Date(defaultEnd.getTime() - 27 * 24 * 60 * 60 * 1e3);
  const startDate = typeof startDateRaw === "string" && startDateRaw.trim() ? startDateRaw.trim() : defaultStart.toISOString().slice(0, 10);
  const endDate = typeof endDateRaw === "string" && endDateRaw.trim() ? endDateRaw.trim() : defaultEnd.toISOString().slice(0, 10);
  if (!DATE_RE2.test(startDate) || !DATE_RE2.test(endDate)) {
    throw new InstagramApiError("invalid_date_range", "Dates must use YYYY-MM-DD format.", 400);
  }
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
    throw new InstagramApiError(
      "invalid_date_range",
      "startDate must be a valid date on or before endDate.",
      400
    );
  }
  const requestedDays = Math.floor((endMs - startMs) / (24 * 60 * 60 * 1e3)) + 1;
  if (requestedDays > MAX_DAILY_RANGE_DAYS) {
    throw new InstagramApiError(
      "invalid_date_range",
      `Instagram daily insights requests support up to ${MAX_DAILY_RANGE_DAYS} days per window.`,
      400
    );
  }
  return {
    startDate,
    endDate,
    sinceUnix: Math.floor(startMs / 1e3),
    untilUnix: Math.floor((endMs + 24 * 60 * 60 * 1e3) / 1e3),
    requestedDays
  };
}
var insightsResponseSchema = z4.object({
  data: z4.array(
    z4.object({
      name: z4.string(),
      values: z4.array(
        z4.object({
          value: z4.union([z4.number(), z4.string()]).optional(),
          end_time: z4.string().optional()
        })
      ).optional(),
      total_value: z4.object({
        value: z4.union([z4.number(), z4.string()]).optional()
      }).optional()
    })
  ).optional()
});
function parseNumericMetric(raw) {
  if (raw === void 0) return null;
  const num = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(num) ? num : null;
}
async function fetchInstagramDailyInsights(accessToken, igUserId, params, fetchFn = fetch, apiVersion) {
  if (!/^\d{5,32}$/.test(igUserId)) {
    throw new InstagramApiError("account_not_found", "Invalid Instagram account identifier.", 400);
  }
  const version = resolveInstagramApiVersion(apiVersion);
  const graphBase = getInstagramGraphBase(version);
  const range = validateInstagramDateRange(params.startDate, params.endDate);
  const byDate = /* @__PURE__ */ new Map();
  const summaryTotals = {
    views: null,
    reach: null,
    accountsEngaged: null,
    totalInteractions: null,
    profileViews: null,
    profileLinksTaps: null
  };
  const queries = [
    { metric: "reach", metricType: "time_series" },
    { metric: "follower_count", metricType: "time_series" },
    { metric: "views", metricType: "total_value" },
    { metric: "accounts_engaged", metricType: "total_value" },
    { metric: "total_interactions", metricType: "total_value" },
    { metric: "profile_views", metricType: "total_value" },
    { metric: "profile_links_taps", metricType: "total_value" }
  ];
  let lastError = null;
  let anySuccess = false;
  for (const query of queries) {
    const url = new URL(`${graphBase}/${encodeURIComponent(igUserId)}/insights`);
    url.searchParams.set("metric", query.metric);
    url.searchParams.set("period", "day");
    url.searchParams.set("metric_type", query.metricType);
    url.searchParams.set("since", String(range.sinceUnix));
    url.searchParams.set("until", String(range.untilUnix));
    try {
      const result = await fetchInstagramJson(fetchFn, url.toString(), accessToken);
      if (!result.ok) {
        const err = classifyInstagramApiError(result.status, result.data);
        if (err.code === "token_expired" || err.code === "quota_exceeded") {
          throw err;
        }
        lastError = err;
        continue;
      }
      const parsed = insightsResponseSchema.safeParse(result.data);
      if (!parsed.success) continue;
      anySuccess = true;
      for (const metric of parsed.data.data || []) {
        if (query.metricType === "total_value") {
          const totalNum = parseNumericMetric(metric.total_value?.value);
          if (totalNum !== null) {
            if (metric.name === "views") summaryTotals.views = totalNum;
            if (metric.name === "accounts_engaged") summaryTotals.accountsEngaged = totalNum;
            if (metric.name === "total_interactions") summaryTotals.totalInteractions = totalNum;
            if (metric.name === "profile_views") summaryTotals.profileViews = totalNum;
            if (metric.name === "profile_links_taps") summaryTotals.profileLinksTaps = totalNum;
          }
          continue;
        }
        for (const entry of metric.values || []) {
          const date = typeof entry.end_time === "string" ? entry.end_time.slice(0, 10) : "";
          if (!DATE_RE2.test(date)) continue;
          const num = parseNumericMetric(entry.value);
          if (num === null) continue;
          const row = byDate.get(date) || {
            date,
            reach: null,
            followerCount: null,
            views: null,
            accountsEngaged: null,
            profileViews: null
          };
          if (metric.name === "reach") row.reach = num;
          if (metric.name === "follower_count") row.followerCount = num;
          if (metric.name === "views") row.views = num;
          if (metric.name === "accounts_engaged") row.accountsEngaged = num;
          if (metric.name === "profile_views") row.profileViews = num;
          byDate.set(date, row);
        }
      }
    } catch (err) {
      if (err instanceof InstagramApiError) throw err;
      lastError = new InstagramApiError(
        "api_unavailable",
        "Unable to reach Meta Graph API insights endpoint.",
        502
      );
    }
  }
  const rows = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  const reachValues = rows.map((r) => r.reach).filter((v) => typeof v === "number");
  if (reachValues.length > 0) {
    summaryTotals.reach = reachValues.reduce((sum, v) => sum + v, 0);
  }
  const hasSummaryValue = Object.values(summaryTotals).some((v) => v !== null);
  if (!anySuccess && rows.length === 0 && !hasSummaryValue && lastError) {
    throw lastError;
  }
  return {
    apiVersion: version,
    startDate: range.startDate,
    endDate: range.endDate,
    requestedDays: range.requestedDays,
    returnedDays: rows.length,
    metricsAvailable: rows.length > 0 || hasSummaryValue,
    fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
    note: `Instagram insights come directly from graph.facebook.com (${version}, UTC) via Instagram API with Unified Login. Daily requests support up to 30 days per window, and some metrics require 100+ followers. Unavailable metrics remain honestly marked as unavailable.`,
    summaryTotals,
    rows
  };
}
var mediaResponseSchema = z4.object({
  data: z4.array(
    z4.object({
      id: z4.string(),
      caption: z4.string().optional(),
      media_type: z4.string().optional(),
      media_product_type: z4.string().optional(),
      permalink: z4.string().optional(),
      timestamp: z4.string().optional(),
      thumbnail_url: z4.string().optional(),
      media_url: z4.string().optional(),
      like_count: z4.number().finite().nonnegative().optional(),
      comments_count: z4.number().finite().nonnegative().optional()
    })
  ).optional()
});
var mediaInsightsSchema = z4.object({
  data: z4.array(
    z4.object({
      name: z4.string(),
      values: z4.array(
        z4.object({
          value: z4.union([z4.number(), z4.string()]).optional()
        })
      ).optional()
    })
  ).optional()
});
async function fetchInstagramMediaWithInsights(accessToken, igUserId, limit = 10, fetchFn = fetch, apiVersion) {
  if (!/^\d{5,32}$/.test(igUserId)) {
    throw new InstagramApiError("account_not_found", "Invalid Instagram account identifier.", 400);
  }
  const version = resolveInstagramApiVersion(apiVersion);
  const graphBase = getInstagramGraphBase(version);
  const safeLimit = Math.max(1, Math.min(25, Math.trunc(limit)));
  const url = new URL(`${graphBase}/${encodeURIComponent(igUserId)}/media`);
  url.searchParams.set(
    "fields",
    "id,caption,media_type,media_product_type,permalink,timestamp,thumbnail_url,media_url,like_count,comments_count"
  );
  url.searchParams.set("limit", String(safeLimit));
  const result = await fetchInstagramJson(fetchFn, url.toString(), accessToken);
  if (!result.ok) {
    throw classifyInstagramApiError(result.status, result.data);
  }
  const parsed = mediaResponseSchema.safeParse(result.data);
  if (!parsed.success) {
    throw new InstagramApiError(
      "api_unavailable",
      "Unexpected media response from Meta Graph API.",
      502
    );
  }
  const items = [];
  for (const media of parsed.data.data || []) {
    const insights = {
      views: null,
      reach: null,
      saved: null,
      shares: null,
      totalInteractions: null
    };
    try {
      const insUrl = new URL(`${graphBase}/${encodeURIComponent(media.id)}/insights`);
      insUrl.searchParams.set("metric", "views,reach,saved,shares,total_interactions");
      const insRes = await fetchInstagramJson(fetchFn, insUrl.toString(), accessToken);
      if (insRes.ok) {
        const insParsed = mediaInsightsSchema.safeParse(insRes.data);
        if (insParsed.success) {
          for (const entry of insParsed.data.data || []) {
            const val = parseNumericMetric(entry.values?.[0]?.value);
            if (val === null) continue;
            if (entry.name === "views") insights.views = val;
            if (entry.name === "reach") insights.reach = val;
            if (entry.name === "saved") insights.saved = val;
            if (entry.name === "shares") insights.shares = val;
            if (entry.name === "total_interactions") insights.totalInteractions = val;
          }
        }
      }
    } catch {
    }
    items.push({
      id: media.id,
      caption: (media.caption || "").slice(0, 240) || "Untitled Instagram media",
      mediaType: media.media_type || "MEDIA",
      mediaProductType: media.media_product_type || null,
      permalink: safeHttpsUrl(media.permalink),
      timestamp: media.timestamp || null,
      thumbnailUrl: safeHttpsUrl(media.thumbnail_url || media.media_url),
      likeCount: typeof media.like_count === "number" ? Math.trunc(media.like_count) : null,
      commentsCount: typeof media.comments_count === "number" ? Math.trunc(media.comments_count) : null,
      insights
    });
  }
  return {
    items,
    fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
    apiVersion: version
  };
}
async function testInstagramConnection(accessToken, expectedIgUserId, fetchFn = fetch, apiVersion, appCredentials) {
  const version = resolveInstagramApiVersion(apiVersion);
  const checks = [];
  let accountReachable = false;
  let insightsReachable = false;
  let mediaReachable = false;
  let username = null;
  let accountType = null;
  let resolvedIgId = expectedIgUserId || "";
  let tokenDiagnostics = null;
  if (appCredentials?.appId && appCredentials?.appSecret) {
    tokenDiagnostics = await inspectMetaTokenDiagnostics(
      {
        accessToken,
        appId: appCredentials.appId,
        appSecret: appCredentials.appSecret,
        apiVersion: version
      },
      fetchFn
    );
    const countLabel = tokenDiagnostics.assignedInstagramTargetCount === null ? "target count unavailable" : `${tokenDiagnostics.assignedInstagramTargetCount} assigned Instagram asset${tokenDiagnostics.assignedInstagramTargetCount === 1 ? "" : "s"} in granular_scopes`;
    checks.push({
      id: "token",
      label: "Meta token diagnostics",
      ok: tokenDiagnostics.isValid === true,
      message: tokenDiagnostics.isValid === true ? `Valid ${tokenDiagnostics.tokenTypeCategory === "system_user" ? "System User (SUAT)" : tokenDiagnostics.tokenTypeCategory} token (${countLabel}).` : `Token inspection status: ${tokenDiagnostics.errorCode || "invalid or unreadable"}.`
    });
  }
  try {
    const account = await fetchConnectedInstagramAccount(
      accessToken,
      fetchFn,
      version,
      expectedIgUserId
    );
    accountReachable = true;
    username = account.username;
    accountType = account.accountType;
    resolvedIgId = account.igUserId;
    checks.push({
      id: "account",
      label: "Assigned Instagram account",
      ok: true,
      message: `Verified @${account.username} via graph.facebook.com/${version}/me/assigned_instagram_accounts.`
    });
  } catch (err) {
    const extraHint = tokenDiagnostics && tokenDiagnostics.assignedInstagramTargetCount === 0 ? " Meta /debug_token also reports 0 assigned Instagram target assets on this token." : "";
    checks.push({
      id: "account",
      label: "Assigned Instagram account",
      ok: false,
      message: `${err instanceof InstagramApiError ? err.message : "Unable to retrieve assigned Instagram Professional account."}${extraHint}`
    });
  }
  if (accountReachable && resolvedIgId && /^\d{5,32}$/.test(resolvedIgId)) {
    const end = /* @__PURE__ */ new Date();
    const start = new Date(end.getTime() - 2 * 24 * 60 * 60 * 1e3);
    try {
      const insights = await fetchInstagramDailyInsights(
        accessToken,
        resolvedIgId,
        {
          startDate: start.toISOString().slice(0, 10),
          endDate: end.toISOString().slice(0, 10)
        },
        fetchFn,
        version
      );
      insightsReachable = true;
      checks.push({
        id: "insights",
        label: "Account insights permission",
        ok: true,
        message: insights.metricsAvailable ? `Insights endpoint responded (${insights.returnedDays} daily row${insights.returnedDays === 1 ? "" : "s"}).` : "Insights endpoint reachable (no metrics returned for the last 3 days \u2014 accounts under 100 followers may have restricted insights)."
      });
    } catch (err) {
      checks.push({
        id: "insights",
        label: "Account insights permission",
        ok: false,
        message: err instanceof InstagramApiError ? err.message : "Insights check failed. Confirm instagram_manage_insights is enabled and granted."
      });
    }
    try {
      const media = await fetchInstagramMediaWithInsights(
        accessToken,
        resolvedIgId,
        1,
        fetchFn,
        version
      );
      mediaReachable = true;
      checks.push({
        id: "media",
        label: "Recent media endpoint",
        ok: true,
        message: media.items.length > 0 ? "Recent media and supported insights returned cleanly." : "Media endpoint reachable (no published posts found)."
      });
    } catch (err) {
      checks.push({
        id: "media",
        label: "Recent media endpoint",
        ok: false,
        message: err instanceof InstagramApiError ? err.message : "Media endpoint check failed."
      });
    }
  } else {
    checks.push(
      {
        id: "insights",
        label: "Account insights permission",
        ok: false,
        message: "Skipped until an assigned Instagram Professional account is returned."
      },
      {
        id: "media",
        label: "Recent media endpoint",
        ok: false,
        message: "Skipped until an assigned Instagram Professional account is returned."
      }
    );
  }
  const overallOk = accountReachable && insightsReachable && mediaReachable;
  return {
    checkedAt: (/* @__PURE__ */ new Date()).toISOString(),
    apiHost: "graph.facebook.com",
    graphApiVersion: version,
    overallOk,
    accountReachable,
    insightsReachable,
    mediaReachable,
    username,
    accountType,
    tokenDiagnostics,
    summary: overallOk ? "All Instagram API with Unified Login checks passed." : accountReachable ? "Account assigned, but one or more insights/media checks need attention." : "No assigned Instagram Professional account could be verified.",
    checks
  };
}

// src/server/services/instagramSnapshotCache.ts
var IG_ACCOUNT_TTL_MS = 10 * 60 * 1e3;
var IG_DAILY_TTL_MS = 30 * 60 * 1e3;
var IG_MEDIA_TTL_MS = 15 * 60 * 1e3;
var MAX_CACHE_ENTRIES = 300;
var STALE_RETENTION_MS = 12 * 60 * 60 * 1e3;
function isTransientIgError(err) {
  return err instanceof InstagramApiError && (err.code === "quota_exceeded" || err.code === "api_unavailable");
}
var InstagramSnapshotCache = class {
  constructor(options = {}) {
    this.entries = /* @__PURE__ */ new Map();
    this.accountRedisKeys = /* @__PURE__ */ new Map();
    this.singleFlight = new SingleFlightMap();
    this.nowFn = options.nowFn ?? Date.now;
    this.redisClient = options.redisClient;
    this.enableRedis = options.enableRedis ?? true;
  }
  toRedisKey(localKey) {
    return `cp:ig:v1:${sha256Hex(localKey).slice(0, 32)}`;
  }
  trackRedisKey(scope, redisKey) {
    let set = this.accountRedisKeys.get(scope);
    if (!set) {
      if (this.accountRedisKeys.size >= 500) {
        const first = this.accountRedisKeys.keys().next().value;
        if (first) this.accountRedisKeys.delete(first);
      }
      set = /* @__PURE__ */ new Set();
      this.accountRedisKeys.set(scope, set);
    }
    set.add(redisKey);
  }
  async getOrFetch(sessionOwnerId, accountId, suffix, ttlMs, forceRefresh, fetcher) {
    const scope = `${sessionOwnerId}:${accountId}:`;
    const localKey = `${scope}${suffix}`;
    const now = this.nowFn();
    let existing = this.entries.get(localKey);
    let layer = "memory";
    if (!existing && this.enableRedis) {
      const fromRedis = await getRedisJson(
        this.toRedisKey(localKey),
        this.redisClient
      );
      if (fromRedis && typeof fromRedis.fetchedAtMs === "number") {
        existing = fromRedis;
        layer = "redis";
        this.entries.set(localKey, fromRedis);
      }
    }
    if (existing && !forceRefresh && existing.expiresAtMs > now) {
      return {
        data: existing.data,
        cacheStatus: "cache_hit",
        cacheLayer: layer,
        stale: false,
        ageSeconds: Math.max(0, Math.floor((now - existing.fetchedAtMs) / 1e3)),
        expiresAt: new Date(existing.expiresAtMs).toISOString(),
        refreshError: null
      };
    }
    try {
      const { value } = await this.singleFlight.run(`ig:${localKey}`, async () => {
        const data = await fetcher();
        const fetchedAtMs = this.nowFn();
        const envelope = {
          data,
          fetchedAtMs,
          expiresAtMs: fetchedAtMs + ttlMs
        };
        if (this.entries.size >= MAX_CACHE_ENTRIES) {
          const oldest = this.entries.keys().next().value;
          if (oldest) this.entries.delete(oldest);
        }
        this.entries.set(localKey, envelope);
        if (this.enableRedis) {
          const rKey = this.toRedisKey(localKey);
          this.trackRedisKey(scope, rKey);
          await setRedisJson(rKey, envelope, STALE_RETENTION_MS, this.redisClient);
        }
        return envelope;
      });
      return {
        data: value.data,
        cacheStatus: "fresh",
        cacheLayer: "upstream",
        stale: false,
        ageSeconds: 0,
        expiresAt: new Date(value.expiresAtMs).toISOString(),
        refreshError: null
      };
    } catch (err) {
      if (existing && isTransientIgError(err)) {
        return {
          data: existing.data,
          cacheStatus: "stale_fallback",
          cacheLayer: layer,
          stale: true,
          ageSeconds: Math.max(0, Math.floor((this.nowFn() - existing.fetchedAtMs) / 1e3)),
          expiresAt: new Date(existing.expiresAtMs).toISOString(),
          refreshError: { code: err.code, message: err.message }
        };
      }
      throw err;
    }
  }
  getOrFetchAccount(params, fetcher) {
    return this.getOrFetch(
      params.sessionOwnerId,
      params.accountId,
      "account",
      IG_ACCOUNT_TTL_MS,
      Boolean(params.forceRefresh),
      fetcher
    );
  }
  getOrFetchDaily(params, fetcher) {
    return this.getOrFetch(
      params.sessionOwnerId,
      params.accountId,
      `daily:${params.startDate}:${params.endDate}`,
      IG_DAILY_TTL_MS,
      Boolean(params.forceRefresh),
      fetcher
    );
  }
  getOrFetchMedia(params, fetcher) {
    return this.getOrFetch(
      params.sessionOwnerId,
      params.accountId,
      `media:${params.limit}`,
      IG_MEDIA_TTL_MS,
      Boolean(params.forceRefresh),
      fetcher
    );
  }
  invalidateAccount(sessionOwnerId, accountId) {
    const prefix = accountId ? `${sessionOwnerId}:${accountId}:` : `${sessionOwnerId}:`;
    const redisKeys = [];
    for (const k of Array.from(this.entries.keys())) {
      if (k.startsWith(prefix)) {
        this.entries.delete(k);
        redisKeys.push(this.toRedisKey(k));
      }
    }
    for (const [scope, set] of Array.from(this.accountRedisKeys.entries())) {
      if (scope.startsWith(prefix)) {
        for (const rKey of set) redisKeys.push(rKey);
        this.accountRedisKeys.delete(scope);
      }
    }
    if (this.enableRedis && redisKeys.length > 0) {
      void delRedisKeys(Array.from(new Set(redisKeys)), this.redisClient);
    }
  }
};
var instagramSnapshotCache = new InstagramSnapshotCache();

// src/server/services/configDiagnosticsService.ts
function isValidHttpsOrLocalUrl(raw, isProd) {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    if (isProd && parsed.protocol !== "https:") return false;
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
function buildEnvVarAudit(env2 = getServerEnv()) {
  const keyRing = parseEncryptionKeyRing(
    env2.tokenEncryptionKeysRaw,
    env2.tokenEncryptionKey,
    env2.tokenEncryptionActiveVersion
  );
  const keyRingValid = keyRing.entries.length > 0 && keyRing.errors.length === 0;
  const mongoSchemeValid = !env2.mongodbUri ? null : env2.mongodbUri.startsWith("mongodb://") || env2.mongodbUri.startsWith("mongodb+srv://");
  const redisSchemeValid = !env2.redisUrl ? null : env2.redisUrl.startsWith("redis://") || env2.redisUrl.startsWith("rediss://");
  const appUrlValid = env2.appUrl ? isValidHttpsOrLocalUrl(env2.appUrl, env2.isProduction) : null;
  const hostsValid = env2.allowedHosts.length === 0 ? null : env2.allowedHosts.every((h) => !h.includes("*") && /^[a-z0-9.-]+(:\d{1,5})?$/i.test(h));
  const originsValid = env2.allowedOrigins.length === 0 ? null : env2.allowedOrigins.every(
    (o) => !o.includes("*") && isValidHttpsOrLocalUrl(o, env2.isProduction)
  );
  const metaRedirectValid = env2.metaRedirectUri ? validateOAuthRedirectUri("instagram", env2.metaRedirectUri).valid : null;
  const metaConfigIdValid = env2.metaLoginConfigId ? META_LOGIN_CONFIG_ID_RE.test(env2.metaLoginConfigId) : null;
  const instagramVersionValid = env2.instagramApiVersion ? INSTAGRAM_API_VERSION_RE.test(env2.instagramApiVersion) : null;
  const signingValid = env2.signingSecretKey ? hasStrong32ByteKey(env2.signingSecretKey) && env2.signingSecretKey !== env2.tokenEncryptionKey && !keyRing.entries.some((e) => e.key === env2.signingSecretKey) : null;
  return [
    // YouTube
    {
      name: "YOUTUBE_CLIENT_ID",
      group: "youtube",
      configured: Boolean(env2.youtubeClientId),
      valid: env2.youtubeClientId ? !/\s/.test(env2.youtubeClientId) : null,
      status: env2.youtubeClientId ? /\s/.test(env2.youtubeClientId) ? "invalid" : "configured" : "missing",
      message: env2.youtubeClientId ? /\s/.test(env2.youtubeClientId) ? "Configured, but contains unexpected whitespace." : "Google OAuth Client ID is set on the server." : "Google OAuth Client ID is not configured.",
      actionNeeded: env2.youtubeClientId ? /\s/.test(env2.youtubeClientId) ? "Remove leading/trailing or embedded whitespace in Render Environment Variables." : "No action needed." : "Add YOUTUBE_CLIENT_ID from Google Cloud Console in Render Environment Variables."
    },
    {
      name: "YOUTUBE_CLIENT_SECRET",
      group: "youtube",
      configured: Boolean(env2.youtubeClientSecret),
      valid: env2.youtubeClientSecret ? !/\s/.test(env2.youtubeClientSecret) : null,
      status: env2.youtubeClientSecret ? /\s/.test(env2.youtubeClientSecret) ? "invalid" : "configured" : "missing",
      message: env2.youtubeClientSecret ? /\s/.test(env2.youtubeClientSecret) ? "Configured, but contains unexpected whitespace." : "Google OAuth Client Secret is set on the server." : "Google OAuth Client Secret is not configured.",
      actionNeeded: env2.youtubeClientSecret ? /\s/.test(env2.youtubeClientSecret) ? "Remove unexpected whitespace in Render Environment Variables." : "No action needed." : "Add YOUTUBE_CLIENT_SECRET from Google Cloud Console in Render Environment Variables."
    },
    // Instagram API with Unified Login (Facebook Login for Business)
    {
      name: "META_APP_ID",
      group: "instagram",
      configured: Boolean(env2.metaAppId),
      valid: env2.metaAppId ? !/\s/.test(env2.metaAppId) : null,
      status: env2.metaAppId ? /\s/.test(env2.metaAppId) ? "invalid" : "configured" : "missing",
      message: env2.metaAppId ? /\s/.test(env2.metaAppId) ? "Configured, but contains unexpected whitespace." : "Meta App ID is configured on the server." : "Meta App ID is not configured. Instagram Unified Login remains disabled.",
      actionNeeded: env2.metaAppId ? /\s/.test(env2.metaAppId) ? "Remove unexpected whitespace in Render Environment Variables." : "No action needed." : "Add META_APP_ID from Meta App Dashboard -> App settings -> Basic into Render."
    },
    {
      name: "META_APP_SECRET",
      group: "instagram",
      configured: Boolean(env2.metaAppSecret),
      valid: env2.metaAppSecret ? !/\s/.test(env2.metaAppSecret) : null,
      status: env2.metaAppSecret ? /\s/.test(env2.metaAppSecret) ? "invalid" : "configured" : "missing",
      message: env2.metaAppSecret ? /\s/.test(env2.metaAppSecret) ? "Configured, but contains unexpected whitespace." : "Meta App Secret is configured on the server." : "Meta App Secret is not configured. Instagram Unified Login remains disabled.",
      actionNeeded: env2.metaAppSecret ? /\s/.test(env2.metaAppSecret) ? "Remove unexpected whitespace in Render Environment Variables." : "No action needed." : "Add META_APP_SECRET from Meta App Dashboard -> App settings -> Basic into Render."
    },
    {
      name: "META_LOGIN_CONFIG_ID",
      group: "instagram",
      configured: Boolean(env2.metaLoginConfigId),
      valid: metaConfigIdValid,
      status: env2.metaLoginConfigId ? metaConfigIdValid ? "configured" : "invalid" : "missing",
      message: env2.metaLoginConfigId ? metaConfigIdValid ? "Numeric Facebook Login for Business configuration ID is set." : "META_LOGIN_CONFIG_ID must be a numeric configuration ID." : "META_LOGIN_CONFIG_ID is not configured. Unified Login remains disabled.",
      actionNeeded: env2.metaLoginConfigId ? metaConfigIdValid ? "Ensure the configuration requests instagram_basic and instagram_manage_insights only." : "Copy the numeric Configuration ID from API setup with Unified login." : "Create a Unified Login configuration (SUAT, Instagram account asset, read-only permissions) and add its ID in Render."
    },
    {
      name: "META_REDIRECT_URI",
      group: "instagram",
      configured: Boolean(env2.metaRedirectUri),
      valid: metaRedirectValid,
      status: env2.metaRedirectUri ? metaRedirectValid ? "configured" : "invalid" : "optional_unset",
      message: env2.metaRedirectUri ? metaRedirectValid ? "Explicit Meta Unified Login redirect URI matches APP_URL and callback path." : "Configured redirect URI does not match APP_URL origin or /auth/callback/instagram path." : "Not set explicitly. Server derives /auth/callback/instagram automatically from APP_URL.",
      actionNeeded: env2.metaRedirectUri ? metaRedirectValid ? "Ensure this exact URI is registered in Facebook Login for Business Valid OAuth Redirect URIs." : "Set META_REDIRECT_URI to https://<your-domain>/auth/callback/instagram or unset it to derive from APP_URL." : "Register <APP_URL>/auth/callback/instagram under Facebook Login for Business settings in Meta Dashboard."
    },
    {
      name: "INSTAGRAM_API_VERSION",
      group: "instagram",
      configured: Boolean(env2.instagramApiVersion),
      valid: instagramVersionValid,
      status: env2.instagramApiVersion ? instagramVersionValid ? "configured" : "invalid" : "optional_unset",
      message: env2.instagramApiVersion ? instagramVersionValid ? "Meta Graph API version format is valid." : "INSTAGRAM_API_VERSION must match format vXX.0 (for example, v27.0)." : "Defaults to v27.0.",
      actionNeeded: env2.instagramApiVersion && !instagramVersionValid ? "Set INSTAGRAM_API_VERSION to a supported version like v27.0 or remove it to use the default." : "No action needed."
    },
    // Infrastructure
    {
      name: "APP_URL",
      group: "infrastructure",
      configured: Boolean(env2.appUrl),
      valid: appUrlValid,
      status: env2.appUrl ? appUrlValid ? "configured" : "invalid" : "missing",
      message: env2.appUrl ? appUrlValid ? "Canonical application origin is configured and valid." : "Configured APP_URL failed HTTPS/URL format validation." : "APP_URL is not configured.",
      actionNeeded: env2.appUrl ? appUrlValid ? "No action needed." : "Set APP_URL to your exact https:// origin with no trailing path." : "Set APP_URL to your exact production HTTPS origin in Render."
    },
    {
      name: "ALLOWED_HOSTS",
      group: "infrastructure",
      configured: env2.allowedHosts.length > 0,
      valid: hostsValid,
      status: env2.allowedHosts.length > 0 ? hostsValid ? "configured" : "invalid" : env2.isProduction ? "missing" : "optional_unset",
      message: env2.allowedHosts.length > 0 ? hostsValid ? "Explicit host allowlist is configured without wildcards." : "Host allowlist contains an invalid entry or wildcard." : "Host allowlist is not set.",
      actionNeeded: env2.allowedHosts.length > 0 ? hostsValid ? "No action needed." : "Remove wildcards and protocols; use exact hostnames separated by commas." : "Set ALLOWED_HOSTS in Render to your exact production hostname."
    },
    {
      name: "ALLOWED_ORIGINS",
      group: "infrastructure",
      configured: env2.allowedOrigins.length > 0,
      valid: originsValid,
      status: env2.allowedOrigins.length > 0 ? originsValid ? "configured" : "invalid" : env2.isProduction ? "missing" : "optional_unset",
      message: env2.allowedOrigins.length > 0 ? originsValid ? "Explicit browser Origin allowlist is configured and valid." : "Origin allowlist contains an invalid entry or wildcard." : "Origin allowlist is not set.",
      actionNeeded: env2.allowedOrigins.length > 0 ? originsValid ? "No action needed." : "Use exact https:// origins without wildcards or trailing paths." : "Set ALLOWED_ORIGINS in Render to your exact production https:// origin."
    },
    {
      name: "TOKEN_ENCRYPTION_KEYS",
      group: "infrastructure",
      configured: Boolean(env2.tokenEncryptionKeysRaw || env2.tokenEncryptionKey),
      valid: keyRingValid,
      status: keyRingValid ? "configured" : env2.tokenEncryptionKeysRaw || env2.tokenEncryptionKey ? "invalid" : "missing",
      message: keyRingValid ? env2.tokenEncryptionKeysRaw ? "Versioned AES-256-GCM encryption key ring is configured and valid." : "AES-256-GCM encryption is active via legacy TOKEN_ENCRYPTION_KEY." : env2.tokenEncryptionKeysRaw || env2.tokenEncryptionKey ? "Encryption key configuration failed validation." : "No persistent AES-256-GCM encryption key is configured.",
      actionNeeded: keyRingValid ? env2.tokenEncryptionKeysRaw ? "No action needed." : "Optional: migrate to versioned TOKEN_ENCRYPTION_KEYS for zero-downtime key rotation." : "Configure a valid 32-byte hex or base64 key via TOKEN_ENCRYPTION_KEYS in Render."
    },
    {
      name: "TOKEN_ENCRYPTION_ACTIVE_VERSION",
      group: "infrastructure",
      configured: Boolean(env2.tokenEncryptionActiveVersion),
      valid: env2.tokenEncryptionActiveVersion ? keyRing.errors.length === 0 : null,
      status: env2.tokenEncryptionActiveVersion ? keyRing.errors.length === 0 ? "configured" : "invalid" : "optional_unset",
      message: env2.tokenEncryptionActiveVersion ? keyRing.errors.length === 0 ? "Active encryption key version matches a key in the ring." : "Active version label does not match any valid key entry." : "Not set explicitly; defaults to the first configured key entry.",
      actionNeeded: env2.tokenEncryptionActiveVersion ? keyRing.errors.length === 0 ? "No action needed." : "Set TOKEN_ENCRYPTION_ACTIVE_VERSION to an existing version label inside TOKEN_ENCRYPTION_KEYS." : "Optional when using a single encryption key; set explicitly during rotation."
    },
    {
      name: "SIGNING_SECRET_KEY",
      group: "infrastructure",
      configured: Boolean(env2.signingSecretKey),
      valid: signingValid,
      status: env2.signingSecretKey ? signingValid ? "configured" : "invalid" : "optional_unset",
      message: env2.signingSecretKey ? signingValid ? "Dedicated 32-byte signing key is configured separately from encryption keys." : "Signing key must be a valid 32-byte key distinct from encryption keys." : "Not set separately; using HKDF-derived signing key separated from AES encryption.",
      actionNeeded: env2.signingSecretKey ? signingValid ? "No action needed." : "Generate a distinct 32-byte hex/base64 key for SIGNING_SECRET_KEY." : "Optional recommended hardening: set a dedicated 32-byte SIGNING_SECRET_KEY in Render."
    },
    {
      name: "MONGODB_URI",
      group: "infrastructure",
      configured: Boolean(env2.mongodbUri),
      valid: mongoSchemeValid,
      status: env2.mongodbUri ? mongoSchemeValid ? "configured" : "invalid" : "missing",
      message: env2.mongodbUri ? mongoSchemeValid ? "MongoDB connection string is configured with a valid scheme." : "MONGODB_URI must start with mongodb:// or mongodb+srv://." : "MONGODB_URI is not configured.",
      actionNeeded: env2.mongodbUri ? mongoSchemeValid ? "No action needed." : "Verify MONGODB_URI uses mongodb+srv:// or mongodb:// format in Render." : "Configure MONGODB_URI pointing to your MongoDB Atlas cluster in Render."
    },
    {
      name: "REDIS_URL",
      group: "infrastructure",
      configured: Boolean(env2.redisUrl),
      valid: redisSchemeValid,
      status: env2.redisUrl ? redisSchemeValid ? "configured" : "invalid" : "optional_unset",
      message: env2.redisUrl ? redisSchemeValid ? "Redis connection string is configured with a valid scheme." : "REDIS_URL must start with redis:// or rediss://." : "REDIS_URL is not configured; distributed rate limiting is inactive.",
      actionNeeded: env2.redisUrl ? redisSchemeValid ? "No action needed." : "Verify REDIS_URL uses rediss:// (TLS) or redis:// format in Render." : "Add a TLS rediss:// REDIS_URL in Render for distributed rate limiting."
    }
  ];
}
function buildConfigDiagnostics(params) {
  const env2 = params.env ?? getServerEnv();
  const mongoStatus = params.mongoStatus ?? getMongoConnectionStatus();
  const redisStatus = params.redisStatus ?? getRedisConnectionStatus();
  const envAudit = buildEnvVarAudit(env2);
  const prodCheck = validateProductionEnv(env2);
  const encryptionReady = parseEncryptionKeyRing(
    env2.tokenEncryptionKeysRaw,
    env2.tokenEncryptionKey,
    env2.tokenEncryptionActiveVersion
  ).entries.length > 0 && parseEncryptionKeyRing(
    env2.tokenEncryptionKeysRaw,
    env2.tokenEncryptionKey,
    env2.tokenEncryptionActiveVersion
  ).errors.length === 0;
  const ytConn = params.connectedAccounts.find((a) => a.platform === "youtube") || null;
  const ytCredsOk = Boolean(env2.youtubeClientId && env2.youtubeClientSecret);
  const ytRequiredScopeOk = ytConn ? ytConn.scopes.includes(ALLOWED_READONLY_SCOPES.youtube[0]) : false;
  const ytAnalyticsScopeOk = ytConn ? ytConn.scopes.includes(ALLOWED_READONLY_SCOPES.youtube[1]) || Boolean(ytConn.analyticsPermissionGranted) : false;
  const ytItems = [
    {
      id: "yt_oauth",
      label: "OAuth connection status",
      status: ytConn ? "connected" : ytCredsOk && encryptionReady && env2.appUrl ? "disconnected" : "missing",
      summary: ytConn ? `Connected to ${ytConn.accountLabel}.` : ytCredsOk && encryptionReady && env2.appUrl ? "Google OAuth credentials are ready. No YouTube channel connected in this session." : "Missing Google OAuth credentials, APP_URL, or encryption key.",
      actionNeeded: ytConn ? "No action needed." : ytCredsOk ? "Click Connect YouTube to authorize read-only access." : "Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in Render."
    },
    {
      id: "yt_data_api",
      label: "YouTube Data API v3",
      status: params.liveYouTubeCheck ? params.liveYouTubeCheck.dataApiStatus : ytConn && ytRequiredScopeOk ? "configured" : ytConn ? "error" : "disconnected",
      summary: params.liveYouTubeCheck ? params.liveYouTubeCheck.dataApiSummary : ytConn && ytRequiredScopeOk ? "Required read-only channel scope granted. Run Verify live APIs to probe Google live." : ytConn ? "Missing youtube.readonly scope." : "Requires an active YouTube OAuth connection.",
      actionNeeded: params.liveYouTubeCheck?.dataApiStatus === "error" ? "Ensure YouTube Data API v3 is enabled in Google Cloud Console and reconnect if expired." : ytConn ? "Open YouTube Analytics or click Verify live APIs to confirm live responses." : "Connect a YouTube channel first."
    },
    {
      id: "yt_analytics_api",
      label: "YouTube Analytics API",
      status: params.liveYouTubeCheck ? params.liveYouTubeCheck.analyticsApiStatus : ytConn && ytAnalyticsScopeOk ? "configured" : ytConn ? "error" : "disconnected",
      summary: params.liveYouTubeCheck ? params.liveYouTubeCheck.analyticsApiSummary : ytConn && ytAnalyticsScopeOk ? "Read-only yt-analytics.readonly scope granted. Run Verify live APIs to probe daily reports." : ytConn ? "Analytics permission (yt-analytics.readonly) was not granted during OAuth." : "Requires an active YouTube OAuth connection.",
      actionNeeded: ytConn && !ytAnalyticsScopeOk ? "Reconnect YouTube and approve the YouTube Analytics read-only permission." : params.liveYouTubeCheck?.analyticsApiStatus === "error" ? "Enable YouTube Analytics API in Google Cloud Console and verify test user access." : "No action needed."
    },
    {
      id: "yt_scopes",
      label: "Required read-only scopes",
      status: ytConn ? ytRequiredScopeOk && ytAnalyticsScopeOk ? "configured" : "error" : "disconnected",
      summary: ytConn ? ytRequiredScopeOk && ytAnalyticsScopeOk ? "Both youtube.readonly and yt-analytics.readonly are granted." : ytRequiredScopeOk ? "Only youtube.readonly is granted; yt-analytics.readonly is missing." : "Required YouTube read-only scopes are missing." : "Scopes are verified once a YouTube channel connects.",
      actionNeeded: ytConn && (!ytRequiredScopeOk || !ytAnalyticsScopeOk) ? "Reconnect YouTube and accept both read-only permissions." : "No action needed."
    },
    {
      id: "yt_sync",
      label: "Last successful sync",
      status: ytConn?.lastSyncedAt ? "configured" : ytConn ? "disconnected" : "missing",
      summary: ytConn?.lastSyncedAt ? `Last retrieved at ${ytConn.lastSyncedAt.toISOString()}.` : ytConn ? "No completed analytics sync recorded yet for this connection." : "Connect a YouTube channel to record sync timestamps.",
      actionNeeded: ytConn?.lastSyncedAt ? "No action needed." : "Open YouTube Analytics to trigger a live fetch."
    }
  ];
  const igConn = params.connectedAccounts.find((a) => a.platform === "instagram") || null;
  const igConfigIdValid = Boolean(
    env2.metaLoginConfigId && META_LOGIN_CONFIG_ID_RE.test(env2.metaLoginConfigId)
  );
  const igCredsOk = Boolean(env2.metaAppId && env2.metaAppSecret && igConfigIdValid);
  const igBasicScopeOk = igConn ? igConn.scopes.includes("instagram_basic") : false;
  const igInsightsScopeOk = igConn ? igConn.scopes.includes("instagram_manage_insights") || Boolean(igConn.analyticsPermissionGranted) : false;
  const igItems = [
    {
      id: "ig_oauth_config",
      label: "OAuth configuration status",
      status: igCredsOk && encryptionReady && env2.appUrl ? "configured" : "missing",
      summary: igCredsOk && encryptionReady && env2.appUrl ? "Meta Unified Login credentials, config_id, APP_URL, and encryption are configured." : "Instagram API with Unified Login is not fully configured on this server yet.",
      actionNeeded: igCredsOk && encryptionReady && env2.appUrl ? "Register <APP_URL>/auth/callback/instagram under Facebook Login for Business Valid OAuth Redirect URIs." : "Set META_APP_ID, META_APP_SECRET, and numeric META_LOGIN_CONFIG_ID (plus APP_URL and encryption keys) in Render."
    },
    {
      id: "ig_app_id",
      label: "Meta App ID configuration",
      status: env2.metaAppId ? "configured" : "missing",
      summary: env2.metaAppId ? "META_APP_ID is configured." : "META_APP_ID is missing.",
      actionNeeded: env2.metaAppId ? "No action needed." : "Add META_APP_ID from Meta App Dashboard -> App settings -> Basic."
    },
    {
      id: "ig_config_id",
      label: "Unified Login configuration ID",
      status: igConfigIdValid ? "configured" : env2.metaLoginConfigId ? "invalid" : "missing",
      summary: igConfigIdValid ? "Numeric META_LOGIN_CONFIG_ID is configured." : env2.metaLoginConfigId ? "META_LOGIN_CONFIG_ID format is invalid." : "META_LOGIN_CONFIG_ID is missing.",
      actionNeeded: igConfigIdValid ? "Verify the Meta config grants instagram_basic and instagram_manage_insights only." : "Set numeric META_LOGIN_CONFIG_ID from API setup with Unified login."
    },
    {
      id: "ig_permissions",
      label: "API permission status",
      status: params.liveInstagramCheck ? params.liveInstagramCheck.insightsStatus : igConn ? igBasicScopeOk && igInsightsScopeOk ? "configured" : "error" : igCredsOk ? "disconnected" : "missing",
      summary: params.liveInstagramCheck ? params.liveInstagramCheck.insightsSummary : igConn ? igBasicScopeOk && igInsightsScopeOk ? "Read-only instagram_basic and instagram_manage_insights scopes granted." : "Basic access present; instagram_manage_insights is missing or pending Meta App Review." : "Requires Unified Login credentials and an assigned Instagram Professional account in a Meta Business Portfolio.",
      actionNeeded: igConn && !igInsightsScopeOk ? "Enable/approve instagram_manage_insights in your Meta Unified Login config and reconnect." : params.liveInstagramCheck?.insightsStatus === "error" ? "Verify Meta App Review approval and Business Portfolio asset assignment." : igCredsOk ? "Connect an eligible Instagram Professional account via Unified Login." : "Configure Meta Unified Login credentials first."
    },
    {
      id: "ig_connection",
      label: "Account connection status",
      status: params.liveInstagramCheck ? params.liveInstagramCheck.accountStatus : igConn ? "connected" : "disconnected",
      summary: params.liveInstagramCheck ? params.liveInstagramCheck.accountSummary : igConn ? `Connected to ${igConn.accountLabel}.` : "No Instagram Professional account is connected in this session.",
      actionNeeded: params.liveInstagramCheck?.accountStatus === "error" ? "Reconnect via Meta Unified Login and verify your Business Portfolio assigns an Instagram account." : igConn ? "No action needed." : igCredsOk ? "Click Connect Instagram to authorize." : "Configure Meta Unified Login credentials in Render first."
    },
    {
      id: "ig_sync",
      label: "Last successful sync",
      status: igConn?.lastSyncedAt ? "configured" : "disconnected",
      summary: igConn?.lastSyncedAt ? `Last retrieved at ${igConn.lastSyncedAt.toISOString()}.` : "No completed Instagram insights sync recorded yet.",
      actionNeeded: igConn ? "Open Instagram Analytics to fetch live insights." : "Connect an Instagram Professional account first."
    }
  ];
  const infraItems = [
    {
      id: "infra_mongo",
      label: "MongoDB connection status",
      status: mongoStatus === "connected" ? "connected" : env2.mongodbUri ? "error" : "missing",
      summary: mongoStatus === "connected" ? "Mongoose connection is active and ready." : env2.mongodbUri ? `MONGODB_URI is set, but database status is "${mongoStatus}".` : "MONGODB_URI is not configured.",
      actionNeeded: mongoStatus === "connected" ? "No action needed." : "Verify MongoDB Atlas credentials, TLS settings, and Render IP allowlist."
    },
    {
      id: "infra_redis",
      label: "Redis connection status",
      status: redisStatus === "connected" ? "connected" : redisStatus === "not_configured" ? "missing" : "error",
      summary: redisStatus === "connected" ? "Redis client is connected for distributed rate limiting." : redisStatus === "not_configured" ? "REDIS_URL is not configured; distributed rate limiting is inactive." : `REDIS_URL is set, but client status is "${redisStatus}".`,
      actionNeeded: redisStatus === "connected" ? "No action needed." : "Verify your TLS rediss:// REDIS_URL and firewall settings in Render."
    },
    {
      id: "infra_encryption",
      label: "Encryption configuration status",
      status: encryptionReady ? "configured" : "missing",
      summary: encryptionReady ? "Persistent AES-256-GCM key ring is valid and active for token encryption." : "Persistent AES-256-GCM key ring is missing or invalid.",
      actionNeeded: encryptionReady ? "No action needed." : "Set a valid 32-byte key in TOKEN_ENCRYPTION_KEYS in Render."
    },
    {
      id: "infra_env",
      label: "Server environment status",
      status: !env2.isProduction ? "configured" : prodCheck.valid ? "configured" : "error",
      summary: !env2.isProduction ? "Running in non-production development mode." : prodCheck.valid ? "All required production environment validations passed." : "One or more production environment checks reported issues.",
      actionNeeded: !env2.isProduction || prodCheck.valid ? "No action needed." : "Review the flagged variables in the audit table below and update Render."
    }
  ];
  const ytOverall = ytConn ? ytRequiredScopeOk && ytAnalyticsScopeOk && params.liveYouTubeCheck?.dataApiStatus !== "error" && params.liveYouTubeCheck?.analyticsApiStatus !== "error" ? "connected" : "error" : ytCredsOk && encryptionReady && env2.appUrl ? "disconnected" : "missing";
  const igOverall = igConn ? igBasicScopeOk && igInsightsScopeOk && params.liveInstagramCheck?.accountStatus !== "error" && params.liveInstagramCheck?.insightsStatus !== "error" ? "connected" : "error" : igCredsOk && encryptionReady && env2.appUrl ? "disconnected" : "missing";
  const infraOverall = mongoStatus === "connected" && encryptionReady && (!env2.isProduction || prodCheck.valid) ? redisStatus === "connected" ? "connected" : "configured" : "error";
  return {
    ok: true,
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    youtube: {
      overallStatus: ytOverall,
      connected: Boolean(ytConn),
      channelLabel: ytConn?.accountLabel || null,
      lastSyncedAt: ytConn?.lastSyncedAt ? ytConn.lastSyncedAt.toISOString() : null,
      items: ytItems
    },
    instagram: {
      overallStatus: igOverall,
      connected: Boolean(igConn),
      accountLabel: igConn?.accountLabel || null,
      lastSyncedAt: igConn?.lastSyncedAt ? igConn.lastSyncedAt.toISOString() : null,
      items: igItems
    },
    infrastructure: {
      overallStatus: infraOverall,
      items: infraItems
    },
    envVariables: envAudit
  };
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
var youtubeRefreshLimiter = createRateLimiter({
  name: "youtube_manual_refresh",
  windowMs: 6e4,
  max: 12,
  failClosed: true
});
var platformParamSchema = z5.enum(["youtube", "instagram"]);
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
    providerName: "Instagram API with Unified Login",
    accountRequirement: "Eligible Instagram Professional account assigned in a Meta Business Portfolio (no Facebook Page required).",
    authorizationEndpoint: getMetaUnifiedAuthEndpoint(),
    callbackPath: OAUTH_CALLBACK_PATHS.instagram,
    scopes: [
      {
        scope: ALLOWED_READONLY_SCOPES.instagram[0],
        label: "Read assigned Instagram Professional profile details, follower count, and media list (read-only).",
        readOnly: true
      },
      {
        scope: ALLOWED_READONLY_SCOPES.instagram[1],
        label: "Read views, reach, engagement, profile activity, saves, and shares where supported (read-only).",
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
  if (requestedAccountId && !mongoose5.Types.ObjectId.isValid(requestedAccountId)) {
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
    if (requestedAccountId && !mongoose5.Types.ObjectId.isValid(requestedAccountId)) {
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
function handleInstagramEndpointError(res, err, pathLabel) {
  if (err instanceof InstagramOAuthError) {
    const status = err.code === "token_revoked" || err.code === "account_not_found" || err.code === "reauth_required" ? 401 : err.code === "unsupported_account_type" || err.code === "missing_required_scope" ? 403 : err.code === "not_configured" ? 501 : 502;
    res.status(status).json({
      ok: false,
      accessMode: "connected",
      errorCode: err.code,
      error: err.message
    });
    return;
  }
  if (err instanceof InstagramApiError) {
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
    error: "Unable to retrieve Instagram analytics right now."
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
          _id: mongoose5.trusted({ $in: verification.session.connectedAccountIds }),
          sessionOwnerId: verification.session.sessionOwnerId,
          status: "active"
        }).select({
          platform: 1,
          accountLabel: 1,
          scopes: 1,
          status: 1,
          tokenType: 1,
          tokenExpiresAt: 1,
          analyticsPermissionGranted: 1,
          lastRefreshedAt: 1,
          lastSyncedAt: 1
        }).lean();
        activeConnections = docs.map((d) => ({
          platform: d.platform,
          accountLabel: d.accountLabel,
          scopes: d.scopes,
          status: d.status,
          tokenType: d.tokenType || null,
          tokenExpiresAt: d.tokenExpiresAt || null,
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
  const instagramConfigured = Boolean(
    env2.metaAppId && env2.metaAppSecret && env2.metaLoginConfigId && META_LOGIN_CONFIG_ID_RE.test(env2.metaLoginConfigId)
  );
  const appUrlConfigured = Boolean(env2.appUrl);
  const ytActiveRaw = activeConnections.find((c) => c.platform === "youtube") || null;
  const igActiveRaw = activeConnections.find((c) => c.platform === "instagram") || null;
  const igEval = igActiveRaw ? evaluateInstagramConnectionRecord(igActiveRaw) : null;
  const igConnected = Boolean(igActiveRaw && igEval?.valid);
  const igReauthRequired = Boolean(igActiveRaw && igEval && !igEval.valid);
  const toPublicConnection = (c) => ({
    accountLabel: c.accountLabel,
    scopes: c.scopes,
    status: c.status,
    analyticsPermissionGranted: c.analyticsPermissionGranted,
    lastRefreshedAt: c.lastRefreshedAt,
    lastSyncedAt: c.lastSyncedAt
  });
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
        connected: Boolean(ytActiveRaw),
        activeConnection: ytActiveRaw ? toPublicConnection(ytActiveRaw) : null
      },
      instagram: {
        ...PLATFORM_OAUTH_SPECS.instagram,
        authorizationEndpoint: getMetaUnifiedAuthEndpoint(env2.instagramApiVersion),
        configured: instagramConfigured && encryptionConfigured && appUrlConfigured,
        credentialsPresent: instagramConfigured,
        connected: igConnected,
        reauthRequired: igReauthRequired,
        status: igConnected ? "connected" : igReauthRequired ? "reauth_required" : "disconnected",
        ...igReauthRequired && igEval ? { reauthReason: igEval.reason } : {},
        activeConnection: igConnected && igActiveRaw ? toPublicConnection(igActiveRaw) : null
      }
    }
  });
});
privateApiRouter.all(
  "/config/status",
  allowMethods(["GET"]),
  privateApiLimiter,
  requirePrivateSession,
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const session = req.privateSession;
    const shouldVerifyLive = req.query.verify === "true";
    try {
      const docs = await ConnectedAccountModel.find({
        _id: mongoose5.trusted({ $in: session.connectedAccountIds }),
        sessionOwnerId: session.sessionOwnerId,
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
      let liveYouTubeCheck = null;
      if (shouldVerifyLive) {
        const ytDoc = docs.find((d) => d.platform === "youtube");
        if (ytDoc) {
          try {
            const tokenRes = await getValidYouTubeAccessToken({
              accountId: String(ytDoc._id),
              sessionOwnerId: session.sessionOwnerId
            });
            let dataApiStatus = "connected";
            let dataApiSummary = "Live probe succeeded.";
            try {
              const ch = await fetchAuthenticatedYouTubeChannel(tokenRes.accessToken);
              dataApiSummary = `Live Data API v3 check succeeded for ${ch.title}.`;
            } catch (err) {
              dataApiStatus = "error";
              dataApiSummary = err instanceof YouTubeApiError ? err.message : "YouTube Data API v3 probe failed.";
            }
            let analyticsApiStatus = "error";
            let analyticsApiSummary = "YouTube Analytics permission (yt-analytics.readonly) was not granted.";
            if (tokenRes.analyticsPermissionGranted) {
              try {
                const probeRange = buildUtcDateRange(7);
                const rep = await fetchYouTubeChannelAnalytics(tokenRes.accessToken, probeRange);
                analyticsApiStatus = "connected";
                analyticsApiSummary = rep.returnedDays > 0 ? `Live Analytics API check succeeded (${rep.returnedDays} daily rows in last 7 days).` : "Live Analytics API check succeeded, but Google returned 0 finalized rows for the last 7 days.";
              } catch (err) {
                analyticsApiStatus = "error";
                analyticsApiSummary = err instanceof YouTubeApiError ? err.message : "YouTube Analytics API probe failed.";
              }
            }
            liveYouTubeCheck = {
              dataApiStatus,
              dataApiSummary,
              analyticsApiStatus,
              analyticsApiSummary
            };
          } catch (err) {
            const msg = err instanceof YouTubeOAuthError ? err.message : "Unable to refresh or read stored YouTube token.";
            liveYouTubeCheck = {
              dataApiStatus: "error",
              dataApiSummary: msg,
              analyticsApiStatus: "error",
              analyticsApiSummary: msg
            };
          }
        }
      }
      let liveInstagramCheck = null;
      if (shouldVerifyLive) {
        const igDoc = docs.find((d) => d.platform === "instagram");
        if (igDoc) {
          try {
            const env2 = getServerEnv();
            const igToken = await getValidInstagramAccessToken({
              accountId: String(igDoc._id),
              sessionOwnerId: session.sessionOwnerId
            });
            const probe = await testInstagramConnection(
              igToken.accessToken,
              igToken.externalAccountId,
              fetch,
              env2.instagramApiVersion,
              env2.metaAppId && env2.metaAppSecret ? { appId: env2.metaAppId, appSecret: env2.metaAppSecret } : void 0
            );
            const insightsCheck = probe.checks.find((c) => c.id === "insights");
            const accountCheck = probe.checks.find((c) => c.id === "account");
            liveInstagramCheck = {
              accountStatus: probe.accountReachable ? "connected" : "error",
              accountSummary: accountCheck?.message || "Instagram account probe finished.",
              insightsStatus: probe.insightsReachable ? "connected" : "error",
              insightsSummary: insightsCheck?.message || "Instagram insights probe finished."
            };
          } catch (err) {
            const msg = err instanceof InstagramOAuthError ? err.message : "Unable to verify stored Instagram authorization.";
            liveInstagramCheck = {
              accountStatus: "error",
              accountSummary: msg,
              insightsStatus: "error",
              insightsSummary: msg
            };
          }
        }
      }
      const payload = buildConfigDiagnostics({
        connectedAccounts: docs.map((d) => ({
          platform: d.platform,
          accountLabel: d.accountLabel,
          scopes: d.scopes || [],
          status: d.status,
          analyticsPermissionGranted: Boolean(d.analyticsPermissionGranted),
          lastRefreshedAt: d.lastRefreshedAt || null,
          lastSyncedAt: d.lastSyncedAt || null
        })),
        liveYouTubeCheck,
        liveInstagramCheck
      });
      res.json(payload);
    } catch (err) {
      logSecurityEvent("error", "api_error", {
        path: "/api/private/config/status",
        errorName: err instanceof Error ? err.name : "UnknownError"
      });
      res.status(500).json({
        ok: false,
        error: "Unable to retrieve configuration diagnostics right now."
      });
    }
  }
);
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
  const credentialsPresent = platform === "youtube" ? Boolean(env2.youtubeClientId && env2.youtubeClientSecret) : Boolean(
    env2.metaAppId && env2.metaAppSecret && env2.metaLoginConfigId && META_LOGIN_CONFIG_ID_RE.test(env2.metaLoginConfigId)
  );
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
  if (!appUrlReady) {
    res.status(501).json({
      ok: false,
      configured: false,
      platform,
      error: "APP_URL must be configured on the server before starting OAuth.",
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
    const auth = platform === "youtube" ? await createYouTubeAuthorizationRequest({
      clientId: env2.youtubeClientId,
      redirectUri: resolveYouTubeRedirectUri(),
      sessionOwnerId,
      existingSessionTokenHash
    }) : await createInstagramAuthorizationRequest({
      appId: env2.metaAppId,
      configId: env2.metaLoginConfigId,
      redirectUri: resolveInstagramRedirectUri(),
      sessionOwnerId,
      existingSessionTokenHash,
      apiVersion: env2.instagramApiVersion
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
      platform,
      authorizationUrl: auth.authorizationUrl,
      redirectUri: auth.redirectUri,
      scopes: spec.scopes,
      expiresAt: auth.expiresAt.toISOString()
    });
  } catch (err) {
    if (platform === "instagram") {
      handleInstagramEndpointError(res, err, "/api/private/oauth/instagram/authorize");
      return;
    }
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
      if (platform === "instagram") {
        const revokeRes = await revokeInstagramPermissions();
        providerRevoked = revokeRes.revoked;
      }
      if (platform === "youtube") {
        const ownedDocs = await ConnectedAccountModel.find({
          _id: mongoose5.trusted({ $in: session.connectedAccountIds }),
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
      if (platform === "youtube") {
        youtubeSnapshotCache.invalidateAccount(session.sessionOwnerId);
      } else {
        instagramSnapshotCache.invalidateAccount(session.sessionOwnerId);
      }
      const result = await ConnectedAccountModel.updateMany(
        {
          _id: mongoose5.trusted({ $in: session.connectedAccountIds }),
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
        _id: mongoose5.trusted({ $in: session.connectedAccountIds }),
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
        note: providerRevoked ? "Authorization revoked with the provider, encrypted tokens cleared, and local session ended." : platform === "instagram" ? "Local Instagram access revoked, encrypted tokens cleared, and cached data invalidated. To remove access completely on Meta, revoke CreatorPulse under Meta Settings -> Business Integrations." : "Local access revoked and encrypted tokens cleared. To remove the grant completely on the provider side, also revoke CreatorPulse in your Google account security settings."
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
      const fetchedAt = /* @__PURE__ */ new Date();
      await ConnectedAccountModel.updateOne(
        { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: "youtube" },
        {
          $set: {
            accountLabel: channel.title.slice(0, 160),
            lastSyncedAt: fetchedAt
          }
        }
      ).catch(() => void 0);
      res.json({
        ok: true,
        accessMode: "connected",
        platform: "youtube",
        accountId: account.id,
        analyticsPermissionGranted: tokenResult.analyticsPermissionGranted,
        lastSyncedAt: fetchedAt.toISOString(),
        channel
      });
    } catch (err) {
      handleYouTubeEndpointError(res, err, "/api/private/analytics/youtube/channel");
    }
  }
);
privateApiRouter.all(
  "/analytics/youtube/latest",
  allowMethods(["GET"]),
  privateApiLimiter,
  youtubeRefreshLimiter,
  requirePrivateSession,
  requireOwnedPlatformAccount("youtube"),
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const account = req.authorizedAccount;
    const rawLimit = Number(req.query.maxVideos ?? 25);
    const maxVideos = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, Math.trunc(rawLimit))) : 25;
    const forceRefresh = req.query.refresh === "true" || req.query.refresh === "1";
    try {
      const tokenResult = await getValidYouTubeAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId
      });
      const cached2 = await youtubeSnapshotCache.getOrFetchLatest(
        {
          sessionOwnerId: account.sessionOwnerId,
          accountId: account.id,
          maxVideos,
          forceRefresh,
          allowBackgroundRevalidate: !forceRefresh
        },
        () => fetchLatestYouTubeChannelSnapshot(tokenResult.accessToken, {
          maxVideos
        })
      );
      if (cached2.cacheStatus === "fresh") {
        await ConnectedAccountModel.updateOne(
          { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: "youtube" },
          {
            $set: {
              accountLabel: cached2.snapshot.channel.title.slice(0, 160),
              lastSyncedAt: new Date(cached2.snapshot.fetchedAt)
            }
          }
        ).catch(() => void 0);
      }
      const cacheAgeSeconds = cached2.ageSeconds;
      const latestPublishedVideoAt = cached2.snapshot.videos.map((v) => v.publishedAt).filter((d) => Boolean(d)).sort((a, b) => b.localeCompare(a))[0] || null;
      res.json({
        ok: true,
        accessMode: "connected",
        platform: "youtube",
        accountId: account.id,
        analyticsPermissionGranted: tokenResult.analyticsPermissionGranted,
        cacheStatus: cached2.cacheStatus,
        cacheLayer: cached2.cacheLayer,
        stale: cached2.stale,
        throttled: cached2.throttled,
        retryAfterSeconds: cached2.retryAfterSeconds,
        expiresAt: cached2.expiresAt,
        backgroundRefreshTriggered: cached2.backgroundRefreshTriggered,
        coalesced: cached2.coalesced,
        previousFetchedAt: cached2.previousFetchedAt,
        channelObservedChanges: cached2.channelObservedChanges,
        refreshError: cached2.refreshError,
        latestPublishedVideoAt,
        freshness: {
          retrievedAt: cached2.snapshot.fetchedAt,
          cacheAgeSeconds,
          isFresh: cached2.cacheStatus === "fresh" || !cached2.stale && cacheAgeSeconds < Math.floor(LATEST_SNAPSHOT_TTL_MS / 1e3),
          ttlSeconds: Math.floor(LATEST_SNAPSHOT_TTL_MS / 1e3),
          cacheLayer: cached2.cacheLayer,
          backgroundRefreshTriggered: cached2.backgroundRefreshTriggered
        },
        ...cached2.snapshot
      });
    } catch (err) {
      handleYouTubeEndpointError(res, err, "/api/private/analytics/youtube/latest");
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
    const forceRefresh = req.query.refresh === "true" || req.query.refresh === "1";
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
      const cached2 = await youtubeSnapshotCache.getOrFetchDaily(
        {
          sessionOwnerId: account.sessionOwnerId,
          accountId: account.id,
          startDate: range.startDate,
          endDate: range.endDate,
          forceRefresh,
          allowBackgroundRevalidate: !forceRefresh
        },
        () => fetchYouTubeChannelAnalytics(tokenResult.accessToken, range)
      );
      if (cached2.cacheStatus === "fresh") {
        await Promise.allSettled([
          ConnectedAccountModel.updateOne(
            { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: "youtube" },
            { $set: { lastSyncedAt: new Date(cached2.report.fetchedAt) } }
          ),
          AuditLogModel.create({
            action: "youtube_analytics_fetched",
            platform: "youtube",
            outcome: "success",
            metadata: { rowCount: cached2.report.rows.length }
          })
        ]);
      }
      const includeComparison = req.query.compare === "true" || req.query.compare === "1";
      let previousPeriod = null;
      if (includeComparison) {
        const prevRange = buildPreviousUtcDateRange(range.startDate, range.endDate);
        try {
          const prevCached = await youtubeSnapshotCache.getOrFetchDaily(
            {
              sessionOwnerId: account.sessionOwnerId,
              accountId: account.id,
              startDate: prevRange.startDate,
              endDate: prevRange.endDate,
              forceRefresh: false
            },
            () => fetchYouTubeChannelAnalytics(tokenResult.accessToken, prevRange)
          );
          const totals = prevCached.report.rows.reduce(
            (acc, r) => ({
              views: acc.views + r.views,
              estimatedMinutesWatched: acc.estimatedMinutesWatched + r.estimatedMinutesWatched,
              likes: acc.likes + r.likes,
              comments: acc.comments + r.comments,
              subscribersGained: acc.subscribersGained + r.subscribersGained,
              subscribersLost: acc.subscribersLost + r.subscribersLost
            }),
            {
              views: 0,
              estimatedMinutesWatched: 0,
              likes: 0,
              comments: 0,
              subscribersGained: 0,
              subscribersLost: 0
            }
          );
          previousPeriod = {
            startDate: prevCached.report.startDate,
            endDate: prevCached.report.endDate,
            requestedDays: prevCached.report.requestedDays,
            returnedDays: prevCached.report.returnedDays,
            earliestReturnedDate: prevCached.report.earliestReturnedDate,
            latestReturnedDate: prevCached.report.latestReturnedDate,
            stale: prevCached.stale,
            fetchedAt: prevCached.report.fetchedAt,
            totals
          };
        } catch (compareErr) {
          logSecurityEvent("warn", "youtube_api_error", {
            endpoint: "analytics_previous_period",
            category: compareErr instanceof YouTubeApiError ? compareErr.code : "comparison_unavailable"
          });
          previousPeriod = null;
        }
      }
      res.json({
        ok: true,
        accessMode: "connected",
        platform: "youtube",
        accountId: account.id,
        cacheStatus: cached2.cacheStatus,
        cacheLayer: cached2.cacheLayer,
        ageSeconds: cached2.ageSeconds,
        stale: cached2.stale,
        throttled: cached2.throttled,
        retryAfterSeconds: cached2.retryAfterSeconds,
        expiresAt: cached2.expiresAt,
        backgroundRefreshTriggered: cached2.backgroundRefreshTriggered,
        coalesced: cached2.coalesced,
        refreshError: cached2.refreshError,
        previousPeriod,
        ...cached2.report
      });
    } catch (err) {
      handleYouTubeEndpointError(res, err, "/api/private/analytics/youtube/daily");
    }
  }
);
privateApiRouter.all(
  "/analytics/instagram/account",
  allowMethods(["GET"]),
  privateApiLimiter,
  requirePrivateSession,
  requireOwnedPlatformAccount("instagram"),
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const account = req.authorizedAccount;
    const forceRefresh = req.query.refresh === "true" || req.query.refresh === "1";
    try {
      const tokenResult = await getValidInstagramAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId
      });
      const cached2 = await instagramSnapshotCache.getOrFetchAccount(
        {
          sessionOwnerId: account.sessionOwnerId,
          accountId: account.id,
          forceRefresh
        },
        () => fetchConnectedInstagramAccount(
          tokenResult.accessToken,
          fetch,
          getServerEnv().instagramApiVersion,
          tokenResult.externalAccountId
        )
      );
      if (cached2.cacheStatus === "fresh") {
        await ConnectedAccountModel.updateOne(
          { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: "instagram" },
          {
            $set: {
              accountLabel: `@${cached2.data.username}`.slice(0, 160),
              lastSyncedAt: /* @__PURE__ */ new Date()
            }
          }
        ).catch(() => void 0);
      }
      res.json({
        ok: true,
        accessMode: "connected",
        platform: "instagram",
        accountId: account.id,
        insightsPermissionGranted: tokenResult.insightsPermissionGranted,
        cacheStatus: cached2.cacheStatus,
        cacheLayer: cached2.cacheLayer,
        stale: cached2.stale,
        ageSeconds: cached2.ageSeconds,
        expiresAt: cached2.expiresAt,
        refreshError: cached2.refreshError,
        lastSyncedAt: new Date(Date.now() - cached2.ageSeconds * 1e3).toISOString(),
        account: cached2.data
      });
    } catch (err) {
      handleInstagramEndpointError(res, err, "/api/private/analytics/instagram/account");
    }
  }
);
privateApiRouter.all(
  "/analytics/instagram/daily",
  allowMethods(["GET"]),
  privateApiLimiter,
  requirePrivateSession,
  requireOwnedPlatformAccount("instagram"),
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const account = req.authorizedAccount;
    const forceRefresh = req.query.refresh === "true" || req.query.refresh === "1";
    try {
      const range = validateInstagramDateRange(req.query.startDate, req.query.endDate);
      const tokenResult = await getValidInstagramAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId
      });
      if (!tokenResult.insightsPermissionGranted) {
        res.status(403).json({
          ok: false,
          accessMode: "connected",
          errorCode: "missing_permission",
          error: "Instagram insights permission (instagram_manage_insights) was not granted or is awaiting Meta App Review."
        });
        return;
      }
      const cached2 = await instagramSnapshotCache.getOrFetchDaily(
        {
          sessionOwnerId: account.sessionOwnerId,
          accountId: account.id,
          startDate: range.startDate,
          endDate: range.endDate,
          forceRefresh
        },
        () => fetchInstagramDailyInsights(
          tokenResult.accessToken,
          tokenResult.externalAccountId,
          { startDate: range.startDate, endDate: range.endDate },
          fetch,
          getServerEnv().instagramApiVersion
        )
      );
      if (cached2.cacheStatus === "fresh") {
        await ConnectedAccountModel.updateOne(
          { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: "instagram" },
          { $set: { lastSyncedAt: new Date(cached2.data.fetchedAt) } }
        ).catch(() => void 0);
      }
      res.json({
        ok: true,
        accessMode: "connected",
        platform: "instagram",
        accountId: account.id,
        cacheStatus: cached2.cacheStatus,
        cacheLayer: cached2.cacheLayer,
        stale: cached2.stale,
        ageSeconds: cached2.ageSeconds,
        expiresAt: cached2.expiresAt,
        refreshError: cached2.refreshError,
        ...cached2.data
      });
    } catch (err) {
      handleInstagramEndpointError(res, err, "/api/private/analytics/instagram/daily");
    }
  }
);
privateApiRouter.all(
  "/analytics/instagram/media",
  allowMethods(["GET"]),
  privateApiLimiter,
  requirePrivateSession,
  requireOwnedPlatformAccount("instagram"),
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const account = req.authorizedAccount;
    const forceRefresh = req.query.refresh === "true" || req.query.refresh === "1";
    try {
      const tokenResult = await getValidInstagramAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId
      });
      const rawLimit = Number(req.query.limit ?? 10);
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(25, Math.trunc(rawLimit))) : 10;
      const cached2 = await instagramSnapshotCache.getOrFetchMedia(
        {
          sessionOwnerId: account.sessionOwnerId,
          accountId: account.id,
          limit,
          forceRefresh
        },
        () => fetchInstagramMediaWithInsights(
          tokenResult.accessToken,
          tokenResult.externalAccountId,
          limit,
          fetch,
          getServerEnv().instagramApiVersion
        )
      );
      res.json({
        ok: true,
        accessMode: "connected",
        platform: "instagram",
        accountId: account.id,
        cacheStatus: cached2.cacheStatus,
        cacheLayer: cached2.cacheLayer,
        stale: cached2.stale,
        ageSeconds: cached2.ageSeconds,
        expiresAt: cached2.expiresAt,
        refreshError: cached2.refreshError,
        ...cached2.data
      });
    } catch (err) {
      handleInstagramEndpointError(res, err, "/api/private/analytics/instagram/media");
    }
  }
);
privateApiRouter.all(
  "/analytics/instagram/test",
  allowMethods(["POST"]),
  privateAuthLimiter,
  requirePrivateSession,
  requireOwnedPlatformAccount("instagram"),
  async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const account = req.authorizedAccount;
    try {
      const tokenResult = await getValidInstagramAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId
      });
      const env2 = getServerEnv();
      const probe = await testInstagramConnection(
        tokenResult.accessToken,
        tokenResult.externalAccountId,
        fetch,
        env2.instagramApiVersion,
        env2.metaAppId && env2.metaAppSecret ? { appId: env2.metaAppId, appSecret: env2.metaAppSecret } : void 0
      );
      res.json({
        ok: true,
        platform: "instagram",
        accountId: account.id,
        ...probe
      });
    } catch (err) {
      handleInstagramEndpointError(res, err, "/api/private/analytics/instagram/test");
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
    try {
      const tokenResult = await getValidInstagramAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId
      });
      const igAccount = await fetchConnectedInstagramAccount(
        tokenResult.accessToken,
        fetch,
        getServerEnv().instagramApiVersion,
        tokenResult.externalAccountId
      );
      await ConnectedAccountModel.updateOne(
        { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: "instagram" },
        { $set: { accountLabel: `@${igAccount.username}`.slice(0, 160), lastSyncedAt: /* @__PURE__ */ new Date() } }
      ).catch(() => void 0);
      res.json({
        ok: true,
        accessMode: "connected",
        platform: "instagram",
        accountId: account.id,
        accountLabel: `@${igAccount.username}`,
        insightsPermissionGranted: tokenResult.insightsPermissionGranted,
        metricsAvailable: true,
        account: igAccount
      });
    } catch (err) {
      handleInstagramEndpointError(res, err, "/api/private/analytics/instagram");
    }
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
    try {
      const tokenResult = await getValidInstagramAccessToken({
        accountId: account.id,
        sessionOwnerId: account.sessionOwnerId
      });
      const igAccount = await fetchConnectedInstagramAccount(
        tokenResult.accessToken,
        fetch,
        getServerEnv().instagramApiVersion,
        tokenResult.externalAccountId
      );
      await ConnectedAccountModel.updateOne(
        { _id: account.id, sessionOwnerId: account.sessionOwnerId, platform: "instagram" },
        { $set: { accountLabel: `@${igAccount.username}`.slice(0, 160), lastSyncedAt: /* @__PURE__ */ new Date() } }
      ).catch(() => void 0);
      res.json({
        ok: true,
        accessMode: "connected",
        platform: "instagram",
        accountId: account.id,
        accountLabel: `@${igAccount.username}`,
        insightsPermissionGranted: tokenResult.insightsPermissionGranted,
        metricsAvailable: true,
        account: igAccount
      });
    } catch (err) {
      handleInstagramEndpointError(res, err, "/api/private/analytics/instagram/accounts");
    }
  }
);

// src/server/routes/publicApi.ts
import { Router as Router2 } from "express";
import mongoose7 from "mongoose";
import { z as z6 } from "zod";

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
import mongoose6 from "mongoose";
var defaultMongooseDeps = {
  startSession: async () => mongoose6.startSession(),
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
var trackChannelSchema = z6.strictObject({
  platform: z6.enum(["youtube", "instagram"]),
  input: z6.string().trim().min(1, "Enter a channel URL, handle, or username.").max(240)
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
    if (!mongoose7.Types.ObjectId.isValid(channelId)) {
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
var contactSchema = z7.strictObject({
  name: z7.string().trim().min(2, "Please enter your name.").max(100),
  email: z7.string().trim().email("Please enter a valid email address.").max(160),
  company: z7.string().trim().max(120).optional().default(""),
  topic: z7.enum(["early_access", "studio_plan", "technical", "general"]).default("general"),
  message: z7.string().trim().min(10, "Message must be at least 10 characters.").max(2e3)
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
      platform: params.platform || "youtube",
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
        platform: "youtube",
        success: false,
        errorCode: "auth_failed",
        message: "Unable to complete YouTube authorization right now. Please try again."
      });
    }
  }
);
oauthCallbackRouter.all(
  [OAUTH_CALLBACK_PATHS.instagram, `${OAUTH_CALLBACK_PATHS.instagram}/`],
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
        platform: "instagram",
        outcome: "denied",
        metadata: { reason: denied ? "access_denied" : "provider_error" }
      }).catch(() => void 0);
      logSecurityEvent(
        "info",
        "oauth_callback_failed",
        { platform: "instagram", stage: "provider_redirect", reason: denied ? "access_denied" : "provider_error" },
        logIpKey
      );
      sendCallbackHtml(res, 400, {
        platform: "instagram",
        success: false,
        errorCode: denied ? "access_denied" : "provider_error",
        message: denied ? "Instagram authorization was cancelled. You can continue using Public Analytics without connecting." : "Instagram could not complete authorization. Please try again."
      });
      return;
    }
    const rawCode = typeof req.query.code === "string" ? req.query.code : "";
    const code = normalizeInstagramAuthCode(rawCode);
    const state = typeof req.query.state === "string" ? req.query.state.trim() : "";
    if (!code || code.length > 2048 || !state || state.length > 128) {
      logSecurityEvent(
        "warn",
        "oauth_callback_failed",
        { platform: "instagram", stage: "param_validation", reason: "missing_or_invalid_params" },
        logIpKey
      );
      sendCallbackHtml(res, 400, {
        platform: "instagram",
        success: false,
        errorCode: "invalid_callback",
        message: "Invalid authorization callback parameters. Please restart the connection."
      });
      return;
    }
    if (!env2.metaAppId || !env2.metaAppSecret || !env2.metaLoginConfigId || !META_LOGIN_CONFIG_ID_RE.test(env2.metaLoginConfigId) || !isPersistentTokenEncryptionConfigured()) {
      sendCallbackHtml(res, 400, {
        platform: "instagram",
        success: false,
        errorCode: "not_configured",
        message: "Instagram API with Unified Login is not configured on this server yet."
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
        sendCallbackHtml(res, 500, {
          platform: "instagram",
          success: false,
          errorCode: "server_unavailable",
          message: "Unable to store your connection securely right now. Please try again shortly."
        });
        return;
      }
      const consumed = await consumeInstagramOAuthState({
        receivedState: state,
        cookieNonce,
        currentSessionTokenHash
      });
      const tokens = await exchangeMetaUnifiedAuthCode({
        code,
        redirectUri: consumed.redirectUri,
        appId: env2.metaAppId,
        appSecret: env2.metaAppSecret,
        apiVersion: env2.instagramApiVersion
      });
      let igAccount;
      try {
        igAccount = await fetchConnectedInstagramAccount(
          tokens.accessToken,
          fetch,
          env2.instagramApiVersion
        );
      } catch (acctErr) {
        if (acctErr instanceof InstagramApiError && (acctErr.code === "account_not_found" || acctErr.code === "unsupported_account_type")) {
          logSecurityEvent(
            "warn",
            "oauth_callback_failed",
            {
              platform: "instagram",
              stage: "account_lookup",
              reason: acctErr.code,
              tokenTypeCategory: tokens.diagnostics.tokenTypeCategory,
              tokenValid: tokens.diagnostics.isValid,
              assignedInstagramTargetCount: tokens.diagnostics.assignedInstagramTargetCount
            },
            logIpKey
          );
          await revokeInstagramPermissions();
          sendCallbackHtml(res, 400, {
            platform: "instagram",
            success: false,
            errorCode: acctErr.code === "unsupported_account_type" ? "unsupported_account_type" : "instagram_account_not_found",
            message: acctErr.message
          });
          return;
        }
        throw acctErr;
      }
      const aad = instagramTokenAad(consumed.sessionOwnerId);
      const accessTokenEncrypted = encryptSecret(tokens.accessToken, aad);
      const now = /* @__PURE__ */ new Date();
      const igSetFields = {
        accountLabel: `@${igAccount.username}`.slice(0, 160),
        accountType: igAccount.accountType,
        scopes: tokens.grantedScopes,
        accessTokenEncrypted,
        tokenType: tokens.tokenType,
        analyticsPermissionGranted: tokens.insightsPermissionGranted,
        status: "active",
        lastRefreshedAt: now
      };
      const igUnsetFields = {
        revokedAt: 1,
        refreshTokenEncrypted: 1
      };
      if (tokens.expiresAt) {
        igSetFields.tokenExpiresAt = tokens.expiresAt;
      } else {
        igUnsetFields.tokenExpiresAt = 1;
      }
      const accountDoc = await ConnectedAccountModel.findOneAndUpdate(
        {
          sessionOwnerId: consumed.sessionOwnerId,
          platform: "instagram",
          externalAccountId: igAccount.igUserId
        },
        {
          $set: igSetFields,
          $unset: igUnsetFields,
          $setOnInsert: {
            sessionOwnerId: consumed.sessionOwnerId,
            platform: "instagram",
            externalAccountId: igAccount.igUserId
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
              platforms: Array.from(/* @__PURE__ */ new Set([...existingSession.platforms, "instagram"]))
            },
            mongoPrivateSessionStore
          );
        } else {
          issued = await issuePrivateSession(
            {
              sessionOwnerId: consumed.sessionOwnerId,
              connectedAccountIds: [connectedAccountId],
              platforms: ["instagram"]
            },
            mongoPrivateSessionStore
          );
        }
      } else {
        issued = await issuePrivateSession(
          {
            sessionOwnerId: consumed.sessionOwnerId,
            connectedAccountIds: [connectedAccountId],
            platforms: ["instagram"]
          },
          mongoPrivateSessionStore
        );
      }
      setPrivateSessionCookie(res, issued.rawToken, req);
      await AuditLogModel.create({
        action: "oauth_connected",
        platform: "instagram",
        outcome: "success",
        metadata: {
          insightsPermissionGranted: tokens.insightsPermissionGranted
        }
      }).catch(() => void 0);
      logSecurityEvent(
        "info",
        "oauth_callback_succeeded",
        {
          platform: "instagram",
          insightsPermissionGranted: tokens.insightsPermissionGranted
        },
        logIpKey
      );
      sendCallbackHtml(res, 200, { platform: "instagram", success: true });
    } catch (err) {
      if (err instanceof InstagramOAuthError) {
        const isStateRejection = err.code === "invalid_state" || err.code === "state_replayed_or_expired" || err.code === "nonce_mismatch" || err.code === "session_mismatch";
        logSecurityEvent(
          "warn",
          "oauth_callback_failed",
          {
            platform: "instagram",
            stage: isStateRejection ? "state_validation" : "token_exchange",
            reason: err.code,
            hasBrowserBinding: Boolean(cookieNonce),
            hasExistingSession: Boolean(currentSessionTokenHash)
          },
          logIpKey
        );
        sendCallbackHtml(res, 400, {
          platform: "instagram",
          success: false,
          errorCode: err.code,
          message: err.message
        });
        return;
      }
      if (err instanceof InstagramApiError) {
        logSecurityEvent(
          "warn",
          "oauth_callback_failed",
          { platform: "instagram", stage: "account_lookup", reason: err.code },
          logIpKey
        );
        sendCallbackHtml(res, err.httpStatus >= 500 ? 500 : 400, {
          platform: "instagram",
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
          platform: "instagram",
          stage: "unexpected",
          errorName: err instanceof Error ? err.name : "UnknownError",
          hasBrowserBinding: Boolean(cookieNonce),
          hasExistingSession: Boolean(currentSessionTokenHash)
        },
        logIpKey
      );
      sendCallbackHtml(res, 500, {
        platform: "instagram",
        success: false,
        errorCode: "auth_failed",
        message: "Unable to complete Instagram authorization right now. Please try again."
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
