// Runs once before the db tests: rebuilds the test database's schema from the migration files (the same SQL
// `prisma migrate deploy` applies), so the tests always check the SQL in prisma/migrations.
import 'dotenv/config';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from './helpers.js';
import { testDatabaseUrl } from './guard.js';

const migrations = fileURLToPath(new URL('../prisma/migrations', import.meta.url));

export default async function setup(): Promise<void> {
  const client = connect(testDatabaseUrl());
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA public');
    const dirs = readdirSync(migrations, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d+_/.test(d.name))
      .map((d) => d.name)
      .sort();
    for (const dir of dirs) await client.query(readFileSync(join(migrations, dir, 'migration.sql'), 'utf8'));
  } finally {
    await client.end();
  }
}
