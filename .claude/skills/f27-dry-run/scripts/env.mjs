// Shared by the dry-run scripts: loads the project's .env the way the app does (dotenv), prints nothing from it,
// and refuses any database that isn't on this machine. The connection string never reaches the console.
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../../../../', import.meta.url));
export const require = createRequire(`${root}package.json`);
require('dotenv').config({ path: `${root}.env`, quiet: true });

const LOCAL = ['localhost', '127.0.0.1', '::1', '[::1]'];

/** The direct (non-pooled) local database URL, without query options. Exits on a non-local host. */
export function localDbUrl() {
  const raw = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!raw) fail('DIRECT_URL / DATABASE_URL is not set in .env.');
  const url = new URL(raw);
  url.search = '';
  if (!LOCAL.includes(url.hostname)) fail('Not a local database: refusing. The dry run only ever touches the local one.');
  return url;
}

/** Hides the URL and password in tool output (pg_dump / pg_restore messages). */
export function redact(text, url) {
  return String(text ?? '').replaceAll(url.toString(), '<db>').replaceAll(decodeURIComponent(url.password), '***');
}

/** The newest PostgreSQL bin folder (PG_BIN overrides). */
export function pgBin() {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  const base = 'C:/Program Files/PostgreSQL';
  const versions = readdirSync(base).filter((v) => /^\d+$/.test(v)).sort((a, b) => Number(b) - Number(a));
  if (!versions.length) fail(`No PostgreSQL install under ${base}; set PG_BIN.`);
  return `${base}/${versions[0]}/bin`;
}

export function fail(message) {
  console.error(message);
  process.exit(1);
}
