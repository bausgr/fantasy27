// The season simulation only runs on a local, non-production database (src/sim/guard.ts).
import { describe, expect, it } from 'vitest';
import { simulationAllowedHere } from '../src/sim/guard.js';

const env = (url: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ DATABASE_URL: url, ...extra });

describe('simulationAllowedHere', () => {
  it.each(['postgresql://u:p@localhost:5432/fantasy27', 'postgresql://u:p@127.0.0.1/fantasy27', 'postgresql://u:p@[::1]:5432/fantasy27'])(
    'allows a local database (%s)',
    (url) => {
      expect(simulationAllowedHere(env(url))).toEqual({ ok: true });
    },
  );

  it('refuses any other host', () => {
    const result = simulationAllowedHere(env('postgresql://u:p@db.prisma.io:5432/postgres'));
    expect(result.ok).toBe(false);
  });

  it('judges the pooled URL when one is set (the runtime uses it)', () => {
    const result = simulationAllowedHere(env('postgresql://u:p@localhost/fantasy27', { DATABASE_URL_POOLED: 'postgres://u:p@pool.example.com/db' }));
    expect(result.ok).toBe(false);
  });

  it('refuses NODE_ENV=production and Vercel', () => {
    expect(simulationAllowedHere(env('postgresql://u:p@localhost/fantasy27', { NODE_ENV: 'production' })).ok).toBe(false);
    expect(simulationAllowedHere(env('postgresql://u:p@localhost/fantasy27', { VERCEL: '1' })).ok).toBe(false);
  });

  it('refuses when there is no database URL or it cannot be read', () => {
    expect(simulationAllowedHere({}).ok).toBe(false);
    expect(simulationAllowedHere(env('not a url')).ok).toBe(false);
  });

  it('never puts the URL in the reason', () => {
    const result = simulationAllowedHere(env('postgresql://user:secret@db.example.com/x'));
    expect(result.ok === false && result.reason).not.toMatch(/secret|user/);
  });
});
