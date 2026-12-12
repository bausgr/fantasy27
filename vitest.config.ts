import { fileURLToPath, URL } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

const dir = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      // Admin SPA (web/), the Nuxt player app (app/, as Nuxt's ~ alias) and the schemas both share.
      '@shared': dir('./src/shared'),
      '@': dir('./web/src'),
      '~': dir('./app'),
    },
  },
  test: {
    projects: [
      // Server, sync and API tests: no database, no network.
      // Vitest sets process.env.BASE_URL to Vite's base ('/'), which is not the site origin the server expects.
      // REDIS_URL/KV_URL are blanked so a Redis in .env is never used (dotenv keeps variables that are already set):
      // rate-limit counters and caches stay in memory, per run.
      {
        test: {
          name: 'node',
          include: ['tests/**/*.test.ts'],
          environment: 'node',
          env: { BASE_URL: 'http://localhost:3000', REDIS_URL: '', KV_URL: '' },
        },
      },
      // Vue components with Testing Library; the API is mocked with MSW.
      {
        test: {
          name: 'web',
          include: ['web/tests/**/*.test.ts'],
          environment: 'jsdom',
          setupFiles: ['web/tests/setup.ts'],
        },
      },
      // The SQL engine (turn_engine functions) against the local test database: `npm run test:db` only (`npm test`
      // skips it). The global setup rebuilds the schema from prisma/migrations; tests-db/guard.ts refuses any
      // database that isn't a local *_test one. One file at a time, since every test empties the tables.
      {
        test: {
          name: 'db',
          include: ['tests-db/**/*.test.ts'],
          environment: 'node',
          globalSetup: ['tests-db/global-setup.ts'],
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
      // Player app (Nuxt) components and helpers, without the Nuxt runtime: plain components, MSW for the API.
      {
        extends: true,
        test: {
          name: 'app',
          include: ['app/tests/**/*.test.ts'],
          environment: 'jsdom',
          setupFiles: ['app/tests/setup.ts'],
        },
      },
    ],
  },
});
