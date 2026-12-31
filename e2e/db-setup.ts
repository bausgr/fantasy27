// Rebuilds the e2e database before a Playwright run (npm run test:e2e / test:e2e:prod run it first):
//   1. pg_dump of the dev database (read-only for it; without the schema f27_old, the lineups as they were before the
//      migration compact_lineups: several GB that no page reads) → pg_restore --clean into E2E_DATABASE_URL;
//   2. a fixed game state: the current Round's open Turns move so the next lock is 7 days ahead, Trades open,
//      live polling and the injury scraper off (the e2e servers run without the ticker anyway);
//   3. the e2e accounts (e2e/accounts.ts), verified, argon2id like the app;
//   4. ANALYZE: a restored database has no table statistics, and with 150,000 teams the pages are too slow without them.
// Refuses anything but a localhost database whose name ends in _e2e, and never prints a connection string.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hash } from '@node-rs/argon2';
import dotenv from 'dotenv';
import pg from 'pg';
import { E2E_ADMIN, E2E_LEAGUE_MEMBER, E2E_LEAGUE_OWNER, E2E_PLAYER, newE2ePassword, SIGNUP_EMAIL_PREFIX } from './accounts.js';

dotenv.config({ quiet: true });

const LOCAL = ['localhost', '127.0.0.1', '::1', '[::1]'];

function fail(message: string): never {
  console.error(`e2e db: ${message}`);
  process.exit(1);
}

function localUrl(raw: string | undefined, label: string): URL {
  if (!raw) fail(`${label} is not set in .env.`);
  const url = new URL(raw);
  url.search = '';
  if (!LOCAL.includes(url.hostname)) fail(`${label} is not a local database: refusing.`);
  return url;
}

/** libpq variables instead of a URL on the command line: the password never shows in a process list. */
function pgEnv(url: URL): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
  };
}

function pgBin(): string {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  const base = 'C:/Program Files/PostgreSQL';
  const versions = readdirSync(base).filter((v) => /^\d+$/.test(v)).sort((a, b) => Number(b) - Number(a));
  if (!versions[0]) fail(`no PostgreSQL install under ${base}; set PG_BIN.`);
  return `${base}/${versions[0]}/bin`;
}

