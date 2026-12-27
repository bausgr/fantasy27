// "Time for teams" (Chris, 2026-12-27): on Continue the simulated managers get a fixed time to open their teams, make
// their changes one by one and save, as in the days before a real lock but squeezed into minutes. Half of them save in the
// last quarter, since managers come back just before the lock. This file plans the visits, plays them and measures how
// long each manager waited; what a visit does (the app's own code) comes from run.ts.
import { shuffle, type Random } from './decide.js';

/** The part of the period after which half of the teams save. */
const RUSH_FROM = 0.75;
/** The last save is sent a little before the end, so that it can still be answered in time. */
const LAST_SAVE = 0.98;
/** How long a visit lasts, from opening the team to Save, as a part of the period: 5 to 45 seconds of 3 minutes. */
const SHORTEST_VISIT = 0.03;
const LONGEST_VISIT = 0.25;
/** How often the countdown is reported. */
const TELL_EVERY_MS = 1000;
/**
 * The most requests the app works on at the same moment; the next ones wait in line, and that wait counts. Without it a
 * period too short for its teams ran the server out of memory: each request at work holds 60 KB or more (155,616 teams in
 * 3 minutes asked for 12,800 requests a second, the app answers about 3,000).
 */
export const MOST_AT_ONCE = 500;

/** When a manager opens the team and saves it, in whole milliseconds (as timers count) from the start of the period. */
export interface Visit {
  opensAt: number;
  savesAt: number;
}

/** What a manager does in a visit. */
export interface VisitWork {
  open: () => Promise<unknown>;
  /** How many changes the manager makes, each stored as the team's unsaved draft. */
  changes: number;
  change: () => Promise<unknown>;
  /** null: nothing to change, the manager only looks. */
  save: (() => Promise<unknown>) | null;
}

/** The waits of one kind of request, in milliseconds. */
export interface Waits {
  count: number;
  /** The middle wait: half of them took less. */
  typical: number;
  slowest: number;
  failed: number;
}

/** What the period asked of the app and how it kept up; times in milliseconds. */
export interface SimPeriod {
  minutes: number;
  opens: Waits;
  changes: Waits;
  saves: Waits;
  /** Saves that failed again on the second try, after all the visits. */
  failedAgain: number;
  /** The most saves answered within one second. */
  busiest: number;
  /** How long after the end of the period the last team was done (0: in time). The lock waited for it. */
  over: number;
}

/** One visit per team: exactly half of them (rounded up) save in the last quarter, the others spread over the rest. */
export function planVisits(count: number, periodMs: number, rand: Random): Visit[] {
  const visits = Array.from({ length: count }, (_, i): Visit => {
    const length = SHORTEST_VISIT + (LONGEST_VISIT - SHORTEST_VISIT) * rand();
    const [from, to] = i < count / 2 ? [RUSH_FROM, LAST_SAVE] : [length, RUSH_FROM];
    const savesAt = from + (to - from) * rand();
    return { opensAt: Math.round((savesAt - length) * periodMs), savesAt: Math.round(savesAt * periodMs) };
  });
  return shuffle(rand, visits);
}

/** Waits until that time; not at all when it has passed. */
async function until(time: number): Promise<void> {
  const left = time - performance.now();
  if (left > 0) await new Promise<void>((resolve) => setTimeout(resolve, left));
}

/** Lets `most` requests through at a time, the others in the order they came. */
class Line {
  private free: number;
  private waiting: (() => void)[] = [];
  private next = 0;

  constructor(most: number) {
    this.free = most;
  }

  async run(request: () => Promise<unknown>): Promise<void> {
    if (this.free > 0) this.free -= 1;
    else await new Promise<void>((resolve) => this.waiting.push(resolve));
    try {
      await request();
    } finally {
      this.leave();
    }
  }

  /** The place goes straight to the next in line. */
  private leave(): void {
    if (this.next === this.waiting.length) {
      this.free += 1;
      return;
    }
    this.waiting[this.next++]!();
    // Now and then the ones already served are dropped: shift() on a long line would move all the others each time.
    if (this.next === this.waiting.length || this.next >= 10_000) {
      this.waiting = this.waiting.slice(this.next);
      this.next = 0;
    }
  }
}

/** Collects the waits of one kind of request. */
class Requests {
  private readonly waits: number[] = [];
  readonly doneAt: number[] = [];
  private failed = 0;
  firstError: unknown;

