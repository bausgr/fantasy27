// Runs SQL against the local database in a UTC session and prints the rows as JSON lines.
//   node .claude/skills/f27-dry-run/scripts/sql.mjs "select 1"
//   node .claude/skills/f27-dry-run/scripts/sql.mjs -f .claude/skills/f27-dry-run/sql/check-turn.sql --set turn=34
// --set name=value replaces :name in the SQL text. Values must be plain words or numbers (no quotes, no spaces).
// UTC matters: node-pg shows `timestamp without time zone` columns shifted otherwise; cast to ::text to read them.
import { readFileSync } from 'node:fs';
import { fail, localDbUrl, require } from './env.mjs';

const { Client } = require('pg');
const args = process.argv.slice(2);
let sql = null;
const vars = {};
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '-f') sql = readFileSync(args[++i], 'utf8');
  else if (args[i] === '--set') {
    const [name, value] = String(args[++i]).split('=');
    if (!/^\w+$/.test(name ?? '') || !/^[\w.-]+$/.test(value ?? '')) fail(`Bad --set ${args[i]}: use name=value with plain words or numbers.`);
    vars[name] = value;
  } else sql = args[i];
}
if (!sql) fail('Usage: sql.mjs "<sql>" | sql.mjs -f file.sql [--set name=value ...]');
// Replace :name (not ::casts) with the value; a missing variable is an error, not a silent ":name".
sql = sql.replace(/(?<!:):(\w+)\b/g, (match, name) => {
  if (!(name in vars)) fail(`The SQL uses :${name}; pass --set ${name}=...`);
  return vars[name];
});

const c = new Client({ connectionString: localDbUrl().toString(), options: '-c TimeZone=UTC' });
await c.connect();
try {
  const res = await c.query(sql);
  for (const r of [res].flat()) {
    if (r.rows?.length) console.log(JSON.stringify(r.rows).replaceAll('},{', '},\n{'));
    else console.log(r.command, r.rowCount ?? '');
  }
} catch (e) {
  console.error('SQL error:', e.message);
  process.exitCode = 1;
} finally {
  await c.end();
}
