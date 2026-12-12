// Restores a backup made by backup.mjs over the local database (pg_restore --clean --if-exists --no-owner).
// DESTRUCTIVE: everything written since the backup is lost. Run it only after Chris says yes in chat, and stop
// the dev server first (its ticker would write while the tables are recreated).
//   node .claude/skills/f27-dry-run/scripts/restore.mjs "<file.dump>" --yes
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fail, localDbUrl, pgBin, redact } from './env.mjs';

const [file, flag] = process.argv.slice(2);
if (!file || !existsSync(file)) fail('Usage: restore.mjs <file.dump> --yes (the file must exist).');
if (flag !== '--yes') fail('Add --yes once Chris has approved the restore.');
const url = localDbUrl();
const r = spawnSync(`${pgBin()}/pg_restore.exe`, ['--clean', '--if-exists', '--no-owner', '--single-transaction', `--dbname=${url}`, file], { stdio: ['ignore', 'inherit', 'pipe'] });
const err = redact(r.stderr, url);
if (err.trim()) console.error(err);
console.log(r.status === 0 ? `Restored ${file} into ${url.pathname.slice(1)}.` : `pg_restore failed (exit ${r.status}); the single transaction left the database as it was.`);
process.exitCode = r.status ?? 1;