  /** Sends one that was due at `dueAt`. A server too busy to start it in time makes the manager wait too. */
  async send(dueAt: number, work: () => Promise<unknown>): Promise<boolean> {
    try {
      await work();
      this.doneAt.push(performance.now());
      return true;
    } catch (error) {
      if (this.failed === 0) this.firstError = error;
      this.failed += 1;
      return false;
    } finally {
      this.waits.push(performance.now() - dueAt);
    }
  }

  result(): Waits {
    const sorted = [...this.waits].sort((a, b) => a - b);
    return {
      count: sorted.length,
      typical: Math.round(sorted[Math.floor((sorted.length - 1) / 2)] ?? 0),
      slowest: Math.round(sorted.at(-1) ?? 0),
      failed: this.failed,
    };
  }
}

/** The most of `times` that lie within one second. */
export function busiestSecond(times: readonly number[]): number {
  const sorted = [...times].sort((a, b) => a - b);
  let most = 0;
  let first = 0;
  for (const [last, time] of sorted.entries()) {
    while (time - sorted[first]! >= 1000) first += 1;
    most = Math.max(most, last - first + 1);
  }
  return most;
}

/**
 * Plays the period: every team's visit at its time, next to each other, then a second try, one after another, for the saves
 * that failed. It ends when the time is up, or later when the app hasn't kept up. `refused` are the indexes of the teams
 * whose save failed twice. `tell` gets the time left (never negative) and the teams that are done, about every second.
 */
export async function runPeriod(
  work: readonly VisitWork[],
  minutes: number,
  rand: Random,
  tell?: (leftMs: number, done: number) => Promise<void> | undefined,
): Promise<{ period: SimPeriod; firstError: unknown; refused: { index: number; error: unknown }[] }> {
  const length = minutes * 60_000;
  const visits = planVisits(work.length, length, rand);
  const [opens, changes, saves] = [new Requests(), new Requests(), new Requests()];
  const line = new Line(MOST_AT_ONCE);
  const failed: number[] = [];
  const start = performance.now();
  const end = start + length;
  let done = 0;

  // The countdown never holds up a visit, and a report that fails is only one missing line.
  let telling: Promise<unknown> | null = null;
  const timer = setInterval(() => {
    telling ??= Promise.resolve(tell?.(Math.max(0, end - performance.now()), done))
      .catch(() => undefined)
      .finally(() => (telling = null));
  }, TELL_EVERY_MS);

  /** One manager: each request waits for its time and for the answer to the one before. */
  async function visit(index: number): Promise<void> {
    const team = work[index]!;
    const { opensAt, savesAt } = visits[index]!;
    let free = start;
    const at = async (requests: Requests, time: number, request: () => Promise<unknown>) => {
      const dueAt = Math.max(start + time, free);
      await until(dueAt);
      const ok = await requests.send(dueAt, () => line.run(request));
      free = performance.now();
      return ok;
    };
    await at(opens, opensAt, team.open);
    for (let i = 1; i <= team.changes; i++) await at(changes, opensAt + Math.round(((savesAt - opensAt) * i) / (team.changes + 1)), team.change);
    if (team.save && !(await at(saves, savesAt, team.save))) failed.push(index);
    else done += 1;
  }

  const refused: { index: number; error: unknown }[] = [];
  try {
    // One timer waits for the next manager to arrive: with 150,000 teams, one for each would all run from the start.
    const arriving = visits.map((_, index) => index).sort((a, b) => visits[a]!.opensAt - visits[b]!.opensAt);
    const visiting: Promise<void>[] = [];
    for (const index of arriving) {
      await until(start + visits[index]!.opensAt);
      visiting.push(visit(index));
    }
    await Promise.all(visiting);
    for (const index of failed) {
      try {
        await work[index]!.save!();
        done += 1;
      } catch (error) {
        refused.push({ index, error });
      }
    }
    const over = Math.max(0, Math.round(performance.now() - end));
    await until(end);
    return {
      period: { minutes, opens: opens.result(), changes: changes.result(), saves: saves.result(), failedAgain: refused.length, busiest: busiestSecond(saves.doneAt), over },
      firstError: saves.firstError ?? opens.firstError ?? changes.firstError,
      refused,
    };
  } finally {
    clearInterval(timer);
    await telling;
  }
}
