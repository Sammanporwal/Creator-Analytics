import mongoose from 'mongoose';
import { getServerEnv, type ServerEnv } from '../config/env.js';
import { logSecurityEvent } from '../security/logger.js';

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
  listenersAttached?: boolean;
}

const globalForMongoose = globalThis as typeof globalThis & {
  __creatorAnalyticsMongoose?: MongooseCache;
};

const cached: MongooseCache = globalForMongoose.__creatorAnalyticsMongoose ?? {
  conn: null,
  promise: null,
  listenersAttached: false,
};

globalForMongoose.__creatorAnalyticsMongoose = cached;

// Enforce strict query casting globally to block unexpected query operator injection.
mongoose.set('strictQuery', true);
mongoose.set('sanitizeFilter', true);

function isValidMongoUri(uri: string): boolean {
  return uri.startsWith('mongodb://') || uri.startsWith('mongodb+srv://');
}

export type MongoErrorCategory =
  | 'invalid_uri'
  | 'authentication_failed'
  | 'dns_resolution_failed'
  | 'network_timeout'
  | 'connection_refused'
  | 'tls_handshake_failed'
  | 'ip_not_allowlisted'
  | 'server_selection_failed'
  | 'connection_error';

export interface SafeMongoErrorInfo {
  errorName: string;
  errorCode?: string | number;
  codeName?: string;
  category: MongoErrorCategory;
}

/**
 * Extracts strictly safe diagnostic metadata from a MongoDB/Mongoose error.
 * Never returns raw error messages, URIs, credentials, usernames, passwords, or hostnames.
 */
export function sanitizeMongoError(err: unknown): SafeMongoErrorInfo {
  const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
  const rawName = typeof errObj.name === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(errObj.name)
    ? errObj.name
    : 'Error';
  const rawCode =
    typeof errObj.code === 'number' ||
    (typeof errObj.code === 'string' && /^[A-Z0-9_]{1,32}$/i.test(errObj.code))
      ? errObj.code
      : undefined;
  const rawCodeName =
    typeof errObj.codeName === 'string' && /^[A-Za-z0-9_]{1,48}$/.test(errObj.codeName)
      ? errObj.codeName
      : undefined;
  const rawMsg = err instanceof Error ? err.message : '';

  let category: MongoErrorCategory = 'connection_error';
  if (rawName === 'InvalidMongoUriError' || rawName === 'MongoParseError' || /invalid .*uri|scheme/i.test(rawMsg)) {
    category = 'invalid_uri';
  } else if (
    rawCode === 18 ||
    rawCode === 8000 ||
    rawCodeName === 'AuthenticationFailed' ||
    /authentication failed|bad auth/i.test(rawMsg)
  ) {
    category = 'authentication_failed';
  } else if (
    rawCode === 'ENOTFOUND' ||
    rawCode === 'EAI_AGAIN' ||
    /querySrv|ENOTFOUND|getaddrinfo/i.test(rawMsg)
  ) {
    category = 'dns_resolution_failed';
  } else if (rawCode === 'ECONNREFUSED' || /ECONNREFUSED|connection refused/i.test(rawMsg)) {
    category = 'connection_refused';
  } else if (/whitelist|allowlist|ip.*not.*authorized|ssl.*alert.*internal error/i.test(rawMsg)) {
    category = 'ip_not_allowlisted';
  } else if (/tls|ssl|certificate|handshake/i.test(rawMsg)) {
    category = 'tls_handshake_failed';
  } else if (rawCode === 'ETIMEDOUT' || /timed out|timeout/i.test(rawMsg)) {
    category = 'network_timeout';
  } else if (rawName === 'MongooseServerSelectionError' || rawName === 'MongoServerSelectionError') {
    category = 'server_selection_failed';
  }

  return {
    errorName: rawName,
    ...(rawCode !== undefined ? { errorCode: rawCode } : {}),
    ...(rawCodeName ? { codeName: rawCodeName } : {}),
    category,
  };
}

function attachMongoConnectionListeners(): void {
  if (cached.listenersAttached) return;
  cached.listenersAttached = true;

  mongoose.connection.on('connected', () => {
    logSecurityEvent('info', 'mongodb_connected', {
      readyState: mongoose.connection.readyState,
    });
  });

  mongoose.connection.on('disconnected', () => {
    logSecurityEvent('warn', 'mongodb_disconnected', {
      readyState: mongoose.connection.readyState,
    });
  });

  mongoose.connection.on('error', (err) => {
    logSecurityEvent('error', 'mongodb_connection_failed', {
      phase: 'runtime',
      ...sanitizeMongoError(err),
    });
  });
}

