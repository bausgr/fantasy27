// Direct access to the e2e database for the few steps a browser can't do (a verification link from an email).
// The same guard as db-setup: localhost and a name ending in _e2e, or nothing runs.
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ quiet: true });

async function withDb<T>(fn: (db: pg.Client) => Promise<T>): Promise<T> {
  const raw = process.env.E2E_DATABASE_URL;
  if (!raw) throw new Error('E2E_DATABASE_URL is not set.');
  const url = new URL(raw);
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname) || !/_e2e$/.test(url.pathname)) {
    throw new Error('E2E_DATABASE_URL must be a local database ending in _e2e.');
  }
  url.search = '';
  const db = new pg.Client({ connectionString: url.toString(), options: '-c TimeZone=UTC' });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}

/** Replaces the user's verification link with one the test knows (stored as SHA-256, as the server does). */
export function newVerifyToken(email: string): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  return withDb(async (db) => {
    const { rows } = await db.query<{ id: number }>('SELECT id FROM users WHERE email = $1', [email]);
    const userId = rows[0]?.id;
    if (!userId) throw new Error(`No user ${email} in the e2e database.`);
    await db.query(`DELETE FROM email_tokens WHERE user_id = $1 AND purpose = 'VERIFY_EMAIL'`, [userId]);
    await db.query(
      `INSERT INTO email_tokens (user_id, purpose, token_hash, expires_at, created_at) VALUES ($1, 'VERIFY_EMAIL', $2, now() + interval '1 day', now())`,
      [userId, tokenHash],
    );
    return token;
  });
}

/**
 * A session for one of the e2e accounts without the sign-in form: the app's sign-in limit (10 per 15 minutes per IP)
 * is used up by the other specs. Returns the raw refresh token (stored as SHA-256, as the server does).
 */
export function newRefreshToken(email: string): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  return withDb(async (db) => {
    const { rowCount } = await db.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, created_at)
       SELECT id, $2, now() + interval '1 day', now() FROM users WHERE email = $1`,
      [email, tokenHash],
    );
    if (rowCount !== 1) throw new Error(`No user ${email} in the e2e database.`);
    return token;
  });
}
