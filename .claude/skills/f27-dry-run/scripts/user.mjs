// The throwaway, verified player account for the browser walk: preview-user@example.com with a random password.
// The password is written to a file in the OS temp folder (never the repo, never the console); read it from there
// to type it into the sign-in form, and never repeat it in chat.
//   node .claude/skills/f27-dry-run/scripts/user.mjs          create (fails if it exists)
//   node .claude/skills/f27-dry-run/scripts/user.mjs --delete  delete the account (its teams cascade) and the file
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localDbUrl, require } from './env.mjs';

const EMAIL = 'preview-user@example.com';
const dir = join(tmpdir(), 'f27-dry-run');
const file = join(dir, 'preview-user.txt');
const { Client } = require('pg');
const c = new Client({ connectionString: localDbUrl().toString(), options: '-c TimeZone=UTC' });
await c.connect();
try {
  if (process.argv[2] === '--delete') {
    const r = await c.query('DELETE FROM users WHERE email = $1', [EMAIL]);
    rmSync(file, { force: true });
    console.log(`Deleted ${r.rowCount} account(s) ${EMAIL} and the password file.`);
  } else {
    const { hash } = require('@node-rs/argon2');
    const password = randomBytes(12).toString('base64url');
    await c.query(
      `INSERT INTO users (name, email, password_hash, role, status, updated_at, first_name, last_name, city, country_code, date_of_birth,
                          favourite_team_code, email_verified_at, terms_accepted_at)
       VALUES ('Preview User', $1, $2, 'USER', 'ACTIVE', now(), 'Preview', 'User', 'Athens', 'GR', '1990-01-01', 'PAN', now(), now())`,
      [EMAIL, await hash(password, { algorithm: 2 })],
    );
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, password);
    console.log(`Created ${EMAIL}; password file: ${file}`);
  }
} finally {
  await c.end();
}
