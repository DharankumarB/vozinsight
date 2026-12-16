import mongoose from 'mongoose';
import { validateServerConfiguration } from './env.js';

let connectionPromise;

function redactMongoUris(value) {
  return String(value).replace(
    /mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi,
    '[REDACTED_MONGODB_URI]',
  );
}

export function getMongoConnectionDiagnostics(error) {
  const diagnostics = {
    name: error?.name || 'Error',
    code: error?.code ?? error?.cause?.code,
    codeName: error?.codeName ?? error?.cause?.codeName,
    message: redactMongoUris(error?.message || 'No error message was provided.'),
  };

  const servers = error?.reason?.servers;
  if (servers && typeof servers.values === 'function') {
    diagnostics.servers = Array.from(servers.values(), (server) => ({
      name: server.error?.name,
      code: server.error?.code,
      codeName: server.error?.codeName,
      message: server.error?.message
        ? redactMongoUris(server.error.message)
        : undefined,
    }));
  }

  return diagnostics;
}

export function connectToDatabase() {
  validateServerConfiguration();

  if (mongoose.connection.readyState === 1) {
    return Promise.resolve(mongoose.connection);
  }

  if (mongoose.connection.readyState === 0) {
    connectionPromise = undefined;
  }

  if (!connectionPromise) {
    connectionPromise = mongoose.connect(process.env.MONGODB_URI)
      .then(() => mongoose.connection)
      .catch((error) => {
        connectionPromise = undefined;
        throw error;
      });
  }

  return connectionPromise;
}
