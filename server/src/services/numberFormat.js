/**
 * The number-format engine, re-exported from the shared package.
 *
 * The implementation lives in `shared/src/numberFormat.js` so that the browser and
 * the server provably run the same code: a number format is only correct if the
 * screen and the exported file agree, and two copies of a renderer drift the first
 * time someone fixes an edge case in one of them.
 *
 * This file exists so every existing server import keeps working unchanged. It uses
 * a RELATIVE path on purpose rather than the `@vozinsight/shared` specifier: the
 * specifier needs a workspace install to have created the symlink, and this shim
 * should not be the reason a bare `cd server && npm install` fails.
 *
 * The engine is pure — no Node built-ins, no Mongoose, no secrets — which is what
 * makes it safe for the shared package to be imported from the browser at all.
 */
export * from '../../../shared/src/numberFormat.js';
