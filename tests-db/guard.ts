// The db tests wipe their database. This guard makes sure that database is a local *_test one, never the
// real fantasy27 database or a remote one. No side effects, so the node tests can check it without a database.

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

/** Host, port and database name of a postgres URL (never the user or password). */
function target(raw: string): { host: string; port: string; name: string } {
  const url = new URL(raw);
  return {
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port || '5432',
    name: decodeURIComponent(url.pathname.replace(/^\//, '')),
  };
}

/** TEST_DATABASE_URL, if it points at a local database whose name ends in _test and that isn't DATABASE_URL's. */
export function testDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env['TEST_DATABASE_URL'];
  if (!raw) throw new Error('TEST_DATABASE_URL is not set. Add a local fantasy27_test database to .env (see .env.example).');
  let t: ReturnType<typeof target>;
  try {
    t = target(raw);
  } catch {
    throw new Error('TEST_DATABASE_URL is not a valid URL.');
  }
  if (!LOCAL_HOSTS.has(t.host)) throw new Error(`TEST_DATABASE_URL must point at a local database (host is ${t.host}).`);
  if (!t.name.endsWith('_test')) throw new Error(`TEST_DATABASE_URL's database name must end in _test (it is "${t.name}").`);
  for (const key of ['DATABASE_URL', 'DATABASE_URL_POOLED', 'DIRECT_URL']) {
    const other = env[key];
    if (!other) continue;
    let o: ReturnType<typeof target> | null = null;
    try {
      o = target(other);
    } catch {
      continue;
    }
    if (o.name === t.name && o.port === t.port && (o.host === t.host || (LOCAL_HOSTS.has(o.host) && LOCAL_HOSTS.has(t.host)))) {
      throw new Error(`TEST_DATABASE_URL points at the same database as ${key}.`);
    }
  }
  return raw;
}
