/**
 * The browser must not be able to reach server code.
 *
 * This is a static check over the client's own sources, and it exists because the
 * property it guards is invisible at runtime until it is too late. A browser
 * importing server code does not fail loudly: it either fails to resolve (as it did
 * on Vercel) or, worse, resolves and silently bundles Mongoose into a page that
 * ships to every visitor.
 *
 * The fix for the Vercel failure moved the shared number-format engine into
 * `shared/` and pointed the Vite alias at that one file. A directory-level alias, or
 * leaving the client importing `@vozinsight/server`, would both let any future
 * client import pull in server dependencies with nothing failing until the bundle
 * grew.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// `import.meta.url` is not a file:// URL under vitest, so the client root is taken
// from the working directory, which is where the runner is invoked. The assertion
// below proves the path is the client's own source tree rather than trusting it.
const CLIENT_SRC = join(process.cwd(), 'src');

/** Every .js/.jsx file under client/src, recursively. */
function sourceFiles(dir = CLIENT_SRC) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      found.push(...sourceFiles(full));
    } else if (/\.jsx?$/.test(entry)) {
      found.push(full);
    }
  }
  return found;
}

/** The import specifiers a file pulls in, from both `import` and `export ... from`. */
function importSpecifiers(source) {
  const specifiers = [];
  const pattern = /(?:import|export)[\s\S]*?from\s+['"]([^'"]+)['"]/g;
  let match;
  while ((match = pattern.exec(source)) !== null) specifiers.push(match[1]);
  const bare = /import\s+['"]([^'"]+)['"]/g;
  while ((match = bare.exec(source)) !== null) specifiers.push(match[1]);
  return specifiers;
}

const FILES = sourceFiles();

/**
 * The files that actually ship to a browser.
 *
 * Test files are excluded deliberately. A test importing server code is legitimate
 * and useful — `ribbonConfig.test.js` compares the ribbon's function list against
 * the real formula engine, which is how it knows the ribbon cannot offer a function
 * the engine does not implement. Test files are not part of the production bundle,
 * so they are not part of this property. Excluding them here is not a weakening of
 * the guard: the shipped-app guards below still check every non-test source.
 */
function shippedFiles() {
  return FILES.filter((file) => !/\.test\.jsx?$/.test(file));
}

describe('the browser bundle cannot reach server code', () => {
  it('found client sources to check', () => {
    // Without this the whole suite would pass vacuously if the path were wrong —
    // a guard that checks nothing is worse than no guard, because it looks green.
    expect(CLIENT_SRC.endsWith('/src'), CLIENT_SRC).toBe(true);
    expect(FILES.length).toBeGreaterThan(50);
    expect(FILES.some((file) => file.endsWith('components/spreadsheet/numberFormat.js'))).toBe(true);
  });

  it('imports nothing from the server workspace package', () => {
    const offenders = shippedFiles().flatMap((file) => importSpecifiers(readFileSync(file, 'utf8'))
      .filter((specifier) => specifier.startsWith('@vozinsight/server'))
      .map((specifier) => `${file}: ${specifier}`));
    expect(offenders, `client code must not import the server package:\n${offenders.join('\n')}`)
      .toEqual([]);
  });

  it('imports nothing by a relative path that escapes into the server tree', () => {
    const offenders = shippedFiles().flatMap((file) => importSpecifiers(readFileSync(file, 'utf8'))
      .filter((specifier) => specifier.includes('/server/src/')
        || (specifier.startsWith('.') && /\/\.\.\/\.\.\/\.\.\/server\//.test(specifier)))
      .map((specifier) => `${file}: ${specifier}`));
    expect(offenders, `client code must not reach into server/:\n${offenders.join('\n')}`)
      .toEqual([]);
  });

  it('uses no Node built-in in any browser-facing module', () => {
    const offenders = [];
    for (const file of shippedFiles()) {
      const source = readFileSync(file, 'utf8');
      for (const builtin of ['node:fs', 'node:path', 'node:child_process', 'node:os', 'mongoose']) {
        if (importSpecifiers(source).includes(builtin)) offenders.push(`${file}: ${builtin}`);
      }
      // `process.env` is a build-time substitution that silently becomes undefined
      // at runtime, so a reference in shipped code is a bug rather than a config.
      if (/process\.env/.test(source)) offenders.push(`${file}: process.env`);
    }
    expect(offenders, `browser code must not use Node built-ins:\n${offenders.join('\n')}`)
      .toEqual([]);
  });

  it('resolves the shared engine through the shared package, not the server', () => {
    const source = readFileSync(join(CLIENT_SRC, 'components/spreadsheet/numberFormat.js'), 'utf8');
    const specifiers = importSpecifiers(source);
    expect(specifiers).toContain('@vozinsight/shared');
    expect(specifiers.some((specifier) => specifier.startsWith('@vozinsight/server'))).toBe(false);
  });
});
