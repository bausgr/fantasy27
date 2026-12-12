// pg_dump (custom format) of the local database. Read-only for the database.
//   node .claude/skills/f27-dry-run/scripts/backup.mjs "C:/Claude Code/fantasy27-backups/fantasy27-<date>-before-dry-run.dump"
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fail, localDbUrl, pgBin, redact } from './env.mjs';

const out = process.argv[2];
if (!out?.endsWith('.dump')) fail('Usage: backup.mjs <file.dump> (outside the repo, e.g. C:/Claude Code/fantasy27-backups/).');
const url = localDbUrl();
mkdirSync(dirname(out), { recursive: true });
const r = spawnSync(`${pgBin()}/pg_dump.exe`, ['--format=custom', '--no-owner', `--file=${out}`, `--dbname=${url}`], { stdio: ['ignore', 'inherit', 'pipe'] });
const err = redact(r.stderr, url);
if (err.trim()) console.error(err);
console.log(r.status === 0 ? `Backup written: ${out} (database ${url.pathname.slice(1)})` : `pg_dump failed (exit ${r.status}).`);
process.exitCode = r.status ?? 1;
