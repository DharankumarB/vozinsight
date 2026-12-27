import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    restoreMocks: true,
    // Playwright specs live in e2e/ and must not be collected by vitest: they
    // import @playwright/test, which cannot run under jsdom. Without this
    // exclusion the unit suite fails on a file it was never meant to run.
    exclude: ['**/node_modules/**', '**/dist/**', '**/e2e/**'],
  },
});
