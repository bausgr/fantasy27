// Restores a backup made by backup.mjs over the local database (pg_restore --clean --if-exists --no-owner, through psql).
// DESTRUCTIVE: everything written since the backup is lost. Run it only after Chris says yes in chat, and stop
// the dev server first (its ticker would write while the tables are recreated).
//   node .claude/skills/f27-dry-run/scripts/restore.mjs "<file.dump>" --yes
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fail, localDbUrl, pgBin, redact } from './env.mjs';

const [file, flag] = process.argv.slice(2);
if (!file || !existsSync(file)) fail('Usage: restore.mjs <file.dump> --yes (the file must exist).');
if (flag !== '--yes') fail('Add --yes once Chris has approved the restore.');
const url = localDbUrl();

// What the compact_lineups migration added and an older backup doesn't know: its DROP TABLE would fail on the view, and
// a leftover f27_old would stop the migration's next run. A newer backup brings its own back.
const FIRST = 'BEGIN;\nSET LOCAL client_min_messages = error;\nDROP VIEW IF EXISTS public.userteam_turn_slots;\nDROP SCHEMA IF EXISTS f27_old CASCADE;\n';

// One transaction for all of it: BEGIN is here, the COMMIT is the last line pg_restore writes (--single-transaction). If
// either program stops before that, psql ends without a COMMIT and nothing has changed.
const dump = spawn(`${pgBin()}/pg_restore.exe`, ['--clean', '--if-exists', '--no-owner', '--single-transaction', '--file=-', file], { stdio: ['ignore', 'pipe', 'pipe'] });
const psql = spawn(`${pgBin()}/psql.exe`, ['--no-psqlrc', '--quiet', '--set=ON_ERROR_STOP=1', '--output=NUL', `--dbname=${url}`], { stdio: ['pipe', 'ignore', 'pipe'] });
let err = '';
for (const p of [dump, psql]) p.stderr.on('data', (d) => (err += d));
psql.stdin.on('error', () => dump.kill()); // psql stopped at an error: its message says why
psql.stdin.write(FIRST);
dump.stdout.pipe(psql.stdin);
const ended = (p) => new Promise((done) => p.on('error', (e) => { err += e.message; done(1); }).on('close', done));
const [dumped, restored] = await Promise.all([ended(dump), ended(psql)]);
const ok = dumped === 0 && restored === 0;
if (err.trim()) console.error(redact(err, url));
console.log(ok ? `Restored ${file} into ${url.pathname.slice(1)}.` : `The restore failed (pg_restore ${dumped}, psql ${restored}); the single transaction left the database as it was.`);
process.exitCode = ok ? 0 : 1;
