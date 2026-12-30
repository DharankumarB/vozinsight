import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * The shared engine, resolved from the filesystem rather than from `node_modules`.
 *
 * Why an alias at all: the client imports `@vozinsight/shared`, which is a workspace
 * package. A workspace package is only importable if `npm install` created the
 * symlink at the repo root. That happens in CI and on a developer machine, and it
 * does NOT happen on Vercel, whose project root directory is `client/`: the install
 * runs inside `client/`, `client/package.json` does not depend on the shared
 * package, and so no link is ever created. The result was a production build that
 * failed with "Rollup failed to resolve import", while every local build passed.
 *
 * Resolving from the filesystem removes the dependency on how the install was run.
 * The path is computed from this file's own location, not from the process working
 * directory, so it is correct whether the build runs at the repo root or inside
 * `client/`.
 *
 * The alias points at the ONE FILE the client is allowed to use, not at the shared
 * package root and certainly not at the server package. A browser reaching into
 * server code is the wrong direction of dependency even when the file happens to be
 * pure, and a directory-level alias would let any future client import pull in
 * Mongoose without anything failing until the bundle silently grew a server
 * dependency.
 */
const sharedNumberFormat = fileURLToPath(
  new URL('../shared/src/numberFormat.js', import.meta.url),
);

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@vozinsight/shared': sharedNumberFormat,
    },
  },
  server: {
    allowedHosts: true,
    proxy: {
      '/api': 'http://localhost:5000',
    },
  },
});
