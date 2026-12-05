import mongoose from 'mongoose';
import {env} from './env.ts';

export type DbHealthStatus = 'connected' | 'connecting' | 'disconnected' | 'not_configured' | 'error';

export interface MongoHealthReport {
  status: DbHealthStatus;
  readyState: number;
  databaseName: string | null;
  message: string;
}

let lastConnectionError: string | null = null;
let listenersAttached = false;

function attachConnectionListeners(): void {
  if (listenersAttached) return;
  listenersAttached = true;

  mongoose.connection.on('connected', () => {
    lastConnectionError = null;
  });

  mongoose.connection.on('error', (err: Error) => {
    lastConnectionError = err.message || 'Unknown MongoDB Atlas connection error.';
  });

  mongoose.connection.on('disconnected', () => {
    // Preserve any existing error message for diagnostics
  });
}

export async function connectMongoDB(): Promise<{connected: boolean; error: string | null}> {
  attachConnectionListeners();

  if (!env.mongoUri) {
    lastConnectionError = 'MONGODB_URI is not configured in server environment variables.';
    return {connected: false, error: lastConnectionError};
  }

  if (mongoose.connection.readyState === 1) {
    return {connected: true, error: null};
  }

  try {
    await mongoose.connect(env.mongoUri, {
      dbName: 'volunteerly',
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
    });
    lastConnectionError = null;
    return {connected: true, error: null};
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to connect to MongoDB Atlas.';
    lastConnectionError = message;
    return {connected: false, error: message};
  }
}

export function getMongoHealth(): MongoHealthReport {
  if (!env.mongoUri) {
    return {
      status: 'not_configured',
      readyState: mongoose.connection.readyState,
      databaseName: null,
      message: 'MONGODB_URI is missing. Configure a MongoDB Atlas connection string in server secrets.',
    };
  }

  const state = mongoose.connection.readyState;

  if (state === 1) {
    return {
      status: 'connected',
      readyState: state,
      databaseName: mongoose.connection.name || null,
      message: 'Connected to MongoDB Atlas.',
    };
  }

  if (state === 2) {
    return {
      status: 'connecting',
      readyState: state,
      databaseName: mongoose.connection.name || null,
      message: 'Connecting to MongoDB Atlas...',
    };
  }

  if (lastConnectionError) {
    return {
      status: 'error',
      readyState: state,
      databaseName: null,
      message: lastConnectionError,
    };
  }

  return {
    status: 'disconnected',
    readyState: state,
    databaseName: null,
    message: 'Disconnected from MongoDB Atlas.',
  };
}

export async function disconnectMongoDB(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