/**
 * Connects to MongoDB Atlas via Mongoose when MONGODB_URI is configured.
 * Safely returns null during UI-only foundation preview if no URI is set.
 */
export async function connectMongoDB(): Promise<typeof mongoose | null> {
  const { mongodbUri, isProduction } = getServerEnv();
  if (!mongodbUri) {
    return null;
  }

  if (!isValidMongoUri(mongodbUri)) {
    logSecurityEvent('error', 'mongodb_connection_failed', {
      phase: 'config',
      errorName: 'InvalidMongoUriError',
      category: 'invalid_uri',
    });
    const invalidErr = new Error('Invalid MONGODB_URI scheme. Expected mongodb:// or mongodb+srv://.');
    invalidErr.name = 'InvalidMongoUriError';
    throw invalidErr;
  }

  if (cached.conn && mongoose.connection.readyState === 1) {
    return cached.conn;
  }

  attachMongoConnectionListeners();

  const isSrv = mongodbUri.startsWith('mongodb+srv://');

  if (!cached.promise) {
    logSecurityEvent('info', 'mongodb_connecting', {
      scheme: isSrv ? 'srv' : 'standard',
      tlsExplicit: isSrv || isProduction,
    });
    cached.promise = mongoose
      .connect(mongodbUri, {
        bufferCommands: false,
        maxPoolSize: 10,
        minPoolSize: 1,
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 15000,
        tls: isSrv || isProduction ? true : undefined,
      })
      .then((instance) => instance);
  }

  try {
    cached.conn = await cached.promise;
    return cached.conn;
  } catch (err) {
    cached.promise = null;
    cached.conn = null;
    const safeInfo = sanitizeMongoError(err);
    logSecurityEvent('error', 'mongodb_connection_failed', {
      phase: 'connect',
      ...safeInfo,
    });
    const wrapped = new Error(`MongoDB connection failed (${safeInfo.category}).`);
    wrapped.name = 'MongoConnectionError';
    throw wrapped;
  }
}

export interface MongoStartupDeps {
  env?: ServerEnv;
  connectFn?: () => Promise<typeof mongoose | null>;
}

/**
 * Ensures MongoDB is initialized during server startup.
 * - In production (unless ALLOW_LOCAL_PROD_TEST=true), missing MONGODB_URI fails startup.
 * - Whenever MONGODB_URI is configured, a connection failure fails startup (never silently continues).
 * - In local development without MONGODB_URI, logs a preview-mode notice and returns null.
 */
export async function initializeMongoDBForStartup(
  deps: MongoStartupDeps = {}
): Promise<typeof mongoose | null> {
  const env = deps.env ?? getServerEnv();
  const connectFn = deps.connectFn ?? connectMongoDB;

  if (!env.mongodbUri) {
    if (env.isProduction && !env.allowLocalProdTest) {
      logSecurityEvent('error', 'mongodb_not_configured', {
        requiredInProduction: true,
      });
      const err = new Error('MONGODB_URI is required in production.');
      err.name = 'MissingMongoUriError';
      throw err;
    }

    logSecurityEvent('warn', 'mongodb_not_configured', {
      mode: env.isProduction ? 'local_prod_test' : 'development_preview',
    });
    return null;
  }

  return await connectFn();
}

export async function disconnectMongoDB(): Promise<void> {
  if (cached.conn) {
    await mongoose.disconnect();
    cached.conn = null;
    cached.promise = null;
  }
}

export type MongoConnectionStatus =
  | 'disconnected'
  | 'connected'
  | 'connecting'
  | 'disconnecting';

export function mapMongoReadyState(readyState: number): MongoConnectionStatus {
  switch (readyState) {
    case 1:
      return 'connected';
    case 2:
      return 'connecting';
    case 3:
      return 'disconnecting';
    case 0:
    default:
      return 'disconnected';
  }
}

export function getMongoConnectionStatus(): MongoConnectionStatus {
  try {
    return mapMongoReadyState(mongoose.connection.readyState);
  } catch {
    return 'disconnected';
  }
}

export function isMongoConnected(): boolean {
  return mongoose.connection.readyState === 1;
}
