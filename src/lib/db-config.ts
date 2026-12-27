/** The pg settings this project passes to PrismaPg (a subset of pg's PoolConfig). */
export interface ConnectionConfig {
  connectionString: string;
  options?: string;
  /** Connections this process may open at once. Left out: pg's own default, 10. */
  max?: number;
}

/** DB_POOL_MAX, when set: a whole number from 1 to 200. */
function poolSize(env: NodeJS.ProcessEnv): { max?: number } {
  const raw = env['DB_POOL_MAX'];
  if (!raw) return {};
  const max = Number(raw);
  if (!Number.isInteger(max) || max < 1 || max > 200) throw new Error('DB_POOL_MAX must be a whole number from 1 to 200.');
  return { max };
}

/**
 * pg connection settings for the Prisma adapter.
 *
 * Runtime prefers a pooled URL when one is set (e.g. Prisma Postgres on Vercel); locally DATABASE_URL is direct.
 * Direct connections open with the session time zone set to UTC: the pg adapter sends dates without a UTC offset,
 * so on a server whose time zone is not UTC (e.g. Europe/Bucharest) every timestamptz would be stored shifted.
 * Pooled URLs are left alone: poolers often reject startup options, and Prisma Postgres already runs in UTC.
 */
export function connectionConfig(env: NodeJS.ProcessEnv = process.env): ConnectionConfig {
  const pooled = env['DATABASE_URL_POOLED'];
  if (pooled) return { connectionString: pooled, ...poolSize(env) };
  const direct = env['DATABASE_URL'];
  if (!direct) throw new Error('DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
  return { connectionString: direct, options: '-c TimeZone=UTC', ...poolSize(env) };
}
