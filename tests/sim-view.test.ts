// The simulation view (src/game/sim-view.ts) against a fake client: when it asks the database at all, and what a
// hidden game looks like. The SQL itself is tested on the test database (tests-db/sim-view.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMemoryCache } from '../src/lib/cache.js';

const db = vi.hoisted(() => ({ $queryRaw: vi.fn() }));
vi.mock('../src/db.js', () => ({ prisma: db }));

import { asUpcoming, loadSimView, notHidden } from '../src/game/sim-view.js';

beforeEach(() => {
  clearMemoryCache();
  db.$queryRaw.mockReset();
  vi.stubEnv('DATABASE_URL_POOLED', '');
  vi.stubEnv('DATABASE_URL', 'postgresql://u:p@localhost:5432/x');
});
afterEach(() => vi.unstubAllEnvs());

describe('loadSimView', () => {
  it.each([
    ['in production', { NODE_ENV: 'production' }],
    ['on Vercel', { VERCEL: '1' }],
    ['on a remote database', { DATABASE_URL: 'postgresql://u:p@db.example.com:5432/x' }],
  ])('is off without a query %s', async (_where, env) => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    expect(await loadSimView('E2026')).toEqual({ active: false, hidden: [] });
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it('hides nothing when no simulation is in progress', async () => {
    db.$queryRaw.mockResolvedValueOnce([{ exists: false }]);
    expect(await loadSimView('E2026')).toEqual({ active: false, hidden: [] });
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('lists the hidden games of a simulation, and keeps the answer', async () => {
    db.$queryRaw.mockResolvedValueOnce([{ exists: true }]).mockResolvedValueOnce([{ game_code: 'E2026_9' }]);
    expect(await loadSimView('E2026')).toEqual({ active: true, hidden: ['E2026_9'] });
    expect(await loadSimView('E2026')).toEqual({ active: true, hidden: ['E2026_9'] });
    expect(db.$queryRaw).toHaveBeenCalledTimes(2);
  });
});

describe('hidden games', () => {
  const view = { active: true, hidden: ['E2026_9'] };
  const game = { gameCode: 'E2026_9', played: true, homeScore: 90, awayScore: 80, overtimes: 1, homeCode: 'AAA' };

  it('look like games still to play', () => {
    expect(asUpcoming([game], view)).toEqual([{ ...game, played: false, homeScore: null, awayScore: null, overtimes: 0 }]);
  });
  it('leave the other games alone', () => {
    const other = { ...game, gameCode: 'E2026_1' };
    expect(asUpcoming([other], view)).toEqual([other]);
  });
  it('add a filter only when there are any', () => {
    expect(notHidden(view)).toEqual({ gameCode: { notIn: ['E2026_9'] } });
    expect(notHidden({ active: false, hidden: [] })).toEqual({});
  });
});
