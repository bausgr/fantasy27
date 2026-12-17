// End-to-end tests (Phase 8): the built servers (npm run build first) on ports 3100/3101 against the local
// fantasy27_e2e database, rebuilt by e2e/db-setup.ts before every run (npm run test:e2e / test:e2e:prod).
//   E2E_MODE unset: NODE_ENV=development (emails go to the server log, plain cookies).
//   E2E_MODE=prod:  NODE_ENV=production with the production guards (https BASE_URL, Brevo key, in-memory limits).
// No Redis, no ticker, no Google, no demo login, no Reset. Nothing reaches Vercel or a hosted database.
import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';
import { E2E_API_PORT, E2E_NUXT_PORT } from './e2e/accounts.js';

dotenv.config({ quiet: true });

const prod = process.env.E2E_MODE === 'prod';
if (!process.env.E2E_DATABASE_URL) throw new Error('E2E_DATABASE_URL is not set in .env (a local database ending in _e2e).');
// The same guard as e2e/db-setup.ts, for `npx playwright test` run on its own: the servers write to this database.
const e2eDb = new URL(process.env.E2E_DATABASE_URL);
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(e2eDb.hostname) || !/_e2e$/.test(decodeURIComponent(e2eDb.pathname.slice(1)))) {
  throw new Error('E2E_DATABASE_URL must be a localhost database whose name ends in _e2e: refusing.');
}
const baseURL = `http://localhost:${E2E_NUXT_PORT}`;

export default defineConfig({
  testDir: 'e2e',
  // Production mode sends no email: the sign-up spec (which would call Brevo with the placeholder key) stays out.
  testIgnore: prod ? ['**/accounts.spec.ts'] : [],
  outputDir: 'test-results',
  // One database, one set of servers: the specs run one after the other.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: { baseURL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    // Phone runs the read-only specs only: the flows that change data run once, on desktop.
    { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } }, grepInvert: /@desktop-only/ },
  ],
  webServer: {
    command: 'node scripts/run-both.mjs start',
    url: `${baseURL}/api/health`,
    // Never reuse a server: it could be one on the dev database.
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      NODE_ENV: prod ? 'production' : 'development',
      NUXT_PORT: String(E2E_NUXT_PORT),
      PORT: String(E2E_API_PORT),
      API_ORIGIN: `http://127.0.0.1:${E2E_API_PORT}`,
      BASE_URL: prod ? `https://localhost:${E2E_NUXT_PORT}` : baseURL,
      // The servers' own dotenv never overrides these (set, even when empty).
      DATABASE_URL: process.env.E2E_DATABASE_URL,
      DATABASE_URL_POOLED: '',
      DIRECT_URL: '',
      REDIS_URL: '',
      KV_URL: '',
      RATE_LIMIT_STORE: 'memory',
      ENGINE_TICKER: 'off',
      CRON_SECRET: '',
      DEMO_LOGIN: '',
      ALLOW_GAME_RESET: '',
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      // Production refuses to start without a Brevo key: a placeholder, so a real one can never send from here.
      // The production specs send no email.
      BREVO_API_KEY: prod ? 'e2e-placeholder-never-sends' : '',
      MAIL_FROM: prod ? 'e2e@example.com' : '',
    },
  },
});