function run(tool: string, args: string[], url: URL): void {
  const r = spawnSync(`${pgBin()}/${tool}`, args, { env: pgEnv(url), stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
  const err = (r.stderr ?? '').replaceAll(decodeURIComponent(url.password) || '\u0000', '***').trim();
  if (r.status !== 0) fail(`${tool} failed (exit ${r.status}).${err ? `\n${err}` : ''}`);
}

const source = localUrl(process.env.DIRECT_URL || process.env.DATABASE_URL, 'DIRECT_URL / DATABASE_URL');
const target = localUrl(process.env.E2E_DATABASE_URL, 'E2E_DATABASE_URL');
const targetName = decodeURIComponent(target.pathname.slice(1));
if (!/_e2e$/.test(targetName)) fail('E2E_DATABASE_URL must name a database ending in _e2e.');
if (source.host === target.host && source.pathname === target.pathname) fail('E2E_DATABASE_URL is the dev database: refusing.');

const dir = mkdtempSync(join(tmpdir(), 'f27-e2e-'));
try {
  const dump = join(dir, 'dev.dump');
  run('pg_dump.exe', ['--format=custom', '--no-owner', '--exclude-schema=f27_old', `--file=${dump}`], source);
  run('pg_restore.exe', ['--clean', '--if-exists', '--no-owner', '--single-transaction', `--dbname=${targetName}`, dump], target);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const db = new pg.Client({ connectionString: target.toString(), options: '-c TimeZone=UTC' });
await db.connect();
try {
  await db.query('BEGIN');
  // A season simulation's scratch schema makes leagues read-only and hides results. pg_restore --clean keeps one that
  // an earlier copy brought along (the new dump has nothing to replace it with), so it goes here.
  await db.query('DROP SCHEMA IF EXISTS f27_sim CASCADE');
  // The Round to play: the current one, or (game not started) the first whose lock is still ahead, else the first.
  // Its Turns that aren't completed open again, shifted so the first lock is 7 days ahead (their games move with
  // them, so nobody counts as having played).
  const { rows } = await db.query<{ round_id: number; lock_at: Date | null }>(
    `WITH pick AS (
       SELECT COALESCE(
         (SELECT current_round_id FROM game_settings WHERE competition = 'E'),
         (SELECT r.id FROM rounds r JOIN turns t ON t.round_id = r.id WHERE r.season_code = s.season_code AND t.lock_at > now() ORDER BY r.number LIMIT 1),
         (SELECT r.id FROM rounds r WHERE r.season_code = s.season_code ORDER BY r.number LIMIT 1)) AS round_id
       FROM game_settings s WHERE s.competition = 'E')
     SELECT t.round_id, min(t.lock_at) AS lock_at FROM pick JOIN turns t ON t.round_id = pick.round_id
      WHERE t.status <> 'COMPLETED' GROUP BY t.round_id`,
  );
  const open = rows[0];
  if (!open?.lock_at) fail('the dev database has no Round with an open Turn and a lock time.');
  const shift = `${Date.now() + 7 * 86_400_000 - open.lock_at.getTime()} milliseconds`;
  await db.query(
    `UPDATE elg_games g SET tip_off_at = g.tip_off_at + $2::interval FROM turn_games tg JOIN turns t ON t.id = tg.turn_id
      WHERE tg.game_code = g.game_code AND t.round_id = $1 AND t.status <> 'COMPLETED' AND g.tip_off_at IS NOT NULL`,
    [open.round_id, shift],
  );
  await db.query(
    `UPDATE turns SET lock_at = lock_at + $2::interval, game_date = (lock_at + $2::interval)::date, status = 'UPCOMING'
      WHERE round_id = $1 AND status <> 'COMPLETED'`,
    [open.round_id, shift],
  );
  await db.query(
    `UPDATE turn_games SET final_at = NULL, stats_final_at = NULL
      WHERE turn_id IN (SELECT id FROM turns WHERE round_id = $1 AND status <> 'COMPLETED')`,
    [open.round_id],
  );
  await db.query(
    `UPDATE game_settings SET status = 'TRADES_OPEN', status_changed_at = now(), live_enabled = false, injury_scraper_enabled = false,
            current_round_id = $1,
            current_turn_id = (SELECT id FROM turns WHERE round_id = $1 AND status <> 'COMPLETED' ORDER BY number LIMIT 1)
      WHERE competition = 'E'`,
    [open.round_id],
  );

  // The copy keeps no live credentials or private messages: sessions, email links and contact messages go, and the
  // copied accounts lose their password hashes (only the e2e accounts below can sign in).
  await db.query('DELETE FROM refresh_tokens');
  await db.query('DELETE FROM email_tokens');
  await db.query('DELETE FROM contact_messages');
  await db.query('UPDATE users SET password_hash = NULL');

  // Fresh e2e accounts (their teams and tokens go with them).
  const accounts = [E2E_ADMIN, E2E_PLAYER, E2E_LEAGUE_OWNER, E2E_LEAGUE_MEMBER];
  await db.query(`DELETE FROM users WHERE email = ANY($1) OR email LIKE $2`, [accounts.map((a) => a.email), `${SIGNUP_EMAIL_PREFIX}%`]);
  const passwordHash = await hash(newE2ePassword());
  for (const a of accounts) {
    await db.query(
      `INSERT INTO users (name, email, password_hash, role, status, first_name, last_name, country_code, favourite_team_code,
                          terms_accepted_at, email_verified_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5, $6, 'GR', (SELECT code FROM elg_teams ORDER BY code LIMIT 1), now(), now(), now(), now())`,
      [`${a.firstName} ${a.lastName}`, a.email, passwordHash, a.role, a.firstName, a.lastName],
    );
  }
  await db.query('COMMIT');
  await db.query('ANALYZE');
} catch (error) {
  await db.query('ROLLBACK');
  throw error;
} finally {
  await db.end();
}
console.log(`e2e db: ${targetName} rebuilt from the dev database; Trades open, next lock in 7 days; e2e accounts ready.`);
