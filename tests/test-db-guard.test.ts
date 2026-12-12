// The db tests wipe their database: the guard must refuse anything but a local *_test database.
import { describe, expect, it } from 'vitest';
import { testDatabaseUrl } from '../tests-db/guard.js';

const ok = 'postgresql://u:p@localhost:5432/fantasy27_test';

describe('testDatabaseUrl', () => {
  it('accepts a local database whose name ends in _test', () => {
    expect(testDatabaseUrl({ TEST_DATABASE_URL: ok, DATABASE_URL: 'postgresql://u:p@localhost:5432/fantasy27' })).toBe(ok);
    expect(testDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://u:p@127.0.0.1/x_test' })).toBe('postgresql://u:p@127.0.0.1/x_test');
    expect(testDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://u:p@[::1]:5432/x_test' })).toBe('postgresql://u:p@[::1]:5432/x_test');
  });

  it.each([
    ['missing', {}, /not set/],
    ['not a URL', { TEST_DATABASE_URL: 'fantasy27_test' }, /not a valid URL/],
    ['a remote host', { TEST_DATABASE_URL: 'postgresql://u:p@db.example.com:5432/fantasy27_test' }, /local database/],
    ['a name without _test', { TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/fantasy27' }, /must end in _test/],
    ['_test only in the middle', { TEST_DATABASE_URL: 'postgresql://u:p@localhost/fantasy27_test_copy' }, /must end in _test/],
    [
      'the same database as DATABASE_URL',
      { TEST_DATABASE_URL: ok, DATABASE_URL: 'postgresql://other:x@127.0.0.1:5432/fantasy27_test' },
      /same database as DATABASE_URL/,
    ],
    ['the same database as DIRECT_URL', { TEST_DATABASE_URL: ok, DIRECT_URL: ok }, /same database as DIRECT_URL/],
  ])('refuses %s', (_label, env, message) => {
    expect(() => testDatabaseUrl(env as NodeJS.ProcessEnv)).toThrow(message);
  });
});
