import mongoose from 'mongoose';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { connectToDatabase } from '../src/config/database.js';

const HERE = dirname(fileURLToPath(import.meta.url));

async function loadMigrations() {
  const entries = await readdir(HERE);
  return entries
    .filter((entry) => /^\d{3}_.*\.js$/.test(entry))
    .sort()
    .map((entry) => ({ file: entry, path: join(HERE, entry) }));
}

/**
 * Applies every pending migration in filename order.
 *
 * Usage: `npm run migrate --workspace @vozinsight/server`
 * Requires MONGODB_URI. Never run against production without a backup.
 */
async function main() {
  const direction = process.argv[2] === 'down' ? 'down' : 'up';
  await connectToDatabase();

  const migrations = await loadMigrations();
  const ordered = direction === 'down' ? [...migrations].reverse() : migrations;

  for (const migration of ordered) {
    const module = await import(migration.path);
    const handler = module[direction];
    if (typeof handler !== 'function') continue;
    process.stdout.write(`${direction === 'down' ? 'revert' : 'apply'} ${migration.file} ... `);
    const result = await handler();
    process.stdout.write(`${JSON.stringify(result)}\n`);
  }

  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error('Migration failed:', error.message);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
