import mongoose from 'mongoose';
import { getServerEnv } from '../config/env.js';

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}

const globalForMongoose = globalThis as typeof globalThis & {
  __creatorAnalyticsMongoose?: MongooseCache;
};

const cached: MongooseCache = globalForMongoose.__creatorAnalyticsMongoose ?? {
  conn: null,
  promise: null,
};

globalForMongoose.__creatorAnalyticsMongoose = cached;

// Enforce strict query casting globally to block unexpected query operator injection.
mongoose.set('strictQuery', true);
mongoose.set('sanitizeFilter', true);

function isValidMongoUri(uri: string): boolean {
  return uri.startsWith('mongodb://') || uri.startsWith('mongodb+srv://');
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
    throw new Error('Invalid MONGODB_URI scheme. Expected mongodb:// or mongodb+srv://.');
  }

  if (cached.conn) {
    return cached.conn;
  }

  const isSrv = mongodbUri.startsWith('mongodb+srv://');

  if (!cached.promise) {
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
    throw err;
  }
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
