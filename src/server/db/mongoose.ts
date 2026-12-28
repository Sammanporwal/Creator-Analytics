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

/**
 * Connects to MongoDB Atlas via Mongoose when MONGODB_URI is configured.
 * Safely returns null during UI-only foundation preview if no URI is set.
 */
export async function connectMongoDB(): Promise<typeof mongoose | null> {
  const { mongodbUri } = getServerEnv();
  if (!mongodbUri) {
    return null;
  }

  if (cached.conn) {
    return cached.conn;
  }

  if (!cached.promise) {
    cached.promise = mongoose
      .connect(mongodbUri, {
        bufferCommands: false,
        maxPoolSize: 10,
        serverSelectionTimeoutMS: 5000,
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

export function isMongoConnected(): boolean {
  return mongoose.connection.readyState === 1;
}
