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

  it('fails clearly without a URL', () => {
    expect(() => connectionConfig({})).toThrow(/DATABASE_URL is not set/);
  });
});
