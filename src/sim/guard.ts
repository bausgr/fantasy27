// Where the season simulation may run (Chris, 2026-12-18): it empties every team and rewrites the season's results,
// so only on a local database and never in production. Kept free of the database client, so it can be checked
// before anything connects. The reason never contains the URL (it holds the password).
import { connectionConfig } from '../lib/db-config.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export type SimulationGuard = { ok: true } | { ok: false; reason: string };

export function simulationAllowedHere(env: NodeJS.ProcessEnv = process.env): SimulationGuard {
  if (env['NODE_ENV'] === 'production') return { ok: false, reason: 'The season simulation never runs with NODE_ENV=production.' };
  if (env['VERCEL']) return { ok: false, reason: 'The season simulation never runs on Vercel.' };
  let host: string;
  try {
    host = new URL(connectionConfig(env).connectionString).hostname.toLowerCase();
  } catch {
    return { ok: false, reason: 'The database URL is missing or cannot be read.' };
  }
  if (!LOCAL_HOSTS.has(host)) return { ok: false, reason: 'The season simulation runs only on a local database (localhost).' };
  return { ok: true };
}
