import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });

export const clientOrigin = (process.env.CLIENT_ORIGIN || 'http://localhost:5173').replace(/\/+$/, '');

export function getServerConfigurationErrors() {
  const errors = [];
  const secret = process.env.JWT_SECRET;

  if (!secret || secret.trim().length < 32) {
    errors.push('JWT_SECRET (at least 32 characters)');
  }
  if (!process.env.MONGODB_URI?.trim()) {
    errors.push('MONGODB_URI');
  }

  return errors;
}

export function validateServerConfiguration() {
  const errors = getServerConfigurationErrors();
  if (errors.length === 0) return;

  const error = new Error(
    `Server configuration is incomplete: ${errors.join(', ')}. ` +
    'Copy .env.example to the project-root .env file and set these variables, or provide them in the server environment.',
  );
  error.code = 'SERVER_CONFIGURATION_INVALID';
  throw error;
}
