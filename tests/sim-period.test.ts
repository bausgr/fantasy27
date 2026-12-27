// The simulation's "Time for teams" (src/sim/period.ts): when each manager visits, and what is measured.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRandom } from '../src/sim/decide.js';
import { busiestSecond, MOST_AT_ONCE, planVisits, runPeriod, type VisitWork } from '../src/sim/period.js';

const MINUTE = 60_000;

describe('planVisits', () => {
  it('lets half of the teams save in the last quarter, and every visit fits in the period', () => {
    const length = 3 * MINUTE;
    const visits = planVisits(3346, length, createRandom(27));
    expect(visits).toHaveLength(3346);
    expect(visits.filter((v) => v.savesAt >= 0.75 * length)).toHaveLength(1673);
    for (const { opensAt, savesAt } of visits) {
      expect(opensAt).toBeGreaterThanOrEqual(0);
      expect(savesAt - opensAt).toBeGreaterThan(5000);
      expect(savesAt).toBeLessThan(length);
    }
  });

  it('mixes the early and the late teams, the same way for the same seed', () => {
    const late = planVisits(100, 1000, createRandom(1)).map((v) => v.savesAt >= 750);
    expect(late.slice(0, 50)).toContain(false);
    expect(late.slice(50)).toContain(true);
    expect(planVisits(100, 1000, createRandom(1))).toEqual(planVisits(100, 1000, createRandom(1)));
  });
});

it('busiestSecond counts the most within any one second', () => {
  expect(busiestSecond([])).toBe(0);
  expect(busiestSecond([3000, 100, 900, 1099, 1100, 5000])).toBe(3);
});

describe('runPeriod', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] }));
  afterEach(() => void vi.useRealTimers());

  /** A request the server answers after `ms`. */
  const takes = (ms: number, then?: () => void) => () =>
    new Promise<void>((resolve) =>
      setTimeout(() => {
        then?.();
        resolve();
      }, ms),
    );
  const team = (over: Partial<VisitWork> = {}): VisitWork => ({ open: takes(20), changes: 2, change: takes(10), save: takes(30), ...over });
  const play = async (work: VisitWork[], minutes = 1, tell?: (left: number, done: number) => Promise<void>) => {
    const from = performance.now();
    let took = 0;
    const running = runPeriod(work, minutes, createRandom(5), tell).then((result) => {
      took = performance.now() - from;
      return result;
    });
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    return { ...(await running), took };
  };

  it('opens, changes one by one, saves, and lasts as long as it was given', async () => {
    const order: string[] = [];
    const { period, refused, took } = await play([
      team({ open: takes(20, () => order.push('open')), change: takes(10, () => order.push('change')), save: takes(30, () => order.push('save')) }),
    ]);
    expect(order).toEqual(['open', 'change', 'change', 'save']);
    expect(period).toEqual({
      minutes: 1,
      opens: { count: 1, typical: 20, slowest: 20, failed: 0 },
      changes: { count: 2, typical: 10, slowest: 10, failed: 0 },
      saves: { count: 1, typical: 30, slowest: 30, failed: 0 },
      failedAgain: 0,
      busiest: 1,
      over: 0,
    });
    expect(refused).toEqual([]);
    expect(Math.round(took)).toBe(MINUTE);
  });

  it('only looks when there is nothing to change', async () => {
    const { period } = await play([team({ changes: 0, save: null }), team()]);
    expect(period.opens.count).toBe(2);
    expect(period.saves.count).toBe(1);
  });

  it('tries a failed save once more after the visits, and names the team that fails again', async () => {
    let tries = 0;
    const once = () => ((tries += 1) === 1 ? Promise.reject(new Error('busy')) : Promise.resolve());
    const { period, firstError, refused } = await play([team(), team({ save: once }), team({ save: () => Promise.reject(new Error('no')) })]);
    expect(tries).toBe(2);
    expect(period.saves).toMatchObject({ count: 3, failed: 2 });
    expect(period.failedAgain).toBe(1);
    expect(['busy', 'no']).toContain((firstError as Error).message);
    expect(refused).toEqual([{ index: 2, error: new Error('no') }]);
  });

  it('goes on after an opening or a change that failed', async () => {
    const { period, firstError } = await play([team({ open: () => Promise.reject(new Error('slow')), change: () => Promise.reject(new Error('later')) })]);
    expect(period).toMatchObject({ opens: { failed: 1 }, changes: { count: 2, failed: 2 }, saves: { count: 1, failed: 0 } });
    expect((firstError as Error).message).toBe('slow');
  });

  it('waits for the last team when the app has not kept up, and says by how much', async () => {
    const { period, took } = await play([team({ save: takes(2 * MINUTE) })]);
    expect(period.over).toBeGreaterThan(MINUTE);
    expect(Math.round(took)).toBe(MINUTE + period.over);
  });

  it('hands the app a limited number of requests at once, and counts the wait in line', async () => {
    let atWork = 0;
    let most = 0;
    let turn = 0;
    // Every opening takes 20 s, one in ten fails: far more than the app can take in a minute, and a failure gives its place back.
    const slow = () => {
      most = Math.max(most, (atWork += 1));
      const fails = (turn += 1) % 10 === 0;
      return new Promise<void>((resolve, reject) =>
        setTimeout(() => {
          atWork -= 1;
          if (fails) reject(new Error('busy'));
          else resolve();
        }, 20_000),
      );
    };
    const { period } = await play(Array.from({ length: 4 * MOST_AT_ONCE }, () => team({ open: slow, changes: 0 })));
    expect(most).toBe(MOST_AT_ONCE);
    expect(period.opens).toMatchObject({ count: 4 * MOST_AT_ONCE, failed: 0.4 * MOST_AT_ONCE });
    expect(period.opens.slowest).toBeGreaterThan(30_000);
    expect(period.saves).toMatchObject({ count: 4 * MOST_AT_ONCE, failed: 0 });
    expect(period.over).toBeGreaterThan(0);
  });

  it('counts down with the teams that are done, and stops with the period', async () => {
    const told: [number, number][] = [];
    await play([team(), team()], 1, async (left, done) => void told.push([left, done]));
    expect(told.length).toBeGreaterThanOrEqual(58);
    expect(told.length).toBeLessThanOrEqual(60);
    expect(told[0]).toEqual([59_000, 0]);
    expect(told.at(-1)![1]).toBe(2);
  });
});
