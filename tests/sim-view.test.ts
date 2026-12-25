// The simulation view (src/game/sim-view.ts) against a fake client: when it asks the database at all, and what a
// hidden game looks like. The SQL itself is tested on the test database (tests-db/sim-view.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMemoryCache } from '../src/lib/cache.js';

const db = vi.hoisted(() => ({ $queryRaw: vi.fn() }));
vi.mock('../src/db.js', () => ({ prisma: db }));

import { asUpcoming, loadSimView, notHidden, shownLock, shownTipOff } from '../src/game/sim-view.js';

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

  it('lists the hidden games and the real tip-offs and lock times of a simulation, and keeps the answer', async () => {
    db.$queryRaw
      .mockResolvedValueOnce([{ exists: true }])
      .mockResolvedValueOnce([{ game_code: 'E2026_9' }])
      .mockResolvedValueOnce([{ exists: true }])
      .mockResolvedValueOnce([{ kind: 'tip', key: 'E2026_9', at: new Date('2026-10-02T17:45:00Z') }, { kind: 'tip', key: 'E2026_10', at: null }, { kind: 'lock', key: '7', at: new Date('2026-10-02T17:00:00Z') }]);
    const view = { active: true, hidden: ['E2026_9'], tipOffs: { E2026_9: '2026-10-02T17:45:00.000Z', E2026_10: null }, locks: { 7: '2026-10-02T17:00:00.000Z' } };
    expect(await loadSimView('E2026')).toEqual(view);
    expect(await loadSimView('E2026')).toEqual(view);
    expect(db.$queryRaw).toHaveBeenCalledTimes(4);
  });

  it('works before the run has saved the tip-offs', async () => {
    db.$queryRaw.mockResolvedValueOnce([{ exists: true }]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ exists: false }]);
    expect(await loadSimView('E2026')).toEqual({ active: true, hidden: [], tipOffs: {}, locks: {} });
  });
});

describe('game dates', () => {
  const moved = new Date('2027-01-24T15:04:00Z');
  const real = '2026-10-02T17:45:00.000Z';
  const view = { active: true, hidden: ['E2026_9'], tipOffs: { E2026_9: real, E2026_1: real, E2026_10: null } };
  const game = { gameCode: 'E2026_1', played: true, homeScore: 90, awayScore: 80, tipOffAt: moved };

  it('are the real ones during a simulation, for played and hidden games', () => {
    expect(asUpcoming([game, { ...game, gameCode: 'E2026_9' }], view)).toEqual([
      { ...game, tipOffAt: new Date(real) },
      { gameCode: 'E2026_9', played: false, homeScore: null, awayScore: null, tipOffAt: new Date(real) },
    ]);
    expect(shownTipOff({ gameCode: 'E2026_10', tipOffAt: moved }, view)).toBeNull();
  });
  it('are the stored ones without a simulation, or for a game it did not save', () => {
    expect(asUpcoming([game], { active: false, hidden: [] })).toEqual([game]);
    expect(shownTipOff({ gameCode: 'E2026_77', tipOffAt: moved }, view)).toEqual(moved);
  });
  it('lock times: the real one during a simulation, else the stored one', () => {
    const locks = { active: true, hidden: [], locks: { 7: real, 8: null } };
    expect(shownLock({ id: 7, lockAt: moved }, locks)).toEqual(new Date(real));
    expect(shownLock({ id: 8, lockAt: moved }, locks)).toBeNull();
    expect(shownLock({ id: 9, lockAt: moved }, locks)).toEqual(moved);
    expect(shownLock({ id: 7, lockAt: moved }, { active: false, hidden: [] })).toEqual(moved);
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
