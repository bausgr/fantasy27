import { describe, expect, it } from 'vitest';
import { connectionConfig } from '../src/lib/db-config.js';

describe('connectionConfig', () => {
  it('opens direct connections with the session time zone set to UTC', () => {
    expect(connectionConfig({ DATABASE_URL: 'postgresql://u:p@localhost:5432/db' })).toEqual({
      connectionString: 'postgresql://u:p@localhost:5432/db',
      options: '-c TimeZone=UTC',
    });
  });

  it('leaves a pooled URL without startup options', () => {
    expect(connectionConfig({ DATABASE_URL: 'postgresql://direct', DATABASE_URL_POOLED: 'postgresql://pooled' })).toEqual({
      connectionString: 'postgresql://pooled',
    });
  });

  it('takes the number of connections from DB_POOL_MAX, else leaves pg\'s default', () => {
    expect(connectionConfig({ DATABASE_URL: 'postgresql://direct', DB_POOL_MAX: '30' })).toMatchObject({ max: 30 });
    expect(connectionConfig({ DATABASE_URL: 'postgresql://direct', DATABASE_URL_POOLED: 'postgresql://pooled', DB_POOL_MAX: '5' })).toEqual({ connectionString: 'postgresql://pooled', max: 5 });
    expect(connectionConfig({ DATABASE_URL: 'postgresql://direct', DB_POOL_MAX: '' })).not.toHaveProperty('max');
    for (const bad of ['0', '201', '2.5', 'many']) expect(() => connectionConfig({ DATABASE_URL: 'postgresql://direct', DB_POOL_MAX: bad })).toThrow(/DB_POOL_MAX/);
  });

  it('fails clearly without a URL', () => {
    expect(() => connectionConfig({})).toThrow(/DATABASE_URL is not set/);
  });
});
